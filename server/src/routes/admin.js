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
import { credit } from '../utils/ledger.js';
import { mediaUrl } from '../utils/mediaToken.js';
import { processVideo, runInBackground, ensureQuestions } from '../utils/videoAnalysis.js';
import WatchSession from '../models/WatchSession.js';
import { restoreVideo, confirmNegative, refreshVideoRating, refundUploadFee } from '../utils/moderation.js';
const router = Router();
router.use(protect, allow('admin'));

const FIRST_VIDEO_REWARD = 1;
const DEFAULT_REWARD_BUDGET = 100;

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
    // لو الأدمن بيقبل فيديو ما فيهوش سؤالين، بنولّد الأسئلة بالـ AI الأول
  if (req.body.status === 'accepted') {
    const pre = await Video.findById(req.params.id).select('checkpoints');
    if (!pre) return fail(res, 404, 'NOT_FOUND');
    if (pre.checkpoints.length < 2) {
      const r = await ensureQuestions(pre._id);
      if (r.count < 2) return res.status(400).json({ code: 'NO_QUIZ', detail: r.error || null });
    }
  }
  const video = await Video.findById(req.params.id);
  if (!video) return fail(res, 404, 'NOT_FOUND');

  if (req.body.status === 'accepted' && (video.provider !== 'file' || !video.ownership?.confirmed)) return fail(res, 400, 'NOT_ELIGIBLE');
  const wasAccepted = video.status === 'accepted';
  const prevStatus = video.status;
  video.status = req.body.status;
  if (typeof req.body.note === 'string') video.reviewNote = req.body.note.trim().slice(0, 500);
  await video.save();
  // مكافأة قبول الفيديو: نقطة للمبدع عن كل فيديو بيتقبل (مرة واحدة لكل فيديو)، من ميزانية الحوافز
  let reward = 0;
  if (video.status === 'accepted' && !wasAccepted) {
    await Setting.updateOne({ key: 'rewardBudget' }, { $setOnInsert: { value: { remaining: DEFAULT_REWARD_BUDGET } } }, { upsert: true });
    const claimed = await Video.findOneAndUpdate({ _id: video._id, acceptRewardGranted: { $ne: true } }, { $set: { acceptRewardGranted: true } });
    if (claimed) {
      const budget = await Setting.findOneAndUpdate(
        { key: 'rewardBudget', 'value.remaining': { $gte: FIRST_VIDEO_REWARD } },
        { $inc: { 'value.remaining': -FIRST_VIDEO_REWARD } }
      );
      if (budget) {
        await credit(video.creator, FIRST_VIDEO_REWARD, 'first_video_reward', `Video accepted: ${video.title}`);
        reward = FIRST_VIDEO_REWARD;
      } else {
        await Video.updateOne({ _id: video._id }, { $set: { acceptRewardGranted: false } }); // الميزانية خلصت
      }
    }
}}));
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
  await processVideo(req.params.id);
  const v = await Video.findById(req.params.id).select('analysis');
  if (!v) return fail(res, 404, 'NOT_FOUND');
  res.json({ analysis: v.analysis });
}));

// ---- Under Review: فيديوهات متجمّد رصيدها بسبب تقييمات سلبية متتالية (FR14/FR15) ----
router.get('/moderation/under-review', wrap(async (_req, res) => {
  const videos = await Video.find({ status: 'under_review' }).populate('creator', 'name email heldPoints uploadSuspended confirmedNegatives').sort('-underReviewAt').limit(50).lean();
  const out = [];
  for (const v of videos) {
    const ratings = await Rating.find({ video: v._id }).sort('-createdAt').limit(5).populate('student', 'name email').lean();
    // بيانات المشاهدة والإجابات للمقيّمين عشان الأدمن يراجعها قبل القرار
    const evidence = [];
    for (const r of ratings) {
      const ws = await WatchSession.findOne({ user: r.student?._id, video: v._id }).select('score startedAt completedAt answers').lean();
      evidence.push({
        ratingId: r._id, student: r.student, stars: r.stars, clarity: r.clarity, accuracy: r.accuracy, usefulness: r.usefulness,
        comment: r.comment, flagged: r.flagged, flagReason: r.flagReason, at: r.createdAt,
        watch: ws && {
          score: ws.score, startedAt: ws.startedAt, completedAt: ws.completedAt,
          answered: ws.answers?.length || 0, correct: (ws.answers || []).filter((a) => a.correct).length
        }
      });
    }
    out.push({
      id: v._id, title: v.title, reason: v.underReviewReason, since: v.underReviewAt, frozenPoints: v.frozenPoints,
      ratingAvg: v.ratingAvg, ratingCount: v.ratingCount, creator: v.creator, evidence
    });
  }
  res.json({ videos: out });
}));

router.post('/moderation/:id/decision', wrap(async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.id)) return fail(res, 404, 'NOT_FOUND');
  const action = req.body?.action;
  if (!['restore', 'confirm'].includes(action)) return fail(res, 400, 'INVALID_INPUT');
  const video = await Video.findById(req.params.id);
  if (!video || video.status !== 'under_review') return fail(res, 404, 'NOT_FOUND');
  const note = String(req.body?.note || '').trim();
  if (action === 'restore') {
    const restored = await restoreVideo(video, note);
    return res.json({ ok: true, restored });
  }
  const r = await confirmNegative(video, note);
  res.json({ ok: true, ...r });
}));

// ---- Flagged ratings ----
router.get('/ratings/flagged', wrap(async (_req, res) => {
  const ratings = await Rating.find({ flagged: true }).populate('student', 'name email').populate('video', 'title').sort('-createdAt');
  res.json({ ratings });
}));

router.post('/ratings/:id/resolve', wrap(async (req, res) => {
  const { action, penalize } = req.body;
  const rating = await Rating.findById(req.params.id);
  if (!rating) return fail(res, 404, 'NOT_FOUND');
  if (action === 'delete') {
    if (penalize) {
      const s = await User.findById(rating.student);
      if (s) {
        s.points = Math.max(0, s.points - 0.5);
        await s.save();
        await Transaction.create({ user: s._id, type: 'penalty', amount: -0.5, note: 'Malicious rating' });
      }
    }
        await refreshVideoRating(rating.video);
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
    const { videoCost, creatorShare, treasuryShare, uploadFee = DEFAULT_ECONOMY.uploadFee } = Object.fromEntries(
    Object.entries(req.body).map(([k, v]) => [k, Number(v)])
  );
  if ([videoCost, creatorShare, treasuryShare, uploadFee].some((n) => !(n >= 0)) || Math.abs(creatorShare + treasuryShare - videoCost) > 1e-9) {
    return fail(res, 400, 'INVALID_INPUT');
  }
  const value = { videoCost, creatorShare, treasuryShare, uploadFee };
  await Setting.findOneAndUpdate({ key: 'economy' }, { value }, { upsert: true });
  res.json(value);
}));

// ميزانية حوافز أول فيديو (FR11)
router.get('/reward-budget', wrap(async (_req, res) => {
  const s = await Setting.findOne({ key: 'rewardBudget' });
  res.json({ remaining: s?.value?.remaining ?? DEFAULT_REWARD_BUDGET });
}));

router.put('/reward-budget', wrap(async (req, res) => {
  const remaining = Number(req.body?.remaining);
  if (!(remaining >= 0 && remaining <= 100000)) return fail(res, 400, 'INVALID_INPUT');
  await Setting.findOneAndUpdate({ key: 'rewardBudget' }, { value: { remaining } }, { upsert: true });
  res.json({ remaining });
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