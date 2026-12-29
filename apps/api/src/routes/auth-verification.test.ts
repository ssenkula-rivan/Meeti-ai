import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from 'vitest';
import type { Server } from 'http';
import type { AddressInfo } from 'net';
import { resetRevocation } from '../services/session-revocation';

const h = vi.hoisted(() => {
  process.env.BCRYPT_ROUNDS = '4';
  const state = {
    users: [] as any[],
    tokens: [] as any[],
    emails: [] as any[],
    texts: [] as any[],
    mail: true,
    sms: false,
    mailFails: false,
    seq: 0,
  };
  const live = () => state.tokens.filter((r) => !r.consumed_at);
  const byId = (id: string) => state.users.find((u) => u.id === id) ?? null;

  class Database {
    constructor(_config?: unknown) {}
    async query(): Promise<any[]> {
      throw new Error('auth routes must not issue raw SQL');
    }
    async queryOne(): Promise<any> {
      throw new Error('auth routes must not issue raw SQL');
    }
  }

  class UserRepository {
    async findByEmail(email: string) {
      return state.users.find((u) => u.email === email) ?? null;
    }
    async findById(id: string) {
      return byId(id);
    }
    async create(email: string, password_hash: string) {
      const user = {
        id: `user-${(state.seq += 1)}`,
        email,
        password_hash,
        status: 'active',
        email_verified: false,
        phone: null,
        phone_verified: false,
      };
      state.users.push(user);
      return user;
    }
    async createProfile() {
      return null;
    }
    async updateLastActive() {
      return undefined;
    }
    async setEmail(id: string, email: string) {
      const user = byId(id);
      if (user) {
        user.email = email;
        user.email_verified = false;
      }
    }
    async setPhone(id: string, phone: string) {
      const user = byId(id);
      if (user) {
        user.phone = phone;
        user.phone_verified = false;
      }
    }
    async setEmailVerified(id: string, verified: boolean) {
      const user = byId(id);
      if (user) user.email_verified = verified;
    }
    async setPhoneVerified(id: string, verified: boolean) {
      const user = byId(id);
      if (user) user.phone_verified = verified;
    }
    async setPasswordHash(id: string, password_hash: string) {
      const user = byId(id);
      if (user) user.password_hash = password_hash;
    }
  }

  class VerificationTokenRepository {
    async create(token: { userId: string; purpose: string; tokenHash: string; expiresAt: Date }) {
      const row = {
        id: `token-${(state.seq += 1)}`,
        user_id: token.userId,
        purpose: token.purpose,
        token_hash: token.tokenHash,
        expires_at: token.expiresAt,
        attempts: 0,
        consumed_at: null as Date | null,
        created_at: new Date(),
      };
      state.tokens.push(row);
      return row;
    }
    async findLatest(userId: string, purpose: string) {
      return live().filter((r) => r.user_id === userId && r.purpose === purpose).pop() ?? null;
    }
    async findByHash(tokenHash: string) {
      return live().find((r) => r.token_hash === tokenHash) ?? null;
    }
    async markConsumed(id: string) {
      const row = live().find((r) => r.id === id);
      if (row) row.consumed_at = new Date();
    }
    async registerAttempt(id: string) {
      const row = state.tokens.find((r) => r.id === id);
      if (row) row.attempts += 1;
    }
    async revoke(userId: string, purpose: string) {
      live()
        .filter((r) => r.user_id === userId && r.purpose === purpose)
        .forEach((r) => {
          r.consumed_at = new Date();
        });
    }
  }

  return { state, Database, UserRepository, VerificationTokenRepository };
});

vi.mock('@meeti/database', () => ({
  Database: h.Database,
  UserRepository: h.UserRepository,
  VerificationTokenRepository: h.VerificationTokenRepository,
}));

vi.mock('../services/email', () => ({
  emailService: {
    isConfigured: () => h.state.mail,
    async send(message: any) {
      if (h.state.mailFails) throw new Error('SMTP 550 relay refused');
      h.state.emails.push(message);
    },
  },
}));

vi.mock('../services/sms', () => ({
  smsService: {
    isConfigured: () => h.state.sms,
    async send(to: string, body: string) {
      h.state.texts.push({ to, body });
    },
  },
}));

const { state } = h;

let server: Server;
let base = '';

async function call(
  method: 'GET' | 'POST' | 'PATCH',
  path: string,
  body?: unknown,
  token?: string
): Promise<{ status: number; body: any; headers: Headers }> {
  const headers: Record<string, string> = { 'content-type': 'application/json' };
  if (token) headers.authorization = `Bearer ${token}`;
  const res = await fetch(`${base}${path}`, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : null, headers: res.headers };
}

function codeFrom(message: any): string {
  const match = String(message.text).match(/code is (\d{6})/);
  if (!match) throw new Error(`no code found in ${JSON.stringify(message)}`);
  return match[1];
}

function lastEmail(): any {
  const email = state.emails[state.emails.length - 1];
  if (!email) throw new Error('no email was sent');
  return email;
}

function resetToken(): string {
  const match = String(lastEmail().text).match(/token=([A-Za-z0-9_-]+)/);
  if (!match) throw new Error(`no reset token in ${JSON.stringify(lastEmail())}`);
  return match[1];
}

async function signUp(email = 'Rivan@Studio.Design', password = 'Passw0rd!') {
  const res = await call('POST', '/auth/register', { email, password, fullName: 'Rivan' });
  expect(res.status).toBe(201);
  return res.body;
}

beforeAll(async () => {
  const express = (await import('express')).default;
  const { authRouter } = await import('./auth');
  const { errorHandler } = await import('../middleware/error-handler');

  const app = express();
  app.use(express.json());
  app.use('/auth', authRouter);
  app.use(errorHandler);

  server = app.listen(0);
  await new Promise((resolve) => server.once('listening', resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterAll(() => {
  server?.close();
  delete process.env.FEATURE_AUTH_DEV_ECHO;
});

beforeEach(() => {
  state.users = [];
  state.tokens = [];
  state.emails = [];
  state.texts = [];
  state.mail = true;
  state.sms = false;
  state.mailFails = false;
  state.seq = 0;
  resetRevocation();
  delete process.env.FEATURE_AUTH_DEV_ECHO;
});

describe('POST /auth/register', () => {
  it('normalizes the address and issues a real code through the mail transport', async () => {
    const body = await signUp();

    expect(body.user.email).toBe('rivan@studio.design');
    expect(body.user.email_verified).toBe(false);
    expect(body.verification).toMatchObject({
      email_masked: /^r\u2022+@studio\.design$/,
      code_sent: true,
      delivery: { email: true, sms: false },
    });
    expect(body.verification.dev_code).toBeUndefined();
    expect(state.emails).toHaveLength(1);
    expect(state.emails[0].to).toEqual(['rivan@studio.design']);
    expect(codeFrom(state.emails[0])).toMatch(/^\d{6}$/);
    expect(JSON.stringify(state.tokens)).not.toMatch(codeFrom(state.emails[0]));
  });

  it('does not claim a code was sent when delivery is not configured', async () => {
    state.mail = false;
    const body = await signUp('anon@studio.design');

    expect(body.verification).toMatchObject({ code_sent: false, delivery: { email: false } });
    expect(state.tokens).toHaveLength(0);
    expect(state.emails).toHaveLength(0);
  });

  it('rolls the code back when the mail transport rejects it', async () => {
    state.mailFails = true;
    const body = await signUp('broken@studio.design');

    expect(body.verification.code_sent).toBe(false);
    expect(liveTokens('broken@studio.design')).toHaveLength(0);
  });

  it('echoes the code only when the dev flag is on outside production', async () => {
    process.env.FEATURE_AUTH_DEV_ECHO = 'true';
    const body = await signUp('echo@studio.design');

    expect(body.verification.dev_code).toBe(codeFrom(state.emails[0]));
  });
});

function liveTokens(email: string) {
  const user = state.users.find((u) => u.email === email);
  return state.tokens.filter((t) => t.user_id === user?.id && !t.consumed_at);
}

function tokenRow(userId: string, purpose: string) {
  return [...state.tokens].reverse().find((t) => t.user_id === userId && t.purpose === purpose)!;
}

function coolDownResendWait() {
  state.tokens.forEach((t) => {
    t.created_at = new Date(Date.now() - 61_000);
  });
}

describe('email verification', () => {
  it('requires a token before exposing verification state', async () => {
    expect((await call('GET', '/auth/verification')).status).toBe(401);
  });

  it('reports the delivery capabilities a client needs to render the screen', async () => {
    const session = await signUp('state@studio.design');
    const res = await call('GET', '/auth/verification', undefined, session.token);

    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({
      email: 'state@studio.design',
      email_masked: /^s\u2022+@studio\.design$/,
      email_verified: false,
      phone_verified: false,
      resend_after_seconds: 60,
      delivery: { email: true, sms: false },
    });
  });

  it('confirms the code the email carried and flips the account to verified', async () => {
    const session = await signUp('confirm@studio.design');
    coolDownResendWait();
    const sent = await call('POST', '/auth/verification/email/send', {}, session.token);

    expect(sent.status).toBe(200);
    expect(sent.body).toMatchObject({ destination: /^c\u2022+@studio\.design$/, resend_after_seconds: 60 });

    const wrong = await call('POST', '/auth/verification/email/confirm', { code: '000000' }, session.token);
    expect(wrong.status).toBe(400);
    expect(wrong.body.error).toMatch(/4 attempts left/);

    const good = await call(
      'POST',
      '/auth/verification/email/confirm',
      { code: codeFrom(state.emails[state.emails.length - 1]) },
      session.token
    );
    expect(good.status).toBe(200);
    expect(good.body).toEqual({ verified: true, email_verified: true });
    expect(state.users[0].email_verified).toBe(true);

    const replay = await call(
      'POST',
      '/auth/verification/email/confirm',
      { code: codeFrom(state.emails[state.emails.length - 1]) },
      session.token
    );
    expect(replay.status).toBe(400);
    expect(replay.body.error).toMatch(/Request a code/);
  });

  it('throttles a second send while the previous code is still fresh', async () => {
    const session = await signUp('fast@studio.design');
    const second = await call('POST', '/auth/verification/email/send', {}, session.token);

    expect(second.status).toBe(429);
    expect(Number(second.headers.get('retry-after'))).toBeGreaterThan(0);
    expect(second.body.retry_after_seconds).toBeGreaterThan(0);
    expect(state.emails).toHaveLength(1);
  });

  it('refuses to resend to an address that is already verified', async () => {
    const session = await signUp('done@studio.design');
    coolDownResendWait();
    await call('POST', '/auth/verification/email/send', {}, session.token);
    await call('POST', '/auth/verification/email/confirm', { code: codeFrom(state.emails[state.emails.length - 1]) }, session.token);

    const again = await call('POST', '/auth/verification/email/send', {}, session.token);
    expect(again.status).toBe(409);
    expect(again.body.error).toMatch(/already verified/);
  });

  it('rejects a code whose row has expired instead of accepting it', async () => {
    const session = await signUp('stale@studio.design');
    coolDownResendWait();
    await call('POST', '/auth/verification/email/send', {}, session.token);
    tokenRow(session.user.id, 'email').expires_at = new Date(Date.now() - 1000);

    const res = await call(
      'POST',
      '/auth/verification/email/confirm',
      { code: codeFrom(state.emails[state.emails.length - 1]) },
      session.token
    );
    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/expired/);
    expect(state.users[0].email_verified).toBe(false);
    expect(liveTokens('stale@studio.design')).toHaveLength(0);
  });

  it('locks the code out after the attempt budget and asks for a new one', async () => {
    const session = await signUp('lock@studio.design');
    coolDownResendWait();
    await call('POST', '/auth/verification/email/send', {}, session.token);

    let last: any;
    for (let i = 0; i < 5; i += 1) {
      last = await call('POST', '/auth/verification/email/confirm', { code: '000000' }, session.token);
    }

    expect(last.status).toBe(429);
    expect(last.body.error).toMatch(/Too many incorrect attempts/);
    expect(liveTokens('lock@studio.design')).toHaveLength(0);
    expect(state.users[0].email_verified).toBe(false);
  });

  it('validates the shape of the code before touching the database', async () => {
    const session = await signUp('shape@studio.design');
    const res = await call('POST', '/auth/verification/email/confirm', { code: '12ab' }, session.token);

    expect(res.status).toBe(400);
    expect(res.body.field).toBe('code');
    expect(state.tokens).toHaveLength(1);
    expect(state.tokens[0].attempts).toBe(0);
  });
});

describe('phone verification', () => {
  it('says 503 when SMS is not wired up, rather than pretending to send', async () => {
    const session = await signUp('sms@studio.design');
    const res = await call('POST', '/auth/verification/phone/send', { phone: '+256700000000' }, session.token);

    expect(res.status).toBe(503);
    expect(res.body.error).toMatch(/not configured/);
    expect(liveTokens('sms@studio.design').filter((t) => t.purpose === 'phone')).toHaveLength(0);
  });

  it('stores an E.164 number, sends the code and confirms it', async () => {
    const session = await signUp('otp@studio.design');
    const bad = await call('POST', '/auth/verification/phone/send', { phone: '0700 000 000' }, session.token);
    expect(bad.status).toBe(400);
    expect(bad.body.error).toMatch(/country code/);

    state.sms = true;
    const sent = await call('POST', '/auth/verification/phone/send', { phone: '+256 (700) 000-000' }, session.token);
    expect(sent.status).toBe(200);
    expect(state.users[0].phone).toBe('+256700000000');
    expect(state.texts[0].to).toBe('+256700000000');

    const confirmed = await call(
      'POST',
      '/auth/verification/phone/confirm',
      { code: codeFrom({ text: state.texts[0].body }) },
      session.token
    );
    expect(confirmed.status).toBe(200);
    expect(state.users[0].phone_verified).toBe(true);
  });

  it('keeps an email code from verifying a phone number', async () => {
    const session = await signUp('cross@studio.design');
    coolDownResendWait();
    await call('POST', '/auth/verification/email/send', {}, session.token);
    const code = codeFrom(state.emails[state.emails.length - 1]);
    state.sms = true;
    await call('POST', '/auth/verification/phone/send', { phone: '+256700000000' }, session.token);

    const res = await call('POST', '/auth/verification/phone/confirm', { code }, session.token);
    expect(res.status).toBe(400);
    expect(state.users[0].phone_verified).toBe(false);
  });
});

describe('changing an unverified email', () => {
  it('moves the account, burns the old code and mails the new address', async () => {
    const session = await signUp('old@studio.design');
    const res = await call('PATCH', '/auth/email', { email: ' NEW@studio.design ' }, session.token);

    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ changed: true, email: 'new@studio.design', code_sent: true });
    expect(state.users[0].email).toBe('new@studio.design');
    expect(state.users[0].email_verified).toBe(false);
    expect(state.tokens.filter((t) => !t.consumed_at)).toHaveLength(1);
    expect(lastEmail().to).toEqual(['new@studio.design']);

    const stale = await call('POST', '/auth/verification/email/confirm', { code: codeFrom(state.emails[0]) }, session.token);
    expect(stale.status).toBe(400);

    const fresh = await call('POST', '/auth/verification/email/confirm', { code: codeFrom(lastEmail()) }, session.token);
    expect(fresh.status).toBe(200);
  });

  it('refuses to move an address that has already been verified', async () => {
    const session = await signUp('fixed@studio.design');
    coolDownResendWait();
    await call('POST', '/auth/verification/email/send', {}, session.token);
    await call('POST', '/auth/verification/email/confirm', { code: codeFrom(lastEmail()) }, session.token);

    const res = await call('PATCH', '/auth/email', { email: 'other@studio.design' }, session.token);
    expect(res.status).toBe(409);
    expect(res.body.error).toMatch(/before changing it/);
  });

  it('will not hand someone else\u2019s address to this account', async () => {
    const first = await signUp('first@studio.design');
    await signUp('second@studio.design');

    const res = await call('PATCH', '/auth/email', { email: 'second@studio.design' }, first.token);
    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/already in use/);
    expect(state.users[0].email).toBe('first@studio.design');
  });

  it('is a no-op for the address the account already has', async () => {
    const session = await signUp('same@studio.design');
    const before = state.emails.length;

    const res = await call('PATCH', '/auth/email', { email: 'SAME@studio.design' }, session.token);
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ changed: false });
    expect(state.emails).toHaveLength(before);
  });

  it('needs a signed-in caller', async () => {
    expect((await call('PATCH', '/auth/email', { email: 'x@studio.design' })).status).toBe(401);
  });
});

describe('password recovery', () => {
  it('answers a stranger exactly as it answers a known address', async () => {
    await signUp('known@studio.design');
    const before = state.emails.length;
    const known = await call('POST', '/auth/forgot-password', { email: 'known@studio.design' });
    const unknown = await call('POST', '/auth/forgot-password', { email: 'nobody@studio.design' });

    expect(known.status).toBe(200);
    expect(unknown.status).toBe(200);
    expect(known.body).toEqual(unknown.body);
    expect(known.body).not.toHaveProperty('user');
    expect(state.emails).toHaveLength(before + 1);
    expect(lastEmail().to).toEqual(['known@studio.design']);
  });

  it('sends a link that points at the reset page with the token', async () => {
    const { config } = await import('../config');
    const session = await signUp('link@studio.design');
    await call('POST', '/auth/forgot-password', { email: 'link@studio.design' });

    const token = resetToken();
    expect(lastEmail().html).toContain(`${config.app.url}/reset-password?token=${token}`);
    expect(tokenRow(session.user.id, 'password_reset').token_hash).not.toContain(token);
  });

  it('accepts a case-shifted or padded address because registration normalizes it', async () => {
    await signUp('Mixed@Studio.Design');
    const before = state.emails.length;
    const res = await call('POST', '/auth/forgot-password', { email: '  MIXED@studio.design ' });

    expect(res.status).toBe(200);
    expect(state.emails).toHaveLength(before + 1);
    expect(lastEmail().to).toEqual(['mixed@studio.design']);
  });

  it('changes the password once and burns the link', async () => {
    const session = await signUp('reset@studio.design');
    await call('POST', '/auth/forgot-password', { email: 'reset@studio.design' });
    const token = resetToken();

    const weak = await call('POST', '/auth/reset-password', { token, password: 'short' });
    expect(weak.status).toBe(400);

    const noDigits = await call('POST', '/auth/reset-password', { token, password: 'onlylettershere' });
    expect(noDigits.status).toBe(400);

    const reset = await call('POST', '/auth/reset-password', { token, password: 'BrandN3wPass!' });
    expect(reset.status).toBe(200);
    expect(reset.body).toEqual({ reset: true });
    expect(tokenRow(session.user.id, 'password_reset').consumed_at).not.toBeNull();

    const replay = await call('POST', '/auth/reset-password', { token, password: 'An0therPass!' });
    expect(replay.status).toBe(400);
    expect(replay.body.error).toMatch(/invalid or has expired/);

    const withNew = await call('POST', '/auth/login', { email: 'reset@studio.design', password: 'BrandN3wPass!' });
    expect(withNew.status).toBe(200);

    const withOld = await call('POST', '/auth/login', { email: 'reset@studio.design', password: 'Passw0rd!' });
    expect(withOld.status).toBe(401);
  });

  it('ends every session that was open before the password changed', async () => {
    const session = await signUp('hijack@studio.design');
    await call('POST', '/auth/forgot-password', { email: 'hijack@studio.design' });
    const token = resetToken();

    const reset = await call('POST', '/auth/reset-password', { token, password: 'BrandN3wPass!' });
    expect(reset.status).toBe(200);

    const stolen = await call('GET', '/auth/me', undefined, session.token);
    expect(stolen.status).toBe(401);
    expect(stolen.body.error).toMatch(/session has ended/);
  });

  it('rejects a forged or expired token without touching the password', async () => {
    const session = await signUp('forged@studio.design');
    const original = state.users[0].password_hash;

    const tooShort = await call('POST', '/auth/reset-password', { token: '123456', password: 'BrandN3wPass!' });
    expect(tooShort.status).toBe(400);

    const garbage = await call('POST', '/auth/reset-password', { token: 'a'.repeat(64), password: 'BrandN3wPass!' });
    expect(garbage.status).toBe(400);

    await call('POST', '/auth/forgot-password', { email: 'forged@studio.design' });
    const token = resetToken();
    tokenRow(session.user.id, 'password_reset').expires_at = new Date(Date.now() - 1000);

    const expired = await call('POST', '/auth/reset-password', { token, password: 'BrandN3wPass!' });
    expect(expired.status).toBe(400);
    expect(state.users[0].password_hash).toBe(original);

    const tampered = await call('POST', '/auth/reset-password', { token: `${token}x`, password: 'BrandN3wPass!' });
    expect(tampered.status).toBe(400);
    expect(state.users[0].password_hash).toBe(original);
  });

  it('stays silent about accounts when mail is not configured', async () => {
    await signUp('silent@studio.design');
    const before = state.emails.length;
    state.mail = false;
    const res = await call('POST', '/auth/forgot-password', { email: 'silent@studio.design' });

    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ accepted: true, delivery_configured: false });
    expect(state.emails).toHaveLength(before);
  });

  it('issues a fresh link that works after the previous one dies', async () => {
    const session = await signUp('again@studio.design');
    await call('POST', '/auth/forgot-password', { email: 'again@studio.design' });
    const first = resetToken();
    tokenRow(session.user.id, 'password_reset').expires_at = new Date(Date.now() - 1000);

    coolDownResendWait();
    await call('POST', '/auth/forgot-password', { email: 'again@studio.design' });
    const second = resetToken();

    expect(second).not.toBe(first);
    const rows = state.tokens.filter((t) => t.user_id === session.user.id && t.purpose === 'password_reset');
    expect(rows).toHaveLength(2);
    expect(rows[0].consumed_at).not.toBeNull();
    expect(rows[1].consumed_at).toBeNull();

    const replayed = await call('POST', '/auth/reset-password', { token: first, password: 'BrandN3wPass!' });
    expect(replayed.status).toBe(400);

    const fresh = await call('POST', '/auth/reset-password', { token: second, password: 'BrandN3wPass!' });
    expect(fresh.status).toBe(200);
  });

  it('holds the resend window without leaking whether the address exists', async () => {
    await signUp('paced@studio.design');
    const first = await call('POST', '/auth/forgot-password', { email: 'paced@studio.design' });
    const second = await call('POST', '/auth/forgot-password', { email: 'paced@studio.design' });
    const stranger = await call('POST', '/auth/forgot-password', { email: 'nobody@studio.design' });

    expect(first.body).toEqual(second.body);
    expect(second.body.retry_after_seconds).toBeGreaterThan(0);
    expect(stranger.body).toEqual(first.body);
    expect(state.emails).toHaveLength(2);
  });

  it('tells the page whether a link is still alive before the user types', async () => {
    const session = await signUp('alive@studio.design');
    await call('POST', '/auth/forgot-password', { email: 'alive@studio.design' });
    const token = resetToken();

    const good = await call('GET', `/auth/reset-password?token=${encodeURIComponent(token)}`);
    expect(good.status).toBe(200);
    expect(good.body).toMatchObject({ valid: true, email_masked: /^a\u2022+@studio\.design$/ });
    expect(tokenRow(session.user.id, 'password_reset').consumed_at).toBeNull();

    const short = await call('GET', '/auth/reset-password?token=1234');
    expect(short.body).toEqual({ valid: false });

    const forged = await call('GET', `/auth/reset-password?token=${'a'.repeat(64)}`);
    expect(forged.body).toEqual({ valid: false });

    const none = await call('GET', '/auth/reset-password');
    expect(none.body).toEqual({ valid: false });
  });

  it('refuses to set the password back to the one being replaced', async () => {
    await signUp('reuse@studio.design');
    await call('POST', '/auth/forgot-password', { email: 'reuse@studio.design' });
    const token = resetToken();
    const original = state.users[0].password_hash;

    const res = await call('POST', '/auth/reset-password', { token, password: 'Passw0rd!' });
    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/not used here before/);
    expect(state.users[0].password_hash).toBe(original);
    expect(tokenRow(state.users[0].id, 'password_reset').consumed_at).not.toBeNull();
  });

  it('revokes the link when the reset mail could not be delivered', async () => {
    const session = await signUp('drop@studio.design');
    state.mailFails = true;
    await call('POST', '/auth/forgot-password', { email: 'drop@studio.design' });

    expect(tokenRow(session.user.id, 'password_reset').consumed_at).not.toBeNull();
  });
});
