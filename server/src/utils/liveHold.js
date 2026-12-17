import LiveSession from '../models/LiveSession.js';
import Setting from '../models/Setting.js';
import Transaction from '../models/Transaction.js';
import User from '../models/User.js';
import { credit } from './ledger.js';

// نقاط حجز اللايف: 3 تتحجز من صاحب الطلب، وبعد انعقاد الجلسة 2 للطرف اللي وافق و1 للخزينة
export const LIVE_HOLD_POINTS = 3;
export const LIVE_PEER_SHARE = 2;
export const LIVE_TREASURY_SHARE = 1;
// أقل مدة فعلية (بالثواني) تعتبر الجلسة اتعقدت؛ أقل من كده بتترد النقاط لصاحب الطلب
export const LIVE_MIN_HELD_SEC = 120;

const requesterOf = (s) => (s.initiatedBy === 'student' ? s.student : s.creator);
const peerOf = (s) => (s.initiatedBy === 'student' ? s.creator : s.student);

// رد الـ 3 نقاط لصاحب الطلب (مرة واحدة بس: تغيير holdStatus ذرّي)
export async function refundHold(id, { force = false } = {}) {
  const allowed = force ? ['declined', 'cancelled', 'ended'] : ['declined', 'cancelled'];
  const s = await LiveSession.findOneAndUpdate(
    { _id: id, holdStatus: 'held', status: { $in: allowed } },
    { $set: { holdStatus: 'refunded' } },
    { new: true }
  );
  if (!s) return null;
  const u = await credit(s.holdBy, s.holdPoints, 'live_refund', `Live session refund: ${s.topic}`);
  if (!u) {
    await LiveSession.updateOne({ _id: s._id }, { $set: { holdStatus: 'held' } });
    return null;
  }
  return s;
}

// بعد انعقاد الجلسة: 2 للطرف اللي وافق، 1 للخزينة (مرة واحدة بس)
export async function settleHold(id) {
  const s = await LiveSession.findOneAndUpdate(
    { _id: id, holdStatus: 'held', status: 'ended' },
    { $set: { holdStatus: 'settled' } },
    { new: true }
  );
  if (!s) return null;
  const paid = await credit(peerOf(s), LIVE_PEER_SHARE, 'live_earn', `Live session: ${s.topic}`);
  if (!paid) {
    await LiveSession.updateOne({ _id: s._id }, { $set: { holdStatus: 'held' } });
    return null;
  }
  // جلسة لايف 1-1 مؤهِّلة بتفك إيقاف رفع الفيديو عن المبدع (FR27)
  await User.updateOne({ _id: s.creator, uploadSuspended: true }, { $set: { uploadSuspended: false, confirmedNegatives: 0 } });
  
  await Setting.updateOne(
    { key: 'treasury' },
    { $inc: { 'value.balance': LIVE_TREASURY_SHARE } },
    { upsert: true }
  );
  await Transaction.create({ user: null, type: 'treasury_in', amount: LIVE_TREASURY_SHARE, note: `Live session: ${s.topic}` });
  return s;
}

// عند انتهاء الجلسة: لو اتعقدت فعلاً تتسوّى، وإلا تترد
export async function finalizeHold(s) {
  const secs = s.startedAt && s.endedAt ? (s.endedAt.getTime() - s.startedAt.getTime()) / 1000 : 0;
  if (secs >= LIVE_MIN_HELD_SEC) return settleHold(s._id);
  return refundHold(s._id, { force: true });
}

export { requesterOf, peerOf };