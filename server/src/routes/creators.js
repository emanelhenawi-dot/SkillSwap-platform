import { Router } from 'express';
import mongoose from 'mongoose';
import User from '../models/User.js';
import Video from '../models/Video.js';
import { protect, allow } from '../middleware/auth.js';
import { fail, wrap } from '../utils/helpers.js';

const router = Router();
router.use(protect, allow('user'));

// قايمة المبدعين (اللي عندهم فيديوهات منشورة)
router.get('/', wrap(async (_req, res) => {
  const rows = await Video.aggregate([
    { $match: { status: 'accepted' } },
    { $group: { _id: '$creator', videos: { $sum: 1 }, last: { $max: '$createdAt' } } },
    { $sort: { videos: -1, last: -1 } },
    { $limit: 60 }
  ]);
  const users = await User.find({ _id: { $in: rows.map((r) => r._id) }, frozen: { $ne: true } }).select('name').lean();
  const name = new Map(users.map((u) => [String(u._id), u.name]));
  res.json({
    creators: rows.filter((r) => name.has(String(r._id))).map((r) => ({ id: r._id, name: name.get(String(r._id)), videos: r.videos }))
  });
}));

// صفحة المبدع
router.get('/:id', wrap(async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.id)) return fail(res, 404, 'NOT_FOUND');
  const u = await User.findOne({ _id: req.params.id, role: 'user', frozen: { $ne: true } }).select('name');
  if (!u) return fail(res, 404, 'NOT_FOUND');
  const videos = await Video.find({ creator: u._id, status: 'accepted', provider: 'file' })
    .sort('-createdAt').limit(60).select('title description durationSec').lean();
  res.json({
    creator: { id: u._id, name: u.name, isMe: String(u._id) === String(req.user._id) },
    liveEligible: videos.length > 0,
    videos: videos.map((v) => ({
      id: v._id, title: v.title, description: (v.description || '').slice(0, 160), durationSec: v.durationSec,
      cost: Math.round(((v.durationSec || 0) / 3600) * 100) / 100
    }))
  });
}));

export default router;