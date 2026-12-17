import { Router } from 'express';
import mongoose from 'mongoose';
import Rating from '../models/Rating.js';
import Video from '../models/Video.js';
import WatchSession from '../models/WatchSession.js';
import { protect, allow } from '../middleware/auth.js';
import { fail, wrap } from '../utils/helpers.js';
import { detectSuspicious, checkNegativeStreak, refreshVideoRating, notifyAdmins } from '../utils/moderation.js';

const router = Router();
router.use(protect, allow('user'));

const star = (v) => { const n = Number(v); return Number.isInteger(n) && n >= 1 && n <= 5 ? n : null; };
const same = (a, b) => String(a?._id ?? a) === String(b?._id ?? b);

async function loadRatable(req, res) {
  if (!mongoose.isValidObjectId(req.params.id)) { fail(res, 404, 'NOT_FOUND'); return null; }
  const video = await Video.findById(req.params.id).select('creator status title');
  const owner = video && same(video.creator, req.user._id);
  if (!video || (video.status !== 'accepted' && !owner)) { fail(res, 404, 'NOT_FOUND'); return null; }
  return { video, owner };
}

// ملخص التقييمات (ظاهر لكل الأعضاء) + هل أقدر أقيّم
router.get('/videos/:id', wrap(async (req, res) => {
  const f = await loadRatable(req, res);
  if (!f) return;
  const rows = await Rating.find({ video: f.video._id }).sort('-createdAt').lean();
  const n = rows.length;
  const avg = (k) => (n ? Math.round((rows.reduce((a, r) => a + (r[k] || 0), 0) / n) * 100) / 100 : 0);
  const distribution = [1, 2, 3, 4, 5].map((s) => rows.filter((r) => r.stars === s).length);
  const mine = rows.find((r) => same(r.student, req.user._id)) || null;
  const watched = !f.owner && !!(await WatchSession.exists({ user: req.user._id, video: f.video._id, completedAt: { $exists: true }, charged: true }));
  res.json({
    count: n, avg: avg('stars'), distribution,
    criteria: { clarity: avg('clarity'), accuracy: avg('accuracy'), usefulness: avg('usefulness') },
    mine: mine && { stars: mine.stars, clarity: mine.clarity, accuracy: mine.accuracy, usefulness: mine.usefulness, comment: mine.comment },
    canRate: watched && !mine,
    comments: rows.filter((r) => r.comment && !r.flagged).slice(0, 5).map((r) => ({ stars: r.stars, comment: r.comment, at: r.createdAt }))
  });
}));

// إرسال تقييم بعد مشاهدة موثّقة (FR13)
router.post('/videos/:id', wrap(async (req, res) => {
  const f = await loadRatable(req, res);
  if (!f) return;
  if (f.owner) return fail(res, 403, 'FORBIDDEN');
  if (f.video.status !== 'accepted') return fail(res, 404, 'NOT_FOUND');

  const watched = await WatchSession.exists({ user: req.user._id, video: f.video._id, completedAt: { $exists: true }, charged: true });
  if (!watched) return fail(res, 403, 'WATCH_REQUIRED');

  const b = req.body || {};
  const [stars, clarity, accuracy, usefulness] = [star(b.stars), star(b.clarity), star(b.accuracy), star(b.usefulness)];
  if (!stars || !clarity || !accuracy || !usefulness) return fail(res, 400, 'INVALID_INPUT');
  const comment = String(b.comment || '').trim().slice(0, 300);

  let rating;
  try {
    rating = await Rating.create({ video: f.video._id, student: req.user._id, stars, clarity, accuracy, usefulness, comment });
  } catch (e) {
    if (e.code === 11000) return fail(res, 409, 'ALREADY_RATED');
    throw e;
  }

  const reasons = await detectSuspicious(rating, f.video);
  if (reasons.length) {
    rating.flagged = true;
    rating.flagReason = reasons.join(' | ');
    await rating.save();
    await notifyAdmins('rating_flagged', { ratingId: rating._id, videoId: f.video._id, reason: rating.flagReason });
  }

  await refreshVideoRating(f.video._id);
  await checkNegativeStreak(f.video._id);
  res.status(201).json({ ok: true });
}));

export default router;