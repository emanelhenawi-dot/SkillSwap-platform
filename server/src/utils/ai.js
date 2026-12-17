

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

async function request(method, path, body, timeoutMs, retries = 1) {
  for (let attempt = 0; ; attempt++) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeoutMs);
    try {
      const r = await fetch(base() + path, {
        method,
        headers: { 'Content-Type': 'application/json', 'X-API-Key': process.env.AI_PLATFORM_KEY || '' },
        body: body === undefined ? undefined : JSON.stringify(body),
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

const post = (path, body, timeoutMs, retries) => request('POST', path, body, timeoutMs, retries);
const get = (path, timeoutMs, retries) => request('GET', path, undefined, timeoutMs, retries);

export const aiChat = (body) => post('/chat', body, 60_000);
export const aiGenerateQuiz = (body) => post('/quiz/generate', body, 5 * 120_000, 0);
export const aiInterpretSearch = (body) => post('/search/interpret', body, 30_000);
// تحليل الفيديو (تحميل صوت + تفريغ) ممكن ياخد دقايق، من غير retry عشان ما يتكررش الشغل
export const aiAnalyzeVideo = (body) => post('/video/analyze', body, 90 * 60_000, 0);

// Fraud lab (decision support). Python returns { success, data }
export const aiFraudMetrics = () => get('/fraud-lab/metrics', 15_000);
export const aiFraudSamples = () => get('/fraud-lab/samples', 15_000);
export const aiFraudPredict = (transaction) => post('/fraud-lab/predict', { transaction }, 30_000);

export const aiLearningFeature = (body) =>
  post(
    '/learning/feature',
    body,
    120_000,
    1
  );

// تحليل جلسة لايف مسجلة. ممكن ياخد دقايق، من غير retry.
export const aiAnalyzeLive = (body) => post('/live/analyze', body, 30 * 60_000, 0);
