import mongoose from 'mongoose';

const { Schema } = mongoose;
// رابط إعادة تعيين كلمة المرور (بنخزّن hash بس مش التوكن نفسه)
const passwordResetSchema = new Schema({
  hash: String,
  expiresAt: Date,
  sentAt: Date
}, { _id: false });
const emailCodeSchema = new Schema({
  hash: String,
  expiresAt: Date,
  sentAt: Date,
  attempts: {
    type: Number,
    default: 0
  }
}, { _id: false });


const userSchema = new Schema(
  {
    name: {
      type: String,
      required: true,
      trim: true,
      maxlength: 100
    },

    email: {
      type: String,
      required: true,
      unique: true,
      lowercase: true,
      trim: true
    },

    phone: String,
    avatarPath: {
      type: String,
      default: null,
      select: false
    },

    signupRewardGranted: {
      type: Boolean,
      default: false
    },

    nationalId: {
      type: String,
      unique: true,
      sparse: true
    },

    passwordHash: String,

    googleId: String,

    role: {
      type: String,
      enum: ['user', 'parent', 'admin'],
      default: 'user'
    },

    birthDate: Date,

    isMinor: {
      type: Boolean,
      default: false
    },

    emailVerified: {
      type: Boolean,
      default: true
    },

    emailCode: {
      type: emailCodeSchema,
      default: undefined
    },

    passwordReset: {
      type: passwordResetSchema,
      default: undefined
    },
    guardian: {
      email: String,
      phone: String,
      nationalId: String
    },

    parents: [{
      type: Schema.Types.ObjectId,
      ref: 'User'
    }],

    children: [{
      type: Schema.Types.ObjectId,
      ref: 'User'
    }],

    pendingChildren: [{
      email: String,
      nationalId: String
    }],

    points: {
      type: Number,
      default: 0,
      min: 0
    },

    learningProfile: {
      goals: {
        type: [String],
        default: []
      },

      interests: {
        type: [String],
        default: []
      },

      skillsOffered: {
        type: [String],
        default: []
      },

      skillsWanted: {
        type: [String],
        default: []
      },

      currentLevel: {
        type: String,
        enum: [
          'beginner',
          'intermediate',
          'advanced'
        ],
        default: 'beginner'
      }
    },

    frozen: {
      type: Boolean,
      default: false
    },

    // رصيد مجمّد مؤقتًا بسبب مراجعة تقييمات سلبية (FR14)
    heldPoints: {
      type: Number,
      default: 0
    },

    // إيقاف رفع الفيديوهات بعد تأكيد الأدمن لتقييمات سلبية متكررة (FR27)
    uploadSuspended: {
      type: Boolean,
      default: false
    },

    confirmedNegatives: {
      type: Number,
      default: 0
    }
  },
  {
    timestamps: true
  }
);


userSchema.methods.toPublic = function () {

  return {
    id: this._id,
    name: this.name,
    email: this.email,
    phone: this.phone,
    role: this.role,
    isMinor: this.isMinor,
    emailVerified: this.emailVerified,
    points: this.points,
    heldPoints: this.heldPoints,
    uploadSuspended: this.uploadSuspended,
    frozen: this.frozen
  };

};


export default mongoose.model('User', userSchema);