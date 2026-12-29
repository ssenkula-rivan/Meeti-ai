import { createHmac, randomBytes, randomInt, timingSafeEqual } from 'crypto';
import { IVerificationTokenRepository, VerificationPurpose } from '@meeti/database';
import { config } from '../config';

export const CODE_LENGTH = 6;
export const CODE_TTL_MS = 10 * 60 * 1000;
export const RESET_TTL_MS = 60 * 60 * 1000;
export const MAX_ATTEMPTS = 5;
export const RESEND_COOLDOWN_MS = 60 * 1000;

export type CodePurpose = Extract<VerificationPurpose, 'email' | 'phone' | 'deletion'>;

export type ConsumeResult =
  | { status: 'valid' }
  | { status: 'missing' }
  | { status: 'expired' }
  | { status: 'locked' }
  | { status: 'invalid'; remaining: number };

export type ResetResult = { status: 'valid'; userId: string } | { status: 'invalid' };

export function normalizeCode(input: unknown): string {
  return String(input ?? '').replace(/\D/g, '').slice(0, CODE_LENGTH);
}

export function maskEmail(email: string): string {
  const [local, domain] = String(email ?? '').split('@');
  if (!domain) return '•••••';
  return `${local.slice(0, 1)}${'•'.repeat(5)}@${domain}`;
}

export function normalizePhone(input: unknown): string | null {
  const raw = String(input ?? '').trim();
  const digits = raw.replace(/[^\d+]/g, '');
  if (!digits.startsWith('+')) return null;
  const body = digits.slice(1);
  if (body.length < 8 || body.length > 14) return null;
  return `+${body}`;
}

export class VerificationService {
  constructor(private tokens: IVerificationTokenRepository, private secret: string = config.jwt.secret) {}

  hash(value: string): string {
    return createHmac('sha256', this.secret).update(value).digest('hex');
  }

  private matches(storedHash: string, candidate: string): boolean {
    const stored = Buffer.from(storedHash, 'utf8');
    const computed = Buffer.from(this.hash(candidate), 'utf8');
    return stored.length === computed.length && timingSafeEqual(stored, computed);
  }

  async issueCode(userId: string, purpose: CodePurpose): Promise<{ code: string; expiresAt: Date }> {
    await this.tokens.revoke(userId, purpose);
    const code = String(randomInt(0, 10 ** CODE_LENGTH)).padStart(CODE_LENGTH, '0');
    const expiresAt = new Date(Date.now() + CODE_TTL_MS);
    await this.tokens.create({ userId, purpose, tokenHash: this.hash(code), expiresAt });
    return { code, expiresAt };
  }

  async issueResetToken(userId: string): Promise<{ token: string; expiresAt: Date }> {
    await this.tokens.revoke(userId, 'password_reset');
    const token = randomBytes(32).toString('base64url');
    const expiresAt = new Date(Date.now() + RESET_TTL_MS);
    await this.tokens.create({ userId, purpose: 'password_reset', tokenHash: this.hash(token), expiresAt });
    return { token, expiresAt };
  }

  async resendSecondsLeft(userId: string, purpose: VerificationPurpose, now = Date.now()): Promise<number> {
    const active = await this.tokens.findLatest(userId, purpose);
    if (!active) return 0;
    const issuedAt = new Date(active.created_at).getTime();
    if (Number.isNaN(issuedAt)) return 0;
    return Math.max(0, Math.ceil((issuedAt + RESEND_COOLDOWN_MS - now) / 1000));
  }

  async consumeCode(userId: string, purpose: CodePurpose, input: unknown, now = Date.now()): Promise<ConsumeResult> {
    const active = await this.tokens.findLatest(userId, purpose);
    if (!active) return { status: 'missing' };

    if (new Date(active.expires_at).getTime() <= now) return { status: 'expired' };

    if (active.attempts >= MAX_ATTEMPTS) {
      await this.tokens.revoke(userId, purpose);
      return { status: 'locked' };
    }

    const candidate = normalizeCode(input);
    if (candidate.length !== CODE_LENGTH || !this.matches(active.token_hash, candidate)) {
      const attempts = active.attempts + 1;
      await this.tokens.registerAttempt(active.id);
      if (attempts >= MAX_ATTEMPTS) {
        await this.tokens.revoke(userId, purpose);
        return { status: 'locked' };
      }
      return { status: 'invalid', remaining: MAX_ATTEMPTS - attempts };
    }

    await this.tokens.markConsumed(active.id);
    return { status: 'valid' };
  }

  async consumeResetToken(input: unknown, now = Date.now()): Promise<ResetResult> {
    const raw = String(input ?? '').trim();
    if (!raw) return { status: 'invalid' };

    const active = await this.tokens.findByHash(this.hash(raw));
    if (!active || active.purpose !== 'password_reset') return { status: 'invalid' };
    if (new Date(active.expires_at).getTime() <= now) return { status: 'invalid' };

    await this.tokens.markConsumed(active.id);
    return { status: 'valid', userId: active.user_id };
  }

  async inspectResetToken(input: unknown, now = Date.now()): Promise<ResetResult> {
    const raw = String(input ?? '').trim();
    if (!raw) return { status: 'invalid' };

    const active = await this.tokens.findByHash(this.hash(raw));
    if (!active || active.purpose !== 'password_reset') return { status: 'invalid' };
    if (new Date(active.expires_at).getTime() <= now) return { status: 'invalid' };

    return { status: 'valid', userId: active.user_id };
  }

  async revoke(userId: string, purpose: VerificationPurpose): Promise<void> {
    await this.tokens.revoke(userId, purpose);
  }
}
