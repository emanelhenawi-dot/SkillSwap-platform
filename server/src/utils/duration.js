import { execFile } from 'child_process';

// مدة الفيديو الحقيقية من الملف نفسه (ffprobe). بترجع null لو ffprobe مش موجود أو الملف مش مقروء.
export function probeDuration(file) {
  return new Promise((resolve) => {
    execFile(
      process.env.FFPROBE_PATH || 'ffprobe',
      ['-v', 'error', '-show_entries', 'format=duration', '-of', 'default=nw=1:nk=1', file],
      { timeout: 120_000 },
      (err, stdout) => {
        const n = parseFloat(String(stdout || '').trim());
        resolve(!err && Number.isFinite(n) && n > 0 ? Math.round(n) : null);
      }
    );
  });
}