import Video from '../models/Video.js';
import WatchSession from '../models/WatchSession.js';
import Rating from '../models/Rating.js';

// تقييم شامل للمبدع (ظاهر لكل الأعضاء). مبني على مقاييس فعلية بس، من غير مجاملة:
// كل مكوّن بيظهر بدرجته الحقيقية، والمكوّن اللي مفيش له بيانات كفاية بيتحط null ومش بيتحسب.
// ده تقدير آلي بيساعد الأدمن والطلاب، مش حكم نهائي.

const WEIGHTS = { substance: 0.25, language: 0.15, production: 0.15, originality: 0.15, learning: 0.15, audience: 0.15 };
const avg = (a) => { const v = a.filter((n) => Number.isFinite(n)); return v.length ? v.reduce((x, y) => x + y, 0) / v.length : null; };
const r0 = (n) => (n === null || n === undefined ? null : Math.round(n));

export async function evaluateCreator(userId) {
  const videos = await Video.find({ creator: userId, status: 'accepted' })
    .select('analysis checkpoints ratingAvg ratingCount').lean();

  const analysed = videos.filter((v) => v.analysis?.status === 'done');
  // audioScore بيجي من 0 لـ 1 بينما mediaScore من 0 لـ 100: بنوحّدهم على 100
  const audio100 = (a) => (Number.isFinite(a) ? (a <= 1 ? a * 100 : a) : null);
  const production = avg(analysed.map((v) => avg([v.analysis.mediaScore, audio100(v.analysis.audioScore)])));
  const language = avg(analysed.map((v) => v.analysis.languageScore));
  const substance = avg(analysed.map((v) => v.analysis.substanceScore));
  const originality = analysed.length
    ? avg(analysed.map((v) => 100 * (1 - Math.max(0, ...(v.analysis.similar || []).map((s) => s.score || 0)))))
    : null;

  // نتيجة التعلم الفعلية: نسبة الإجابات الصحيحة على أسئلة الفيديوهات
  const ids = videos.map((v) => v._id);
  let learning = null, sessionsCount = 0;
  if (ids.length) {
    const ss = await WatchSession.find({ video: { $in: ids }, user: { $ne: userId } }).select('answers.correct answers.tries').lean();
    sessionsCount = ss.length;
    let answered = 0, correct = 0;
    for (const s of ss) for (const a of s.answers || []) if (a.tries > 0) { answered++; if (a.correct) correct++; }
    if (answered >= 10) learning = (correct / answered) * 100;
  }

  // رأي الطلاب: محسوب بس لو فيه 3 تقييمات على الأقل
  const [rg] = ids.length
    ? await Rating.aggregate([{ $match: { video: { $in: ids } } }, { $group: { _id: null, avg: { $avg: '$stars' }, n: { $sum: 1 } } }])
    : [];
  const ratingsCount = rg?.n || 0;
  const audience = ratingsCount >= 3 ? (rg.avg / 5) * 100 : null;

  const comps = { substance, language, production, originality, learning, audience };
  let wsum = 0, total = 0;
  for (const [k, v] of Object.entries(comps)) if (v !== null) { wsum += WEIGHTS[k]; total += WEIGHTS[k] * v; }
  const overall = wsum > 0 && analysed.length > 0 ? Math.round(total / wsum) : null;

  const confidence = analysed.length >= 3 && ratingsCount >= 10 ? 'high'
    : analysed.length >= 2 || ratingsCount >= 3 || sessionsCount >= 10 ? 'medium' : 'low';

  let verdict = 'insufficient_data';
  if (overall !== null && confidence !== 'low') verdict = overall >= 80 ? 'outstanding' : overall >= 65 ? 'solid' : overall >= 50 ? 'average' : 'weak';

  const entries = Object.entries(comps).filter(([, v]) => v !== null);
  return {
    overall,
    verdict,
    confidence,
    components: Object.fromEntries(Object.entries(comps).map(([k, v]) => [k, r0(v)])),
    strengths: entries.filter(([, v]) => v >= 80).map(([k]) => k),
    weaknesses: entries.filter(([, v]) => v < 55).map(([k]) => k),
    sample: { videos: videos.length, analysedVideos: analysed.length, watches: sessionsCount, ratings: ratingsCount }
  };
}