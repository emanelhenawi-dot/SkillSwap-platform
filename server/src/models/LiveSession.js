import mongoose from 'mongoose';
const { Schema } = mongoose;

const recordingSchema = new Schema({
  rec: { type: String, required: true },
  user: { type: Schema.Types.ObjectId, ref: 'User', required: true },
  role: { type: String, enum: ['student', 'creator'], required: true },
  file: { type: String, required: true },
  parts: { type: Number, default: 0 },
  size: { type: Number, default: 0 },
  startedAt: { type: Date, default: Date.now }
}, { _id: false });

const guardianApprovalSchema = new Schema({
  forUser: { type: Schema.Types.ObjectId, ref: 'User', required: true },
  status: { type: String, enum: ['pending', 'approved', 'declined'], default: 'pending' },
  by: { type: Schema.Types.ObjectId, ref: 'User' },
  at: Date
}, { _id: false });

const analysisSchema = new Schema({
  status: { type: String, enum: ['queued', 'running', 'done', 'failed', 'skipped'], default: 'queued' },
  error: String,
  at: Date,
  summary: String,
  topics: [String],
  language: String,
  transcript: [{ _id: false, role: String, text: String, words: Number }],
  talkShare: { student: Number, creator: Number },
  teachingQuality: Number,
  engagement: Number,
  safetyLevel: { type: String, enum: ['safe', 'review', 'risk'], default: 'safe' },
  safetyFlags: [{ _id: false, type: { type: String }, severity: String, role: String, quote: String }],
  notes: [String]
}, { _id: false });

const schema = new Schema({
  student: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
  creator: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
  initiatedBy: { type: String, enum: ['student', 'creator'], required: true },
  topic: { type: String, trim: true, maxlength: 200, default: '' },
  scheduledAt: { type: Date, required: true },
  durationMin: { type: Number, min: 10, max: 120, default: 30 },

  status: {
    type: String,
    enum: ['pending', 'approved', 'declined', 'cancelled', 'live', 'ended'],
    default: 'pending',
    index: true
  },
  declinedBy: { type: String, enum: ['admin', 'guardian', 'participant'] },

  admin: {
    status: { type: String, enum: ['pending', 'approved', 'declined'], default: 'pending' },
    by: { type: Schema.Types.ObjectId, ref: 'User' },
    at: Date,
    note: { type: String, default: '', maxlength: 300 }
  },
  guardianApprovals: { type: [guardianApprovalSchema], default: [] },

  // موافقة الطرف التاني (اللي اتطلب منه اللايف) قبل ما الطلب يوصل للأدمن
  // من غير default عشان الجلسات القديمة تفضل شغالة
  peer: {
    type: new Schema({
      status: { type: String, enum: ['pending', 'approved', 'declined'], default: 'pending' },
      at: Date
    }, { _id: false }),
    default: undefined
  },

  // حجز النقاط (3) من صاحب الطلب
  holdBy: { type: Schema.Types.ObjectId, ref: 'User' },
  holdPoints: { type: Number, default: 0 },
  holdStatus: { type: String, enum: ['none', 'held', 'refunded', 'settled'], default: 'none' },

  startedAt: Date,
  endedAt: Date,
  endedBy: String,

  recordings: { type: [recordingSchema], default: [] },
  analysis: { type: analysisSchema, default: undefined }
}, { timestamps: true });

schema.index({ status: 1, scheduledAt: 1 });

export default mongoose.model('LiveSession', schema);