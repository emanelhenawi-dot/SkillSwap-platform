import { Router } from 'express';
import express from 'express';
import fs from 'fs';
import path from 'path';
import mongoose from 'mongoose';
import User from '../models/User.js';
import Video from '../models/Video.js';
import ParentLink from '../models/ParentLink.js';
import LiveSession from '../models/LiveSession.js';
import { protect, allow } from '../middleware/auth.js';
import { fail, wrap } from '../utils/helpers.js';
import { debit, credit } from '../utils/ledger.js';
import { LIVE_HOLD_POINTS, refundHold, finalizeHold } from '../utils/liveHold.js';
import { notify } from '../utils/family.js';
import { signMedia, verifyMedia } from '../utils/mediaToken.js';
import * as room from '../utils/liveRoom.js';
import { LIVE_DIR, queueLiveAnalysis } from '../utils/liveAnalysis.js';
import { sendRange, mimeOf } from '../utils/sendRange.js';

const router = Router();
const same = (a, b) => String(a?._id ?? a) === String(b?._id ?? b);
const FILE_RE = /^(student|creator)-[a-f0-9]{8,32}\.(webm|mp4)$/;
const OPEN_BEFORE_MIN = 10;
const GRACE_AFTER_MIN = 15;
const LIVE_DURATION_MIN = 60;

// ---------- ملفات التسجيل ----------
router.get('/media/:id/:file', async (req, res) => {
  try {
    const { id, file } = req.params;
    if (!mongoose.isValidObjectId(id) || !FILE_RE.test(file)) return res.sendStatus(404);
    let claim;
    try { claim = verifyMedia(String(req.query.t || '')); } catch { return res.sendStatus(401); }
    if (claim.v !== id || claim.k !== `rec:${file}`) return res.sendStatus(403);
    return sendRange(req, res, path.join(LIVE_DIR, id, path.basename(file)), mimeOf(file));
  } catch (e) {
    console.error('live media error:', e.message);
    if (!res.headersSent) res.sendStatus(500);
  }
});

router.use(protect, allow('user', 'parent', 'admin'));

// ---------- helpers ----------
const ageOf = (d) => {
  const b = new Date(d), n = new Date();
  let a = n.getFullYear() - b.getFullYear();
  const m = n.getMonth() - b.getMonth();
  if (m < 0 || (m === 0 && n.getDate() < b.getDate())) a--;
  return a;
};
const isMinorUser = (u) => !!u?.isMinor || (u?.birthDate ? ageOf(u.birthDate) < 18 : false);

async function guardiansOf(userId) {
  const links = await ParentLink.find({
    student: userId, status: 'active', guardianApprovedAt: { $ne: null }, studentApprovedAt: { $ne: null }
  }).select('guardian').lean();
  const u = await User.findById(userId).select('parents').lean();
  return [...new Set([...links.map((l) => String(l.guardian)), ...(u?.parents || []).map(String)])];
}

async function childrenOf(parent) {
  const links = await ParentLink.find({
    guardian: parent._id, status: 'active', guardianApprovedAt: { $ne: null }, studentApprovedAt: { $ne: null }
  }).select('student').lean();
  return [...new Set([...links.map((l) => String(l.student)), ...(parent.children || []).map(String)])];
}

async function roleIn(s, user) {
  if (user.role === 'admin') return 'admin';
  if (same(s.student, user._id)) return 'student';
  if (same(s.creator, user._id)) return 'creator';
  if (user.role === 'parent') {
    const kids = await childrenOf(user);
    if (kids.includes(String(s.student?._id ?? s.student)) || kids.includes(String(s.creator?._id ?? s.creator))) return 'guardian';
  }
  return null;
}

const windowOf = (s) => ({
  opens: new Date(s.scheduledAt.getTime() - OPEN_BEFORE_MIN * 60000),
  closes: new Date(s.scheduledAt.getTime() + (s.durationMin + GRACE_AFTER_MIN) * 60000)
});
const inWindow = (s) => { const w = windowOf(s); const n = Date.now(); return n >= w.opens && n <= w.closes; };

// الجلسات القديمة (من غير peer) بتتعامل كأن الطرف التاني وافق
const peerStatus = (s) => s.peer?.status || 'approved';
const peerRole = (s) => (s.initiatedBy === 'student' ? 'creator' : 'student');

function recompute(s) {
  if (['cancelled', 'live', 'ended'].includes(s.status)) return;
  if (s.admin.status === 'declined') { s.status = 'declined'; s.declinedBy = 'admin'; return; }
  if (peerStatus(s) === 'declined') { s.status = 'declined'; s.declinedBy = 'participant'; return; }
  if (s.guardianApprovals.some((g) => g.status === 'declined')) { s.status = 'declined'; s.declinedBy = 'guardian'; return; }
  s.declinedBy = undefined;
  s.status = s.admin.status === 'approved' && peerStatus(s) === 'approved' && s.guardianApprovals.every((g) => g.status === 'approved') ? 'approved' : 'pending';
}

const POP = [['student', 'name isMinor'], ['creator', 'name isMinor']];
async function loadSession(req, res, { populate = false } = {}) {
  if (!mongoose.isValidObjectId(req.params.id)) { fail(res, 404, 'NOT_FOUND'); return null; }
  let q = LiveSession.findById(req.params.id);
  if (populate) for (const [p, f] of POP) q = q.populate(p, f);
  const s = await q;
  if (!s) { fail(res, 404, 'NOT_FOUND'); return null; }
  return s;
}

function view(s, viewerRole) {
  const o = s.toObject ? s.toObject() : s;
  const full = viewerRole === 'admin' || viewerRole === 'guardian';
  const a = o.analysis;
  return {
    id: o._id,
    topic: o.topic,
    scheduledAt: o.scheduledAt,
    durationMin: o.durationMin,
    status: o.status,
    declinedBy: o.declinedBy,
    initiatedBy: o.initiatedBy,
    student: o.student && { id: o.student._id ?? o.student, name: o.student.name, isMinor: !!o.student.isMinor },
    creator: o.creator && { id: o.creator._id ?? o.creator, name: o.creator.name, isMinor: !!o.creator.isMinor },
    admin: { status: o.admin?.status, note: o.admin?.note },
    peer: o.peer?.status || 'approved',
    awaitingMe: o.status === 'pending' && (o.peer?.status === 'pending') && viewerRole === peerRole(o),
    hold: { points: o.holdPoints || 0, status: o.holdStatus || 'none', by: o.holdBy },
    guardians: (o.guardianApprovals || []).map((g) => ({ forUser: g.forUser, status: g.status })),
    startedAt: o.startedAt,
    endedAt: o.endedAt,
    endedBy: o.endedBy,
    recordings: (o.recordings || []).filter((r) => r.parts > 0).length,
    window: ['approved', 'live'].includes(o.status) ? windowOf(o) : undefined,
    canJoin: ['approved', 'live'].includes(o.status) && inWindow(o),
    analysis: a && {
      status: a.status, error: full ? a.error : undefined, summary: a.summary, topics: a.topics, language: a.language,
      talkShare: a.talkShare, teachingQuality: a.teachingQuality, engagement: a.engagement,
      safetyLevel: a.safetyLevel, safetyFlags: full ? a.safetyFlags : undefined,
      transcript: full ? a.transcript : undefined, notes: full ? a.notes : undefined
    }
  };
}

const iceServers = () => {
  try { const v = JSON.parse(process.env.ICE_SERVERS || ''); if (Array.isArray(v) && v.length) return v; } catch { /* default */ }
  return [{ urls: 'stun:stun.l.google.com:19302' }];
};

// ---------- قوائم ----------
router.get('/mine', allow('user'), wrap(async (req, res) => {
  const list = await LiveSession.find({ $or: [{ student: req.user._id }, { creator: req.user._id }] })
    .populate('student', 'name isMinor').populate('creator', 'name isMinor')
    .sort('-scheduledAt').limit(50);
  res.json({ sessions: list.map((s) => view(s, same(s.student, req.user._id) ? 'student' : 'creator')) });
}));

router.get('/guardian', allow('parent'), wrap(async (req, res) => {
  const kids = await childrenOf(req.user);
  const list = await LiveSession.find({ $or: [{ student: { $in: kids } }, { creator: { $in: kids } }] })
    .populate('student', 'name isMinor').populate('creator', 'name isMinor')
    .sort('-scheduledAt').limit(50);
  res.json({
    sessions: list.map((s) => ({
      ...view(s, 'guardian'),
      awaitingMe: s.status === 'pending' && s.guardianApprovals.some((g) => g.status === 'pending' && kids.includes(String(g.forUser)))
    }))
  });
}));

router.get('/admin', allow('admin'), wrap(async (req, res) => {
  const st = String(req.query.status || 'pending');
  const filter = st === 'all' ? {} : { status: st };
  // الأدمن بيشوف الطلبات الجديدة بس بعد ما الطرف التاني يوافق (الجلسات القديمة من غير peer بتظهر عادي)
  if (st === 'pending') filter.$or = [{ peer: { $exists: false } }, { 'peer.status': 'approved' }];
  const list = await LiveSession.find(filter)
    .populate('student', 'name isMinor').populate('creator', 'name isMinor')
    .sort(st === 'ended' ? '-endedAt' : 'scheduledAt').limit(100);
  res.json({ sessions: list.map((s) => view(s, 'admin')) });
}));

// ---------- طلب لايف (من الطالب للمبدع أو العكس) ----------
router.post('/requests', allow('user'), wrap(async (req, res) => {
  const b = req.body || {};
  const as = b.as === 'creator' ? 'creator' : 'student';

  let other = null;
  if (mongoose.isValidObjectId(b.withUser)) other = await User.findById(b.withUser);
  else if (b.withEmail) other = await User.findOne({ email: String(b.withEmail).trim().toLowerCase() });
  if (!other || other.role !== 'user' || !other.emailVerified || other.frozen || same(other, req.user)) return fail(res, 404, 'USER_NOT_FOUND');

  const student = as === 'student' ? req.user : other;
  const creator = as === 'student' ? other : req.user;

  if (!(await Video.exists({ creator: creator._id, status: 'accepted' }))) return fail(res, 409, 'CREATOR_NOT_ELIGIBLE');

  const when = new Date(b.scheduledAt);
  if (isNaN(when) || when.getTime() < Date.now() - 5 * 60000 || when.getTime() > Date.now() + 60 * 86400000) return fail(res, 400, 'INVALID_TIME');
  const durationMin = LIVE_DURATION_MIN;
  const topic = String(b.topic || '').trim().slice(0, 200);
  if (topic.length < 3) return fail(res, 400, 'INVALID_INPUT');

  const open = await LiveSession.countDocuments({
    $or: [{ student: req.user._id }, { creator: req.user._id }], status: { $in: ['pending', 'approved'] }
  });
  if (open >= 8) return fail(res, 429, 'TOO_MANY_REQUESTS');

  // أي طرف قاصر → لازم ولي أمر مرتبط ويوافق
  const guardianApprovals = [];
  const toNotify = [];
  for (const u of [student, creator]) {
    if (!isMinorUser(u)) continue;
    const gs = await guardiansOf(u._id);
    if (!gs.length) return fail(res, 403, same(u, req.user) ? 'NO_LINKED_PARENT' : 'OTHER_PARTY_NO_GUARDIAN');
    guardianApprovals.push({ forUser: u._id, status: 'pending' });
    toNotify.push({ minor: u, guardians: gs });
  }

  // حجز 3 نقاط من صاحب الطلب (بتترد لو الطلب اترفض أو الجلسة ما اتعقدتش)
  const held = await debit(req.user._id, LIVE_HOLD_POINTS, 'live_hold', `Live request hold: ${topic}`);
  if (!held) return fail(res, 402, 'INSUFFICIENT_CREDITS');

  let s;
  try {
    s = await LiveSession.create({
      student: student._id, creator: creator._id, initiatedBy: as,
      topic, scheduledAt: when, durationMin, guardianApprovals,
      peer: { status: 'pending' },
      holdBy: req.user._id, holdPoints: LIVE_HOLD_POINTS, holdStatus: 'held'
    });
  } catch (e) {
    await credit(req.user._id, LIVE_HOLD_POINTS, 'live_refund', 'Live request failed');
    throw e;
  }

  for (const { minor, guardians } of toNotify) {
    for (const g of guardians) {
      await notify(g, 'live_session_request', {
        childName: minor.name, withName: same(minor, student) ? creator.name : student.name, sessionId: s._id
      }).catch(() => {});
    }
  }
  res.status(201).json({ id: s._id, status: s.status, needsGuardian: guardianApprovals.length > 0, held: LIVE_HOLD_POINTS });
}));

// ---------- قرارات الأدمن وولي الأمر ----------
router.post('/:id/admin-decision', allow('admin'), wrap(async (req, res) => {
  const s = await loadSession(req, res);
  if (!s) return;
  const decision = req.body?.decision;
  if (!['approved', 'declined'].includes(decision)) return fail(res, 400, 'INVALID_INPUT');
  if (!['pending', 'approved'].includes(s.status)) return fail(res, 409, 'ALREADY_DECIDED');
  if (peerStatus(s) !== 'approved') return fail(res, 409, 'AWAITING_PEER');
  s.admin = { status: decision, by: req.user._id, at: new Date(), note: String(req.body?.note || '').trim().slice(0, 300) };
  recompute(s);
  await s.save();
  if (s.status === 'declined') await refundHold(s._id);
  res.json({ ok: true, status: s.status });
}));

// قرار الطرف التاني (اللي اتطلب منه اللايف): لو وافق الطلب بيروح للأدمن
router.post('/:id/peer-decision', allow('user'), wrap(async (req, res) => {
  const s = await loadSession(req, res);
  if (!s) return;
  const decision = req.body?.decision;
  if (!['approved', 'declined'].includes(decision)) return fail(res, 400, 'INVALID_INPUT');
  const me = same(s.student, req.user._id) ? 'student' : same(s.creator, req.user._id) ? 'creator' : null;
  if (!me || me !== peerRole(s)) return fail(res, 403, 'FORBIDDEN');
  if (s.status !== 'pending' || s.peer?.status !== 'pending') return fail(res, 409, 'ALREADY_DECIDED');
  s.peer = { status: decision, at: new Date() };
  recompute(s);
  await s.save();
  if (s.status === 'declined') await refundHold(s._id);
  res.json({ ok: true, status: s.status });
}));

router.post('/:id/guardian-decision', allow('parent'), wrap(async (req, res) => {
  const s = await loadSession(req, res);
  if (!s) return;
  const decision = req.body?.decision;
  if (!['approved', 'declined'].includes(decision)) return fail(res, 400, 'INVALID_INPUT');
  if (!['pending', 'approved'].includes(s.status)) return fail(res, 409, 'ALREADY_DECIDED');
  const kids = await childrenOf(req.user);
  let hit = 0;
  for (const g of s.guardianApprovals) {
    if (kids.includes(String(g.forUser)) && g.status !== 'declined') {
      g.status = decision; g.by = req.user._id; g.at = new Date(); hit++;
    }
  }
  if (!hit) return fail(res, 404, 'NOT_FOUND');
  recompute(s);
  await s.save();
  if (s.status === 'declined') await refundHold(s._id);
  res.json({ ok: true, status: s.status });
}));

router.post('/:id/cancel', allow('user'), wrap(async (req, res) => {
  const s = await loadSession(req, res);
  if (!s) return;
  if (!same(s.student, req.user._id) && !same(s.creator, req.user._id)) return fail(res, 403, 'FORBIDDEN');
  if (!['pending', 'approved'].includes(s.status)) return fail(res, 409, 'ALREADY_DECIDED');
  s.status = 'cancelled';
  await s.save();
  await refundHold(s._id);
  res.json({ ok: true });
}));

// ---------- تفاصيل جلسة ----------
router.get('/:id', wrap(async (req, res) => {
  const s = await loadSession(req, res, { populate: true });
  if (!s) return;
  const role = await roleIn(s, req.user);
  if (!role) return fail(res, 403, 'FORBIDDEN');
  res.json({ role, session: view(s, role) });
}));

// ---------- الغرفة (WebRTC signaling بالـ polling) ----------
router.post('/:id/room/join', wrap(async (req, res) => {
  const s = await loadSession(req, res);
  if (!s) return;
  const role = await roleIn(s, req.user);
  if (!role) return fail(res, 403, 'FORBIDDEN');
  if (!['approved', 'live'].includes(s.status)) return fail(res, 409, 'NOT_APPROVED');
  if (!inWindow(s)) return fail(res, 409, 'OUTSIDE_WINDOW');

  if ((role === 'student' || role === 'creator') && s.status === 'approved') {
    await LiveSession.updateOne({ _id: s._id, status: 'approved' }, { $set: { status: 'live', startedAt: new Date() } });
  }
  room.touch(s._id, { id: req.user._id, role, name: req.user.name });
  res.json({ role, me: { id: req.user._id, name: req.user.name }, iceServers: iceServers(), peers: room.peersOf(s._id, req.user._id) });
}));

router.get('/:id/room/poll', wrap(async (req, res) => {
  const s = await LiveSession.findById(req.params.id).select('student creator status');
  if (!s) return fail(res, 404, 'NOT_FOUND');
  const role = await roleIn(s, req.user);
  if (!role) return fail(res, 403, 'FORBIDDEN');
  const closed = ['ended', 'cancelled', 'declined'].includes(s.status) || room.isClosed(s._id);
  if (!closed) room.touch(s._id, { id: req.user._id, role, name: req.user.name });
  res.json({
    closed,
    status: s.status,
    peers: room.peersOf(s._id, req.user._id),
    messages: room.drain(s._id, req.user._id, Number(req.query.after) || 0)
  });
}));

router.post('/:id/room/signal', wrap(async (req, res) => {
  const s = await LiveSession.findById(req.params.id).select('student creator status');
  if (!s) return fail(res, 404, 'NOT_FOUND');
  const role = await roleIn(s, req.user);
  if (!role) return fail(res, 403, 'FORBIDDEN');
  if (s.status !== 'live' && s.status !== 'approved') return fail(res, 409, 'NOT_LIVE');
  const { to, kind, payload } = req.body || {};
  if (!['offer', 'answer', 'ice'].includes(kind) || !mongoose.isValidObjectId(to)) return fail(res, 400, 'INVALID_INPUT');
  if (JSON.stringify(payload ?? null).length > 100_000) return fail(res, 413, 'PAYLOAD_TOO_LARGE');
  const target = room.peersOf(s._id).find((p) => p.id === String(to));
  const isObs = (r) => r === 'admin' || r === 'guardian';
  if (!target || (isObs(role) && isObs(target.role))) return fail(res, 409, 'PEER_GONE');
  room.post(s._id, req.user._id, to, kind, payload);
  res.json({ ok: true });
}));

router.post('/:id/room/leave', wrap(async (req, res) => {
  room.leave(req.params.id, req.user._id);
  res.json({ ok: true });
}));

// ---------- التسجيل: كل مشارك بيسجل بثّه ويرفعه قطع كل كام ثانية ----------
const locks = new Map();
function serial(key, fn) {
  const prev = locks.get(key) || Promise.resolve();
  const run = prev.catch(() => {}).then(fn);
  const tail = run.catch(() => {});
  locks.set(key, tail);
  tail.then(() => { if (locks.get(key) === tail) locks.delete(key); });
  return run;
}

router.put('/:id/recording', express.raw({ type: () => true, limit: '40mb' }), wrap(async (req, res) => {
  const s = await LiveSession.findById(req.params.id).select('student creator status endedAt');
  if (!s) return fail(res, 404, 'NOT_FOUND');
  const role = await roleIn(s, req.user);
  if (role !== 'student' && role !== 'creator') return fail(res, 403, 'FORBIDDEN');
  const graceEnd = s.status === 'ended' && s.endedAt && Date.now() - s.endedAt.getTime() < 120_000;
  if (s.status !== 'live' && !graceEnd) return fail(res, 409, 'NOT_LIVE');

  const rec = String(req.query.rec || '');
  const seq = Number(req.query.seq);
  const ext = req.query.ext === 'mp4' ? 'mp4' : 'webm';
  const buf = req.body;
  if (!/^[a-f0-9]{8,32}$/.test(rec) || !Number.isInteger(seq) || seq < 0 || !Buffer.isBuffer(buf) || !buf.length) return fail(res, 400, 'INVALID_INPUT');

  const file = `${role}-${rec}.${ext}`;
  const dir = path.join(LIVE_DIR, String(s._id));
  try {
    const out = await serial(`${s._id}:${req.user._id}:${rec}`, async () => {
      const fresh = await LiveSession.findById(s._id).select('recordings');
      let r = fresh.recordings.find((x) => x.rec === rec && same(x.user, req.user._id));
      if (!r) {
        await LiveSession.updateOne(
          { _id: s._id, recordings: { $not: { $elemMatch: { rec, user: req.user._id } } } },
          { $push: { recordings: { rec, user: req.user._id, role, file } } }
        );
        r = { parts: 0 };
      }
      if (seq < r.parts) return { dup: true, next: r.parts };
      if (seq > r.parts) { const e = new Error('OUT_OF_ORDER'); e.expected = r.parts; throw e; }
      await fs.promises.mkdir(dir, { recursive: true });
      await fs.promises.appendFile(path.join(dir, file), buf);
      await LiveSession.updateOne(
        { _id: s._id, recordings: { $elemMatch: { rec, user: req.user._id } } },
        { $inc: { 'recordings.$.parts': 1, 'recordings.$.size': buf.length } }
      );
      return { next: seq + 1 };
    });
    res.json({ ok: true, ...out });
  } catch (e) {
    if (e.message === 'OUT_OF_ORDER') return res.status(409).json({ code: 'OUT_OF_ORDER', expected: e.expected });
    throw e;
  }
}));

export async function endSession(id, by) {
  const s = await LiveSession.findOneAndUpdate(
    { _id: id, status: 'live' },
    { $set: { status: 'ended', endedAt: new Date(), endedBy: by } },
    { new: true }
  );
  if (!s) return null;
  room.close(id);
  await finalizeHold(s).catch((e) => console.error('live hold settle:', e.message));
  queueLiveAnalysis(id);
  setTimeout(() => room.dropRoom(id), 5 * 60_000).unref();
  return s;
}

router.post('/:id/end', wrap(async (req, res) => {
  const s = await loadSession(req, res);
  if (!s) return;
  const role = await roleIn(s, req.user);
  if (!['student', 'creator', 'admin'].includes(role)) return fail(res, 403, 'FORBIDDEN');
  if (s.status === 'approved') return fail(res, 409, 'NOT_LIVE');
  await endSession(s._id, role);
  res.json({ ok: true });
}));

// ---------- التسجيلات والتحليل (أدمن + ولي أمر القاصر) ----------
router.get('/:id/recordings', wrap(async (req, res) => {
  const s = await loadSession(req, res, { populate: true });
  if (!s) return;
  const role = await roleIn(s, req.user);
  if (role !== 'admin' && role !== 'guardian') return fail(res, 403, 'FORBIDDEN');
  const base = (process.env.API_PUBLIC_URL || '').replace(/\/+$/, '');
  res.json({
    recordings: s.recordings.filter((r) => r.parts > 0).map((r) => ({
      role: r.role, startedAt: r.startedAt, size: r.size,
      url: `${base}/api/live/media/${s._id}/${r.file}?t=${signMedia(s._id, `rec:${r.file}`, req.user._id)}`
    })),
    analysis: view(s, role).analysis
  });
}));

router.post('/:id/analyze', allow('admin'), wrap(async (req, res) => {
  const s = await loadSession(req, res);
  if (!s) return;
  if (s.status !== 'ended') return fail(res, 409, 'NOT_ENDED');
  if (s.analysis?.status === 'running') return fail(res, 409, 'ALREADY_RUNNING');
  queueLiveAnalysis(s._id, 500);
  res.status(202).json({ started: true });
}));

// ---------- منظّف دوري: ينهي الجلسات اللي نسيها أصحابها ----------
export function startLiveSweeper() {
  const run = async () => {
    try {
      const now = Date.now();
      const live = await LiveSession.find({ status: 'live' }).select('scheduledAt durationMin startedAt');
      for (const s of live) {
        const deadline = s.scheduledAt.getTime() + (s.durationMin + GRACE_AFTER_MIN) * 60000;
        const idle = room.activeCount(s._id) === 0 && now - room.lastActivity(s._id) > 3 * 60000 &&
          now - (s.startedAt?.getTime() || 0) > 3 * 60000;
        if (now > deadline || idle) await endSession(s._id, 'system');
      }
      const staleFilter = { status: { $in: ['pending', 'approved'] }, scheduledAt: { $lt: new Date(now - 3 * 3600_000) } };
      const stale = await LiveSession.find(staleFilter).select('_id');
      if (stale.length) {
        await LiveSession.updateMany({ ...staleFilter, _id: { $in: stale.map((x) => x._id) } }, { $set: { status: 'cancelled' } });
        for (const x of stale) await refundHold(x._id).catch((e) => console.error('live refund:', e.message));
      }
    } catch (e) { console.error('live sweeper:', e.message); }
  };
  setInterval(run, 60_000).unref();
}

export default router;