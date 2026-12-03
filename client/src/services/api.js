import axios from 'axios';

const api = axios.create({
  baseURL: import.meta.env.VITE_API_URL || '/api',
  timeout: 30000,
});

api.interceptors.request.use((cfg) => {
  const token = localStorage.getItem('token');
  if (token) cfg.headers.Authorization = `Bearer ${token}`;
  return cfg;
});

api.interceptors.response.use(
  (res) => res,
  (err) => {
    if (err?.response?.status === 401) {
      localStorage.removeItem('token');
    }
    if (import.meta.env.DEV) {
      console.error(
        '[API]', err?.config?.method?.toUpperCase(), err?.config?.url,
        err?.response?.status || err.message, err?.response?.data
      );
    }
    return Promise.reject(err);
  }
);

export const errCode = (e) => e?.response?.data?.code || 'SERVER_ERROR';

// طلبات الذكاء الاصطناعي (أبطأ من العادي)
export const aiChat = (message, extra = {}) =>
  api.post('/chat', { message, ...extra }, { timeout: 60000 });

export const aiAnalyzeVideo = (file, onProgress) => {
  const fd = new FormData();
  fd.append('file', file);
  return api.post('/video/analyze', fd, {
    timeout: 300000,
    onUploadProgress: (e) =>
      onProgress && e.total && onProgress(Math.round((e.loaded * 100) / e.total)),
  });
};

export default api;