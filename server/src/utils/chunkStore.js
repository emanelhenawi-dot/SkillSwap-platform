import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import { pipeline } from 'stream/promises';

const ID_RE = /^[a-f0-9]{32}$/;
const USER_RE = /^[a-f0-9]{24}$/;
const EXTS = new Set(['.mp4', '.webm']);

const bad = (message) => Object.assign(new Error(message), { code: 'INVALID_CHUNK' });

export function createChunkStore({ dir, maxFileBytes, maxChunkBytes = 64 * 1024 * 1024 }) {
  fs.mkdirSync(dir, { recursive: true });

  const partPath = (userId, uploadId, ext) => {
    if (!USER_RE.test(String(userId))) throw bad('bad user');
    if (!ID_RE.test(String(uploadId))) throw bad('bad upload id');
    if (!EXTS.has(ext)) throw bad('bad extension');
    return path.join(dir, `${userId}_${uploadId}${ext}.part`);
  };

  async function writeChunk(req, { userId, uploadId, index, chunkSize, ext }) {
    const file = partPath(userId, uploadId, String(ext || '').toLowerCase());
    const i = Number(index);
    const size = Number(chunkSize);
    if (!Number.isInteger(i) || i < 0 || !Number.isInteger(size) || size < 1024 || size > maxChunkBytes) throw bad('bad chunk params');

    const len = Number(req.headers['content-length']);
    if (!Number.isFinite(len) || len <= 0 || len > size) throw bad('bad content-length');
    const offset = i * size;
    if (offset + len > maxFileBytes) throw bad('file too large');

    await (await fs.promises.open(file, 'a')).close();
    const ws = fs.createWriteStream(file, { flags: 'r+', start: offset });
    await pipeline(req, ws);
    if (ws.bytesWritten !== len) throw bad('incomplete chunk');
    return { bytes: len };
  }

  async function finalize({ userId, uploadId, ext, expectedSize, destDir }) {
    const e = String(ext || '').toLowerCase();
    const file = partPath(userId, uploadId, e);
    let st;
    try { st = await fs.promises.stat(file); } catch { throw Object.assign(new Error('missing'), { code: 'UPLOAD_NOT_FOUND' }); }
    if (!Number.isFinite(expectedSize) || st.size !== expectedSize) {
      throw Object.assign(new Error(`size ${st.size} != ${expectedSize}`), { code: 'UPLOAD_INCOMPLETE' });
    }
    const filename = crypto.randomBytes(16).toString('hex') + e;
    const dest = path.join(destDir, filename);
    await fs.promises.rename(file, dest);
    return { filename, path: dest, size: st.size };
  }

  async function sweep(maxAgeMs = 24 * 3600 * 1000) {
    let removed = 0;
    for (const name of await fs.promises.readdir(dir).catch(() => [])) {
      if (!name.endsWith('.part')) continue;
      const f = path.join(dir, name);
      const st = await fs.promises.stat(f).catch(() => null);
      if (st && Date.now() - st.mtimeMs > maxAgeMs) { await fs.promises.unlink(f).catch(() => {}); removed++; }
    }
    return removed;
  }

  const discard = (userId, uploadId, ext) => fs.promises.unlink(partPath(userId, uploadId, ext)).catch(() => {});

  return { writeChunk, finalize, sweep, discard, partPath };
}