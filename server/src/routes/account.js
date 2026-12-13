import { Router } from 'express';
import bcrypt from 'bcryptjs';
import rateLimit from 'express-rate-limit';
import { protect, allow } from '../middleware/auth.js';
import { fail, wrap, signToken } from '../utils/helpers.js';
import fs from 'fs';
import path from 'path';
import User from '../models/User.js';

import {
  AVATAR_DIR,
  avatarUpload,
  sniffAvatar,
  removeAvatar
} from '../utils/uploads.js';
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
      hasPassword: !!me.passwordHash, usesGoogle: !!me.googleId,avatarAvailable: !!(
          await User.exists({
              _id: req.user._id,
                  avatarPath: { $ne: null }
                    })
                   
                    
                  )
    },
    learningProfile: me.learningProfile,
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

router.get('/avatar', wrap(async (req, res) => {
  const user = await User.findById(req.user._id)
    .select('+avatarPath');
  if (!user?.avatarPath) {
    return res.sendStatus(404);
  }

  const filename = path.join(
    AVATAR_DIR,
    path.basename(user.avatarPath)
  );

  try {
    await fs.promises.access(filename);
  } catch {
    return res.sendStatus(404);
  }

  const ext = path.extname(filename).toLowerCase();

  const types = {
    '.jpg': 'image/jpeg',
    '.jpeg': 'image/jpeg',
    '.png': 'image/png',
    '.webp': 'image/webp'
  };

  res.set({
    'Content-Type': types[ext],
    'Cache-Control': 'private, no-store',
    'X-Content-Type-Options': 'nosniff'
  });

  fs.createReadStream(filename).pipe(res);
}));

router.post(
  '/avatar',
  (req, res, next) => {
    avatarUpload(req, res, err => {
      if (err) {
        return fail(
          res,
          400,
          err.code === 'LIMIT_FILE_SIZE'
            ? 'AVATAR_TOO_LARGE'
            : 'INVALID_AVATAR'
        );
      }

      next();
    });
  },
  wrap(async (req, res) => {
    const file = req.file;

    if (!file || !sniffAvatar(file)) {
      if (file) removeAvatar(file.filename);

      return fail(res, 400, 'INVALID_AVATAR');
    }

    const user = await User.findById(req.user._id)
      .select('+avatarPath');

    if (!user) {
      removeAvatar(file.filename);
      return fail(res, 404, 'NOT_FOUND');
    }

    const oldAvatar = user.avatarPath;

    user.avatarPath = file.filename;

    try {
      await user.save();
    } catch (error) {
      removeAvatar(file.filename);
      throw error;
    }

    if (oldAvatar) {
      removeAvatar(oldAvatar);
    }

    res.json({
      success: true,
      avatarAvailable: true
    });
  })
);

router.delete('/avatar', wrap(async (req, res) => {
  const user = await User.findById(req.user._id)
    .select('+avatarPath');

  if (!user) {
    return fail(res, 404, 'NOT_FOUND');
  }

  const oldAvatar = user.avatarPath;

  user.avatarPath = null;

  await user.save();

  if (oldAvatar) {
    removeAvatar(oldAvatar);
  }

  res.json({
    success: true,
    avatarAvailable: false
  });
}));

router.patch('/learning-profile', wrap(async (req, res) => {

  if (req.user.role !== 'user') {
    return fail(res, 403, 'FORBIDDEN');
  }

  const {
    goals = [],
    interests = [],
    skillsOffered = [],
    skillsWanted = [],
    currentLevel = 'beginner'
  } = req.body || {};

  const validArray = (value) =>
    Array.isArray(value) &&
    value.length <= 20 &&
    value.every(
      item =>
        typeof item === 'string' &&
        item.trim().length >= 2 &&
        item.trim().length <= 80
    );

  if (
    !validArray(goals) ||
    !validArray(interests) ||
    !validArray(skillsOffered) ||
    !validArray(skillsWanted) ||
    !['beginner', 'intermediate', 'advanced'].includes(currentLevel)
  ) {
    return fail(res, 400, 'INVALID_INPUT');
  }

  req.user.learningProfile = {
    goals: goals.map(x => x.trim()),
    interests: interests.map(x => x.trim()),
    skillsOffered: skillsOffered.map(x => x.trim()),
    skillsWanted: skillsWanted.map(x => x.trim()),
    currentLevel
  };

  await req.user.save();

  res.json({
    success: true,
    learningProfile: req.user.learningProfile
  });

}));


export default router;