import { Router } from 'express';
import mongoose from 'mongoose';
import Video from '../models/Video.js';
import WatchSession from '../models/WatchSession.js';
import Transaction from '../models/Transaction.js';
import Setting, { DEFAULT_ECONOMY } from '../models/Setting.js';
import { protect, allow } from '../middleware/auth.js';
import { fail, wrap } from '../utils/helpers.js';
import { debit, credit } from '../utils/ledger.js';
import { processVideo, runInBackground, MIN_SEC, MAX_SEC } from '../utils/videoAnalysis.js';
import { notifyParents } from '../utils/family.js';
import User from '../models/User.js';

import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import multer from 'multer';
import {
  UPLOAD_DIR,
  upload,
  removeFiles,
  sniffOk,
  MAX_SLIDES_BYTES,
  MAX_VIDEO_BYTES,
  MIN_UPLOAD_SEC,
  chunks
} from '../utils/uploads.js';
import { TREASURY_MAX_POINTS } from '../config/wallet.js';
import { buildPlan } from '../utils/quizPlan.js';
import { mediaUrl } from '../utils/mediaToken.js';
import { videoCostFor, splitCost } from '../utils/economy.js';
import { ensureThumbnail } from '../utils/thumbnail.js';
import { probeDuration } from '../utils/duration.js';
import { uploadFeeFor, getEconomy as getEco } from '../utils/economy.js';
const router = Router();
router.use(protect, allow('user'));

const same = (a, b) => String(a) === String(b);

// ---------- helpers ----------

// ---------- خطة الأسئلة الخاصة بكل طالب ----------
const planOf = (session) => [...(session?.plan || [])].sort((x, y) => x.at - y.at);
const planEntry = (session, cid) => session?.plan?.find((p) => same(p.cp, cid)) || null;

// السؤال زي ما الطالب بيشوفه: وقته الخاص + اختيارات بترتيبه الخاص (الإجابة الصح مش بتتبعت)
const pubQ = (cp, entry) => ({
  id: cp._id,
  at: entry.at,
  from: cp.from,
  question: cp.question,
  options: (entry.perm?.length === 4 ? entry.perm : [0, 1, 2, 3]).map((i) => cp.options[i])
});

// أقرب سؤال لسه ما اتجاوبش صح = "البوابة" اللي ممنوع يعدّيها
const gateOf = (video, session) => {
  const done = new Set((session?.answers || []).filter((a) => a.correct).map((a) => String(a.cp)));
  const e = planOf(session).find((p) => !done.has(String(p.cp)));
  return e ? { id: e.cp, at: e.at } : null;
};

// بيبني الخطة مرة واحدة لكل جلسة (ذرّياً) — طالب مختلف = أسئلة وأوقات مختلفة
async function ensurePlan(video, session) {
  if (session.plan?.length) return session;
  const seed = session.answers
    .map((a) => { const c = video.checkpoints.id(a.cp); return c ? { cp: c._id, at: c.at, perm: [0, 1, 2, 3] } : null; })
    .filter(Boolean);
  const plan = buildPlan(video, seed);
  if (!plan.length) return session;
  const upd = await WatchSession.findOneAndUpdate(
    { _id: session._id, 'plan.0': { $exists: false } },
    { $set: { plan } },
    { new: true }
  );
  return upd || (await WatchSession.findById(session._id));
}

import ParentLink from '../models/ParentLink.js';
function calculateAge(birthDate) {
  const b = new Date(birthDate);
  const n = new Date();
  let age = n.getFullYear() - b.getFullYear();
  const m = n.getMonth() - b.getMonth();
  if (m < 0 || (m === 0 && n.getDate() < b.getDate())) age--;
  return age;
}
async function hasGuardianApproval(studentId) {
  const student = await User.findById(studentId)
    .select('birthDate');

  if (!student?.birthDate) return false;

  const age = calculateAge(student.birthDate);

  if (age >= 18) return true;

  return ParentLink.exists({
    student: studentId,
    status: 'active',
    guardianApprovedAt: { $ne: null },
    studentApprovedAt: { $ne: null }
  });
}
function viewOf(video, session, isOwner, uid) {
  const unlocked = isOwner || !!session?.startedAt;
  const eco = viewOf.eco || DEFAULT_ECONOMY;

  return {
    isOwner,

    video: {
      id: video._id,
      title: video.title,
      description: video.description,
      durationSec: video.durationSec,
      creatorName: video.creator?.name,
      creatorId: video.creator?._id,
      cost: videoCostFor(video, eco),

      ...(unlocked
        ? {
            provider: 'file',
            url: mediaUrl(video._id, 'video', uid)
          }
        : {})
    },

    checkpoints: unlocked
      ? planOf(session)
          .map((e) => {
            const c = video.checkpoints.id(e.cp);
            return c ? pubQ(c, e) : null;
          })
          .filter(Boolean)
      : [],

    session: session
      ? {
          charged: session.charged,
          started: !!session.startedAt,
          maxPosition: session.maxPosition,
          completed: !!session.completedAt,

          answered: session.answers
            .filter(a => a.correct)
            .map(a => String(a.cp)),
          retry: (() => {
            const a = session.answers.find(
              x => x.retryRequired
            );

            return a
              ? {
                  checkpointId: String(a.cp),
                  from: a.rewatchFrom,
                  to: a.rewatchTo
                }
              : null;
          })(),
        }
      : null
  };
}

const getEconomy = async () => (await Setting.findOne({ key: 'economy' }))?.value ?? DEFAULT_ECONOMY;

async function loadVideo(req, res) {
  if (!mongoose.isValidObjectId(req.params.id)) { fail(res, 404, 'NOT_FOUND'); return null; }
  const video = await Video.findById(req.params.id).populate('creator', 'name');
  const isOwner = video && same(video.creator?._id, req.user._id);
  if (!video || (video.status !== 'accepted' && !isOwner)) { fail(res, 404, 'NOT_FOUND'); return null; }
  return { video, isOwner };
}

// ---------- list / create ----------
router.get('/', wrap(async (req, res) => {
  if (req.query.mine) {
    const vs = await Video.find({ creator: req.user._id }).sort('-createdAt').select('title status aiNotes reviewNote analysis.status analysis.error durationSec checkpoints.at').lean();
    return res.json({
      videos: vs.map((v) => ({
        id: v._id,
        title: v.title,
        status: v.status,
        aiNotes: v.aiNotes,
        reviewNote: v.reviewNote,
        analysis: v.analysis,
        durationSec: v.durationSec,
        questions: v.checkpoints.length
      }))
    });
  }

  const vs = await Video.find({ status: 'accepted', provider: 'file' }).populate('creator', 'name').sort('-createdAt').limit(60).select('title description durationSec creator ratingAvg ratingCount +thumbPath').lean();
  const eco = await getEconomy();
  // فيديوهات قديمة من غير صورة: بنولّدها في الخلفية وتظهر في المرة الجاية
  vs.filter((v) => !v.thumbPath).slice(0, 5).forEach((v) => ensureThumbnail(v._id));
  res.json({
    videos: vs.map((v) => ({
      id: v._id,
      cost: videoCostFor(v, eco),
      thumbUrl: v.thumbPath ? mediaUrl(v._id, 'thumb', req.user._id) : null,
      ratingAvg:v.ratingAvg||0,ratingCount: v.ratingCount||0,
      title: v.title,
      description: (v.description || '').slice(0, 160),
      durationSec: v.durationSec,
      creatorName: v.creator?.name,
      creatorId: v.creator?._id,
      ratingAvg: v.ratingAvg || 0,
      ratingCount: v.ratingCount || 0
    }))
  });
}));
// رسوم رفع الساعة الواحدة (بتظهر للمبدع في صفحة الرفع)
router.get('/upload-fee', wrap(async (_req, res) => {
  const eco = await getEco();
  res.json({ perHour: uploadFeeFor(3600, eco), minSec: MIN_UPLOAD_SEC });
}));
router.put('/chunk', wrap(async (req, res) => {
  if (req.user.uploadSuspended) return fail(res, 403, 'UPLOAD_SUSPENDED');
  const { uploadId, index, chunkSize, ext } = req.query;
  try {
    await chunks.writeChunk(req, { userId: String(req.user._id), uploadId, index, chunkSize, ext });
    res.json({ ok: true });
  } catch (e) {
    if (e.code === 'INVALID_CHUNK') return fail(res, 400, 'INVALID_FILE');
    throw e;
  }
}));

router.post('/', (req, res, next) => upload(req, res, (err) => {
  if (err) return fail(res, 400, err.code === 'LIMIT_FILE_SIZE' ? 'FILE_TOO_LARGE' : 'INVALID_FILE');
  next();
}), wrap(async (req, res) => {
  const sf = req.files?.slides?.[0];
  const legacyVf = req.files?.video?.[0];
  const { title, description, language, ownership, durationSec: hint, uploadId, ext, videoSize } = req.body || {};

  const reject = (code) => { removeFiles([sf, legacyVf]); return fail(res, 400, code); };
  if (req.user.uploadSuspended) { removeFiles([sf, legacyVf]); return fail(res, 403, 'UPLOAD_SUSPENDED'); }

  if (!legacyVf && !uploadId) return reject('INVALID_FILE');
  if (!sf) return reject('SLIDES_REQUIRED');
  if (ownership !== 'true') return reject('OWNERSHIP_REQUIRED');
  if (!sniffOk(sf) || sf.size > MAX_SLIDES_BYTES) return reject('INVALID_FILE');
  if (String(title || '').trim().length < 3) return reject('INVALID_INPUT');

  let durationSec = Math.round(Number(hint));
  if (!Number.isFinite(durationSec) || durationSec < 0) durationSec = 0;
  if (durationSec > 0 && durationSec < MIN_UPLOAD_SEC) return reject('DURATION_OUT_OF_RANGE');

  let vf = legacyVf;
  if (!vf) {
    try {
      vf = await chunks.finalize({
        userId: String(req.user._id), uploadId, ext: String(ext || ''),
        expectedSize: Number(videoSize), destDir: UPLOAD_DIR,
      });
    } catch (e) {
      removeFiles([sf]);
      if (e.code === 'UPLOAD_INCOMPLETE') return fail(res, 409, 'UPLOAD_INCOMPLETE');
      if (e.code === 'UPLOAD_NOT_FOUND' || e.code === 'INVALID_CHUNK') return fail(res, 400, 'INVALID_FILE');
      throw e;
    }
  }
  // المدة الحقيقية من الملف نفسه (مش من اللي المتصفح بعته)، والحد الأدنى ساعة وبدون حد أقصى
  const probed = await probeDuration(path.join(UPLOAD_DIR, vf.filename));
  if (probed) durationSec = probed;
  if (!durationSec) { removeFiles([vf, sf]); return fail(res, 400, 'DURATION_UNKNOWN'); }
  if (durationSec < MIN_UPLOAD_SEC) { removeFiles([vf, sf]); return fail(res, 400, 'DURATION_OUT_OF_RANGE'); }

  // رسوم الرفع: نقطة لكل ساعة كاملة، بتتخصم من المبدع وبتروح للخزنة (وبترجع لو الفيديو اترفض قبل النشر)
  const uploadFee = uploadFeeFor(durationSec, await getEco());
  if (uploadFee > 0) {
    const paid = await debit(req.user._id, uploadFee, 'upload_fee', `Upload fee: ${String(title).trim().slice(0, 100)}`);
    if (!paid) { removeFiles([vf, sf]); return fail(res, 402, 'INSUFFICIENT_CREDITS'); }
  }

  let video;
  try {
    video = await Video.create({
      uploadFee,
      title: String(title).trim().slice(0, 120),
      description: String(description || '').slice(0, 1000),
      creator: req.user._id,
      language: language === 'en' ? 'en' : 'ar',
      provider: 'file',
      filePath: vf.filename,
      slidesPath: sf.filename,
      slidesName: String(sf.originalname || '').slice(0, 120),
      fileSize: vf.size,
      ownership: { confirmed: true, at: new Date() },
      durationSec: durationSec || undefined,
      analysis: { status: 'queued' },
    });
  } catch (e) {
    // الفيديو ما اتسجلش: بنرد الرسوم ونمسح الملفات
    if (uploadFee > 0) await credit(req.user._id, uploadFee, 'upload_fee_refund', 'Upload failed').catch(() => {});
    removeFiles([vf, sf]);
    throw e;
  }

  if (uploadFee > 0) {
    await Setting.updateOne({ key: 'treasury' }, { $inc: { 'value.balance': uploadFee } }, { upsert: true });
    await Transaction.create({ user: null, type: 'treasury_in', amount: uploadFee, note: `Upload fee: ${video.title}` });
  }
  runInBackground(video._id);
  ensureThumbnail(video._id);
  // إشعار ولي الأمر برفع فيديو جديد من الابن (القاصر)
  if (req.user.isMinor) await notifyParents(req.user, 'child_posted', { title: video.title.slice(0, 100) }).catch(() => {});
  res.status(201).json({ id: video._id });
 }));

router.post('/:id/analyze', wrap(async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.id)) return fail(res, 404, 'NOT_FOUND');
  const v = await Video.findOne({ _id: req.params.id, creator: req.user._id }).select('status analysis');
  if (!v) return fail(res, 404, 'NOT_FOUND');
  if (v.status === 'accepted') return fail(res, 409, 'ALREADY_DECIDED');
  if (v.analysis?.status === 'running') return fail(res, 409, 'ALREADY_RUNNING');
  runInBackground(v._id);
  res.status(202).json({ started: true });
}));

router.post('/:id/checkpoints/generate', wrap(async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.id)) return fail(res, 404, 'NOT_FOUND');
  const v = await Video.findOne({ _id: req.params.id, creator: req.user._id }).select('status analysis');
  if (!v) return fail(res, 404, 'NOT_FOUND');
  if (v.status === 'accepted') return fail(res, 409, 'ALREADY_DECIDED');
  if (v.analysis?.status === 'running') return fail(res, 409, 'ALREADY_RUNNING');
  res.json({ questions: (await processVideo(v._id)) ?? 0 });
}));

// ---------- أسئلة المبدع (ليها الأولوية على أسئلة الـ AI) ----------
const ownVideo = async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.id)) { fail(res, 404, 'NOT_FOUND'); return null; }
  const v = await Video.findOne({ _id: req.params.id, creator: req.user._id }).select('title status durationSec checkpoints');
  if (!v) { fail(res, 404, 'NOT_FOUND'); return null; }
  return v;
};

router.get('/:id/questions', wrap(async (req, res) => {
  const v = await ownVideo(req, res);
  if (!v) return;
  res.json({
    status: v.status,
    durationSec: v.durationSec,
    questions: [...v.checkpoints]
      .sort((a, b) => (a.from ?? 0) - (b.from ?? 0))
      .map((c) => ({ id: c._id, source: c.source || 'ai', from: c.from, to: c.to, question: c.question, options: c.options, correctIndex: c.correctIndex, explanation: c.explanation }))
  });
}));

router.post('/:id/questions', wrap(async (req, res) => {
  const v = await ownVideo(req, res);
  if (!v) return;
  if (v.status === 'accepted') return fail(res, 409, 'ALREADY_DECIDED');
  if (!(v.durationSec >= 30)) return fail(res, 409, 'DURATION_UNKNOWN');

  const b = req.body || {};
  const question = String(b.question || '').trim();
  const options = Array.isArray(b.options) ? b.options.map((o) => String(o || '').trim()) : [];
  const correctIndex = Number(b.correctIndex);
  const from = Number(b.from);
  const to = Number(b.to);

  if (question.length < 5 || question.length > 300) return fail(res, 400, 'INVALID_INPUT');
  if (options.length !== 4 || options.some((o) => !o || o.length > 200) || new Set(options).size !== 4) return fail(res, 400, 'INVALID_INPUT');
  if (!Number.isInteger(correctIndex) || correctIndex < 0 || correctIndex > 3) return fail(res, 400, 'INVALID_INPUT');
  if (!Number.isFinite(from) || !Number.isFinite(to) || from < 0 || to > v.durationSec || to - from < 20) return fail(res, 400, 'INVALID_RANGE');
  if (v.checkpoints.filter((c) => c.source === 'creator').length >= 40) return fail(res, 409, 'TOO_MANY_QUESTIONS');

  v.checkpoints.push({
    source: 'creator',
    from: Math.round(from),
    to: Math.round(to),
    at: Math.round(from + (to - from) * 0.75),
    question: question.slice(0, 300),
    options: options.map((o) => o.slice(0, 200)),
    correctIndex,
    explanation: String(b.explanation || '').trim().slice(0, 400)
  });
  await v.save();
  res.status(201).json({ ok: true, total: v.checkpoints.length });
}));

router.delete('/:id/questions/:qid', wrap(async (req, res) => {
  const v = await ownVideo(req, res);
  if (!v) return;
  if (v.status === 'accepted') return fail(res, 409, 'ALREADY_DECIDED');
  const q = v.checkpoints.id(req.params.qid);
  if (!q) return fail(res, 404, 'NOT_FOUND');
  q.deleteOne();
  await v.save();
  res.json({ ok: true, total: v.checkpoints.length });
}));

// ---------- watching ----------

const roundPoints = n => Math.round(n * 100) / 100;

// سعر المشاهدة = عدد ساعات الفيديو (ساعة = 1 نقطة، ساعتين = 2 ...)
async function getVideoCost(video) {
  return videoCostFor(video, await getEconomy());
}

router.get('/:id', wrap(async (req, res) => {
  const f = await loadVideo(req, res);
  if (!f) return;

  let session = await WatchSession.findOne({
    user: req.user._id,
    video: f.video._id
  });
  if (session?.startedAt) session = await ensurePlan(f.video, session);

  viewOf.eco = await getEconomy();
  res.json(viewOf(f.video, session, f.isOwner, req.user._id));
}));

// بدء جلسة المشاهدة دون خصم النقاط
router.post('/:id/start', wrap(async (req, res) => {
  const approved = await hasGuardianApproval(req.user._id);

  if (!approved) {
    return fail(res, 403, 'GUARDIAN_APPROVAL_REQUIRED');
  }

  const f = await loadVideo(req, res);
  if (!f) return;

  const { video, isOwner } = f;

  let session = await WatchSession.findOne({
    user: req.user._id,
    video: video._id
  });

  if (!session) {
    try {
      session = await WatchSession.create({
        user: req.user._id,
        video: video._id
      });
    } catch (e) {
      if (e.code !== 11000) throw e;

      session = await WatchSession.findOne({
        user: req.user._id,
        video: video._id
      });
    }
  }

  const cost = await getVideoCost(video);

  if (!isOwner && !session.charged) {
    const user = await User.findById(req.user._id);

    if (!user || user.points < cost) {
      return fail(res, 402, 'INSUFFICIENT_CREDITS');
    }
  }

  if (!session.startedAt) {
    session.startedAt = new Date();
    await session.save();
  }
  session = await ensurePlan(video, session);

  viewOf.eco = await getEconomy();

  res.json(viewOf(
    video,
    session,
    isOwner,
    req.user._id
  ));
}));

// تسجيل تقدم المشاهدة
router.post('/:id/heartbeat', wrap(async (req, res) => {
  const f = await loadVideo(req, res);
  if (!f) return;

  const session = await WatchSession.findOne({
    user: req.user._id,
    video: f.video._id
  });

  if (
    !session ||
    (!session.startedAt && !f.isOwner)
  ) {
    return fail(res, 403, 'FORBIDDEN');
  }

  const now = Date.now();

  const dt = Math.max(
    0,
    Math.min(
      (now - (session.lastBeat || now)) / 1000,
      30
    )
  );

  let pos = Number(req.body.position);

  if (!Number.isFinite(pos) || pos < 0) {
    return fail(res, 400, 'INVALID_INPUT');
  }

  const retry = session.answers.find(
    a => a.retryRequired
  );

  // إعادة مشاهدة الجزء السابق لمدة 30 ثانية
  if (retry) {
    const allowed = retry.rewatchMaxPosition +
      dt * 2 + 3;

    pos = Math.min(
      pos,
      allowed,
      retry.rewatchTo
    );

    retry.rewatchMaxPosition = Math.max(
      retry.rewatchMaxPosition,
      pos
    );

    if (
      retry.rewatchMaxPosition >=
      retry.rewatchTo - 1
    ) {
      retry.retryRequired = false;
      retry.tries = 0;
      retry.startedAt = null;
      retry.expiresAt = null;
      retry.rewatchFrom = null;
      retry.rewatchTo = null;
    }
  } else {
    const maxAllowed =
      session.maxPosition + dt * 2 + 3;

    pos = Math.min(
      pos,
      maxAllowed,
      f.video.durationSec
    );

    const gate = gateOf(f.video, session);

    if (gate) {
      pos = Math.min(pos, gate.at + 1);
    }

    session.maxPosition = Math.max(
      session.maxPosition,
      pos
    );
  }

  session.lastBeat = new Date(now);

  await session.save();

  res.json({
    maxPosition: session.maxPosition,
    retryRequired: !!retry?.retryRequired,
    rewatchProgress: retry
      ? Math.min(
          100,
          (retry.rewatchMaxPosition -
            retry.rewatchFrom) /
            (retry.rewatchTo -
              retry.rewatchFrom) * 100
        )
      : null
  });
}));

// فتح السؤال وبدء مؤقت 60 ثانية
router.post(
  '/:id/checkpoints/:cid/open',
  wrap(async (req, res) => {
    const f = await loadVideo(req, res);
    if (!f) return;

    const session = await WatchSession.findOne({
      user: req.user._id,
      video: f.video._id
    });

    const cp = f.video.checkpoints.id(req.params.cid);
    const entry = planEntry(session, req.params.cid);

    if (!session || !cp || !entry) {
      return fail(res, 404, 'NOT_FOUND');
    }

    if (
      !session.startedAt ||
      session.maxPosition < entry.at - 8
    ) {
      return fail(res, 403, 'NOT_REACHED');
    }

    let a = session.answers.find(
      x => same(x.cp, cp._id)
    );

    if (!a) {
      session.answers.push({
        cp: cp._id,
        tries: 0
      });

      a = session.answers[
        session.answers.length - 1
      ];
    }

    if (a.correct) {
      return res.json({
        alreadyCorrect: true
      });
    }

    if (a.failed) {
      return fail(res, 409, 'CHECKPOINT_FAILED');
    }

    if (a.retryRequired) {
      return fail(res, 409, 'REWATCH_REQUIRED');
    }

    const now = new Date();

    if (!a.startedAt) {
      a.startedAt = now;
      a.expiresAt = new Date(
        now.getTime() + 60000
      );
    }

    if (now >= a.expiresAt) {
      return finishCheckpoint(
        session,
        a,
        entry.at,
        res
      );
    }

    await session.save();

    res.json({
      expiresAt: a.expiresAt,
      remainingMs: a.expiresAt - now,
      attemptsUsed: a.tries,
      attemptsRemaining: 2 - a.tries
    });
  })
);

// معالجة الإجابة
router.post(
  '/:id/checkpoints/:cid/answer',
  wrap(async (req, res) => {
    const f = await loadVideo(req, res);
    if (!f) return;

    const session = await WatchSession.findOne({
      user: req.user._id,
      video: f.video._id
    });

    const cp = f.video.checkpoints.id(req.params.cid);
    const entry = planEntry(session, req.params.cid);

    if (!session || !cp || !entry) {
      return fail(res, 404, 'NOT_FOUND');
    }

    const a = session.answers.find(
      x => same(x.cp, cp._id)
    );

    if (!a || !a.startedAt || !a.expiresAt) {
      return fail(res, 409, 'QUIZ_NOT_STARTED');
    }

    if (a.correct) {
      return res.json({
        correct: true,
        explanation: cp.explanation
      });
    }

    if (a.failed || a.retryRequired) {
      return fail(res, 409, 'CHECKPOINT_LOCKED');
    }

    const now = new Date();

    const timedOut = req.body.timedOut === true;

    if (timedOut && now < a.expiresAt) {
      return fail(res, 400, 'INVALID_TIMEOUT');
    }

    if (now >= a.expiresAt) {
      return finishCheckpoint(session, a, entry.at, res);
    }

    if (timedOut) {
      return finishCheckpoint(session, a, entry.at, res);
    }

    const choice = req.body.choice;

    if (
      !Number.isInteger(choice) ||
      choice < 0 ||
      choice > 3
    ) {
      return fail(res, 400, 'INVALID_INPUT');
    }

    a.tries += 1;

    const original = (entry.perm?.length === 4 ? entry.perm : [0, 1, 2, 3])[choice];

    if (original === cp.correctIndex) {
      a.correct = true;
      a.finishedAt = now;

      await session.save();

      return res.json({
        correct: true,
        final: true,
        explanation: cp.explanation,
        attemptsUsed: a.tries
      });
    }

    const remainingMs = Math.max(
      0,
      a.expiresAt - now
    );

    if (
      a.tries < 2 &&
      remainingMs > 0
    ) {
      await session.save();

      return res.json({
        correct: false,
        final: false,
        canRetry: true,
        attemptsUsed: a.tries,
        attemptsRemaining: 2 - a.tries,
        remainingMs
      });
    }

    return finishCheckpoint(session, a, entry.at, res);
  })
);

async function finishCheckpoint(session, a, at, res) {
  const now = new Date();

  a.finishedAt = now;

  if (a.retryCount < 1) {
    a.retryCount += 1;
    a.retryRequired = true;
    a.rewatchFrom = Math.max(0, at - 30);
    a.rewatchTo = at;
    a.rewatchMaxPosition = a.rewatchFrom;

    await session.save();

    return res.json({
      correct: false,
      final: true,
      retrySegment: true,
      rewindTo: a.rewatchFrom,
      rewatchDuration: 30
    });
  }

  a.failed = true;

  await session.save();

  return res.json({
    correct: false,
    final: true,
    permanentlyFailed: true,
    rewindTo: Math.max(0, at - 30),
  });
}

// إكمال الفيديو والتسوية المالية بعد التحقق
router.post('/:id/complete', wrap(async (req, res) => {
  const f = await loadVideo(req, res);
  if (!f) return;

  const { video, isOwner } = f;

  const session = await WatchSession.findOne({
    user: req.user._id,
    video: video._id
  });

  if (!session || !session.startedAt) {
    return fail(res, 403, 'FORBIDDEN');
  }

  const plan = planOf(session);

  const allDone = plan.length > 0 && plan.every(p =>
    session.answers.some(
      a => same(a.cp, p.cp) && a.correct
    )
  );

  const total = plan.length;

  const correct = session.answers.filter(
    a => a.correct && plan.some(p => same(p.cp, a.cp))
  ).length;

  const score = total
    ? correct / total
    : 0;

  if (
    !allDone ||
    session.maxPosition < video.durationSec - 2 ||
    score < 0.70 ||
    session.answers.some(a => a.retryRequired || a.failed)
  ) {
    return fail(res, 400, 'NOT_FINISHED');
  }

  if (session.completedAt) {
    return res.json({
      completed: true,
      score: session.score,
      charged: session.charged
    });
  }

  const cost = await getVideoCost(video);
  const split = splitCost(cost, await getEconomy());
  const creatorShare = split.creator;
  const treasuryShare = split.treasury;

  const dbSession = await mongoose.startSession();

  try {
    await dbSession.withTransaction(async () => {
      const claimed = await WatchSession.findOneAndUpdate(
        {
          _id: session._id,
          completedAt: null,
          charged: false
        },
        {
          $set: {
            completedAt: new Date(),
            score,
            charged: !isOwner
          }
        },
        {
          new: true,
          session: dbSession
        }
      );

      if (!claimed) {
        throw new Error('WATCH_ALREADY_SETTLED');
      }

      if (!isOwner && treasuryShare > 0) {
        await Setting.updateOne(
          { key: 'treasury', 'value.balance': { $exists: false } },
          {
            $set: {
              'value.balance': 0,
              'value.cap': TREASURY_MAX_POINTS
            }
          },
          { session: dbSession }
        );

        await Setting.updateOne(
          { key: 'treasury' },
          {
            $setOnInsert: {
              value: {
                balance: 0,
                cap: TREASURY_MAX_POINTS
              }
            }
          },
          {
            upsert: true,
            session: dbSession
          }
        );

        const treasuryUpdate = await Setting.updateOne(
          {
            key: 'treasury',
            'value.balance': {
              $lte: TREASURY_MAX_POINTS - treasuryShare
            }
          },
          {
            $inc: {
              'value.balance': treasuryShare
            },
            $set: {
              'value.cap': TREASURY_MAX_POINTS
            }
          },
          { session: dbSession }
        );

        if (treasuryUpdate.modifiedCount !== 1) {
          throw new Error('TREASURY_CAP_REACHED');
        }
      }

      if (!isOwner && cost > 0) {
        const student = await User.findOneAndUpdate(
          {
            _id: req.user._id,
            points: { $gte: cost }
          },
          {
            $inc: { points: -cost }
          },
          {
            new: true,
            session: dbSession
          }
        );

        if (!student) {
          throw new Error('INSUFFICIENT_CREDITS');
        }

        await User.updateOne(
          { _id: video.creator._id },
          { $inc: { points: creatorShare } },
          { session: dbSession }
        );

        await Transaction.create([
          {
            user: req.user._id,
            type: 'spend',
            amount: -cost,
            note: `Verified watch: ${video.title}`
          },
          {
            user: video.creator._id,
            type: 'creator_earn',
            amount: creatorShare,
            note: `Verified watch: ${video.title}`
          },
          {
            user: null,
            type: 'treasury_in',
            amount: treasuryShare,
            note: `Verified watch: ${video.title}`
          }
        ], { session: dbSession });
      }

      if (isOwner) {
        claimed.charged = true;
        await claimed.save({ session: dbSession });
      }
    });

  } catch (e) {
    if (e.message === 'INSUFFICIENT_CREDITS') {
      return fail(res, 402, 'INSUFFICIENT_CREDITS');
    }

    if (e.message === 'TREASURY_CAP_REACHED') {
      return fail(res, 409, 'TREASURY_CAP_REACHED');
    }

    if (e.message === 'WATCH_ALREADY_SETTLED') {
      return fail(res, 409, 'ALREADY_COMPLETED');
    }

    throw e;

  } finally {
    await dbSession.endSession();
  }

  if (req.user.isMinor) {
    await notifyParents(req.user, 'child_watched', {
      title: String(video.title).slice(0, 100)
    });
  }

  res.json({
    completed: true,
    score,
    cost,
    creatorShare,
    treasuryShare
  });
}));

export default router;