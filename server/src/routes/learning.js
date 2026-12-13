
import { Router } from 'express';

import { protect, allow } from '../middleware/auth.js';

import LearningPlan from '../models/LearningPlan.js';

import { fail, wrap } from '../utils/helpers.js';

const router = Router();

router.use(protect, allow('user'));

// حفظ خطة تعلم جديدة
router.post('/plans', wrap(async (req, res) => {

  const {
    goal,
    currentLevel,
    stages,
    nextStep
  } = req.body || {};

  if (
    typeof goal !== 'string' ||
    goal.trim().length < 3 ||
    goal.length > 300 ||
    !Array.isArray(stages) ||
    stages.length < 1 ||
    stages.length > 15
  ) {
    return fail(res, 400, 'INVALID_INPUT');
  }

  const safeStages = stages.map(stage => ({
    title: String(stage.title || '').slice(0, 150),
    description: String(stage.description || '').slice(0, 500),
    topics: Array.isArray(stage.topics)
      ? stage.topics.slice(0, 10).map(x => String(x).slice(0, 100))
      : [],
    completionCriteria: Array.isArray(stage.completion_criteria)
      ? stage.completion_criteria.slice(0, 10).map(x => String(x).slice(0, 150))
      : [],
    completed: false
  }));

  const plan = await LearningPlan.create({
    user: req.user._id,
    goal: goal.trim(),
    currentLevel: [
      'beginner',
      'intermediate',
      'advanced'
    ].includes(currentLevel) ? currentLevel : 'beginner',
    stages: safeStages,
    nextStep: String(nextStep || '').slice(0, 300)
  });

  res.status(201).json({
    success: true,
    plan
  });

}));

// عرض خطط المستخدم فقط
router.get('/plans', wrap(async (req, res) => {

  const plans = await LearningPlan.find({
    user: req.user._id
  }).sort('-createdAt').limit(20);

  res.json({ plans });

}));

// تحديث حالة مرحلة
router.patch('/plans/:planId/stages/:stageIndex',
  wrap(async (req, res) => {

    const index = Number(req.params.stageIndex);

    if (!Number.isInteger(index) || index < 0 || index > 14) {
      return fail(res, 400, 'INVALID_STAGE');
    }

    const plan = await LearningPlan.findOne({
      _id: req.params.planId,
      user: req.user._id
    });

    if (!plan || !plan.stages[index]) {
      return fail(res, 404, 'PLAN_NOT_FOUND');
    }

    plan.stages[index].completed =
      req.body.completed === true;

    if (plan.stages.every(s => s.completed)) {
      plan.status = 'completed';
    } else if (plan.status === 'completed') {
      plan.status = 'active';
    }

    await plan.save();

    res.json({
      success: true,
      plan
    });

  })
);

export default router;
