import 'dotenv/config';

import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import rateLimit from 'express-rate-limit';
import mongoose from 'mongoose';
import bcrypt from 'bcryptjs';
import learningRoutes from './src/routes/learning.js';
import User from './src/models/User.js';

// Routes
import authRoutes from './src/routes/auth.js';
import accountRoutes from './src/routes/account.js';
import parentRoutes from './src/routes/parent.js';
import studentRoutes from './src/routes/student.js';
import adminRoutes from './src/routes/admin.js';
import walletRoutes from './src/routes/wallet.js';
import videoRoutes from './src/routes/videos.js';
import aiRoutes from './src/routes/ai.js';
import skillRequestRoutes from './src/routes/skillRequests.js';
import paymentWebhookRoutes from './src/routes/paymentWebhooks.js';
import fraudLabRoutes from './src/routes/fraudLab.js';
import ratingRoutes from './src/routes/ratings.js';
import creatorStatsRoutes from './src/routes/creatorStats.js';
import mediaRoutes from './src/routes/mediaStream.js';
import creatorRoutes from './src/routes/creators.js';
import liveRoutes, { startLiveSweeper } from './src/routes/live.js';
import { recoverLiveAnalyses } from './src/utils/liveAnalysis.js';
import { recoverStuckAnalyses } from './src/utils/videoAnalysis.js';
import { chunks } from './src/utils/uploads.js';
const app = express();
app.set('trust proxy', 1);
import parentLinksRouter from './src/routes/parentLinks.js';

app.use('/api/parent-links', parentLinksRouter);

// ==========================================
// SECURITY
// ==========================================

app.use(helmet());
const ALLOWED_ORIGINS = (process.env.CLIENT_URL || 'http://localhost:5173')
  .split(',').map((x) => x.trim().replace(/\/+$/, '')).filter(Boolean);

app.use(cors({
  origin: (origin, cb) => cb(null, !origin || ALLOWED_ORIGINS.includes(origin)),
  credentials: true
}));

app.use(express.json({
  limit: '1mb'
}));

// ==========================================
// HEALTH CHECK
// ==========================================

app.get('/api/health', (req, res) => {
  res.json({
    success: true,
    message: 'SkillSwap API is running',
    database: mongoose.connection.readyState === 1
      ? 'connected'
      : 'disconnected'
  });
});

// ==========================================
// RATE LIMITING
// ==========================================

const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 30,
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    code: 'TOO_MANY_REQUESTS'
  }
});

// ==========================================
// AUTHENTICATION
// ==========================================

app.use(
  '/api/auth',
  authLimiter,
  authRoutes
);

// ==========================================
// ACCOUNT
// ==========================================

app.use(
  '/api/account',
  accountRoutes
);

// ==========================================
// PARENT
// ==========================================

app.use(
  '/api/parent',
  parentRoutes
);

// ==========================================
// STUDENT
// ==========================================

app.use(
  '/api/student',
  studentRoutes
);
app.use(
  '/api/learning',
  learningRoutes
);

// ==========================================
// ADMIN
// ==========================================
app.use('/api/admin/fraud-lab', fraudLabRoutes);
app.use(
  '/api/admin',
  adminRoutes
);

// ==========================================
// WALLET
// ==========================================

app.use(
  '/api/wallet',
  walletRoutes
);

// ==========================================
// VIDEOS
// ==========================================
app.use('/api/media', mediaRoutes);
app.use(
  '/api/videos',
  videoRoutes
);

// ==========================================
// AI
// ==========================================

app.use(
  '/api/ai',
  aiRoutes
);

// ==========================================
// SKILL REQUESTS
// ==========================================

app.use(
  '/api/skill-requests',
  skillRequestRoutes
);
app.use('/api/creators', creatorRoutes);
app.use('/api/ratings', ratingRoutes);
app.use('/api/creator-stats', creatorStatsRoutes);
app.use('/api/live', liveRoutes);
app.use('/api/webhooks', paymentWebhookRoutes);

app.get('/', (req, res) => res.json({ success: true, message: 'API is working' }));

// ==========================================
// NOT FOUND
// ==========================================

app.use((req, res) => {
  res.status(404).json({
    code: 'ROUTE_NOT_FOUND'
  });
});

// ==========================================
// GLOBAL ERROR HANDLER
// ==========================================

app.use((err, req, res, next) => {
  console.error('SERVER ERROR:', err);

  if (res.headersSent) {
    return next(err);
  }

  res.status(err.status || 500).json({
    success: false,
    code: err.code || 'SERVER_ERROR'
  });
});

// ==========================================
// ADMIN SEED
// ==========================================

async function seedAdmin() {
  const email = process.env.ADMIN_EMAIL;
  const password = process.env.ADMIN_PASSWORD;

  if (!email || !password) {
    console.warn(
      'Admin credentials not configured.'
    );
    return;
  }

  const existing = await User.findOne({
    email: email.toLowerCase()
  });

  if (existing) {
    return;
  }

  const admin = await User.create({
    name: 'SkillSwap Administrator',
    email: email.toLowerCase(),
    role: 'admin',
    emailVerified: true,
    passwordHash: await bcrypt.hash(
      password,
      12
    )
  });

  console.log(
    'Admin created:',
    admin.email
  );
}

// ==========================================
// DATABASE + SERVER START
// ==========================================

process.on('unhandledRejection', (e) => console.error('unhandledRejection:', e));
process.on('uncaughtException', (e) => console.error('uncaughtException:', e));
mongoose.connection.on('disconnected', () => console.warn('MongoDB disconnected - driver will retry'));
mongoose.connection.on('reconnected', () => console.log('MongoDB reconnected'));

async function connectDb() {
  for (let i = 1; ; i++) {
    try {
      await mongoose.connect(process.env.MONGO_URI, { serverSelectionTimeoutMS: 10_000 });
      return;
    } catch (e) {
      console.error(`MongoDB connect failed (attempt ${i}):`, e.message);
      await new Promise((ok) => setTimeout(ok, Math.min(30_000, i * 3000)));
    }
  }
}

async function startServer() {
  if (!process.env.MONGO_URI) throw new Error('MONGO_URI is missing');
  if (!process.env.JWT_SECRET) throw new Error('JWT_SECRET is missing');

  const PORT = process.env.PORT || 5000;
  const server = app.listen(PORT, () => console.log(`SkillSwap API running on http://localhost:${PORT}`));
  server.setTimeout(0);
  server.keepAliveTimeout = 65_000;
  server.headersTimeout = 66_000;

  const shutdown = (sig) => {
    console.log(`${sig} received, shutting down…`);
    server.close(() => mongoose.connection.close().finally(() => process.exit(0)));
    setTimeout(() => process.exit(0), 30_000).unref();
  };
  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));

  await connectDb();
  console.log('MongoDB connected successfully');
  await seedAdmin();

  await recoverStuckAnalyses().catch((e) => console.error('recoverStuckAnalyses:', e.message));
  const sweep = () => chunks.sweep().then((n) => n && console.log(`Removed ${n} abandoned upload parts`)).catch(() => {});
  sweep();
  setInterval(sweep, 60 * 60 * 1000).unref();
  await recoverLiveAnalyses().catch((e) => console.error('recoverLiveAnalyses:', e.message));
  startLiveSweeper();
}
startServer().catch((e) => {
  console.error('Failed to start SkillSwap:', e);
  process.exit(1);
});

export default app;