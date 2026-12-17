import Setting, { DEFAULT_ECONOMY } from '../models/Setting.js';

const r2 = (n) => Math.round(Number(n) * 100) / 100;

export const getEconomy = async () => (await Setting.findOne({ key: 'economy' }))?.value ?? DEFAULT_ECONOMY;

// eco.videoCost = سعر مشاهدة الساعة الواحدة بالنقاط (الافتراضي 1)
const ratePerHour = (eco) => {
  const c = Number(eco?.videoCost);
  return Number.isFinite(c) && c > 0 ? c : DEFAULT_ECONOMY.videoCost;
};

// عدد الساعات الكاملة بس (بيتجاهل الكسور): 1:00 → 1، 1:30 → 1، 1:59 → 1، 2:00 → 2. وأقل حاجة 1
export const wholeHours = (durationSec) => Math.max(1, Math.floor((Number(durationSec) || 0) / 3600));

// سعر مشاهدة الفيديو بالنقاط = عدد ساعاته الكاملة × سعر الساعة
export const videoCostFor = (video, eco) => r2(wholeHours(video?.durationSec) * ratePerHour(eco));

// رسوم رفع الفيديو = عدد ساعاته الكاملة × رسوم الساعة (أقل حاجة ساعة)
export const uploadFeeFor = (durationSec, eco) => {
  const rate = Number.isFinite(Number(eco?.uploadFee)) && Number(eco?.uploadFee) >= 0 ? Number(eco.uploadFee) : DEFAULT_ECONOMY.uploadFee;
  return r2(wholeHours(durationSec) * rate);
};

// تقسيم السعر بين المبدع والخزينة بنسبة إعدادات الأدمن (الافتراضي 50/50)
export const splitCost = (cost, eco) => {
  const rate = ratePerHour(eco);
  const share = Number(eco?.creatorShare);
  const ratio = Number.isFinite(share) && share >= 0 ? Math.min(1, share / rate) : 0.5;
  const creator = r2(cost * ratio);
  return { creator, treasury: r2(cost - creator) };
};