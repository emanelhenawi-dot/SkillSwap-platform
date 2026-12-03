// AI_URL مثال محلي (Node و Python في نفس الـ Codespace):  http://127.0.0.1:8000/api
const base = () => (process.env.AI_URL || 'http://127.0.0.1:8000/api').replace(/\/+$/, '');

export class AiError extends Error {
  constructor(message, status) { super(message); this.status = status; }
}

// detail ممكن يبقى نص أو list of objects (FastAPI 422): نحوّله لنص مقروء بدل [object Object]
function describe(detail) {
  if (!detail) return '';
  if (typeof detail === 'string') return detail;
  if (Array.isArray(detail)) return detail.map((d) => (d?.msg ? `${(d.loc || []).slice(1).join('.')}: ${d.msg}` : describe(d))).join('; ');
  try { return JSON.stringify(detail); } catch { return String(detail); }
}

async function post(path, body, timeoutMs, retries = 1) {
  for (let attempt = 0; ; attempt++) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeoutMs);
    try {
      const r = await fetch(base() + path, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-API-Key': process.env.AI_PLATFORM_KEY || '' },
        body: JSON.stringify(body),
        signal: ctrl.signal,
      });
      const data = await r.json().catch(() => ({}));
      if (!r.ok) {
        let msg = describe(data.detail);
        // 401 من غير detail = مش من FastAPI، يعني بوابة Codespaces (البورت Private)
        if (r.status === 401 && !msg) msg = 'AI service 401 (no body): the forwarded port is Private - use AI_URL=http://127.0.0.1:8000/api';
        throw new AiError(msg || `AI service ${r.status}`, r.status);
      }
      return data;
    } catch (e) {
      const transient = e.name === 'AbortError' || e.cause?.code === 'ECONNREFUSED' || e.status === 502 || e.status === 503;
      if (transient && attempt < retries) { await new Promise((ok) => setTimeout(ok, 1500)); continue; }
      if (e.name === 'AbortError') throw new AiError('AI service timed out', 504);
      if (e.cause?.code === 'ECONNREFUSED') throw new AiError('AI service is not running (connection refused)', 503);
      throw e;
    } finally {
      clearTimeout(timer);
    }
  }
}

export const aiChat = (body) => post('/chat', body, 30_000);
export const aiGenerateQuiz = (body) => post('/quiz/generate', body, 120_000);
export const aiInterpretSearch = (body) => post('/search/interpret', body, 30_000);
// تحليل الفيديو (تحميل صوت + تفريغ) ممكن ياخد دقايق، من غير retry عشان ما يتكررش الشغل
export const aiAnalyzeVideo = (body) => post('/video/analyze', body, 20 * 60_000, 0);