import { Router } from 'express';
import crypto from 'crypto';
import bcrypt from 'bcryptjs';

import User from '../models/User.js';

import { parseNationalId } from '../utils/nationalId.js';
import mongoose from 'mongoose';
import Transaction from '../models/Transaction.js';
import {
  fail,
    wrap,
      signToken,
        hashToken
        } from '../utils/helpers.js';

import { verifyGoogle } from '../utils/google.js';

import { linkParentChild } from '../utils/family.js';

import {
  sendMail,
  guardianEmail,
  resetPasswordEmail
} from '../utils/mailer.js';

import {
  issueEmailCode,
  verifyEmailCode,
  canResend
} from '../utils/verification.js';

import { protect } from '../middleware/auth.js';
import { grantFirstLoginReward } from '../utils/rewards.js';

const router = Router();


// ==========================================
// REGISTER
// ==========================================

router.post('/register', wrap(async (req, res) => {

  const {
    name,
    email,
    phone,
    nationalId,
    password,
    accountType,
    guardian,
    googleCredential
  } = req.body;

  const normalizedEmail = String(email || '').trim().toLowerCase();

  if (
    !name ||
    !normalizedEmail ||
    !phone ||
    !nationalId
  ) {
    return fail(res, 400, 'MISSING_FIELDS');
  }

  if (!/^\S+@\S+\.\S+$/.test(normalizedEmail)) {
    return fail(res, 400, 'INVALID_EMAIL');
  }

  const info = parseNationalId(nationalId);

  if (!info) {
    return fail(res, 400, 'INVALID_NID');
  }

  let googleId;

  if (googleCredential) {

    const g = await verifyGoogle(googleCredential).catch(() => null);

    if (
      !g ||
      g.email.toLowerCase() !== normalizedEmail
    ) {
      return fail(res, 400, 'GOOGLE_INVALID');
    }

    googleId = g.sub;

  } else if (!password || password.length < 8) {

    return fail(res, 400, 'WEAK_PASSWORD');

  }


  const exists = await User.findOne({

    $or: [
      { email: normalizedEmail },
      { nationalId }
    ]

  });

  if (exists) {
    return fail(res, 409, 'USER_EXISTS');
  }


  const isMinor = info.age < 18;

  let role = 'user';

  let guardianData;


  // MINOR ACCOUNT

  if (isMinor) {

    const g = guardian || {};

    const guardianEmailAddress = String(
      g.email || ''
    ).trim().toLowerCase();

    const guardianInfo = parseNationalId(
      g.nationalId
    );

    if (
      !guardianEmailAddress ||
      !g.phone ||
      !guardianInfo ||
      guardianInfo.age < 18 ||
      g.nationalId === nationalId
    ) {

      return fail(
        res,
        400,
        'GUARDIAN_REQUIRED'
      );

    }

    guardianData = {

      email: guardianEmailAddress,

      phone: g.phone,

      nationalId: g.nationalId

    };

  } else {

    if (
      !['student_creator', 'parent'].includes(accountType)
    ) {

      return fail(
        res,
        400,
        'ACCOUNT_TYPE_REQUIRED'
      );

    }

    if (accountType === 'parent') {
      role = 'parent';
    }

  }


  const user = await User.create({

    name: String(name).trim(),

    email: normalizedEmail,

    phone,

    nationalId,

    googleId,

    role,

    isMinor,

    emailVerified: false,

    birthDate: info.birthDate,

    guardian: guardianData,

    passwordHash: password
      ? await bcrypt.hash(password, 12)
      : undefined

  });


  // SEND OTP

  try {

    await issueEmailCode(user);

  } catch (error) {

    await User.deleteOne({
      _id: user._id
    });

    console.error('OTP sending failed:', error.message);

    return fail(
      res,
      503,
      'EMAIL_SEND_FAILED'
    );

  }


  // GUARDIAN NOTIFICATION

  if (isMinor) {

    const parent = await User.findOne({

      role: 'parent',

      email: guardianData.email,

      nationalId: guardianData.nationalId

    });

    if (parent) {

      await linkParentChild(parent, user);

    }

    await sendMail(
      guardianEmail({

        to: guardianData.email,

        childName: user.name,

        registered: !!parent

      })
    );

  }


  // LINK PREVIOUSLY REGISTERED CHILDREN

  if (role === 'parent') {

    const kids = await User.find({

      role: 'user',

      'guardian.email': user.email,

      'guardian.nationalId': nationalId

    });

    for (const kid of kids) {
      await linkParentChild(user, kid);
    }

  }


  // LINK PENDING PARENT INVITATIONS

  if (role === 'user') {

    const parents = await User.find({

      role: 'parent',

      pendingChildren: {

        $elemMatch: {

          email: user.email,

          nationalId

        }

      }

    });

    for (const parent of parents) {

      await linkParentChild(parent, user);

      await User.updateOne(

        { _id: parent._id },

        {
          $pull: {
            pendingChildren: {
              email: user.email,
              nationalId
            }
          }
        }

      );

    }

  }


  res.status(201).json({

    success: true,

    verificationRequired: true,

    token: signToken(user),

    user: user.toPublic()

  });

}));


// ==========================================
// LOGIN
// ==========================================

router.post('/login', wrap(async (req, res) => {

  const {
    email,
    password,
    nationalId
  } = req.body;

  const normalizedEmail = String(
    email || ''
  ).trim().toLowerCase();

  const user = await User.findOne({
    email: normalizedEmail
  });

  if (!user || !user.passwordHash) {

    return fail(
      res,
      401,
      'INVALID_CREDENTIALS'
    );

  }

  if (
    user.role !== 'admin' &&
    user.nationalId !== nationalId
  ) {

    return fail(
      res,
      401,
      'INVALID_CREDENTIALS'
    );

  }

  if (
    !(await bcrypt.compare(
      String(password || ''),
      user.passwordHash
    ))
  ) {

    return fail(
      res,
      401,
      'INVALID_CREDENTIALS'
    );

  }

  if (user.frozen) {

    return fail(
      res,
      403,
      'ACCOUNT_FROZEN'
    );

  }


  // EMAIL VERIFICATION

  if (!user.emailVerified) {

    if (canResend(user)) {

      await issueEmailCode(user);

    }

    return res.json({

      verificationRequired: true,

      token: signToken(user),

      user: user.toPublic()

    });

  }
  await grantFirstLoginReward(user);

  res.json({

    token: signToken(user),

    user: user.toPublic()

  });

}));


// ==========================================
// VERIFY EMAIL
// ==========================================

router.post(
  '/verify-email',
  protect,
  wrap(async (req, res) => {

    const code = String(
      req.body.code || ''
    );

    if (!/^\d{6}$/.test(code)) {

      return fail(
        res,
        400,
        'INVALID_CODE'
      );

    }

    if (req.user.emailVerified) {

      return res.json({

        success: true,

        user: req.user.toPublic()

      });

    }

    const result = await verifyEmailCode(
      req.user,
      code
    );

    if (result !== 'VERIFIED') {

      const status = result === 'TOO_MANY_ATTEMPTS'
        ? 429
        : 400;

      return fail(
        res,
        status,
        result
      );

    }

await grantFirstLoginReward(req.user);

    res.json({

      success: true,

      message: 'EMAIL_VERIFIED',

      user: req.user.toPublic()

    });

  })
);


// ==========================================
// RESEND EMAIL CODE
// ==========================================

router.post(
  '/resend-code',
  protect,
  wrap(async (req, res) => {

    if (req.user.emailVerified) {

      return fail(
        res,
        400,
        'EMAIL_ALREADY_VERIFIED'
      );

    }

    if (!canResend(req.user)) {

      return fail(
        res,
        429,
        'RESEND_TOO_SOON'
      );

    }

    await issueEmailCode(req.user);

    res.json({

      success: true,

      message: 'CODE_SENT'

    });

  })
);


// ==========================================
// GOOGLE LOGIN
// ==========================================

router.post('/google', wrap(async (req, res) => {

  const g = await verifyGoogle(
    req.body.credential
  ).catch(() => null);

  if (!g) {
    return fail(res, 400, 'GOOGLE_INVALID');
  }

  const user = await User.findOne({

    email: g.email.toLowerCase()

  });

  if (!user) {

    return res.json({

      needsRegistration: true,

      profile: {

        name: g.name,

        email: g.email

      }

    });

  }

  if (user.role === 'admin') {
    return fail(res, 403, 'FORBIDDEN');
  }

  if (user.frozen) {
    return fail(res, 403, 'ACCOUNT_FROZEN');
  }

  if (!user.emailVerified) {

    if (canResend(user)) {
      await issueEmailCode(user);
    }

    return res.json({

      verificationRequired: true,

      token: signToken(user),

      user: user.toPublic()

    });

  }
  await grantFirstLoginReward(user);
  res.json({

    token: signToken(user),

    user: user.toPublic()

  });

}));

// ==========================================
// FORGOT / RESET PASSWORD
// ==========================================

const RESET_TTL_MS = 30 * 60 * 1000;
const RESET_RESEND_MS = 60 * 1000;

// نفس الرد دايمًا (من غير ما نكشف إذا كان الإيميل مسجّل ولا لأ)
router.post('/forgot-password', wrap(async (req, res) => {

  const email = String(req.body?.email || '').trim().toLowerCase();

  if (!email || email.length > 200 || !email.includes('@')) {
    return fail(res, 400, 'INVALID_INPUT');
  }

  const user = await User.findOne({ email });

  // حسابات جوجل (من غير كلمة مرور) والحسابات المجمّدة ما بتاخدش رابط
  if (user && user.passwordHash && !user.frozen) {

    const last = user.passwordReset?.sentAt?.getTime() || 0;

    if (Date.now() - last >= RESET_RESEND_MS) {

      const token = crypto.randomBytes(32).toString('hex');

      user.passwordReset = {
        hash: hashToken(token),
        expiresAt: new Date(Date.now() + RESET_TTL_MS),
        sentAt: new Date()
      };

      await user.save();

      const base = String(process.env.CLIENT_URL || '').replace(/\/+$/, '');
      const link = `${base}/reset-password?token=${token}&email=${encodeURIComponent(email)}`;

      try {
        await sendMail(resetPasswordEmail({ to: email, link }));
      } catch (error) {
        console.error('Reset email failed:', error.message);
        user.passwordReset = undefined;
        await user.save();
      }
    }
  }

  res.json({ ok: true });

}));


router.post('/reset-password', wrap(async (req, res) => {

  const token = String(req.body?.token || '');
  const password = req.body?.password;

  if (!/^[a-f0-9]{64}$/.test(token)) {
    return fail(res, 400, 'INVALID_RESET_TOKEN');
  }

  const strong =
    typeof password === 'string' &&
    password.length >= 8 &&
    password.length <= 100 &&
    /[a-z]/.test(password) &&
    /[A-Z]/.test(password) &&
    /\d/.test(password) &&
    /[^A-Za-z0-9]/.test(password);

  if (!strong) {
    return fail(res, 400, 'PASSWORD_RULES');
  }

  const user = await User.findOne({
    'passwordReset.hash': hashToken(token),
    'passwordReset.expiresAt': { $gt: new Date() }
  });

  if (!user) {
    return fail(res, 400, 'INVALID_RESET_TOKEN');
  }

  user.passwordHash = await bcrypt.hash(password, 12);
  user.passwordReset = undefined;

  await user.save();

  res.json({ ok: true });

}));
// ==========================================
// CURRENT USER
// ==========================================

router.get('/me', protect, (req, res) => {

  res.json({

    user: req.user.toPublic()

  });

});


export default router;