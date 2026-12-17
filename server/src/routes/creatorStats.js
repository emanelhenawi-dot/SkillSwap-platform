import { Router } from 'express';
import Video from '../models/Video.js';
import WatchSession from '../models/WatchSession.js';
import Transaction from '../models/Transaction.js';
import { protect, allow } from '../middleware/auth.js';
import { wrap } from '../utils/helpers.js';
import { getEconomy, videoCostFor, splitCost } from '../utils/economy.js';

const router = Router();
router.use(protect, allow('user'));

const r2 = (n) => Math.round(Number(n) * 100) / 100;
const pct = (a, b) => (b > 0 ? Math.round((a / b) * 100) : null);

// داشبورد المبدع (FR17): نسبة الطلاب اللي فهموا كل جزء من الفيديو + الأرباح + التقييمات
router.get('/', wrap(async (req, res) => {
  const me = req.user._id;
  const videos = await Video.find({ creator: me }).sort('-createdAt')
    .select('title status durationSec checkpoints ratingAvg ratingCount frozenPoints createdAt').lean();
  const ids = videos.map((v) => v._id);
  const sessions = ids.length
    ? await WatchSession.find({ video: { $in: ids }, user: { $ne: me } })
        .select('video completedAt score charged answers.cp answers.correct answers.tries answers.failed').lean()
    : [];
  const byVideo = new Map();
  for (const s of sessions) {
    const k = String(s.video);
    if (!byVideo.has(k)) byVideo.set(k, []);
    byVideo.get(k).push(s);
  }

  const eco = await getEconomy();
  const out = videos.map((v) => {
    const ss = byVideo.get(String(v._id)) || [];
    const done = ss.filter((s) => s.completedAt && s.charged);
    const scores = done.map((s) => s.score).filter((n) => Number.isFinite(n));
    const perWatch = splitCost(videoCostFor(v, eco), eco).creator;

    const parts = (v.checkpoints || []).map((cp, i) => {
      let answered = 0, correct = 0, firstTry = 0;
      for (const s of ss) {
        const a = (s.answers || []).find((x) => String(x.cp) === String(cp._id));
        if (!a || !(a.tries > 0)) continue;
        answered++;
        if (a.correct) { correct++; if (a.tries === 1) firstTry++; }
      }
      return {
        n: i + 1, at: cp.at, source: cp.source, question: String(cp.question).slice(0, 140),
        answered, understoodPct: pct(correct, answered), firstTryPct: pct(firstTry, answered)
      };
    });

    return {
      id: v._id, title: v.title, status: v.status, durationSec: v.durationSec,
      started: ss.length, completed: done.length, completionPct: pct(done.length, ss.length),
      avgScorePct: scores.length ? Math.round((scores.reduce((a, b) => a + b, 0) / scores.length) * 100) : null,
      ratingAvg: v.ratingAvg || 0, ratingCount: v.ratingCount || 0,
      frozenPoints: v.frozenPoints || 0,
      // تقدير: عدد المشاهدات الموثقة × نصيب المبدع الحالي من كل مشاهدة
      estimatedEarnings: r2(done.length * perWatch),
      parts
    };
  });

  const [tot] = await Transaction.aggregate([
    { $match: { user: me, type: { $in: ['creator_earn', 'live_earn', 'bounty_earn'] } } },
    { $group: { _id: null, total: { $sum: '$amount' } } }
  ]);
  const since = new Date(Date.now() - 14 * 86400_000);
  const daily = await Transaction.aggregate([
    { $match: { user: me, type: { $in: ['creator_earn', 'live_earn', 'bounty_earn'] }, createdAt: { $gte: since } } },
    { $group: { _id: { $dateToString: { format: '%Y-%m-%d', date: '$createdAt' } }, amount: { $sum: '$amount' } } },
    { $sort: { _id: 1 } }
  ]);

  res.json({
    summary: {
      videos: videos.length,
      accepted: videos.filter((v) => v.status === 'accepted').length,
      totalViews: out.reduce((a, v) => a + v.completed, 0),
      totalEarned: r2(tot?.total || 0),
      heldPoints: r2(req.user.heldPoints || 0),
      uploadSuspended: !!req.user.uploadSuspended
    },
    daily: daily.map((d) => ({ day: d._id, amount: r2(d.amount) })),
    videos: out
  });
}));

export default router;