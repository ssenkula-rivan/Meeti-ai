import { Router, Response } from 'express';
import bcrypt from 'bcrypt';
import jwt from 'jsonwebtoken';
import { randomUUID } from 'crypto';
import { z } from 'zod';
import {
  Database,
  Queryable,
  UserRepository,
  VerificationTokenRepository,
  IUserIdentityRepository,
  IUserProfileRepository,
} from '@meeti/database';
import { config } from '../config';
import { AppError } from '../middleware/error-handler';
import { authenticate, AuthRequest } from '../middleware/auth';
import { StorageService } from '../services/storage';
import { isNotesLanguage, normalizeLanguageCode } from '../services/languages';
import { emailService } from '../services/email';
import { smsService } from '../services/sms';
import { sendCodeEmail, sendCodeSms, sendResetEmail } from '../services/auth-messages';
import { flagEnabled } from '../services/feature-flags';
import { revokeCredential, revokePrincipal } from '../services/session-revocation';
import {
  CODE_LENGTH,
  RESEND_COOLDOWN_MS,
  VerificationService,
  maskEmail,
  normalizePhone,
} from '../services/verification';

const router = Router();
const db: Queryable = new Database(config.database);
const userRepo: IUserIdentityRepository & IUserProfileRepository = new UserRepository(db);
const storage = new StorageService();
const verification = new VerificationService(new VerificationTokenRepository(db));

const registerSchema = z.object({
  email: z
    .string()
    .trim()
    .toLowerCase()
    .pipe(z.string().email()),
  password: z.string().min(8),
  fullName: z.string().optional(),
});

const loginSchema = z.object({
  email: z
    .string()
    .trim()
    .toLowerCase()
    .pipe(z.string().email()),
  password: z.string(),
});

const forgotPasswordSchema = z.object({
  email: z
    .string()
    .trim()
    .toLowerCase()
    .pipe(z.string().email()),
});

const resetPasswordSchema = z.object({
  token: z.string().min(20).max(512),
  password: z
    .string()
    .min(8)
    .refine((value) => /[A-Za-z]/.test(value) && /\d/.test(value), {
      message: 'Use at least 8 characters, with a letter and a number.',
    }),
});

const changeEmailSchema = z.object({
  email: z
    .string()
    .trim()
    .toLowerCase()
    .pipe(z.string().email()),
});

const confirmCodeSchema = z.object({
  code: z
    .union([z.string(), z.number()])
    .transform((value) => String(value).replace(/\D/g, ''))
    .refine((value) => value.length === CODE_LENGTH, 'Enter the 6-digit code you received.'),
});

const sendPhoneSchema = z.object({
  phone: z.string().trim().min(6).max(24).optional(),
});

function echoCodes(): boolean {
  return config.nodeEnv !== 'production' && flagEnabled('AUTH_DEV_ECHO');
}

function maskPhone(phone?: string | null): string | null {
  if (!phone) return null;
  const digits = phone.replace(/\D/g, '');
  if (digits.length < 4) return '+\u2022\u2022\u2022\u2022';
  return `+${digits.slice(0, 1)}\u2022\u2022\u2022 \u2022\u2022\u2022 ${digits.slice(-2)}`;
}

function resendCooldown(): number {
  return Math.round(RESEND_COOLDOWN_MS / 1000);
}

function rejectThrottled(res: Response, seconds: number) {
  res.setHeader('Retry-After', String(seconds));
  res.status(429).json({
    error: 'A code was just sent. Wait for the timer before requesting another.',
    status: 429,
    retry_after_seconds: seconds,
  });
}

const languageField = (label: string) =>
  z
    .string()
    .trim()
    .min(2)
    .max(40)
    .refine(isNotesLanguage, `Choose a supported ${label.toLowerCase()}`)
    .transform((value) => normalizeLanguageCode(value)!);

export const updateProfileSchema = z.object({
  full_name: z.string().optional(),
  country: z.string().optional(),
  timezone: z.string().optional(),
  preferred_language: languageField('Interface language').optional(),
  output_language: languageField('Notes language').optional(),
  date_format: z.string().optional(),
  time_format: z.string().optional(),
  use_case: z.string().optional(),
});

router.post('/register', async (req, res, next) => {
  try {
    const { email, password, fullName } = registerSchema.parse(req.body);

    const existing = await userRepo.findByEmail(email);
    if (existing) {
      throw new AppError(400, 'Email already registered');
    }

    const passwordHash = await bcrypt.hash(password, config.password.rounds);
    const user = await userRepo.create(email, passwordHash);

    await userRepo.createProfile(user.id, {
      full_name: fullName,
      user_id: user.id,
      preferred_language: 'en',
      output_language: 'en',
      date_format: 'YYYY-MM-DD',
      time_format: '24h',
    });

    const token = jwt.sign({ userId: user.id }, config.jwt.secret, { expiresIn: '7d', jwtid: randomUUID() });

    const delivery = { email: emailService.isConfigured(), sms: smsService.isConfigured() };
    let devCode: string | undefined;
    let codeSent = false;

    if (delivery.email) {
      try {
        const issued = await verification.issueCode(user.id, 'email');
        await sendCodeEmail(user.email, issued.code, 'email');
        codeSent = true;
        devCode = echoCodes() ? issued.code : undefined;
      } catch (err) {
        console.error('Failed to send the signup verification email:', err);
        await verification.revoke(user.id, 'email').catch(() => {});
      }
    }

    res.status(201).json({
      user: {
        id: user.id,
        email: user.email,
        email_verified: Boolean(user.email_verified),
      },
      verification: {
        email_masked: maskEmail(user.email),
        code_sent: codeSent,
        delivery,
        dev_code: devCode,
      },
      token,
    });
  } catch (error) {
    next(error);
  }
});

router.post('/login', async (req, res, next) => {
  try {
    const { email, password } = loginSchema.parse(req.body);

    const user = await userRepo.findByEmail(email);
    if (!user || !user.password_hash) {
      throw new AppError(401, 'Invalid credentials');
    }

    const valid = await bcrypt.compare(password, user.password_hash);
    if (!valid) {
      throw new AppError(401, 'Invalid credentials');
    }

    await userRepo.updateLastActive(user.id);

    const token = jwt.sign({ userId: user.id }, config.jwt.secret, { expiresIn: '7d', jwtid: randomUUID() });

    res.json({
      user: {
        id: user.id,
        email: user.email,
        email_verified: Boolean(user.email_verified),
      },
      token,
    });
  } catch (error) {
    next(error);
  }
});

router.get('/verification', authenticate, async (req: AuthRequest, res, next) => {
  try {
    const user = await userRepo.findById(req.userId!);
    if (!user) throw new AppError(404, 'User not found');

    res.json({
      email: user.email,
      email_masked: maskEmail(user.email),
      email_verified: Boolean(user.email_verified),
      has_password: Boolean(user.password_hash),
      phone: user.phone || null,
      phone_masked: maskPhone(user.phone),
      phone_verified: Boolean(user.phone_verified),
      resend_after_seconds: resendCooldown(),
      delivery: { email: emailService.isConfigured(), sms: smsService.isConfigured() },
    });
  } catch (error) {
    next(error);
  }
});

router.post('/verification/email/send', authenticate, async (req: AuthRequest, res, next) => {
  try {
    const user = await userRepo.findById(req.userId!);
    if (!user) throw new AppError(404, 'User not found');
    if (user.email_verified) throw new AppError(409, 'This email address is already verified.');
    if (!emailService.isConfigured()) throw new AppError(503, 'Email delivery is not configured on this server');

    const waiting = await verification.resendSecondsLeft(user.id, 'email');
    if (waiting > 0) {
      rejectThrottled(res, waiting);
      return;
    }

    const { code, expiresAt } = await verification.issueCode(user.id, 'email');
    try {
      await sendCodeEmail(user.email, code, 'email');
    } catch (err) {
      await verification.revoke(user.id, 'email');
      console.error('Verification email failed:', err);
      throw new AppError(502, 'We could not send the code right now. Please try again.');
    }

    res.json({
      sent: true,
      destination: maskEmail(user.email),
      expires_at: expiresAt.toISOString(),
      resend_after_seconds: resendCooldown(),
      dev_code: echoCodes() ? code : undefined,
    });
  } catch (error) {
    next(error);
  }
});

router.post('/verification/email/confirm', authenticate, async (req: AuthRequest, res, next) => {
  try {
    const { code } = confirmCodeSchema.parse(req.body);
    const result = await verification.consumeCode(req.userId!, 'email', code);

    if (result.status === 'missing') throw new AppError(400, 'Request a code before confirming.');
    if (result.status === 'expired') {
      await verification.revoke(req.userId!, 'email');
      throw new AppError(400, 'That code has expired. Request a new one.');
    }
    if (result.status === 'locked') {
      throw new AppError(429, 'Too many incorrect attempts. Request a new code.');
    }
    if (result.status === 'invalid') {
      throw new AppError(400, `That code is not right. ${result.remaining} attempt${result.remaining === 1 ? '' : 's'} left.`);
    }

    await userRepo.setEmailVerified(req.userId!, true);
    res.json({ verified: true, email_verified: true });
  } catch (error) {
    next(error);
  }
});

router.patch('/email', authenticate, async (req: AuthRequest, res, next) => {
  try {
    const { email } = changeEmailSchema.parse(req.body);
    const user = await userRepo.findById(req.userId!);
    if (!user) throw new AppError(404, 'User not found');
    if (user.email_verified) throw new AppError(409, 'Verify your current email address before changing it.');
    if (user.email === email) {
      res.json({ changed: false, email, email_masked: maskEmail(email) });
      return;
    }

    const taken = await userRepo.findByEmail(email);
    if (taken) throw new AppError(400, 'That email address is already in use.');

    await userRepo.setEmail(user.id, email);
    await verification.revoke(user.id, 'email');

    let codeSent = false;
    let devCode: string | undefined;
    if (emailService.isConfigured()) {
      try {
        const issued = await verification.issueCode(user.id, 'email');
        await sendCodeEmail(email, issued.code, 'email');
        codeSent = true;
        devCode = echoCodes() ? issued.code : undefined;
      } catch (err) {
        console.error('Failed to send the verification email to the new address:', err);
        await verification.revoke(user.id, 'email');
      }
    }

    res.json({
      changed: true,
      email,
      email_masked: maskEmail(email),
      email_verified: false,
      code_sent: codeSent,
      resend_after_seconds: resendCooldown(),
      dev_code: devCode,
    });
  } catch (error) {
    next(error);
  }
});

router.post('/verification/phone/send', authenticate, async (req: AuthRequest, res, next) => {
  try {
    const body = sendPhoneSchema.parse(req.body || {});
    const user = await userRepo.findById(req.userId!);
    if (!user) throw new AppError(404, 'User not found');

    let phone = user.phone || null;
    if (body.phone) {
      const parsed = normalizePhone(body.phone);
      if (!parsed) throw new AppError(400, 'Enter the number with its country code, for example +256700000000.');
      if (parsed !== phone) {
        await userRepo.setPhone(user.id, parsed);
        phone = parsed;
      }
    }
    if (!phone) throw new AppError(400, 'Add a phone number to receive a code by SMS.');
    if (!smsService.isConfigured()) throw new AppError(503, 'SMS delivery is not configured on this server');

    const waiting = await verification.resendSecondsLeft(user.id, 'phone');
    if (waiting > 0) {
      rejectThrottled(res, waiting);
      return;
    }

    const { code, expiresAt } = await verification.issueCode(user.id, 'phone');
    try {
      await sendCodeSms(phone, code);
    } catch (err) {
      await verification.revoke(user.id, 'phone');
      console.error('Verification SMS failed:', err);
      throw new AppError(502, 'We could not send the text message right now. Please try again.');
    }

    res.json({
      sent: true,
      destination: maskPhone(phone),
      expires_at: expiresAt.toISOString(),
      resend_after_seconds: resendCooldown(),
      dev_code: echoCodes() ? code : undefined,
    });
  } catch (error) {
    next(error);
  }
});

router.post('/verification/phone/confirm', authenticate, async (req: AuthRequest, res, next) => {
  try {
    const { code } = confirmCodeSchema.parse(req.body);
    const result = await verification.consumeCode(req.userId!, 'phone', code);

    if (result.status === 'missing') throw new AppError(400, 'Request a code before confirming.');
    if (result.status === 'expired') {
      await verification.revoke(req.userId!, 'phone');
      throw new AppError(400, 'That code has expired. Request a new one.');
    }
    if (result.status === 'locked') {
      throw new AppError(429, 'Too many incorrect attempts. Request a new code.');
    }
    if (result.status === 'invalid') {
      throw new AppError(400, `That code is not right. ${result.remaining} attempt${result.remaining === 1 ? '' : 's'} left.`);
    }

    await userRepo.setPhoneVerified(req.userId!, true);
    res.json({ verified: true, phone_verified: true });
  } catch (error) {
    next(error);
  }
});

router.post('/forgot-password', async (req, res, next) => {
  try {
    const { email } = forgotPasswordSchema.parse(req.body);
    const deliveryConfigured = emailService.isConfigured();
    const user = await userRepo.findByEmail(email);

    if (user && deliveryConfigured && (await verification.resendSecondsLeft(user.id, 'password_reset')) === 0) {
      const { token } = await verification.issueResetToken(user.id);
      try {
        await sendResetEmail(user.email, token);
      } catch (err) {
        console.error('Password reset email failed:', err);
        await verification.revoke(user.id, 'password_reset');
      }
    }

    res.json({
      accepted: true,
      delivery_configured: deliveryConfigured,
      retry_after_seconds: resendCooldown(),
      message: 'If an account exists for that address, a reset link is on its way.',
    });
  } catch (error) {
    next(error);
  }
});

router.get('/reset-password', async (req, res, next) => {
  try {
    const token = typeof req.query.token === 'string' ? req.query.token : '';
    if (token.length < 20 || token.length > 512) {
      res.json({ valid: false });
      return;
    }

    const result = await verification.inspectResetToken(token);
    if (result.status === 'invalid') {
      res.json({ valid: false });
      return;
    }

    const user = await userRepo.findById(result.userId);
    if (!user) {
      res.json({ valid: false });
      return;
    }

    res.json({ valid: true, email_masked: maskEmail(user.email) });
  } catch (error) {
    next(error);
  }
});

router.post('/reset-password', async (req, res, next) => {
  try {
    const { token, password } = resetPasswordSchema.parse(req.body);
    const result = await verification.consumeResetToken(token);

    if (result.status === 'invalid') {
      throw new AppError(400, 'This reset link is invalid or has expired. Request a new one.');
    }

    const user = await userRepo.findById(result.userId);
    if (!user) throw new AppError(404, 'User not found');

    if (user.password_hash && (await bcrypt.compare(password, user.password_hash))) {
      await verification.revoke(result.userId, 'password_reset');
      throw new AppError(400, 'Choose a password you have not used here before.');
    }

    await userRepo.setPasswordHash(result.userId, await bcrypt.hash(password, config.password.rounds));
    await revokePrincipal(result.userId);
    await verification.revoke(result.userId, 'password_reset');

    res.json({ reset: true });
  } catch (error) {
    next(error);
  }
});

router.get('/me', authenticate, async (req: AuthRequest, res, next) => {
  try {
    const user = await userRepo.findById(req.userId!);
    if (!user) {
      throw new AppError(404, 'User not found');
    }

    const profile = await userRepo.getProfile(req.userId!);

    res.json({
      user: {
        id: user.id,
        email: user.email,
        emailVerified: user.email_verified,
        status: user.status,
      },
      profile: profile || {},
    });
  } catch (error) {
    next(error);
  }
});

router.patch('/profile', authenticate, async (req: AuthRequest, res, next) => {
  try {
    const data = updateProfileSchema.parse(req.body);

    const profile = await userRepo.getProfile(req.userId!);

    if (!profile) {
      await userRepo.createProfile(req.userId!, {
        full_name: data.full_name,
        country: data.country,
        timezone: data.timezone,
        preferred_language: data.preferred_language,
        output_language: data.output_language,
        date_format: data.date_format,
        time_format: data.time_format,
      });
    } else {
      const updateData: any = {};
      if (data.full_name !== undefined) updateData.full_name = data.full_name;
      if (data.country !== undefined) updateData.country = data.country;
      if (data.timezone !== undefined) updateData.timezone = data.timezone;
      if (data.preferred_language !== undefined) updateData.preferred_language = data.preferred_language;
      if (data.output_language !== undefined) updateData.output_language = data.output_language;
      if (data.date_format !== undefined) updateData.date_format = data.date_format;
      if (data.time_format !== undefined) updateData.time_format = data.time_format;
      if (data.use_case !== undefined) updateData.use_case = data.use_case;

      await userRepo.updateProfile(req.userId!, updateData);
    }

    const updatedProfile = await userRepo.getProfile(req.userId!);
    res.json({ profile: updatedProfile });
  } catch (error) {
    console.error('Profile update error:', error);
    next(error);
  }
});

router.post('/logout', authenticate, async (req: AuthRequest, res, next) => {
  try {
    if (!req.credential) throw new AppError(401, 'Authentication required');

    const recorded = await revokeCredential(req.credential);
    if (!recorded) {
      throw new AppError(503, 'We could not end your session. Please try again.');
    }

    res.json({ message: 'Your session has ended.' });
  } catch (error) {
    next(error);
  }
});

const deleteAccountSchema = z
  .object({
    password: z.string().min(1).optional(),
    code: confirmCodeSchema.shape.code.optional(),
  })
  .refine((data) => Boolean(data.password) !== Boolean(data.code), {
    message: 'Confirm with your password or the code from your email.',
    path: ['code'],
  });

router.post('/account/delete-code', authenticate, async (req: AuthRequest, res, next) => {
  try {
    const user = await userRepo.findById(req.userId!);
    if (!user) throw new AppError(404, 'User not found');
    if (!emailService.isConfigured()) throw new AppError(503, 'Email delivery is not configured on this server');

    const waiting = await verification.resendSecondsLeft(user.id, 'deletion');
    if (waiting > 0) {
      rejectThrottled(res, waiting);
      return;
    }

    const { code, expiresAt } = await verification.issueCode(user.id, 'deletion');
    try {
      await sendCodeEmail(user.email, code, 'deletion');
    } catch (err) {
      await verification.revoke(user.id, 'deletion');
      console.error('Deletion code email failed:', err);
      throw new AppError(502, 'We could not send the code right now. Please try again.');
    }

    res.json({
      sent: true,
      destination: maskEmail(user.email),
      expires_at: expiresAt.toISOString(),
      resend_after_seconds: resendCooldown(),
      dev_code: echoCodes() ? code : undefined,
    });
  } catch (error) {
    next(error);
  }
});

router.delete('/account', authenticate, async (req: AuthRequest, res, next) => {
  try {
    const { password, code } = deleteAccountSchema.parse(req.body ?? {});

    const user = await userRepo.findById(req.userId!);
    if (!user) {
      throw new AppError(404, 'User not found');
    }

    if (password) {
      if (!user.password_hash) {
        throw new AppError(400, 'This account has no password. Use the code sent to your email instead.');
      }
      const valid = await bcrypt.compare(password, user.password_hash);
      if (!valid) {
        throw new AppError(401, 'Invalid password');
      }
    } else {
      const result = await verification.consumeCode(req.userId!, 'deletion', code);

      if (result.status === 'missing') throw new AppError(400, 'Request a code before deleting your account.');
      if (result.status === 'expired') {
        await verification.revoke(req.userId!, 'deletion');
        throw new AppError(400, 'That code has expired. Request a new one.');
      }
      if (result.status === 'locked') {
        throw new AppError(429, 'Too many incorrect attempts. Request a new code.');
      }
      if (result.status === 'invalid') {
        throw new AppError(
          400,
          `That code is not right. ${result.remaining} attempt${result.remaining === 1 ? '' : 's'} left.`
        );
      }
    }

    try {
      await storage.deleteByPrefix(`users/${user.id}/`);
    } catch (err) {
      console.error('Failed to purge recordings during account deletion:', err);
    }

    await revokePrincipal(user.id);
    await userRepo.delete(user.id);

    res.json({ success: true, message: 'Account and all associated data were permanently deleted.' });
  } catch (error) {
    next(error);
  }
});

export { router as authRouter };
