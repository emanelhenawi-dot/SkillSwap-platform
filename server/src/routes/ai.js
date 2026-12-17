import { Router } from 'express';
import mongoose from 'mongoose';
import rateLimit from 'express-rate-limit';
import Video from '../models/Video.js';
import WatchSession from '../models/WatchSession.js';
import { protect, allow } from '../middleware/auth.js';
import { fail, wrap } from '../utils/helpers.js';
import { aiChat, AiError } from '../utils/ai.js';
import { sampleTranscript, pickRelevant, searchTerms, escapeRegex } from '../utils/textSelect.js';
import { aiInterpretSearch } from '../utils/ai.js';
import { aiLearningFeature } from '../utils/ai.js';
import { scanPrivacy } from '../utils/privacyScanner.js';
import { getEconomy, videoCostFor } from '../utils/economy.js';
import Rating from '../models/Rating.js';
const router = Router();
router.use(protect, allow('user'));

const limiter = rateLimit({
  windowMs: 60 * 1000, max: 15, standardHeaders: true, legacyHeaders: false,
  keyGenerator: (req) => String(req.user._id), message: { code: 'TOO_MANY_REQUESTS' },
});

router.post('/chat', limiter, wrap(async (req, res) => {
  const message = String(req.body.message || '').trim().slice(0, 1000);
  if (!message) return fail(res, 400, 'INVALID_INPUT');

  let context = '';
  let sid = `${req.user._id}:general`;
  const { videoId } = req.body;
  if (videoId) {
    if (!mongoose.isValidObjectId(videoId)) return fail(res, 404, 'NOT_FOUND');
    const video = await Video.findById(videoId).select('+transcript title description creator status');
    if (!video) return fail(res, 404, 'NOT_FOUND');
    const owner = String(video.creator) === String(req.user._id);
    const paid = await WatchSession.exists({ user: req.user._id, video: video._id, charged: true });
    if (!owner && !paid) return fail(res, 403, 'FORBIDDEN');
    context = `
VIDEO TITLE:
${video.title}

VIDEO DESCRIPTION:
${video.description || ''}

AI SUMMARY:
${video.analysis?.summary || ''}

MAIN SUBJECT:
${video.analysis?.subject || ''}

LEARNING LEVEL:
${video.analysis?.level || ''}

TRANSCRIPT:
${pickRelevant(video.transcript || '', message, 4500)}\n`.slice(0, 7900);

    sid = `${req.user._id}:${videoId}`;
  }
  try {
    const { reply } = await aiChat({ message, session_id: sid, context, is_minor: !!req.user.isMinor });
    res.json({ reply });
  } catch (e) {
    console.error('AI chat error:', e.message);
    fail(res, 502, 'AI_UNAVAILABLE');
  }
}));

// ================= AI SEARCH =================

router.post('/search', limiter, wrap(async (req, res) => {

  const query = String(req.body.query || '').trim();

  if (query.length < 2 || query.length > 500) {
    return fail(res, 400, 'INVALID_INPUT');
  }

  const uiLanguage = req.body.language === 'ar' ? 'ar' : 'en';

  // 1) الـ AI بيفهم الجملة الطبيعية (الموضوع، اللغة، المستوى، الكلمات المفتاحية)
  let result;
  let usedFallback = false;
  try {
    result = await aiInterpretSearch({ query, language: uiLanguage });
  } catch (error) {
    console.error('AI Search Error:', error.message);
    usedFallback = true;
    result = { topic: query, language: uiLanguage, level: '', keywords: [] };
  }

  const level = ['beginner', 'intermediate', 'advanced'].includes(result.level) ? result.level : null;
  const preferredLang = ['ar', 'en'].includes(result.language) ? result.language : uiLanguage;
  const terms = searchTerms(query, result);
  const regex = new RegExp(terms.map(escapeRegex).join('|'), 'i');

  // 2) بنجيب المرشحين من غير فلتر لغة صارم (اللغة والمستوى بيأثروا في الترتيب بس)
  const candidates = await Video.find({
    status: 'accepted',
    provider: 'file',
    $or: [
      { title: regex },
      { description: regex },
      { 'analysis.subject': regex },
      { 'analysis.summary': regex },
      { 'analysis.keyTopics': regex }
    ]
  })
    .populate('creator', 'name')
    .sort('-createdAt')
    .limit(150)
    .select('title description durationSec creator language ratingAvg ratingCount analysis')
    .lean();

  // 3) ترتيب بالصلة: العنوان أهم من الموضوع أهم من الوصف + مطابقة اللغة والمستوى + تقييم الطلاب
  const has = (text, term) => String(text || '').toLowerCase().includes(term);
  const scored = candidates.map((v) => {
    let score = 0;
    for (const term of terms) {
      if (has(v.title, term)) score += 3;
      if (has(v.analysis?.subject, term) || (v.analysis?.keyTopics || []).some((k) => has(k, term))) score += 2;
      if (has(v.description, term) || has(v.analysis?.summary, term)) score += 1;
    }
    if (v.language === preferredLang) score += 2;
    if (level && v.analysis?.level === level) score += 1.5;
    score += (v.ratingAvg || 0) * 0.2;
    return { v, score };
  }).sort((a, b) => b.score - a.score).slice(0, 30);

  const eco = await getEconomy();
  res.json({
    interpretation: { topic: result.topic, language: preferredLang, level: level || '', keywords: result.keywords || [], usedFallback },
    videos: scored.map(({ v: video }) => ({
      id: video._id,
      title: video.title,
      description: video.description,
      durationSec: video.durationSec,
      language: video.language,
      creatorName: video.creator?.name,
      subject: video.analysis?.subject || '',
      summary: video.analysis?.summary || '',
      level: video.analysis?.level || '',
      ratingAvg: video.ratingAvg || 0,
      ratingCount: video.ratingCount || 0,
      cost: videoCostFor(video, eco)
    }))
  });

}));

// ================= LEARNING AI TOOLS =================

const allowedFeatures = [
  'video_summary',
  'flashcards',
  'learning_path',
  'knowledge_gap',
  'adaptive_quiz',
  'instructor_copilot',
  'content_review',
  'skill_match',
  'recommendations',
  'moderation'
];

router.post('/tools', limiter, wrap(async (req, res) => {

  const feature = String(req.body.feature || '');

  const language = req.body.language === 'en'
    ? 'en'
    : 'ar';

  if (!allowedFeatures.includes(feature)) {
    return fail(res, 400, 'UNSUPPORTED_FEATURE');
  }

  const payload = req.body.payload || {};

  if (feature === 'moderation') {
    const privacy = scanPrivacy(
      payload.text || payload.transcript || ''
    );

    if (!privacy.passed) {
      return res.status(200).json({
        success: true,
        feature: 'moderation',
        result: {
          risk_level: 'review_required',
          privacy_findings: privacy.findings,
          human_review_required: true,
          message: 'PERSONAL_DATA_DETECTED'
        }
      });
    }
  }

  if (
    typeof payload !== 'object' ||
    Array.isArray(payload)
  ) {
    return fail(res, 400, 'INVALID_PAYLOAD');
  }

  if (payload.videoId) {
    if (!mongoose.isValidObjectId(payload.videoId)) {
      return fail(res, 404, 'NOT_FOUND');
    }

    const video = await Video.findById(payload.videoId)
      .select('+transcript title description creator status');

    if (!video || video.status !== 'accepted') {
      return fail(res, 404, 'NOT_FOUND');
    }

    const isOwner =
      String(video.creator) === String(req.user._id);

    const hasPaidSession = await WatchSession.exists({
      user: req.user._id,
      video: video._id,
      charged: true
    });

    if (!isOwner && !hasPaidSession) {
      return fail(res, 403, 'FORBIDDEN');
    }
    // الملخص وبطاقات المذاكرة بتتفتح بعد إكمال المشاهدة الموثّقة وتقييم الفيديو
        if (!isOwner && ['video_summary', 'flashcards'].includes(feature)) {
              const finished = await WatchSession.exists({
                      user: req.user._id, video: video._id, charged: true, completedAt: { $exists: true }
                            });
                                  if (!finished) return fail(res, 403, 'WATCH_REQUIRED');
                                        const rated = await Rating.exists({ video: video._id, student: req.user._id });
                                              if (!rated) return fail(res, 403, 'RATING_REQUIRED');
                                                  }
    if (!video.transcript) {
      return fail(res, 422, 'TRANSCRIPT_NOT_AVAILABLE');
    }

    payload.title = video.title;
    payload.description = video.description;
    payload.transcript = sampleTranscript(video.transcript, 24000);
  }

  // لا نرسل بيانات الحساب أو البريد أو رقم الهاتف إلى نموذج AI.
  delete payload.email;
  delete payload.phone;
  delete payload.password;
  delete payload.nationalId;

  try {
    const result = await aiLearningFeature({
      feature,
      language,
      payload
    });

    res.json(result);

  } catch (error) {
    console.error(
      'Learning feature failed:',
      error.message)
          // أخطاء التحقق من خدمة الـ AI (422) بتتحوّل لكود واضح بدل "الـ AI غير متاح"
              if (error instanceof AiError && error.status === 422) {
                    const known = ['UNSUPPORTED_FEATURE', 'INVALID_PAYLOAD', 'PAYLOAD_TOO_LARGE'];
                          return fail(res, 422, known.find((k) => String(error.message).includes(k)) || 'INVALID_PAYLOAD');
                              }
                            ;

    return fail(res, 502, 'AI_UNAVAILABLE');
  }

}));

// ================= SMART SKILL MATCHING =================

router.get('/skill-matches', limiter, wrap(async (req, res) => {

  const me = req.user.learningProfile || {};

  const wanted = (me.skillsWanted || [])
    .map(x => String(x).trim().toLowerCase())
    .filter(Boolean);

  if (!wanted.length) {
    return res.json({
      matches: [],
      message: 'ADD_SKILLS_WANTED'
    });
  }

  const candidates = await mongoose.model('User').find({
    _id: { $ne: req.user._id },
    role: 'user',
    frozen: false,
    emailVerified: true,
    'learningProfile.skillsOffered': {
      $in: wanted
    }
  })
    .select(
      'name learningProfile.skillsOffered learningProfile.skillsWanted'
    )
    .limit(50)
    .lean();

  const matches = candidates.map(candidate => {

    const offered =
      candidate.learningProfile?.skillsOffered || [];

    const shared = offered.filter(skill =>
      wanted.includes(String(skill).toLowerCase())
    );

    const score = Math.min(
      100,
      Math.round(
        shared.length / Math.max(wanted.length, 1) * 100
      )
    );

    return {
      id: candidate._id,
      name: candidate.name,
      matchingSkills: shared,
      score
    };

  }).sort((a, b) => b.score - a.score);

  res.json({
    matches: matches.slice(0, 10)
  });

}));

router.get('/recommendations', limiter, wrap(async (req, res) => {

  const profile = req.user.learningProfile || {};

  const interests = profile.interests || [];
  const goals = profile.goals || [];

  const terms = [...interests, ...goals]
    .map(x => String(x).trim())
    .filter(x => x.length >= 2)
    .slice(0, 10);

  if (!terms.length) {
    return res.json({
      recommendations: [],
      message: 'ADD_LEARNING_INTERESTS'
    });
  }

  const regex = new RegExp(
    terms.map(x =>
      x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    ).join('|'),
    'i'
  );

  const videos = await Video.find({
    status: 'accepted',
    provider: 'file',
    $or: [
      { title: regex },
      { description: regex },
      { 'analysis.subject': regex },
      { 'analysis.summary': regex }
    ]
  })
    .populate('creator', 'name')
        .limit(40)
    .select('title description durationSec creator analysis')
    .lean();

  // بنستبعد الفيديوهات اللي الطالب خلّصها، وبنقدّم اللي مستواها قريب من مستواه (FR19)
  const done = new Set((await WatchSession.find({ user: req.user._id, completedAt: { $exists: true } }).select('video').lean()).map((s) => String(s.video)));
  const level = profile.currentLevel;
  const ranked = videos
    .filter((v) => !done.has(String(v._id)))
    .sort((a, b) => Number(b.analysis?.level === level) - Number(a.analysis?.level === level))
    .slice(0, 20);
  const eco = await getEconomy();

  res.json({
    recommendations: ranked.map(video => ({
      id: video._id,
      title: video.title,
      description: video.description,
      durationSec: video.durationSec,
      cost: videoCostFor(video, eco),
      subject: video.analysis?.subject || '',
      creatorName: video.creator?.name,
      reason: 'MATCHES_LEARNING_INTEREST'
    }))
  });

}));

export default router;