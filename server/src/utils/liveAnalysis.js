import path from 'path';
import LiveSession from '../models/LiveSession.js';
import { aiAnalyzeLive } from './ai.js';
import { UPLOAD_DIR } from './uploads.js';

export const LIVE_DIR = path.join(UPLOAD_DIR, 'live');

const errText = (e) => String(e?.message || e || 'unknown error').replace(/\s+/g, ' ').slice(0, 220);

export async function analyzeLive(id) {
  const s = await LiveSession.findById(id).populate('student creator', 'name isMinor');
  if (!s) return;
  const files = s.recordings
    .filter((r) => r.parts > 0 && r.size > 20_000)
    .map((r) => ({ role: r.role, file_path: path.join(LIVE_DIR, String(s._id), path.basename(r.file)) }));

  if (!files.length) {
    s.analysis = { status: 'skipped', error: 'No usable recording was uploaded', at: new Date() };
    await s.save();
    return;
  }

  s.analysis = { status: 'running', at: new Date() };
  await s.save();

  try {
    const r = await aiAnalyzeLive({
      title: s.topic || 'Live session',
      language: 'auto',
      minor_present: !!(s.student?.isMinor || s.creator?.isMinor),
      files
    });
    s.analysis = {
      status: 'done',
      at: new Date(),
      summary: r.summary,
      topics: r.topics || [],
      language: r.language,
      transcript: r.transcript || [],
      talkShare: r.talk_share,
      teachingQuality: r.teaching_quality ?? undefined,
      engagement: r.engagement ?? undefined,
      safetyLevel: r.safety_level || 'safe',
      safetyFlags: r.safety_flags || [],
      notes: r.notes || []
    };
  } catch (e) {
    console.error('Live analysis failed:', errText(e));
    s.analysis = { status: 'failed', error: errText(e), at: new Date() };
  }
  await s.save();
}

// طابور بسيط: تحليل واحد في المرة (الـ AI ثقيل)
let chain = Promise.resolve();
const pending = new Set();
export function queueLiveAnalysis(id, delayMs = 20_000) {
  const key = String(id);
  if (pending.has(key)) return;
  pending.add(key);
  setTimeout(() => {
    chain = chain
      .then(() => analyzeLive(key))
      .catch((e) => console.error('live analysis crashed:', errText(e)))
      .finally(() => pending.delete(key));
  }, delayMs);
}

export async function recoverLiveAnalyses() {
  const stuck = await LiveSession.find({
    status: 'ended',
    'recordings.0': { $exists: true },
    $or: [{ analysis: { $exists: false } }, { 'analysis.status': { $in: ['queued', 'running'] } }]
  }).select('_id').lean();
  for (const s of stuck) queueLiveAnalysis(s._id, 2_000);
  if (stuck.length) console.log(`Re-queued ${stuck.length} live analyses`);
}