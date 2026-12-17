import mongoose from 'mongoose';
const { Schema } = mongoose;

const star = { type: Number, min: 1, max: 5 };

const ratingSchema = new Schema(
  {
    video: { type: Schema.Types.ObjectId, ref: 'Video' },
    student: { type: Schema.Types.ObjectId, ref: 'User' },
    stars: { type: Number, min: 1, max: 5 },
    // أسئلة المعايير (FR13): الوضوح والدقة والفائدة
    clarity: star,
    accuracy: star,
    usefulness: star,
    comment: { type: String, maxlength: 300 },
    flagged: { type: Boolean, default: false },
    flagReason: String,
  },
  { timestamps: true }
);

// تقييم واحد لكل طالب على كل فيديو
ratingSchema.index({ video: 1, student: 1 }, { unique: true });
ratingSchema.index({ video: 1, createdAt: -1 });

export default mongoose.model('Rating', ratingSchema);