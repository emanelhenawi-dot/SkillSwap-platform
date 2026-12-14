import { Router } from 'express';
import fs from 'fs';
import path from 'path';
import mongoose from 'mongoose';
import { pipeline } from 'stream';
import Video from '../models/Video.js';
import { verifyMedia } from '../utils/mediaToken.js';
import { UPLOAD_DIR } from '../utils/uploads.js';

const router = Router();
const MIME = { '.mp4': 'video/mp4', '.webm': 'video/webm', '.pdf': 'application/pdf',
  '.pptx': 'application/vnd.openxmlformats-officedocument.presentationml.presentation' };

// GET /api/media/:videoId/:kind?t=<token>   (kind = video | slides)
router.get('/:id/:kind', async (req, res) => {
  try {
    const { id, kind } = req.params;
    if (!mongoose.isValidObjectId(id) || !['video', 'slides'].includes(kind)) return res.sendStatus(404);
    let claim;
    try { claim = verifyMedia(String(req.query.t || '')); } catch { return res.sendStatus(401); }
    if (claim.v !== id || claim.k !== kind) return res.sendStatus(403);

    const v = await Video.findById(id).select('+filePath +slidesPath');
    const name = kind === 'video' ? v?.filePath : v?.slidesPath;
    if (!name) return res.sendStatus(404);
    const file = path.join(UPLOAD_DIR, path.basename(name));   // basename = حماية من path traversal
    let stat;
    try { stat = await fs.promises.stat(file); } catch { return res.sendStatus(404); }

    const size = stat.size;
    res.set({
      'Content-Type': MIME[path.extname(file).toLowerCase()] || 'application/octet-stream',
      'Accept-Ranges': 'bytes',
      'Cache-Control': 'private, no-store',
      'X-Content-Type-Options': 'nosniff',
      // helmet بيحط same-origin، ودي بتمنع الـ <video> من صفحة تانية (الكلاينت على بورت/دومين مختلف)
      'Cross-Origin-Resource-Policy': 'cross-origin',
    });

    const range = req.headers.range;
    if (!range) {
      res.set('Content-Length', String(size));
      return pipeline(fs.createReadStream(file), res, () => {});
    }
    const m = /^bytes=(\d*)-(\d*)$/.exec(range);
    let start, end;
    if (m && (m[1] || m[2])) {
      if (m[1] === '') { start = Math.max(0, size - Number(m[2])); end = size - 1; }
      else { start = Number(m[1]); end = m[2] === '' ? size - 1 : Math.min(Number(m[2]), size - 1); }
    }
    if (start === undefined || start > end || start >= size) {
      res.set('Content-Range', `bytes */${size}`);
      return res.sendStatus(416);
    }
    res.status(206).set({ 'Content-Range': `bytes ${start}-${end}/${size}`, 'Content-Length': String(end - start + 1) });
    pipeline(fs.createReadStream(file, { start, end }), res, () => {});
  } catch (e) {
    console.error('media stream error:', e.message);
    if (!res.headersSent) res.sendStatus(500);
  }
});

export default router;