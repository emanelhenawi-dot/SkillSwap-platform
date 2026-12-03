import jwt from 'jsonwebtoken';

// سر مشتق، عشان توكن الميديا ما يتقبلش كتوكن دخول والعكس
const secret = () => `${process.env.JWT_SECRET}:media`;

export const signMedia = (videoId, kind, uid) =>
  jwt.sign({ v: String(videoId), k: kind, u: String(uid) }, secret(), { expiresIn: '3h' });

export const verifyMedia = (token) => jwt.verify(token, secret());

// رابط مطلق للفيديو/السلايدز (التوكن قصير العمر ومربوط بالفيديو والمستخدم)
export const mediaUrl = (videoId, kind, uid) =>
  `${(process.env.API_PUBLIC_URL || '').replace(/\/+$/, '')}/api/media/${videoId}/${kind}?t=${signMedia(videoId, kind, uid)}`;