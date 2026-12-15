import crypto from 'crypto';

const MIN_GAP = 45;           // أقل فاصل بين سؤالين (ثواني)
const END_MARGIN = 15;        // مفيش سؤال في آخر 15 ثانية

const rnd = () => crypto.randomInt(0, 1_000_000) / 1_000_000;
export const shuffle = (arr) => {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) {
    const j = crypto.randomInt(0, i + 1);
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
};

export const targetQuestions = (durationSec) =>
  Math.min(8, Math.max(2, Math.round((durationSec || 0) / 240)));

// نافذة ظهور السؤال: بعد ما الجزء يتشرح كويس (55% → 90% من الجزء)
function windowOf(cp, D) {
  const from = Math.max(0, cp.from ?? 0);
  const to = cp.to ?? Math.min(D, cp.at + Math.max(15, (cp.at - from) * 0.2));
  const len = Math.max(10, to - from);
  const lo = Math.min(from + len * 0.55, D - END_MARGIN - 1);
  const hi = Math.min(from + len * 0.9, D - END_MARGIN);
  const floor = Math.min(20, D * 0.4);
  return [Math.max(floor, lo), Math.max(floor, lo) + Math.max(1, hi - Math.max(floor, lo))];
}

// أسئلة المبدع ليها الأولوية، والـ AI بيكمّل الباقي.
// كل طالب بياخد اختيار ووقت وترتيب اختيارات مختلف.
export function buildPlan(video, seed = []) {
  const D = video.durationSec || 0;
  const bank = video.checkpoints || [];
  const plan = seed.map((s) => ({ cp: s.cp, at: s.at, perm: s.perm || [0, 1, 2, 3] }));
  const used = new Set(plan.map((p) => String(p.cp)));
  const want = targetQuestions(D);

  const creator = shuffle(bank.filter((c) => c.source === 'creator'));
  const ai = shuffle(bank.filter((c) => c.source !== 'creator'));

  for (const cp of [...creator, ...ai]) {
    if (plan.length >= want) break;
    if (used.has(String(cp._id))) continue;
    const [lo, hi] = windowOf(cp, D);
    let at = null;
    for (let t = 0; t < 8; t++) {
      const cand = Math.round(lo + rnd() * (hi - lo));
      if (plan.every((p) => Math.abs(p.at - cand) >= MIN_GAP)) { at = cand; break; }
    }
    if (at === null) continue;
    plan.push({ cp: cp._id, at, perm: shuffle([0, 1, 2, 3]) });
    used.add(String(cp._id));
  }
  return plan.sort((a, b) => a.at - b.at);
}