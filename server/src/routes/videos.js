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
import { UPLOAD_DIR } from '../utils/uploads.js';
import {
  upload,
    removeFiles,
      sniffOk,
        MAX_SLIDES_BYTES,MAX_VIDEO_DURATION
        } from '../utils/uploads.js';
import { TREASURY_MAX_POINTS } from '../config/wallet.js';
        import { mediaUrl } from '../utils/mediaToken.js';

const router = Router();
router.use(protect, allow('user'));

const same = (a, b) => String(a) === String(b);


// ---------- helpers ----------


const pubCp = (c) => ({ id: c._id, at: c.at, from: c.from, question: c.question, options: c.options });

// أقرب سؤال لسه ما اتجاوبش صح = "البوابة" اللي ممنوع يعدّيها
const gateOf = (video, session) => {
  const done = new Set((session?.answers || []).filter((a) => a.correct).map((a) => String(a.cp)));
  return [...video.checkpoints].sort((a, b) => a.at - b.at).find((c) => !done.has(String(c._id))) || null;
};

import ParentLink from '../models/ParentLink.js';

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

      cost: Math.round(
        ((video.durationSec || 0) / 3600) * 100
      ) / 100,

      ...(unlocked
        ? {
            provider: 'file',
            url: mediaUrl(video._id, 'video', uid)
          }
        : {})
    },

    checkpoints: unlocked
      ? [...video.checkpoints]
          .sort((a, b) => a.at - b.at)
          .map(pubCp)
      : [],

    session: session
      ? {
          charged: session.charged,
          started: !!session.startedAt,
          maxPosition: session.maxPosition,
          completed: !!session.completedAt,

          answered: session.answers
            .filter(a => a.correct)
            .map(a => String(a.cp)),retry: (() => {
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
            return res.json({ videos: vs.map((v) => ({ id: v._id, title: v.title, status: v.status, aiNotes: v.aiNotes, reviewNote: v.reviewNote, analysis: v.analysis, durationSec: v.durationSec, questions: v.checkpoints.length
             }))})};
  
  const vs = await Video.find({ status: 'accepted',provider: 'file' }).populate('creator', 'name').sort('-createdAt').limit(60).select('title description durationSec creator').lean();
  const eco = await getEconomy();
  res.json({ cost: eco.videoCost, videos: vs.map((v) => ({ id: v._id, title: v.title, description: (v.description || '').slice(0, 160), durationSec: v.durationSec, creatorName: v.creator?.name })) });
}));
const chunkUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 10 * 1024 * 1024 }
}).single('chunk');

// استقبال أجزاء الفيديو (Chunked Upload) لتجاوز قيد 413 في Codespaces
router.post('/chunk', (req, res, next) => chunkUpload(req, res, (err) => {
  if (err) return fail(res, 400, 'INVALID_FILE');
  next();
}), wrap(async (req, res) => {
  const { uploadId, index, total, ext } = req.body || {};
  const cleanExt = String(ext || '').toLowerCase();
  if (!['.mp4', '.webm'].includes(cleanExt) || !req.file) return fail(res, 400, 'INVALID_FILE');

  const safeId = /^[a-f0-9]{32}$/.test(uploadId) ? uploadId : crypto.randomBytes(16).toString('hex');
  const filename = `${safeId}${cleanExt}`;
  const targetPath = path.join(UPLOAD_DIR, filename);

  if (Number(index) === 0) {
    await fs.promises.writeFile(targetPath, req.file.buffer);
  } else {
    await fs.promises.appendFile(targetPath, req.file.buffer);
  }

  res.json({ uploadId: safeId, filename, done: Number(index) + 1 >= Number(total) });
}))
router.post('/', (req, res, next) => upload(req, res, (err) => {
  if (err) return fail(res, 400, err.code === 'LIMIT_FILE_SIZE' ? 'FILE_TOO_LARGE' : 'INVALID_FILE');
  next();
}), wrap(async (req, res) => {
  const sf = req.files?.slides?.[0];
  const { title, description, language, ownership, durationSec: hint, uploadedVideoFilename, videoSize } = req.body || {};

  // بناء بيانات ملف الفيديو المتجمّع من الـ chunks
  let vf = req.files?.video?.[0];
  if (!vf && uploadedVideoFilename) {
    const safeName = path.basename(String(uploadedVideoFilename));
    const fullPath = path.join(UPLOAD_DIR, safeName);
    if (fs.existsSync(fullPath)) {
      vf = { filename: safeName, path: fullPath, size: Number(videoSize) || fs.statSync(fullPath).size };
    }
  }

  const reject = (code) => { removeFiles([vf, sf]); return fail(res, 400, code); };

  if (!vf) return reject('INVALID_FILE');
  if (!sf) return reject('SLIDES_REQUIRED');
  if (ownership !== 'true') return reject('OWNERSHIP_REQUIRED');
  if (!sniffOk(vf) || !sniffOk(sf) || sf.size > MAX_SLIDES_BYTES) return reject('INVALID_FILE');
  if (String(title || '').trim().length < 3) return reject('INVALID_INPUT');

  let durationSec = Math.round(Number(hint));
  if (!Number.isFinite(durationSec) || durationSec < 0) durationSec = 0;
  if (durationSec > 0 && durationSec < 3600) {
    return reject('DURATION_OUT_OF_RANGE');
  }

  try {
    const video = await Video.create({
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
    runInBackground(video._id);
    res.status(201).json({ id: video._id });
  } catch (e) { removeFiles([vf, sf]); throw e; }
}));


// إعادة التحليل (المبدع، قبل القبول)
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
  if (v.status === 'accepted') return fail(res, 409, 'ALREADY_DECIDED'); // بعد القبول ما نغيّرش الأسئلة
  if (v.analysis?.status === 'running') return fail(res, 409, 'ALREADY_RUNNING');
  res.json({ questions: (await processVideo(v._id)) ?? 0 });
}));
// ---------- watching ----------

const roundPoints = n => Math.round(n * 100) / 100;

function getVideoCost(video) {
  return roundPoints(video.durationSec / 3600);
}

router.get('/:id', wrap(async (req, res) => {
  const f = await loadVideo(req, res);
  if (!f) return;

  const session = await WatchSession.findOne({
    user: req.user._id,
    video: f.video._id
  });

  viewOf.eco = await getEconomy();

res.json({
  videos: vs.map(v => ({
    id: v._id,
    title: v.title,
    description: (v.description || '').slice(0, 160),
    durationSec: v.durationSec,
    cost: getVideoCost(v),
    creatorName: v.creator?.name
  }))
});
}));

// بدء جلسة المشاهدة دون خصم النقاط
router.post('/:id/start', wrap(async (req, res) => {
  const approved = await hasGuardianApproval(
      req.user._id
      );

      if (!approved) {
        return fail(
            res,
                403,
                    'GUARDIAN_APPROVAL_REQUIRED'
                      );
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

  const cost = getVideoCost(video);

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

    if (!session || !cp) {
      return fail(res, 404, 'NOT_FOUND');
    }

    if (
      !session.startedAt ||
      session.maxPosition < cp.at - 8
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
    cp,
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

    if (!session || !cp) {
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
      return finishCheckpoint(session, a, cp, res);
    }

    if (timedOut) {
      return finishCheckpoint(session, a, cp, res);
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

    if (choice === cp.correctIndex) {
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

    return finishCheckpoint(session, a, cp, res);
  })
);

async function finishCheckpoint(session, a, cp, res) {
  const now = new Date();

  a.finishedAt = now;

  if (a.retryCount < 1) {
    a.retryCount += 1;
    a.retryRequired = true;
    a.rewatchFrom = Math.max(0, cp.at - 30);
    a.rewatchTo = cp.at;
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
    rewindTo: cp.at - 30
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

  const allDone = video.checkpoints.every(cp =>
    session.answers.some(
      a => same(a.cp, cp._id) && a.correct
    )
  );

  const total = video.checkpoints.length;

  const correct = session.answers.filter(
    a => a.correct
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

  const cost = getVideoCost(video);
  const creatorShare = roundPoints(cost / 2);
  const treasuryShare = roundPoints(cost - creatorShare);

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
      if (e.message === 'TREASURY_CAP_REACHED') {
  return fail(res, 409, 'TREASURY_CAP_REACHED');
}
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