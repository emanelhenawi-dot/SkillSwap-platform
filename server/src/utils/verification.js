import { hashToken, randomCode } from './helpers.js';

import {
  sendMail,
  verifyCodeEmail
} from './mailer.js';


const CODE_TTL_MS = 10 * 60 * 1000;

const RESEND_MS = 60 * 1000;

const MAX_ATTEMPTS = 5;


export async function issueEmailCode(user) {

  const code = randomCode();

  user.emailCode = {

    hash: hashToken(code),

    expiresAt: new Date(
      Date.now() + CODE_TTL_MS
    ),

    sentAt: new Date(),

    attempts: 0

  };

  await user.save();

  try {

    await sendMail(
      verifyCodeEmail({
        to: user.email,
        code
      })
    );

  } catch (error) {

    user.emailCode = undefined;

    await user.save();

    throw error;

  }

}


export async function verifyEmailCode(user, code) {

  const record = user.emailCode;

  if (!record) {
    return 'CODE_NOT_FOUND';
  }

  if (record.expiresAt.getTime() < Date.now()) {

    user.emailCode = undefined;

    await user.save();

    return 'CODE_EXPIRED';

  }

  if (record.attempts >= MAX_ATTEMPTS) {

    return 'TOO_MANY_ATTEMPTS';

  }

  const submittedHash = hashToken(code);

  if (submittedHash !== record.hash) {

    record.attempts += 1;

    await user.save();

    return 'INVALID_CODE';

  }

  user.emailVerified = true;

  user.emailCode = undefined;

  await user.save();

  return 'VERIFIED';

}


export const canResend = (user) => {

  return (
    !user.emailCode?.sentAt ||
    Date.now() - user.emailCode.sentAt.getTime() >= RESEND_MS
  );

};