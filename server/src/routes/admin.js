import { Router } from 'express';
import User from '../models/User.js';
import Video from '../models/Video.js';
import Rating from '../models/Rating.js';
import Transaction from '../models/Transaction.js';
import Setting, { DEFAULT_ECONOMY } from '../models/Setting.js';
import { protect, allow } from '../middleware/auth.js';
import { fail, wrap } from '../utils/helpers.js';
import mongoose from 'mongoose';
import PaymentOrder from '../models/PaymentOrder.js';
import { runAnalysis } from '../utils/videoAnalysis.js';
import { credit } from '../utils/ledger.js';
import { mediaUrl } from '../utils/mediaToken.js';
import { runInBackground } from '../utils/videoAnalysis.js';
const router = Router();
router.use(protect, allow('admin'));

router.get('/overview', wrap(async (_req, res) => {
  const [users, parents, minors, pendingVideos, flaggedRatings, treasury] = await Promise.all([
    User.countDocuments({ role: 'user' }),
    User.countDocuments({ role: 'parent' }),
    User.countDocuments({ isMinor: true }),
    Video.countDocuments({ status: 'pending' }),
    Rating.countDocuments({ flagged: true }),
    Transaction.aggregate([{ $match: { user: null, type: 'treasury_in' } }, { $group: { _id: null, total: { $sum: '$amount' } } }]),
  ]);
  res.json({ users, parents, minors, pendingVideos, flaggedRatings, treasury: treasury[0]?.total || 0 });
}));
router.get('/videos/:id/media', wrap(async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.id)) return fail(res, 404, 'NOT_FOUND');
  const v = await Video.findById(req.params.id).select('+filePath +slidesPath slidesName');
  if (!v) return fail(res, 404, 'NOT_FOUND');
  res.json({
    video: v.filePath ? mediaUrl(v._id, 'video', req.user._id) : null,
    slides: v.slidesPath ? mediaUrl(v._id, 'slides', req.user._id) : null,
    slidesName: v.slidesName || null,
  });
}));
// ---- Review queue ----
router.get('/videos', wrap(async (req, res) => {
  const status = ['pending', 'under_review', 'accepted', 'rejected'].includes(req.query.status) ? req.query.status : 'pending';
  const videos = await Video.find({ status }).populate('creator', 'name email').sort('-createdAt').limit(100);
  res.json({ videos });
}));

router.patch('/videos/:id', wrap(async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.id)) return fail(res, 404, 'NOT_FOUND');
  if (!['accepted', 'rejected', 'under_review'].includes(req.body.status)) return fail(res, 400, 'INVALID_INPUT');
  const video = await Video.findById(req.params.id);
  if (!video) return fail(res, 404, 'NOT_FOUND');
  if (req.body.status === 'accepted' && video.checkpoints.length < 2) return fail(res, 400, 'NO_QUIZ');
    if (req.body.status === 'accepted' && (video.provider !== 'file' || !video.ownership?.confirmed)) return fail(res, 400, 'NOT_ELIGIBLE');
  video.status = req.body.status;
  if (typeof req.body.note === 'string') video.reviewNote = req.body.note.trim().slice(0, 500);
  await video.save();
  res.json({ ok: true });
}));

router.post('/videos/:id/reanalyze', wrap(async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.id)) return fail(res, 404, 'NOT_FOUND');
  const v = await Video.findById(req.params.id).select('status analysis');
  if (!v) return fail(res, 404, 'NOT_FOUND');
  if (v.status === 'accepted') return fail(res, 409, 'ALREADY_DECIDED');
  if (v.analysis?.status === 'running') return fail(res, 409, 'ALREADY_RUNNING');
  runInBackground(v._id);
  res.status(202).json({ started: true });
}));
router.post('/videos/:id/analyze', wrap(async (req, res) => {
    if (!mongoose.isValidObjectId(req.params.id)) return fail(res, 404, 'NOT_FOUND');
      const analysis = await runAnalysis(req.params.id);
        if (!analysis) return fail(res, 404, 'NOT_FOUND');
          res.json({ analysis });
          }));

// ---- Flagged ratings ----
router.get('/ratings/flagged', wrap(async (_req, res) => {
  const ratings = await Rating.find({ flagged: true }).populate('student', 'name email').populate('video', 'title').sort('-createdAt');
  res.json({ ratings });
}));

router.post('/ratings/:id/resolve', wrap(async (req, res) => {
  const { action, penalize } = req.body; // action: delete | dismiss
  const rating = await Rating.findById(req.params.id);
  if (!rating) return fail(res, 404, 'NOT_FOUND');
  if (action === 'delete') {
    if (penalize) {
      const s = await User.findById(rating.student);
      if (s) {
        s.points = Math.max(0, s.points - 0.5); // عقوبة 0.5 نقطة (REQ-15)
        await s.save();
        await Transaction.create({ user: s._id, type: 'penalty', amount: -0.5, note: 'Malicious rating' });
      }
    }
    await rating.deleteOne();
  } else {
    rating.flagged = false;
    await rating.save();
  }
  res.json({ ok: true });
}));

// ---- Users / fraud (تجميد محفظة/حساب) ----
router.get('/users', wrap(async (req, res) => {
  const q = String(req.query.q || '').trim();
  const filter = q ? { $or: [{ name: new RegExp(q, 'i') }, { email: new RegExp(q, 'i') }] } : {};
  const users = await User.find({ ...filter, role: { $ne: 'admin' } }).select('name email role isMinor points frozen').limit(50);
  res.json({ users });
}));

router.patch('/users/:id/freeze', wrap(async (req, res) => {
  const u = await User.findOne({ _id: req.params.id, role: { $ne: 'admin' } });
  if (!u) return fail(res, 404, 'NOT_FOUND');
  u.frozen = !u.frozen;
  await u.save();
  res.json({ frozen: u.frozen });
}));

// ---- Economy + Simulator ----
const getEconomy = async () => (await Setting.findOne({ key: 'economy' }))?.value ?? DEFAULT_ECONOMY;

router.get('/economy', wrap(async (_req, res) => res.json(await getEconomy())));

router.put('/economy', wrap(async (req, res) => {
  const { videoCost, creatorShare, treasuryShare } = Object.fromEntries(
    Object.entries(req.body).map(([k, v]) => [k, Number(v)])
  );
  if ([videoCost, creatorShare, treasuryShare].some((n) => !(n >= 0)) || Math.abs(creatorShare + treasuryShare - videoCost) > 1e-9) {
    return fail(res, 400, 'INVALID_INPUT');
  }
  const value = { videoCost, creatorShare, treasuryShare };
  await Setting.findOneAndUpdate({ key: 'economy' }, { value }, { upsert: true });
  res.json(value);
}));

router.post('/simulate', wrap(async (req, res) => {
  const views = Math.max(0, Number(req.body.views) || 0);
  const cost = Number(req.body.videoCost) || 0;
  const cs = Number(req.body.creatorShare) || 0;
  const ts = Number(req.body.treasuryShare) || 0;
  res.json({
    pointsSpent: views * cost,
    creatorsEarn: views * cs,
    treasuryEarn: views * ts,
    treasuryMarginPct: cost ? +((ts / cost) * 100).toFixed(1) : 0,
  });
}));

// ---- Online payment audit ----
router.get('/payments', wrap(async (req, res) => {
  const status = ['paid', 'failed', 'pending', 'expired', 'cancelled'].includes(req.query.status) ? req.query.status : 'pending';
  const orders = await PaymentOrder.find({ status }).populate('user', 'name email').sort('-createdAt').limit(100).lean();
  res.json({ orders });
}));

export default router;