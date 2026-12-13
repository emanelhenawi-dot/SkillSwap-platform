import { Router } from 'express';

import bcrypt from 'bcryptjs';

import User from '../models/User.js';

import { parseNationalId } from '../utils/nationalId.js';
import mongoose from 'mongoose';
import Transaction from '../models/Transaction.js';
import {
  fail,
  wrap,
  signToken
} from '../utils/helpers.js';

import { verifyGoogle } from '../utils/google.js';

import { linkParentChild } from '../utils/family.js';

import {
  sendMail,
  guardianEmail
} from '../utils/mailer.js';

import {
  issueEmailCode,
  verifyEmailCode,
  canResend
} from '../utils/verification.js';

import { protect } from '../middleware/auth.js';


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

if (req.user.role === 'user') {
  const dbSession = await mongoose.startSession();

  try {
    await dbSession.withTransaction(async () => {
      const rewarded = await User.findOneAndUpdate(
        {
          _id: req.user._id,
          signupRewardGranted: false
        },
        {
          $inc: { points: 1 },
          $set: { signupRewardGranted: true }
        },
        {
          new: true,
          session: dbSession
        }
      );

      if (rewarded) {
        await Transaction.create([{
          user: rewarded._id,
          type: 'signup_reward',
          amount: 1,
          note: 'First verified account reward'
        }], {
          session: dbSession
        });
      }
    });
  } finally {
    await dbSession.endSession();
  }
}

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

  res.json({

    token: signToken(user),

    user: user.toPublic()

  });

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