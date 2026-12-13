
import mongoose from 'mongoose';

const parentLinkSchema = new mongoose.Schema({
  guardian: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    required: true,
    index: true
  },

  student: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    required: true,
    index: true
  },

  status: {
    type: String,
    enum: [
      'pending_guardian',
      'pending_student',
      'active',
      'rejected',
      'revoked'
    ],
    default: 'pending_guardian',
    index: true
  },

  initiatedBy: {
    type: String,
    enum: ['guardian', 'student'],
    required: true
  },

  guardianApprovedAt: Date,
  studentApprovedAt: Date,

  consentVersion: {
    type: String,
    default: '1.0'
  },

  createdAt: {
    type: Date,
    default: Date.now
  }
}, {
  timestamps: true
});

parentLinkSchema.index(
  { guardian: 1, student: 1 },
  { unique: true }
);

export default mongoose.model(
  'ParentLink',
  parentLinkSchema
);
