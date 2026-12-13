
import express from 'express';
import mongoose from 'mongoose';
import { protect } from '../middleware/auth.js';
import User from '../models/User.js';
import ParentLink from '../models/ParentLink.js';

import { wrap } from '../utils/helpers.js';

// استخدمي نفس middleware المصادقة الموجود
// في account.js، ولا تسمحي بالوصول دون تسجيل دخول.

const router = express.Router();

router.use(protect);

function getRole(user) {
  return user.role;
}

// الطالب يرسل طلب ربط إلى ولي أمره باستخدام البريد الإلكتروني.
router.post('/request', wrap(async (req, res) => {
  const email = String(req.body.email || '')
    .trim()
    .toLowerCase();

  if (!email) {
    return res.status(400).json({
      code: 'EMAIL_REQUIRED'
    });
  }

  const student = await User.findById(req.user._id);

  if (!student || student.role !== 'user') {
    return res.status(403).json({
      code: 'STUDENT_ONLY'
    });
  }

  const guardian = await User.findOne({
    email,
    role: 'parent',
    emailVerified: true
  });

  if (!guardian) {
    return res.status(404).json({
      code: 'GUARDIAN_NOT_FOUND'
    });
  }

  if (String(guardian._id) === String(student._id)) {
    return res.status(400).json({
      code: 'INVALID_LINK'
    });
  }

  const existing = await ParentLink.findOne({
    guardian: guardian._id,
    student: student._id
  });

  if (existing?.status === 'active') {
    return res.status(409).json({
      code: 'ALREADY_LINKED'
    });
  }

  if (existing?.status?.startsWith('pending')) {
    return res.status(409).json({
      code: 'REQUEST_PENDING'
    });
  }

  const link = await ParentLink.findOneAndUpdate(
    {
      guardian: guardian._id,
      student: student._id
    },
    {
      $set: {
        status: 'pending_guardian',
        initiatedBy: 'student',
        guardianApprovedAt: null,
        studentApprovedAt: new Date()
      }
    },
    {
      upsert: true,
      new: true
    }
  );

  res.status(201).json({
    success: true,
    requestId: link._id,
    status: link.status
  });
}));

// ولي الأمر يوافق على الطلب.
router.post('/:id/approve-guardian',
  wrap(async (req, res) => {
    const link = await ParentLink.findOne({
      _id: req.params.id,
      guardian: req.user._id,
      status: 'pending_guardian'
    });

    if (!link) {
      return res.status(404).json({
        code: 'REQUEST_NOT_FOUND'
      });
    }

    link.guardianApprovedAt = new Date();
    link.status = 'active';

    await link.save();

    res.json({
      success: true,
      status: link.status
    });
  })
);

// الطالب يوافق على طلب بدأه ولي الأمر.
router.post('/:id/approve-student',
  wrap(async (req, res) => {
    const link = await ParentLink.findOne({
      _id: req.params.id,
      student: req.user._id,
      status: 'pending_student'
    });

    if (!link) {
      return res.status(404).json({
        code: 'REQUEST_NOT_FOUND'
      });
    }

    link.studentApprovedAt = new Date();
    link.status = 'active';

    await link.save();

    res.json({
      success: true,
      status: link.status
    });
  })
);

// ولي الأمر يعرض الأبناء المرتبطين به.
router.get('/my-students',
  wrap(async (req, res) => {
    if (getRole(req.user) !== 'parent') {
      return res.status(403).json({
        code: 'PARENT_ONLY'
      });
    }

    const links = await ParentLink.find({
      guardian: req.user._id,
      status: 'active'
    })
      .populate(
        'student',
        'name email avatarPath'
      )
      .lean();

    res.json({
      students: links.map(link => ({
        linkId: link._id,
        id: link.student._id,
        name: link.student.name,
        email: link.student.email,
        avatarAvailable: !!link.student.avatarPath
      }))
    });
  })
);

// الطالب يعرض أولياء أموره.
router.get('/my-guardians',
  wrap(async (req, res) => {
    if (getRole(req.user) !== 'user') {
      return res.status(403).json({
        code: 'STUDENT_ONLY'
      });
    }

    const links = await ParentLink.find({
      student: req.user._id,
      status: 'active'
    })
      .populate(
        'guardian',
        'name email'
      )
      .lean();

    res.json({
      guardians: links.map(link => ({
        linkId: link._id,
        id: link.guardian._id,
        name: link.guardian.name,
        email: link.guardian.email
      }))
    });
  })
);

// الطلبات المنتظرة لدى ولي الأمر.
router.get('/pending',
  wrap(async (req, res) => {
    if (getRole(req.user) !== 'parent') {
      return res.status(403).json({
        code: 'PARENT_ONLY'
      });
    }

    const requests = await ParentLink.find({
      guardian: req.user._id,
      status: 'pending_guardian'
    })
      .populate('student', 'name email')
      .lean();

    res.json({ requests });
  })
);

// رفض الطلب.
router.post('/:id/reject',
  wrap(async (req, res) => {
    const link = await ParentLink.findOneAndUpdate(
      {
        _id: req.params.id,
        guardian: req.user._id,
        status: 'pending_guardian'
      },
      {
        $set: { status: 'rejected' }
      },
      { new: true }
    );

    if (!link) {
      return res.status(404).json({
        code: 'REQUEST_NOT_FOUND'
      });
    }

    res.json({
      success: true,
      status: link.status
    });
  })
);

// إلغاء الربط.
router.delete('/:id',
  wrap(async (req, res) => {
    const link = await ParentLink.findOne({
      _id: req.params.id,
      $or: [
        { guardian: req.user._id },
        { student: req.user._id }
      ],
      status: 'active'
    });

    if (!link) {
      return res.status(404).json({
        code: 'LINK_NOT_FOUND'
      });
    }

    link.status = 'revoked';

    await link.save();

    res.json({ success: true });
  })
);

router.post('/invite-student',
  wrap(async (req, res) => {
    if (req.user.role !== 'parent') {
      return res.status(403).json({
        code: 'PARENT_ONLY'
      });
    }

    const email = String(req.body.email || '')
      .trim()
      .toLowerCase();

    if (!email) {
      return res.status(400).json({
        code: 'EMAIL_REQUIRED'
      });
    }

    const student = await User.findOne({
      email,
      role: 'user',
      emailVerified: true
    });

    if (!student) {
      return res.status(404).json({
        code: 'STUDENT_NOT_FOUND'
      });
    }

    const existing = await ParentLink.findOne({
      guardian: req.user._id,
      student: student._id
    });

    if (existing?.status === 'active') {
      return res.status(409).json({
        code: 'ALREADY_LINKED'
      });
    }

    if (existing?.status?.startsWith('pending')) {
      return res.status(409).json({
        code: 'REQUEST_PENDING'
      });
    }

    const link = await ParentLink.findOneAndUpdate(
      {
        guardian: req.user._id,
        student: student._id
      },
      {
        $set: {
          status: 'pending_student',
          initiatedBy: 'guardian',
          guardianApprovedAt: new Date(),
          studentApprovedAt: null
        }
      },
      {
        upsert: true,
        new: true
      }
    );

    res.status(201).json({
      success: true,
      requestId: link._id,
      status: link.status
    });
  })
);

// الطالب يرى طلبات أولياء الأمور.
router.get('/incoming',
  wrap(async (req, res) => {
    if (req.user.role !== 'user') {
      return res.status(403).json({
        code: 'STUDENT_ONLY'
      });
    }

    const requests = await ParentLink.find({
      student: req.user._id,
      status: 'pending_student'
    })
      .populate('guardian', 'name email')
      .lean();

    res.json({
      requests: requests.map(link => ({
        id: link._id,
        guardianName: link.guardian.name,
        guardianEmail: link.guardian.email
      }))
    });
  })
);

export default router;
