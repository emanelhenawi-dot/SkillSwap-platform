import { Router } from 'express';
import { protect, allow } from '../middleware/auth.js';
import { fail, wrap } from '../utils/helpers.js';
import { aiFraudMetrics, aiFraudSamples, aiFraudPredict } from '../utils/ai.js';

const router = Router();
router.use(protect, allow('admin'));

// Decision support only: nothing here freezes accounts or touches payments.
function aiError(res, e) {
  console.error('Fraud lab error:', e.message);
  if (/not trained/i.test(e.message)) return fail(res, 503, 'FRAUD_MODEL_NOT_TRAINED');
  return fail(res, 502, 'AI_UNAVAILABLE');
}

router.get('/metrics', wrap(async (_req, res) => {
  try { res.json((await aiFraudMetrics()).data); } catch (e) { aiError(res, e); }
}));

router.get('/samples', wrap(async (_req, res) => {
  try { res.json({ samples: (await aiFraudSamples()).data }); } catch (e) { aiError(res, e); }
}));

router.post('/predict', wrap(async (req, res) => {
  const tx = req.body?.transaction;
  const valid = tx && typeof tx === 'object' && !Array.isArray(tx)
    && Object.keys(tx).length > 0 && Object.keys(tx).length <= 40
    && Object.values(tx).every((v) => typeof v === 'number' && Number.isFinite(v));
  if (!valid) return fail(res, 400, 'INVALID_INPUT');
  try { res.json((await aiFraudPredict(tx)).data); } catch (e) { aiError(res, e); }
}));

export default router;