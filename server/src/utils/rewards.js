import User from '../models/User.js';
import Transaction from '../models/Transaction.js';

export const FIRST_LOGIN_POINTS = Number(process.env.FIRST_LOGIN_POINTS || 1);

// نقطة أول تسجيل دخول للطالب: العلم signupRewardGranted بيتقلب ذرّياً (مرة واحدة بس)
export async function grantFirstLoginReward(user) {
  if (!user || user.role !== 'user' || !user.emailVerified) return null;

  const rewarded = await User.findOneAndUpdate(
    { _id: user._id, signupRewardGranted: { $ne: true } },
    { $inc: { points: FIRST_LOGIN_POINTS }, $set: { signupRewardGranted: true } },
    { new: true }
  );
  if (!rewarded) return null;

  await Transaction.create({
    user: rewarded._id,
    type: 'signup_reward',
    amount: FIRST_LOGIN_POINTS,
    note: 'First login reward'
  }).catch((e) => console.error('first login reward ledger:', e.message));

  user.points = rewarded.points;
  return rewarded;
}