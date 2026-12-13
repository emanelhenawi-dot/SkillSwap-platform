
import mongoose from 'mongoose';

const learningPlanSchema = new mongoose.Schema({

  user: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    required: true,
    index: true
  },

  goal: {
    type: String,
    required: true,
    maxlength: 300
  },

  currentLevel: {
    type: String,
    enum: ['beginner', 'intermediate', 'advanced'],
    default: 'beginner'
  },

  stages: [{
    title: String,
    description: String,
    topics: [String],
    completionCriteria: [String],
    completed: {
      type: Boolean,
      default: false
    }
  }],

  nextStep: String,

  status: {
    type: String,
    enum: ['active', 'completed', 'archived'],
    default: 'active'
  },

  generatedAt: {
    type: Date,
    default: Date.now
  }

}, {
  timestamps: true
});

export default mongoose.model(
  'LearningPlan',
  learningPlanSchema
);
