import { Router } from 'express';
import bcrypt from 'bcryptjs';
import rateLimit from 'express-rate-limit';
import { protect, allow } from '../middleware/auth.js';
import { fail, wrap, signToken } from '../utils/helpers.js';

const router = Router();
router.use(protect, allow('user', 'parent'));

const maskEmail = (email = '') => {
  const [name, domain] = String(email).split('@');
  if (!name || !domain) return '';
  return `${name.slice(0, 2)}${'*'.repeat(Math.max(1, name.length - 2))}@${domain}`;
};
const strongPassword = (p) => typeof p === 'string' && p.length >= 8 && p.length <= 100 && /[a-zA-Z]/.test(p) && /\d/.test(p);

const pwLimiter = rateLimit({ windowMs: 15 * 60 * 1000, max: 10, standardHeaders: true, legacyHeaders: false, keyGenerator: (req) => String(req.user._id) });

router.get('/', wrap(async (req, res) => {
  const me = await req.user.populate('parents', 'name email');
  res.json({
    profile: {
      name: me.name, email: me.email, phone: me.phone, role: me.role, isMinor: me.isMinor,
      hasPassword: !!me.passwordHash, usesGoogle: !!me.googleId,
    },
    // guardian email is always partially hidden
    guardians: me.parents.map((p) => ({ name: p.name, email: maskEmail(p.email) })),
    pendingGuardianEmail: me.isMinor && !me.parents.length && me.guardian?.email ? maskEmail(me.guardian.email) : null,
  });
}));

router.patch('/', wrap(async (req, res) => {
  const name = String(req.body.name || '').trim();
  const phone = String(req.body.phone || '').trim();
  if (name.length < 2 || name.length > 80 || !/^[0-9+\s-]{7,20}$/.test(phone)) return fail(res, 400, 'INVALID_INPUT');
  req.user.name = name;
  req.user.phone = phone;
  await req.user.save();
  res.json({ user: req.user.toPublic() });
}));

router.post('/change-password', pwLimiter, wrap(async (req, res) => {
  const { currentPassword, newPassword } = req.body || {};
  if (!req.user.passwordHash) return fail(res, 400, 'NO_PASSWORD_SET'); // Google-only account
  if (!(await bcrypt.compare(String(currentPassword || ''), req.user.passwordHash))) return fail(res, 400, 'WRONG_PASSWORD');
  if (!strongPassword(newPassword) || newPassword === currentPassword) return fail(res, 400, 'PASSWORD_RULES');
  req.user.passwordHash = await bcrypt.hash(newPassword, 12);
  await req.user.save();
  res.json({ token: signToken(req.user) });
}));

export default router;