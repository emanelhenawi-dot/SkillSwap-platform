import { Router } from 'express';
import mongoose from 'mongoose';
import SkillRequest from '../models/SkillRequest.js';
import Transaction from '../models/Transaction.js';
import { protect, allow } from '../middleware/auth.js';
import { fail, wrap } from '../utils/helpers.js';
import { debit, credit } from '../utils/ledger.js';

const router = Router();

router.use(protect, allow('user'));

// ================= CREATE REQUEST =================

router.post('/', wrap(async (req, res) => {

  const {
    title,
    description,
    subject,
    language,
    level,
    urgency
  } = req.body || {};

  const urgent = urgency === 'urgent';

  const bounty = urgent ? 5 : 3;

  if (
    String(title || '').trim().length < 3 ||
    String(description || '').trim().length < 10 ||
    !String(subject || '').trim()
  ) {
    return fail(res, 400, 'INVALID_INPUT');
  }

  const user = await debit(
    req.user._id,
    bounty,
    'spend',
    'Skill Request Bounty'
  );

  if (!user) {
    return fail(res, 400, 'INSUFFICIENT_CREDITS');
  }

  try {

    const request = await SkillRequest.create({

      student: req.user._id,

      title: String(title).trim(),

      description: String(description).trim(),

      subject: String(subject).trim(),

      language: language === 'en' ? 'en' : 'ar',

      level: [
        'beginner',
        'intermediate',
        'advanced'
      ].includes(level) ? level : 'beginner',

      urgency: urgent ? 'urgent' : 'regular',

      bounty

    });

    res.status(201).json({

      request,

      balance: user.points

    });

  } catch (error) {

    await credit(
      req.user._id,
      bounty,
      'refund',
      'Skill Request creation failed'
    );

    throw error;

  }

}));

// ================= LIST OPEN REQUESTS =================

router.get('/', wrap(async (req, res) => {

  const requests = await SkillRequest.find({

    status: {
      $in: ['open', 'claimed', 'submitted']
    }

  })

    .populate('student', 'name')

    .populate('creator', 'name')

        .sort({
      urgency: -1,
      bonus: -1,
      createdAt: -1
    })
    .limit(50)
    .lean();

  // مطابقة بسيطة بالكلمات بين طلب المهارة ومهارات/اهتمامات المبدع (مش AI: تقدير سريع)
  const mineTerms = [...(req.user.skillsOffered || []), ...(req.user.interests || [])]
    .map((x) => String(x).toLowerCase().trim()).filter(Boolean);
  for (const r of requests) {
    const text = `${r.title} ${r.subject} ${r.description}`.toLowerCase();
    r.matchScore = mineTerms.filter((t) => text.includes(t)).length;
  }
  

  res.json({ requests });

}));

// ================= MY REQUESTS =================

router.get('/mine', wrap(async (req, res) => {

  const requests = await SkillRequest.find({

    student: req.user._id

  })

    .populate('creator', 'name')

    .sort('-createdAt');

  res.json({ requests });

}));

// ================= CLAIM REQUEST =================

router.post('/:id/claim', wrap(async (req, res) => {

  if (!mongoose.isValidObjectId(req.params.id)) {
    return fail(res, 404, 'NOT_FOUND');
  }

  const request = await SkillRequest.findOneAndUpdate({

    _id: req.params.id,

    status: 'open',

    student: { $ne: req.user._id }

  }, {

    status: 'claimed',

    creator: req.user._id

  }, {

    new: true

  });

  if (!request) {
    return fail(res, 409, 'REQUEST_UNAVAILABLE');
  }

  res.json({ request });

}));

// ================= SUBMIT EXPLANATION =================

router.post('/:id/submit', wrap(async (req, res) => {

  const responseText = String(
    req.body.responseText || ''
  ).trim();

  const responseUrl = String(
    req.body.responseUrl || ''
  ).trim();

  if (
    responseText.length < 10 ||
    responseText.length > 1500
  ) {
    return fail(res, 400, 'INVALID_INPUT');
  }

  if (
    responseUrl &&
    !/^https:\/\//i.test(responseUrl)
  ) {
    return fail(res, 400, 'INVALID_INPUT');
  }

  const request = await SkillRequest.findOneAndUpdate({

    _id: req.params.id,

    creator: req.user._id,

    status: 'claimed'

  }, {

    responseText,

    responseUrl,

    status: 'submitted'

  }, {

    new: true

  });

  if (!request) {
    return fail(res, 409, 'REQUEST_UNAVAILABLE');
  }

  res.json({ request });

}));

// ================= ACCEPT AND DISTRIBUTE BOUNTY =================

router.post('/:id/accept', wrap(async (req, res) => {

  const request = await SkillRequest.findOneAndUpdate({

    _id: req.params.id,

    student: req.user._id,

    status: 'submitted'

  }, {

    status: 'accepted'

  }, {

    new: true

  });

  if (!request) {
    return fail(res, 409, 'REQUEST_UNAVAILABLE');
  }

  // 2/1 للعادي و3/2 للعاجل، وأي مكافأة إضافية بتروح كلها للمبدع
  const baseCreator = request.urgency === 'urgent' ? 3 : 2;
  const creatorShare = baseCreator + (request.bonus || 0);
  const treasuryShare = request.bounty - baseCreator;

  await credit(
    request.creator,
    creatorShare,
    'creator_earn',
    `Skill Request: ${request.title}`
  );

  await Transaction.create({
    user: null,
    type: 'treasury_in',
    amount: treasuryShare,
    note: `Skill Request: ${request.title}`
  });

  res.json({
    success: true,
    creatorShare,
    treasuryShare
  });

}));

// ================= INCREASE BOUNTY (طلب نادر المحتوى) =================

router.post('/:id/increase', wrap(async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.id)) return fail(res, 404, 'NOT_FOUND');
  const amount = Math.round(Number(req.body?.amount) * 100) / 100;
  if (!(amount >= 1 && amount <= 10)) return fail(res, 400, 'INVALID_INPUT');

  const existing = await SkillRequest.findOne({ _id: req.params.id, student: req.user._id, status: 'open' }).select('_id');
  if (!existing) return fail(res, 409, 'REQUEST_UNAVAILABLE');

  const user = await debit(req.user._id, amount, 'spend', 'Skill Request bounty increase');
  if (!user) return fail(res, 400, 'INSUFFICIENT_CREDITS');

  const request = await SkillRequest.findOneAndUpdate(
    { _id: req.params.id, student: req.user._id, status: 'open' },
    { $inc: { bonus: amount } },
    { new: true }
  );
  if (!request) {
    await credit(req.user._id, amount, 'refund', 'Skill Request bounty increase rolled back');
    return fail(res, 409, 'REQUEST_UNAVAILABLE');
  }
  res.json({ request, balance: user.points });
}));

// ================= CANCEL (رد كامل النقاط المحجوزة لو لسه ما اتسلّمش شغل) =================

router.post('/:id/cancel', wrap(async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.id)) return fail(res, 404, 'NOT_FOUND');
  const request = await SkillRequest.findOneAndUpdate(
    { _id: req.params.id, student: req.user._id, status: { $in: ['open', 'claimed'] } },
    { status: 'cancelled' },
    { new: true }
  );
  if (!request) return fail(res, 409, 'REQUEST_UNAVAILABLE');

  const refund = request.bounty + (request.bonus || 0);
  const user = await credit(req.user._id, refund, 'refund', `Skill Request cancelled: ${request.title}`);
  res.json({ success: true, refunded: refund, balance: user?.points });
}));

// ================= RELEASE (المبدع يتنازل عن الطلب فيرجع مفتوح) =================

router.post('/:id/release', wrap(async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.id)) return fail(res, 404, 'NOT_FOUND');
  const request = await SkillRequest.findOneAndUpdate(
    { _id: req.params.id, creator: req.user._id, status: 'claimed' },
    { status: 'open', creator: null },
    { new: true }
  );
  if (!request) return fail(res, 409, 'REQUEST_UNAVAILABLE');
  res.json({ request });
}));

export default router;