// أدوات اختيار الأجزاء المناسبة من نص طويل (نص فيديو ممكن يبقى ساعات) عشان نبعت للـ AI حجم مناسب بدل ما نقصّ أول الجزء بس.

const STOP = new Set([
  // عربي
  'في', 'من', 'على', 'عن', 'الى', 'إلى', 'ما', 'هل', 'عايز', 'عايزة', 'اريد', 'أريد', 'ابغى', 'أبغى', 'ابي', 'أبي',
  'شرح', 'فيديو', 'فيديوهات', 'درس', 'دروس', 'تعلم', 'اتعلم', 'أتعلم', 'كورس', 'لو', 'سمحت', 'ممكن', 'مع', 'ده', 'دي', 'هذا', 'هذه', 'و',
  // English
  'the', 'a', 'an', 'to', 'of', 'for', 'in', 'on', 'and', 'or', 'how', 'what', 'i', 'want', 'learn', 'learning', 'video', 'videos',
  'tutorial', 'course', 'lesson', 'lessons', 'about', 'with', 'me', 'my', 'is', 'are', 'can', 'do', 'explain', 'please', 'show', 'find'
]);

const words = (s) => String(s || '').toLowerCase().normalize('NFKC').replace(/[^\p{L}\p{N}\s+#.-]/gu, ' ').split(/\s+/).filter(Boolean);

// عينة تمثّل النص كله: البداية + الوسط + النهاية
export function sampleTranscript(text, max = 24000) {
  const t = String(text || '');
  if (t.length <= max) return t;
  const part = Math.floor((max - 40) / 3);
  const mid = Math.floor(t.length / 2);
  return `${t.slice(0, part)} [...] ${t.slice(mid - part / 2, mid + part / 2)} [...] ${t.slice(-part)}`;
}

// أنسب أجزاء النص لسؤال الطالب (بالتشابه في الكلمات)، بترتيبها الأصلي، في حدود budget حرف
export function pickRelevant(text, question, budget = 5000, win = 1200) {
  const t = String(text || '');
  if (t.length <= budget) return t;
  const q = new Set(words(question).filter((w) => w.length > 2 && !STOP.has(w)));
  const wins = [];
  for (let i = 0; i < t.length; i += win) wins.push({ i, s: t.slice(i, i + win) });
  for (const w of wins) {
    const ws = new Set(words(w.s));
    let hit = 0;
    for (const x of q) if (ws.has(x)) hit++;
    w.score = hit;
  }
  const maxWins = Math.max(1, Math.floor(budget / win));
  const best = [...wins].sort((a, b) => b.score - a.score || a.i - b.i).slice(0, maxWins);
  // لو مفيش تطابق خالص، بنرجع عينة موزّعة بدل أول النص بس
  if (!best[0] || best[0].score === 0) return sampleTranscript(t, budget);
  return best.sort((a, b) => a.i - b.i).map((w) => w.s).join(' [...] ');
}

// كلمات البحث من تفسير الـ AI + سؤال الطالب نفسه (احتياطي لو الـ AI وقع)
export function searchTerms(query, interpretation = {}) {
  const out = new Set();
  const add = (s) => { const v = String(s || '').toLowerCase().trim(); if (v.length >= 2) out.add(v); };
  for (const k of interpretation.keywords || []) {
    add(k);
    for (const w of words(k)) if (!STOP.has(w)) add(w);
  }
  if (interpretation.topic) {
    add(interpretation.topic);
    for (const w of words(interpretation.topic)) if (!STOP.has(w)) add(w);
  }
  const qWords = words(query);
  for (const w of qWords) if (!STOP.has(w)) add(w);
  if (!out.size) for (const w of qWords) add(w);
  return [...out].slice(0, 20);
}

export const escapeRegex = (s) => String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');