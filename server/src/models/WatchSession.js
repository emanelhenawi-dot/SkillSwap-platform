
import mongoose from 'mongoose';

const { Schema } = mongoose;

const answerSchema = new Schema({
  cp: {
    type: Schema.Types.ObjectId,
    required: true
  },

  tries: {
    type: Number,
    default: 0,
    min: 0,
    max: 2
  },

  correct: {
    type: Boolean,
    default: false
  },

  startedAt: Date,
  expiresAt: Date,
  finishedAt: Date,

  retryCount: {
    type: Number,
    default: 0,
    max: 1
  },

  retryRequired: {
    type: Boolean,
    default: false
  },

  rewatchFrom: Number,
  rewatchTo: Number,

  rewatchMaxPosition: {
    type: Number,
    default: 0
  },

  failed: {
    type: Boolean,
    default: false
  }

}, { _id: false });

const schema = new Schema({
  user: {
    type: Schema.Types.ObjectId,
    ref: 'User',
    required: true
  },

  video: {
    type: Schema.Types.ObjectId,
    ref: 'Video',
    required: true
  },

  charged: {
    type: Boolean,
    default: false
  },

  startedAt: Date,

  maxPosition: {
    type: Number,
    default: 0
  },

  lastBeat: Date,

  answers: {
    type: [answerSchema],
    default: []
  },

  completedAt: Date,

  score: Number

}, { timestamps: true });

schema.index(
  { user: 1, video: 1 },
  { unique: true }
);

export default mongoose.model('WatchSession', schema);
