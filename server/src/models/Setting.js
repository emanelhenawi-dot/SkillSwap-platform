import mongoose from 'mongoose';

// videoCost = سعر مشاهدة الساعة الواحدة (والباقي بيتقسم بين المبدع والخزينة)، uploadFee = رسوم رفع الساعة الواحدة
export const DEFAULT_ECONOMY = { videoCost: 1, creatorShare: 0.5, treasuryShare: 0.5, uploadFee: 1 };

export default mongoose.model(
  'Setting',
  new mongoose.Schema({ key: { type: String, unique: true }, value: mongoose.Schema.Types.Mixed })
);