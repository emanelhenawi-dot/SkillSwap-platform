import jwt from 'jsonwebtoken';
import crypto from 'crypto';

export const fail = (res, status, code) => {
  return res.status(status).json({ code });
};


export const wrap = (fn) => {
  return (req, res, next) => {
    Promise.resolve(fn(req, res, next)).catch(next);
  };
};


export const signToken = (user) => {

  if (!process.env.JWT_SECRET) {
    throw new Error('JWT_SECRET_NOT_CONFIGURED');
  }

  return jwt.sign(
    { id: user._id },
    process.env.JWT_SECRET,
    { expiresIn: '7d' }
  );

};


export const randomCode = () => {

  return crypto
    .randomInt(0, 1000000)
    .toString()
    .padStart(6, '0');

};


export const hashToken = (value) => {

  return crypto
    .createHash('sha256')
    .update(String(value))
    .digest('hex');

};
// ==========================================
// STRONG PASSWORD VALIDATION
// ==========================================

export function isStrongPassword(password) {

  if (typeof password !== 'string') {
    return false;
  }

  const hasMinLength = password.length >= 8;

  const hasUppercase = /[A-Z]/.test(password);

  const hasNumber = /[0-9]/.test(password);

  return hasMinLength && hasUppercase && hasNumber;

}
// ==========================================
// MASK EMAIL ADDRESS
// ==========================================

export function maskEmail(email) {
  if (typeof email !== 'string' || !email.includes('@')) {
    return '';
  }

  const [username, domain] = email.split('@');

  if (!username || !domain) {
    return '';
  }

  const visiblePart = username.slice(0, 2);
  const hiddenPart = '*'.repeat(
    Math.max(3, username.length - 2)
  );

  return `${visiblePart}${hiddenPart}@${domain}`;
}