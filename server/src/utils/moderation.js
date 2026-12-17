import Rating from '../models/Rating.js';
import Video from '../models/Video.js';
import User from '../models/User.js';
import Transaction from '../models/Transaction.js';
import Notification from '../models/Notification.js';
import { getEconomy, videoCostFor, splitCost } from './economy.js';
import Setting from '../models/Setting.js';
import { credit } from './ledger.js';
const r2 = (n) => Math.round(Number(n) * 100) / 100;

export const NEGATIVE_MAX_STARS = 2;   // 1 أو 2 نجوم = تقييم سلبي
export const NEGATIVE_STREAK = 3;      // 3 تقييمات سلبية متتالية → Under Review
export const SUSPENSION_AFTER_CONFIRMED = 2; // تأكيد الأدمن لحالتين → إيقاف الرفع (FR27)

export async function notifyAdmins(type, data = {}) {
  const admins = await User.find({ role: 'admin' }).select('_id').lean();
  await Promise.all(admins.map((a) => Notification.create({ user: a._id, type, data })));
}

// قواعد كشف السلوك المشبوه (FR16): بتعمل علامة بس، والقرار النهائي دايمًا للأدمن
export async function detectSuspicious(rating, video) {
  const reasons = [];
  const negative = rating.stars <= NEGATIVE_MAX_STARS;

  if (negative) {
    const dayAgo = new Date(Date.now() - 24 * 3600_000);
    const recent = await Rating.find({
      student: rating.student, stars: { $lte: NEGATIVE_MAX_STARS },
      createdAt: { $gte: dayAgo }, _id: { $ne: rating._id }
    }).populate('video', 'creator').lean();
    const sameCreator = recent.filter((r) => String(r.video?.creator) === String(video.creator)).length;
    if (sameCreator >= 2) reasons.push('3+ negative ratings to the same creator within 24h');

    const total = await Rating.countDocuments({ student: rating.student });
    if (total >= 5) {
      const neg = await Rating.countDocuments({ student: rating.student, stars: { $lte: NEGATIVE_MAX_STARS } });
      if (neg / total >= 0.9) reasons.push('Student rates almost everything negatively');
    }
  }

  const crit = [rating.clarity, rating.accuracy, rating.usefulness].filter((n) => Number.isFinite(n));
  if (crit.length === 3) {
    const avg = crit.reduce((a, b) => a + b, 0) / 3;
    if (rating.stars <= 2 && avg >= 4) reasons.push('Low stars contradict high criteria answers');
    if (rating.stars >= 4 && avg <= 2) reasons.push('High stars contradict low criteria answers');
  }
  return reasons;
}

export async function refreshVideoRating(videoId) {
  const [g] = await Rating.aggregate([
    { $match: { video: videoId } },
    { $group: { _id: null, avg: { $avg: '$stars' }, n: { $sum: 1 } } }
  ]);
  await Video.updateOne({ _id: videoId }, { $set: { ratingAvg: g ? r2(g.avg) : 0, ratingCount: g ? g.n : 0 } });
}

// 3 تقييمات سلبية متتالية → الفيديو Under Review + تجميد جزء من رصيد المبدع + تنبيه الأدمن (FR14)
export async function checkNegativeStreak(videoId) {
  const last = await Rating.find({ video: videoId }).sort('-createdAt').limit(NEGATIVE_STREAK).lean();
  if (last.length < NEGATIVE_STREAK || !last.every((r) => r.stars <= NEGATIVE_MAX_STARS)) return null;

  // claim ذرّي عشان الفريز ما يتكررش
  const video = await Video.findOneAndUpdate(
    { _id: videoId, status: 'accepted' },
    { $set: { status: 'under_review', underReviewAt: new Date(), underReviewReason: `${NEGATIVE_STREAK} consecutive negative ratings` } },
    { new: true }
  );
  if (!video) return null;

  const eco = await getEconomy();
  const perWatch = splitCost(videoCostFor(video, eco), eco).creator;
  const want = r2(perWatch * NEGATIVE_STREAK);
  const creator = await User.findById(video.creator).select('points');
  const amt = r2(Math.min(creator?.points || 0, want));
  let frozen = 0;
  if (amt > 0) {
    const u = await User.findOneAndUpdate(
      { _id: video.creator, points: { $gte: amt } },
      { $inc: { points: -amt, heldPoints: amt } },
      { new: true }
    );
    if (u) {
      frozen = amt;
      await Transaction.create({ user: video.creator, type: 'freeze', amount: -amt, note: `Frozen (under review): ${video.title}` });
      await Video.updateOne({ _id: video._id }, { $set: { frozenPoints: amt } });
    }
  }

  await Notification.create({ user: video.creator, type: 'video_under_review', data: { title: String(video.title).slice(0, 100), frozen } });
  await notifyAdmins('video_under_review', { videoId: video._id, title: String(video.title).slice(0, 100), frozen });
  return { video, frozen };
}
// رد رسوم الرفع للمبدع لو الفيديو اترفض قبل النشر (مرة واحدة بس)
export async function refundUploadFee(video) {
  const fee = r2(video.uploadFee || 0);
  if (!(fee > 0) || video.uploadFeeRefunded) return 0;
  const claimed = await Video.findOneAndUpdate({ _id: video._id, uploadFeeRefunded: { $ne: true } }, { $set: { uploadFeeRefunded: true } });
  if (!claimed) return 0;
  const u = await credit(video.creator, fee, 'upload_fee_refund', `Upload fee refunded: ${video.title}`);
  if (!u) {
    await Video.updateOne({ _id: video._id }, { $set: { uploadFeeRefunded: false } });
    return 0;
  }
  await Setting.updateOne({ key: 'treasury' }, { $inc: { 'value.balance': -fee } });
  await Transaction.create({ user: null, type: 'treasury_out', amount: -fee, note: `Upload fee refunded: ${video.title}` });
  return fee;
}
// قرار الأدمن بعد مراجعة الحالة (FR15)
export async function restoreVideo(video, note) {
  const amt = r2(video.frozenPoints || 0);
  if (amt > 0) {
    const u = await User.findOneAndUpdate({ _id: video.creator, heldPoints: { $gte: amt } }, { $inc: { heldPoints: -amt, points: amt } });
    if (u) await Transaction.create({ user: video.creator, type: 'unfreeze', amount: amt, note: `Balance restored: ${video.title}` });
  }
  video.status = 'accepted';
  video.frozenPoints = 0;
  video.underReviewReason = undefined;
  if (note) video.reviewNote = String(note).slice(0, 500);
  await video.save();
  await Notification.create({ user: video.creator, type: 'video_restored', data: { title: String(video.title).slice(0, 100), restored: amt } });
  return amt;
}

export async function confirmNegative(video, note) {
  const amt = r2(video.frozenPoints || 0);
  if (amt > 0) {
    const u = await User.findOneAndUpdate({ _id: video.creator, heldPoints: { $gte: amt } }, { $inc: { heldPoints: -amt } });
    if (u) await Transaction.create({ user: null, type: 'treasury_in', amount: amt, note: `Forfeited frozen balance: ${video.title}` });
  }
  video.status = 'rejected';
  video.frozenPoints = 0;
  if (note) video.reviewNote = String(note).slice(0, 500);
  await video.save();

  const c = await User.findByIdAndUpdate(video.creator, { $inc: { confirmedNegatives: 1 } }, { new: true });
  let suspended = false;
  if (c && c.confirmedNegatives >= SUSPENSION_AFTER_CONFIRMED && !c.uploadSuspended) {
    await User.updateOne({ _id: c._id }, { $set: { uploadSuspended: true } });
    suspended = true;
  }
  await Notification.create({ user: video.creator, type: 'video_rejected_after_review', data: { title: String(video.title).slice(0, 100), uploadSuspended: suspended } });
  return { forfeited: amt, suspended };
}