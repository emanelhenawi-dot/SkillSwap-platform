import jwt from 'jsonwebtoken';

import User from '../models/User.js';


export const protect = async (req, res, next) => {

  const header = req.headers.authorization || '';

  const token = header.startsWith('Bearer ')
    ? header.slice(7)
    : null;


  if (!token) {

    return res.status(401).json({
      code: 'UNAUTHORIZED'
    });

  }


  try {

    const decoded = jwt.verify(
      token,
      process.env.JWT_SECRET
    );

    const user = await User.findById(decoded.id);

    if (!user) {

      return res.status(401).json({
        code: 'UNAUTHORIZED'
      });

    }


    if (user.frozen) {

      return res.status(403).json({
        code: 'ACCOUNT_FROZEN'
      });

    }


    req.user = user;

    next();

  } catch {

    return res.status(401).json({
      code: 'UNAUTHORIZED'
    });

  }

};


// ==========================================
// VERIFIED EMAIL
// ==========================================

export const verified = (req, res, next) => {

  if (!req.user.emailVerified) {

    return res.status(403).json({
      code: 'EMAIL_NOT_VERIFIED'
    });

  }

  next();

};


// ==========================================
// ROLE PROTECTION
// ==========================================

export const allow = (...roles) => {

  return (req, res, next) => {

    if (!req.user || !roles.includes(req.user.role)) {

      return res.status(403).json({
        code: 'FORBIDDEN'
      });

    }

    if (!req.user.emailVerified) {

      return res.status(403).json({
        code: 'EMAIL_NOT_VERIFIED'
      });

    }

    next();

  };

};