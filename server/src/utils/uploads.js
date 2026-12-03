import multer from 'multer';
import fs from 'fs';
import path from 'path';
import crypto from 'crypto';

// مكان تخزين الملفات على السيرفر (لازم يكون برّه أي فولدر بيتعمله commit أو بيتقدّم كـ static)
export const UPLOAD_DIR = path.resolve(process.env.UPLOAD_DIR || 'uploads');
fs.mkdirSync(UPLOAD_DIR, { recursive: true });

const VIDEO_EXT = ['.mp4', '.webm'];
const SLIDES_EXT = ['.pdf', '.pptx'];
export const MAX_VIDEO_BYTES = 500 * 1024 * 1024;
export const MAX_SLIDES_BYTES = 50 * 1024 * 1024;

const storage = multer.diskStorage({
  destination: (_req, _file, cb) => cb(null, UPLOAD_DIR),
  // اسم عشوائي: مفيش اسم من المستخدم بيدخل في المسار
  filename: (_req, file, cb) => cb(null, crypto.randomBytes(16).toString('hex') + path.extname(file.originalname).toLowerCase()),
});

export const upload = multer({
  storage,
  limits: { fileSize: MAX_VIDEO_BYTES, files: 2, fields: 12 },
  fileFilter: (_req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase();
    const ok = (file.fieldname === 'video' && VIDEO_EXT.includes(ext)) || (file.fieldname === 'slides' && SLIDES_EXT.includes(ext));
    cb(ok ? null : Object.assign(new Error('INVALID_FILE'), { code: 'INVALID_FILE' }), ok);
  },
}).fields([{ name: 'video', maxCount: 1 }, { name: 'slides', maxCount: 1 }]);

// نتأكد من محتوى الملف الحقيقي (أول بايتات) مش بس الامتداد
export function sniffOk(file) {
  if (!file) return false;
  const fd = fs.openSync(file.path, 'r');
  const b = Buffer.alloc(12);
  fs.readSync(fd, b, 0, 12, 0);
  fs.closeSync(fd);
  const ext = path.extname(file.filename).toLowerCase();
  if (ext === '.mp4') return b.subarray(4, 8).toString('latin1') === 'ftyp';
  if (ext === '.webm') return b[0] === 0x1a && b[1] === 0x45 && b[2] === 0xdf && b[3] === 0xa3;
  if (ext === '.pdf') return b.subarray(0, 4).toString('latin1') === '%PDF';
  if (ext === '.pptx') return b[0] === 0x50 && b[1] === 0x4b;
  return false;
}

export const removeFiles = (files) => files.filter(Boolean).forEach((f) => fs.promises.unlink(f.path || path.join(UPLOAD_DIR, path.basename(f))).catch(() => {}));