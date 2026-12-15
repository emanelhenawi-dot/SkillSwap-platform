import fs from 'fs';
import path from 'path';
import { pipeline } from 'stream';

// إرسال ملف مع دعم Range (عشان <video> يقدر يقدّم ويرجّع في المعاينة)
export async function sendRange(req, res, file, mime = 'application/octet-stream') {
  let stat;
  try { stat = await fs.promises.stat(file); } catch { return res.sendStatus(404); }
  const size = stat.size;
  res.set({
    'Content-Type': mime,
    'Accept-Ranges': 'bytes',
    'Cache-Control': 'private, no-store',
    'X-Content-Type-Options': 'nosniff',
    'Cross-Origin-Resource-Policy': 'cross-origin'
  });
  const m = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range || '');
  if (!req.headers.range || !m || (!m[1] && !m[2])) {
    res.set('Content-Length', String(size));
    return pipeline(fs.createReadStream(file), res, () => {});
  }
  let start, end;
  if (m[1] === '') { start = Math.max(0, size - Number(m[2])); end = size - 1; }
  else { start = Number(m[1]); end = m[2] === '' ? size - 1 : Math.min(Number(m[2]), size - 1); }
  if (start > end || start >= size) {
    res.set('Content-Range', `bytes */${size}`);
    return res.sendStatus(416);
  }
  res.status(206).set({ 'Content-Range': `bytes ${start}-${end}/${size}`, 'Content-Length': String(end - start + 1) });
  pipeline(fs.createReadStream(file, { start, end }), res, () => {});
}

export const mimeOf = (f) => (path.extname(f).toLowerCase() === '.mp4' ? 'video/mp4' : 'video/webm');