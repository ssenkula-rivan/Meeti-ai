import { describe, it, expect } from 'vitest';
import {
  VerificationService,
  maskEmail,
  normalizeCode,
  normalizePhone,
  CODE_LENGTH,
  MAX_ATTEMPTS,
  RESEND_COOLDOWN_MS,
} from './verification';
import { VerificationToken, VerificationPurpose } from '@meeti/database';

type Row = VerificationToken & { consumed: boolean };

function makeStore(now = () => Date.now()) {
  const rows: Row[] = [];
  let seq = 0;

  const active = () => rows.filter((r) => !r.consumed);

  const store = {
    rows,
    async create(token: { userId: string; purpose: VerificationPurpose; tokenHash: string; expiresAt: Date }) {
      const row: Row = {
        id: `t${++seq}`,
        user_id: token.userId,
        purpose: token.purpose,
        token_hash: token.tokenHash,
        expires_at: token.expiresAt,
        attempts: 0,
        consumed: false,
        consumed_at: null,
        created_at: new Date(now()),
      };
      rows.push(row);
      return row;
    },
    async findLatest(userId: string, purpose: VerificationPurpose) {
      return active().filter((r) => r.user_id === userId && r.purpose === purpose).pop() ?? null;
    },
    async findByHash(tokenHash: string) {
      return active().find((r) => r.token_hash === tokenHash) ?? null;
    },
    async markConsumed(id: string) {
      const row = rows.find((r) => r.id === id);
      if (row) {
        row.consumed = true;
        row.consumed_at = new Date(now());
      }
    },
    async registerAttempt(id: string) {
      const row = rows.find((r) => r.id === id);
      if (row) row.attempts += 1;
    },
    async revoke(userId: string, purpose: VerificationPurpose) {
      rows
        .filter((r) => !r.consumed && r.user_id === userId && r.purpose === purpose)
        .forEach((r) => {
          r.consumed = true;
          r.consumed_at = new Date(now());
        });
    },
  };

  return store;
}

describe('normalizeCode / normalizePhone / maskEmail', () => {
  it('keeps only digits and caps the code length', () => {
    expect(normalizeCode(' 2-8 4\u2011910 ')).toBe('284910');
    expect(normalizeCode('123456789')).toHaveLength(CODE_LENGTH);
    expect(normalizeCode(null)).toBe('');
  });

  it('accepts E.164 numbers and rejects anything without a country code', () => {
    expect(normalizePhone(' 256 700 000000 ')).toBeNull();
    expect(normalizePhone('+256 (700) 000-000')).toBe('+256700000000');
    expect(normalizePhone('+1234')).toBeNull();
    expect(normalizePhone('+256700000000123456')).toBeNull();
  });

  it('masks a fixed width so the local-part length never leaks', () => {
    expect(maskEmail('mobile@studio.design')).toBe('m\u2022\u2022\u2022\u2022\u2022@studio.design');
    expect(maskEmail('a@b.co')).toBe('a\u2022\u2022\u2022\u2022\u2022@b.co');
    expect(maskEmail('a.very.long.address@studio.design')).toBe('a\u2022\u2022\u2022\u2022\u2022@studio.design');
    expect(maskEmail('not-an-email')).toBe('\u2022\u2022\u2022\u2022\u2022');
  });
});

describe('VerificationService codes', () => {
  it('stores a keyed hash instead of the code itself', async () => {
    const store = makeStore();
    const service = new VerificationService(store, 'secret-key');
    const { code } = await service.issueCode('user-1', 'email');

    expect(code).toMatch(/^\d{6}$/);
    expect(store.rows[0].token_hash).not.toContain(code);
    expect(store.rows[0].token_hash).toHaveLength(64);
    expect(service.hash(code)).toBe(store.rows[0].token_hash);
  });

  it('revokes the previous code, so only the newest one validates', async () => {
    const store = makeStore();
    const service = new VerificationService(store, 'secret-key');
    const first = await service.issueCode('user-1', 'email');
    const second = await service.issueCode('user-1', 'email');

    expect(store.rows.filter((r) => !r.consumed)).toHaveLength(1);
    expect(await service.consumeCode('user-1', 'email', first.code)).toMatchObject({ status: 'invalid' });
    expect(await service.consumeCode('user-1', 'email', second.code)).toEqual({ status: 'valid' });
  });

  it('accepts a code once and rejects a replay', async () => {
    const store = makeStore();
    const service = new VerificationService(store, 'secret-key');
    const { code } = await service.issueCode('user-1', 'email');

    expect(await service.consumeCode('user-1', 'email', code)).toEqual({ status: 'valid' });
    expect(await service.consumeCode('user-1', 'email', code)).toEqual({ status: 'missing' });
  });

  it('counts failed attempts down and revokes the code on the last one', async () => {
    const store = makeStore();
    const service = new VerificationService(store, 'secret-key');
    const { code } = await service.issueCode('user-1', 'email');
    const wrong = code === '000000' ? '111111' : '000000';

    for (let i = 1; i < MAX_ATTEMPTS; i += 1) {
      expect(await service.consumeCode('user-1', 'email', wrong)).toEqual({
        status: 'invalid',
        remaining: MAX_ATTEMPTS - i,
      });
    }

    expect(store.rows[0].attempts).toBe(MAX_ATTEMPTS - 1);
    expect(await service.consumeCode('user-1', 'email', wrong)).toEqual({ status: 'locked' });
    expect(store.rows[0].consumed).toBe(true);
    expect(await service.consumeCode('user-1', 'email', code)).toEqual({ status: 'missing' });
  });

  it('does not report a stale attempt count when the repository row is mutated in place', async () => {
    const store = makeStore();
    const service = new VerificationService(store, 'secret-key');
    await service.issueCode('user-1', 'phone');

    expect(await service.consumeCode('user-1', 'phone', '00000')).toMatchObject({ status: 'invalid', remaining: MAX_ATTEMPTS - 1 });
    expect(await service.consumeCode('user-1', 'phone', '00000')).toMatchObject({ status: 'invalid', remaining: MAX_ATTEMPTS - 2 });
  });

  it('treats an expired code as expired rather than invalid', async () => {
    const store = makeStore();
    const service = new VerificationService(store, 'secret-key');
    const { code } = await service.issueCode('user-1', 'email');

    expect(await service.consumeCode('user-1', 'email', code, Date.now() + 11 * 60 * 1000)).toEqual({ status: 'expired' });
    expect(await service.consumeCode('user-1', 'email', code, Date.now())).toEqual({ status: 'valid' });
  });

  it('treats an expired reset token as invalid', async () => {
    const store = makeStore();
    const service = new VerificationService(store, 'secret-key');
    const { token } = await service.issueResetToken('user-1');

    expect(await service.consumeResetToken(token, Date.now() + 61 * 60 * 1000)).toEqual({ status: 'invalid' });
    expect(store.rows[0].consumed).toBe(false);
  });

  it('exposes the resend cooldown from the moment the code was issued', async () => {
    const store = makeStore();
    const service = new VerificationService(store, 'secret-key');

    expect(await service.resendSecondsLeft('user-1', 'email')).toBe(0);
    await service.issueCode('user-1', 'email');
    const issuedAt = store.rows[0].created_at.getTime();
    expect(await service.resendSecondsLeft('user-1', 'email', issuedAt)).toBe(Math.round(RESEND_COOLDOWN_MS / 1000));
    expect(await service.resendSecondsLeft('user-1', 'email', issuedAt + RESEND_COOLDOWN_MS / 2)).toBe(Math.round(RESEND_COOLDOWN_MS / 2000));
    expect(await service.resendSecondsLeft('user-1', 'email', issuedAt + RESEND_COOLDOWN_MS + 1000)).toBe(0);
  });

  it('does not leak the reset token and invalidates the previous one', async () => {
    const store = makeStore();
    const service = new VerificationService(store, 'secret-key');
    const first = await service.issueResetToken('user-1');
    const second = await service.issueResetToken('user-1');

    expect(first.token).not.toBe(second.token);
    expect(first.token.length).toBeGreaterThanOrEqual(43);
    expect(await service.consumeResetToken(first.token)).toEqual({ status: 'invalid' });

    const consumed = await service.consumeResetToken(second.token);
    expect(consumed).toEqual({ status: 'valid', userId: 'user-1' });
    expect(await service.consumeResetToken(second.token)).toEqual({ status: 'invalid' });
  });

  it('refuses a code-shaped string and an email code used as a reset token', async () => {
    const store = makeStore();
    const service = new VerificationService(store, 'secret-key');
    const { code } = await service.issueCode('user-1', 'email');

    expect(await service.consumeResetToken(code)).toEqual({ status: 'invalid' });
    expect(await service.consumeResetToken('')).toEqual({ status: 'invalid' });
    expect(await service.consumeResetToken(`${code}${code}`)).toEqual({ status: 'invalid' });
  });

  it('inspects a reset link without consuming it', async () => {
    const store = makeStore();
    const service = new VerificationService(store, 'secret-key');
    const { token } = await service.issueResetToken('user-1');

    expect(await service.inspectResetToken(token)).toEqual({ status: 'valid', userId: 'user-1' });
    expect(store.rows[0].consumed).toBe(false);
    expect(await service.inspectResetToken(`${token}x`)).toEqual({ status: 'invalid' });
    expect(await service.inspectResetToken('')).toEqual({ status: 'invalid' });
    expect(await service.inspectResetToken(token, Date.now() + 61 * 60 * 1000)).toEqual({ status: 'invalid' });

    const { code } = await service.issueCode('user-1', 'email');
    expect(await service.inspectResetToken(code)).toEqual({ status: 'invalid' });
  });

  it('ties the hash to the secret so another key cannot validate', async () => {
    const store = makeStore();
    const issuer = new VerificationService(store, 'key-a');
    const attacker = new VerificationService(store, 'key-b');
    const { code } = await issuer.issueCode('user-1', 'email');

    expect(await attacker.consumeCode('user-1', 'email', code)).toMatchObject({ status: 'invalid' });
    expect(await attacker.consumeResetToken(code)).toEqual({ status: 'invalid' });
  });
});
