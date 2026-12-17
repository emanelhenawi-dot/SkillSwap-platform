import path from 'path';
import fs from 'fs';
import { execFile } from 'child_process';
import Video from '../models/Video.js';
import { UPLOAD_DIR } from './uploads.js';

const inflight = new Set();

function ffmpegFrame(src, dest) {
  return new Promise((resolve, reject) => {
    execFile(
      process.env.FFMPEG_PATH || 'ffmpeg',
      ['-nostdin', '-hide_banner', '-v', 'error', '-y', '-ss', '1', '-i', src, '-frames:v', '1', '-vf', 'scale=640:-2', '-q:v', '4', dest],
      { timeout: 30_000 },
      (err) => (err ? reject(err) : resolve())
    );
  });
}

// بيطلّع أول إطار من الفيديو كصورة مصغّرة (best-effort: لو ffmpeg مش موجود الفيديو يتعرض من غير صورة)
export async function ensureThumbnail(videoId) {
  const key = String(videoId);
  if (inflight.has(key)) return;
  inflight.add(key);
  try {
    const v = await Video.findById(videoId).select('+filePath +thumbPath');
    if (!v?.filePath || v.thumbPath) return;
    const name = `thumb-${key}.jpg`;
    const dest = path.join(UPLOAD_DIR, name);
    await ffmpegFrame(path.join(UPLOAD_DIR, path.basename(v.filePath)), dest);
    if (!fs.existsSync(dest)) return;
    await Video.updateOne({ _id: v._id }, { $set: { thumbPath: name } });
  } catch (e) {
    console.error('thumbnail failed:', e.message);
  } finally {
    inflight.delete(key);
  }
}