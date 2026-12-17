import mongoose from 'mongoose';

const { Schema } = mongoose;

const analysisSchema = new Schema({
  status: {
    type: String,
    enum: ['queued', 'running', 'done', 'failed'],
    default: 'queued'
  },
  error: String,
  at: Date,
  durationSource: String,
  transcriptSource: String,
  audioOk: Boolean,
  audioScore: Number,
  audioIssues: [String],
  detectedLanguage: String,
  subject: String,
  level: String,
  summary: String,
  keyTopics: [String],

  // جودة الصوت/الصورة المقاسة بـ ffmpeg
  media: Schema.Types.Mixed,
  mediaScore: Number,
  mediaVerdict: String,

  // دقة اللغة
  languageMatch: Boolean,
  languageScore: Number,
  languageIssues: [String],

  // هل الفيديو فاضي / بيضيّع وقت؟
  substanceScore: Number,
  wordsPerMinute: Number,
  speechRatio: Number,
  emptyVerdict: { type: String, enum: ['ok', 'low_value', 'empty'], default: 'ok' },
  emptyReasons: [String],

  flags: [Schema.Types.Mixed],
  warnings: [String],
  similar: [{
    video: { type: Schema.Types.ObjectId, ref: 'Video' },
    title: String,
    score: Number
  }]
}, { _id: false });

// بنك الأسئلة: كل سؤال ليه نافذة (from → to). وقت ظهوره بيتحدد عشوائي لكل طالب (WatchSession.plan)
const checkpointSchema = new Schema({
  at: { type: Number, required: true },
  from: { type: Number, required: true },
  to: Number,
  source: { type: String, enum: ['creator', 'ai'], default: 'ai' },
  chunk: Number,
  question: { type: String, required: true },
  options: {
    type: [String],
    validate: v => v.length === 4
  },
  correctIndex: {
    type: Number,
    min: 0,
    max: 3,
    required: true
  },
  explanation: String
});

const videoSchema = new Schema({
  title: {
    type: String,
    required: true,
    trim: true,
    maxlength: 120
  },

  description: {
    type: String,
    default: '',
    maxlength: 1000
  },

  creator: {
    type: Schema.Types.ObjectId,
    ref: 'User',
    required: true
  },

  status: {
    type: String,
    enum: ['pending', 'accepted', 'rejected', 'under_review'],
    default: 'pending'
  },

  aiNotes: String,

  filePath: {
    type: String,
    select: false
  },

  slidesPath: {
    type: String,
    select: false
  },

  slidesName: String,
  // رسوم الرفع (نقطة لكل ساعة) وهل اتردت
  uploadFee: { type: Number, default: 0 },
  uploadFeeRefunded: { type: Boolean, default: false },
  // التقييمات والمراجعة (FR13/14)
  ratingAvg: { type: Number, default: 0 },
  ratingCount: { type: Number, default: 0 },
  frozenPoints: { type: Number, default: 0 },
  underReviewAt: Date,
  underReviewReason: String,

  // أول إطار من الفيديو (اسم ملف داخل مجلد الرفع)
  thumbPath: {
    type: String,
    select: false
  },

  fileSize: Number,

  ownership: {
    confirmed: Boolean,
    at: Date
  },

  analysis: {
    type: analysisSchema,
    default: () => ({})
  },

  reviewNote: {
    type: String,
    default: ''
  },

  provider: {
    type: String,
    enum: ['file'],
    default: 'file'
  },

  durationSec: {
    type: Number,
    min: 30,
    
  },

  language: {
    type: String,
    enum: ['ar', 'en'],
    default: 'ar'
  },
  acceptRewardGranted: { type: Boolean, default: false },
  transcript: {
    type: String,
    select: false
  },

  checkpoints: {
    type: [checkpointSchema],
    default: []
  }

}, { timestamps: true });

videoSchema.index({ status: 1, createdAt: -1 });
videoSchema.index({ creator: 1, createdAt: -1 });

export default mongoose.model('Video', videoSchema);