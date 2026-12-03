import mongoose from 'mongoose';
import { upload, sniffOk, removeFiles, MAX_SLIDES_BYTES } from '../utils/uploads.js';
import { mediaUrl } from '../utils/mediaToken.js';
const { Schema } = mongoose;
const analysisSchema = new Schema({
  status: { type: String, enum: ['queued', 'running', 'done', 'failed'], default: 'queued' },
  error: String,
  at: Date,
  durationSource: String,         // probe | client | creator
  transcriptSource: String,       // whisper | creator
  audioOk: Boolean,
  audioScore: Number,
  audioIssues: [String],
  detectedLanguage: String,
  subject: String,
  level: String,
  summary: String,
  flags: [String],
  warnings: [String],
  similar: [{ video: { type: Schema.Types.ObjectId, ref: 'Video' }, title: String, score: Number }],
}, { _id: false });
const checkpointSchema = new Schema({
  at: { type: Number, required: true },        // الثانية اللي الفيديو هيقف فيها
  from: { type: Number, required: true },      // بداية الجزء (لإعادة المشاهدة لو الإجابة غلط)
  question: { type: String, required: true },
  options: { type: [String], validate: (v) => v.length === 4 },
  correctIndex: { type: Number, min: 0, max: 3, required: true },
  explanation: String,
});

export default mongoose.model(
  'Video',
  new Schema(
    {
      title: String,
      description: { type: String, default: '' },
      creator: { type: Schema.Types.ObjectId, ref: 'User' },
      status: { type: String, enum: ['pending', 'accepted', 'rejected', 'under_review'], default: 'pending' },
      aiNotes: String,
      filePath: { type: String, select: false },     // select:false = عمره ما يتبعت للكلاينت
            slidesPath: { type: String, select: false },
                  slidesName: String,                            // الاسم الأصلي، بيظهر للأدمن بس
                        fileSize: Number,
                              ownership: { confirmed: Boolean, at: Date },   // إقرار المبدع إن المحتوى بتاعه

            analysis: { type: Schema.Types.Mixed, default: null }, // AI pre-analysis for the admin
            analysis: { type: analysisSchema, default: () => ({}) },
                  reviewNote: { type: String, default: '' },   // ملاحظة الأدمن للمبدع
            reviewNote: String,                                    // admin's note shown to the creator
      provider: { type: String, enum: ['youtube', 'file'] },
      youtubeId: String,
      url: String,
      durationSec: Number,
      language: { type: String, enum: ['ar', 'en'], default: 'ar' },
      transcript: { type: String, select: false },   // ما بيتعرضش للطلاب
      checkpoints: { type: [checkpointSchema], default: [] },
    },
    { timestamps: true }
  )
);