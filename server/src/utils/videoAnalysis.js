import Video from '../models/Video.js';
import { aiAnalyzeVideo, aiGenerateQuiz } from './ai.js';
import path from 'path';
import { UPLOAD_DIR } from './uploads.js';
const clamp = (n, lo, hi) => Math.min(hi, Math.max(lo, n));
const rand = (a, b) => a + Math.random() * (b - a);
export const MIN_SEC = 30;
export const MAX_SEC = Infinity; // مفيش حد أقصى لطول الفيديو

export function splitTranscript(text, n) {
  const sentences = text.replace(/\s+/g, ' ').match(/[^.!?؟۔]+[.!?؟۔]?/g) || [text];
  const target = sentences.join(' ').length / n;
  const chunks = [];
  let cur = '';
  for (const s of sentences) {
    cur += s.trim() + ' ';
    if (cur.length >= target && chunks.length < n - 1) { chunks.push(cur.trim()); cur = ''; }
  }
  if (cur.trim()) chunks.push(cur.trim());
  return chunks;
}

// بنك أسئلة بالـ AI: سؤالين لكل جزء. وقت الظهور الفعلي بيتحدد لكل طالب لوحده (utils/quizPlan.js)
export async function buildCheckpoints(video) {
  const D = video.durationSec;
  if (!(D >= MIN_SEC)) throw new Error('Video duration is unknown');
    // جزء لكل ~5 دقايق (ساعة = 12 جزء)، من غير حد أقصى: الفيديو الأطول بياخد أجزاء أكتر
  const n = Math.min(Math.max(3, Math.round(D / 300)), Math.floor(video.transcript.length / 150));
  if (n < 2) throw new Error('Transcript too short for quiz generation');
  const chunks = splitTranscript(video.transcript, n).filter((c) => c.length >= 40);
  const N = chunks.length;
  if (N < 2) throw new Error('Transcript too short for quiz generation');
  // خدمة الـ AI بتقبل 12 جزء في الطلب الواحد، فبنبعت على دفعات
  const questions = [];
  const BATCH = 12;
  for (let i = 0; i < N; i += BATCH) {
    const part = chunks.slice(i, i + BATCH).map((text, k) => ({ index: i + k, text: text.slice(0, 6000) }));
    const r = await aiGenerateQuiz({ title: video.title, language: video.language, per_chunk: 2, chunks: part });
    questions.push(...(r.questions || []));
  }
  const lo = Math.min(20, D * 0.4);
  const len = D / N;
  return (questions || [])
    .filter((q) => Number.isInteger(q.chunk) && q.chunk >= 0 && q.chunk < N && Array.isArray(q.options) && q.options.length === 4 && q.correct_index >= 0 && q.correct_index < 4)
    .map((q) => {
      const start = len * q.chunk;
      return {
        source: 'ai', chunk: q.chunk,
        from: Math.round(start), to: Math.round(start + len),
        at: Math.round(clamp(start + len * 0.75, lo, D - 15)),
        question: q.question, options: q.options, correctIndex: q.correct_index, explanation: q.explanation || '',
      };
    })
    .sort((a, b) => a.at - b.at);
}
// تشابه المحتوى: Jaccard على كلمات النص مقابل الفيديوهات المقبولة
const words = (t) => new Set(String(t).toLowerCase().replace(/[^\p{L}\p{N}\s]/gu, ' ').split(/\s+/).filter((w) => w.length > 3));
async function findSimilar(video) {
  const mine = words(video.transcript);
  if (mine.size < 30) return [];
  const others = await Video.find({ _id: { $ne: video._id }, status: 'accepted' }).select('+transcript title').sort('-createdAt').limit(100).lean();
  return others
    .map((o) => {
      const theirs = words(o.transcript || '');
      let hit = 0;
      for (const w of mine) if (theirs.has(w)) hit++;
      return { video: o._id, title: o.title, score: +(hit / (mine.size + theirs.size - hit || 1)).toFixed(2) };
    })
    .filter((x) => x.score >= 0.5)
    .sort((a, b) => b.score - a.score)
    .slice(0, 3);
}

const errText = (e) => String(e?.message || e || 'unknown error').replace(/\s+/g, ' ').slice(0, 220);

// التحليل كله + توليد الأسئلة: دالة واحدة بتحفظ مرة بعد كل مرحلة
export async function processVideo(videoId, { throwTransient = false } = {}) {
  let video = await Video.findById(videoId).select('+transcript +filePath');
  if (!video) return;
  video.analysis = { status: 'running', at: new Date() };
  video.aiNotes = 'Analysis running…';
  await video.save();

  try {
    const r = await aiAnalyzeVideo({
      title: video.title, language: video.language,
      file_path: video.filePath ? path.join(UPLOAD_DIR, path.basename(video.filePath)) : undefined,
      transcript: video.transcript || undefined,
      duration_hint: video.durationSec || undefined,
    });
    if (r.duration_sec) video.durationSec = r.duration_sec;
    if (!video.transcript && r.transcript) video.transcript = r.transcript;
    video.analysis = {
      status: 'done', at: new Date(),
      durationSource: r.duration_source, transcriptSource: r.transcript_source,
      audioOk: r.audio_ok ?? undefined, audioScore: r.audio_score ?? undefined, audioIssues: r.audio_issues || [],
      detectedLanguage: r.detected_language || undefined,
      subject: r.subject, level: r.level, summary: r.summary, keyTopics: r.key_topics || [],
      media: r.media || undefined, mediaScore: r.media_score ?? undefined, mediaVerdict: r.media_verdict || undefined,
      languageMatch: r.language_match ?? undefined, languageScore: r.language_score ?? undefined, languageIssues: r.language_issues || [],
      substanceScore: r.substance_score ?? undefined, wordsPerMinute: r.words_per_minute ?? undefined, speechRatio: r.speech_ratio ?? undefined,
      emptyVerdict: r.empty_verdict || 'ok', emptyReasons: r.empty_reasons || [],
      flags: [...(r.media_flags || []), ...(r.flags || []), ...(r.educational === false ? ['Does not look educational'] : []),
        ...(r.empty_verdict === 'empty' ? ['EMPTY_VIDEO'] : r.empty_verdict === 'low_value' ? ['LOW_VALUE_VIDEO'] : [])],
      warnings: r.warnings || [],
      similar: await findSimilar(video).catch(() => []),
    };
    video.aiNotes = 'Analysis done';
  } catch (e) {
    if (throwTransient && [429, 502, 503].includes(e?.status)) {
      video.analysis = { status: 'queued', at: new Date() };
      video.aiNotes = 'Waiting for AI service…';
      await video.save();
      throw e;
    }
    console.error('Video analysis failed:', errText(e));
    video.analysis = { status: 'failed', error: errText(e), at: new Date() };
    video.aiNotes = 'Analysis failed: ' + errText(e);
  }
  await video.save();

  // الأسئلة لازم يكون في نص ومدة. لو التحليل فشل بس المبدع كاتب النص، نكمّل.
  if (video.transcript && video.durationSec >= MIN_SEC && video.durationSec <= MAX_SEC) {
    try {
            const mine = video.checkpoints.filter((c) => c.source === 'creator');   // أسئلة المبدع ما بتتمسحش
      const generated = await buildCheckpoints(video);
      video.checkpoints = [...mine, ...generated];
      if (video.checkpoints.length < 2) video.aiNotes += ' · could not generate enough questions';
    } catch (e) {
      console.error('Quiz generation failed:', errText(e));
      video.aiNotes += ' · Quiz generation failed: ' + errText(e);
    }
    await video.save();
  }
  return video.checkpoints.length;
}
// بيتأكد إن الفيديو فيه سؤالين على الأقل: لو ناقص بيولّدهم بالـ AI (من غير ما يعيد تحليل الفيديو لو النص موجود)
export async function ensureQuestions(videoId, min = 2) {
  const video = await Video.findById(videoId).select('+transcript +filePath');
  if (!video) return { count: 0, error: 'NOT_FOUND' };
  if (video.checkpoints.length >= min) return { count: video.checkpoints.length, error: null };

  if (!video.transcript) {
    await processVideo(videoId);
    const v = await Video.findById(videoId).select('aiNotes checkpoints');
    const count = v?.checkpoints.length || 0;
    return { count, error: count >= min ? null : (v?.aiNotes || 'AI analysis failed') };
  }
  try {
    const mine = video.checkpoints.filter((c) => c.source === 'creator');
    const generated = await buildCheckpoints(video);
    video.checkpoints = [...mine, ...generated];
    video.aiNotes = 'Questions generated';
    await video.save();
    return { count: video.checkpoints.length, error: video.checkpoints.length >= min ? null : 'AI returned too few valid questions' };
  } catch (e) {
    video.aiNotes = 'Quiz generation failed: ' + errText(e);
    await video.save();
    return { count: video.checkpoints.length, error: errText(e) };
  }
}

// ---------- طابور التحليل ----------
const CONCURRENCY = Number(process.env.ANALYSIS_CONCURRENCY || 2);
const queue = [];
const queued = new Set();
let active = 0;

async function pump() {
  while (active < CONCURRENCY && queue.length) {
    const id = queue.shift();
    active++;
    (async () => {
      try { await processWithRetry(id); }
      catch (e) { console.error('processVideo crashed:', e); }
      finally { queued.delete(String(id)); active--; pump(); }
    })();
  }
}

const TRANSIENT = new Set([429, 502, 503]);
async function processWithRetry(id) {
  for (let attempt = 0; ; attempt++) {
    const n = await processVideo(id, { throwTransient: attempt < 3 }).catch((e) => {
      if (TRANSIENT.has(e?.status) && attempt < 3) return 'retry';
      throw e;
    });
    if (n !== 'retry') return n;
    await new Promise((ok) => setTimeout(ok, 15_000 * (attempt + 1)));
  }
}

export function runInBackground(id) {
  const key = String(id);
  if (queued.has(key)) return;
  queued.add(key);
  queue.push(id);
  pump();
}

// لو السيرفر وقع والتحليل كان شغال، الفيديو كان بيفضل "running" للأبد. عند كل تشغيل بنرجّعه للطابور.
export async function recoverStuckAnalyses() {
  const stuck = await Video.find({ 'analysis.status': { $in: ['queued', 'running'] }, status: { $ne: 'accepted' } }).select('_id').lean();
  for (const v of stuck) runInBackground(v._id);
  if (stuck.length) console.log(`Re-queued ${stuck.length} interrupted video analyses`);
}