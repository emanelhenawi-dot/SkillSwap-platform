import nodemailer from 'nodemailer';

let transporter;


function getTransporter() {

  if (!process.env.SMTP_USER || !process.env.SMTP_PASS) {
    return null;
  }

  transporter ??= nodemailer.createTransport({

    host: process.env.SMTP_HOST || 'smtp.gmail.com',

    port: Number(process.env.SMTP_PORT) || 587,

    secure: Number(process.env.SMTP_PORT) === 465,

    auth: {
      user: process.env.SMTP_USER,
      pass: process.env.SMTP_PASS
    }

  });

  return transporter;

}


export async function sendMail({
  to,
  subject,
  html
}) {

  const mailer = getTransporter();

  if (!mailer) {

    if (process.env.NODE_ENV === 'production') {
      throw new Error('EMAIL_SERVICE_NOT_CONFIGURED');
    }

    console.log('[DEVELOPMENT EMAIL]', {
      to,
      subject,
      html
    });

    return { development: true };

  }

  await mailer.sendMail({

    from: process.env.MAIL_FROM || process.env.SMTP_USER,

    to,

    subject,

    html

  });

  return { sent: true };

}


const wrapHtml = (body) => `

<div style="
  font-family:Arial,sans-serif;
  max-width:520px;
  margin:auto;
  padding:24px;
  border:1px solid #e0e0f5;
  border-radius:12px;
">

  <h2 style="color:#4338ca">SkillSwap</h2>

  ${body}

</div>

`;


export function verifyCodeEmail({ to, code }) {

  return {

    to,

    subject: 'SkillSwap | Email Verification Code',

    html: wrapHtml(`

      <h3>Verify your academic email</h3>

      <p>Your SkillSwap verification code is:</p>

      <div style="
        background:#f1f0ff;
        padding:20px;
        text-align:center;
        font-size:30px;
        font-weight:bold;
        letter-spacing:8px;
        color:#4338ca;
      ">
        ${code}
      </div>

      <p>This code expires in 10 minutes.</p>

      <p dir="rtl">
        رمز تأكيد البريد الإلكتروني الخاص بك صالح لمدة 10 دقائق.
      </p>

    `)

  };

}
export function resetPasswordEmail({ to, link }) {

  return {

    to,

    subject: 'SkillSwap | Reset your password',

    html: wrapHtml(`

      <h3>Reset your password</h3>

      <p>We received a request to reset your SkillSwap password. This link is valid for 30 minutes.</p>

      <p>
        <a href="${link}" style="
          display:inline-block;
          background:#4338ca;
          color:#fff;
          padding:12px 22px;
          border-radius:8px;
          text-decoration:none;
        ">Choose a new password</a>
      </p>

      <p>If you did not ask for this, you can ignore this email.</p>

      <p dir="rtl">
        وصلنا طلب لإعادة تعيين كلمة مرور حسابك على SkillSwap. الرابط صالح لمدة 30 دقيقة.
        لو ما طلبتش ده، تجاهل الرسالة.
      </p>

    `)

  };

}

export function guardianEmail({
  to,
  childName,
  registered
}) {

  const link = registered
    ? `${process.env.CLIENT_URL}/login`
    : `${process.env.CLIENT_URL}/register?type=parent&email=${encodeURIComponent(to)}`;

  return {

    to,

    subject: 'SkillSwap | Guardian Notification',

    html: wrapHtml(`

      <p dir="rtl">
        مرحباً، ${childName} أنشأ حساباً على منصة SkillSwap
        وسجّل بياناتك كولي أمر.
      </p>

      <p>
        ${childName} created a SkillSwap account and listed you as a guardian.
      </p>

      <a href="${link}">
        ${registered ? 'Log in' : 'Register as Parent'}
      </a>

    `)

  };

}


export function childInviteEmail({
  to,
  parentName
}) {

  return {

    to,

    subject: 'SkillSwap | Invitation',

    html: wrapHtml(`

      <p dir="rtl">
        ${parentName} دعاك للانضمام إلى SkillSwap.
      </p>

      <a href="${process.env.CLIENT_URL}/register">
        Register | سجّل الآن
      </a>

    `)

  };

}