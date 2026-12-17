import { Router } from 'express';
import mongoose from 'mongoose';
import User from '../models/User.js';
import Video from '../models/Video.js';
import { protect, allow } from '../middleware/auth.js';
import { fail, wrap } from '../utils/helpers.js';
import { getEconomy, videoCostFor } from '../utils/economy.js';
import { mediaUrl } from '../utils/mediaToken.js';
import { ensureThumbnail } from '../utils/thumbnail.js';
import { evaluateCreator } from '../utils/creatorEvaluation.js';

const router = Router();
router.use(protect, allow('user'));

// أي عضو (طالب أو مبدع) صفحته متاحة لباقي الأعضاء؛ اللي عنده فيديوهات بيظهر الأول
router.get('/', wrap(async (req, res) => {
  const q = String(req.query.q || '').trim().slice(0, 40).replace(/[^\p{L}\p{N} ]/gu, '');
  const filter = { role: 'user', emailVerified: true, frozen: { $ne: true }, _id: { $ne: req.user._id } };
  if (q) filter.name = new RegExp(q, 'i');
  const users = await User.find(filter).select('name').sort('name').limit(200).lean();
  const rows = await Video.aggregate([
    { $match: { status: 'accepted', creator: { $in: users.map((u) => u._id) } } },
    { $group: { _id: '$creator', videos: { $sum: 1 } } }
  ]);
  const count = new Map(rows.map((r) => [String(r._id), r.videos]));
  const creators = users
    .map((u) => ({ id: u._id, name: u.name, videos: count.get(String(u._id)) || 0 }))
    .sort((a, b) => b.videos - a.videos || String(a.name).localeCompare(String(b.name)))
    .slice(0, 100);
  res.json({ creators });
}));

// صفحة المبدع
router.get('/:id', wrap(async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.id)) return fail(res, 404, 'NOT_FOUND');
  const u = await User.findOne({ _id: req.params.id, role: 'user', frozen: { $ne: true } }).select('name');
  if (!u) return fail(res, 404, 'NOT_FOUND');
  const videos = await Video.find({ creator: u._id, status: 'accepted', provider: 'file' })
    .sort('-createdAt').limit(60).select('title description durationSec +thumbPath').lean();
  videos.filter((v) => !v.thumbPath).slice(0, 5).forEach((v) => ensureThumbnail(v._id));
  const eco = await getEconomy();
  const iAmEligible = await Video.exists({ creator: req.user._id, status: 'accepted' });
  
  res.json({
    creator: { id: u._id, name: u.name, isMe: String(u._id) === String(req.user._id) },
    liveEligible: videos.length > 0,
    iAmEligible: !!iAmEligible,
    evaluation: await evaluateCreator(u._id),
    videos: videos.map((v) => ({
      id: v._id, thumbUrl: v.thumbPath ? mediaUrl(v._id, 'thumb', req.user._id) : null, title: v.title, description: (v.description || '').slice(0, 160), durationSec: v.durationSec,
      cost: videoCostFor(v, eco)
    }))
  });
}));

export default router;