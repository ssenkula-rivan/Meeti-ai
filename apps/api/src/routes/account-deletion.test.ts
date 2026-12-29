import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from 'vitest';
import type { Server } from 'http';
import type { AddressInfo } from 'net';
import {
  RevocationStore,
  configureRevocation,
  isRevokedPrincipal,
  refreshRevocations,
  resetRevocation,
} from '../services/session-revocation';

const h = vi.hoisted(() => {
  process.env.BCRYPT_ROUNDS = '4';
  const state = {
    users: [] as any[],
    tokens: [] as any[],
    emails: [] as any[],
    mail: true,
    mailFails: false,
    purged: [] as string[],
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
    async getProfile() {
      return null;
    }
    async updateLastActive() {
      return undefined;
    }
    async setEmailVerified(id: string, verified: boolean) {
      const user = byId(id);
      if (user) user.email_verified = verified;
    }
    async delete(id: string) {
      state.users = state.users.filter((u) => u.id !== id);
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

  class StorageService {
    async deleteByPrefix(prefix: string) {
      state.purged.push(prefix);
      return { ok: true, provider: 'local' };
    }
  }

  return { state, Database, UserRepository, VerificationTokenRepository, StorageService };
});

vi.mock('@meeti/database', () => ({
  Database: h.Database,
  UserRepository: h.UserRepository,
  VerificationTokenRepository: h.VerificationTokenRepository,
}));

vi.mock('../services/storage', () => ({ StorageService: h.StorageService }));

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
  smsService: { isConfigured: () => false, async send() {} },
}));

const { state } = h;

let server: Server;
let base = '';

async function call(
  method: 'GET' | 'POST' | 'PATCH' | 'DELETE',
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

async function signUp(email: string, password = 'Passw0rd!') {
  const res = await call('POST', '/auth/register', { email, password, fullName: 'Rivan' });
  expect(res.status).toBe(201);
  return res.body;
}

async function seedPasswordless(email: string) {
  const session = await signUp(email);
  const user = state.users.find((u) => u.email === email);
  user.password_hash = null;
  user.email_verified = true;
  return session;
}

function coolDownResendWait() {
  state.tokens.forEach((t) => {
    t.created_at = new Date(Date.now() - 61_000);
  });
}

function deletionRows(liveOnly = false) {
  const rows = state.tokens.filter((t) => t.purpose === 'deletion');
  return liveOnly ? rows.filter((t) => !t.consumed_at) : rows;
}

function lastDeletionRow() {
  const rows = deletionRows();
  if (!rows.length) throw new Error('no deletion token was issued');
  return rows[rows.length - 1];
}

async function issueCode(session: any) {
  const res = await call('POST', '/auth/account/delete-code', {}, session.token);
  expect(res.status).toBe(200);
  return codeFrom(lastEmail());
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
  state.purged = [];
  state.mail = true;
  state.mailFails = false;
  state.seq = 0;
  resetRevocation();
  delete process.env.FEATURE_AUTH_DEV_ECHO;
});

describe('POST /auth/account/delete-code', () => {
  it('needs a signed-in caller', async () => {
    expect((await call('POST', '/auth/account/delete-code', {})).status).toBe(401);
  });

  it('mails a code that states the consequence and stores only its hash', async () => {
    const session = await seedPasswordless('ghost@studio.design');
    const res = await call('POST', '/auth/account/delete-code', {}, session.token);
    const code = codeFrom(lastEmail());

    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ sent: true, destination: /^g\u2022+@studio\.design$/, resend_after_seconds: 60 });
    expect(res.body.dev_code).toBeUndefined();
    expect(lastEmail().subject).toMatch(/deletion/i);
    expect(lastEmail().text).toMatch(/permanently deletes your account/);
    expect(deletionRows()).toHaveLength(1);
    expect(deletionRows()[0]).toMatchObject({ purpose: 'deletion', user_id: session.user.id });
    expect(JSON.stringify(deletionRows())).not.toContain(code);
  });

  it('keeps the account alive when the mail transport rejects the code', async () => {
    const session = await seedPasswordless('bounced@studio.design');
    state.mailFails = true;
    const res = await call('POST', '/auth/account/delete-code', {}, session.token);

    expect(res.status).toBe(502);
    expect(state.users).toHaveLength(1);
    expect(deletionRows(true)).toHaveLength(0);
  });

  it('says 503 instead of pretending when email delivery is not configured', async () => {
    const session = await seedPasswordless('nomail@studio.design');
    state.mail = false;
    const res = await call('POST', '/auth/account/delete-code', {}, session.token);

    expect(res.status).toBe(503);
    expect(deletionRows()).toHaveLength(0);
  });

  it('throttles a second request inside the cooldown window', async () => {
    const session = await seedPasswordless('paced@studio.design');
    await call('POST', '/auth/account/delete-code', {}, session.token);
    const before = state.emails.length;
    const second = await call('POST', '/auth/account/delete-code', {}, session.token);

    expect(second.status).toBe(429);
    expect(Number(second.headers.get('retry-after'))).toBeGreaterThan(0);
    expect(state.emails).toHaveLength(before);
    expect(deletionRows(true)).toHaveLength(1);
  });

  it('does not let a verification code double as a deletion code', async () => {
    const session = await signUp('crossed@studio.design');
    await call('POST', '/auth/verification/email/send', {}, session.token);
    const emailCode = codeFrom(lastEmail());

    const res = await call('DELETE', '/auth/account', { code: emailCode }, session.token);
    expect(res.status).toBe(400);
    expect(state.users).toHaveLength(1);
  });
});

describe('DELETE /auth/account', () => {
  it('needs a signed-in caller', async () => {
    expect((await call('DELETE', '/auth/account', { password: 'Passw0rd!' })).status).toBe(401);
  });

  it('refuses to act on an empty body instead of deleting on a bare request', async () => {
    const session = await seedPasswordless('empty@studio.design');
    const res = await call('DELETE', '/auth/account', {}, session.token);

    expect(res.status).toBe(400);
    expect(state.users).toHaveLength(1);
    expect(state.purged).toHaveLength(0);
  });

  it('deletes a password-less account with the code sent to its email', async () => {
    const session = await seedPasswordless('google@studio.design');
    const code = await issueCode(session);

    const res = await call('DELETE', '/auth/account', { code }, session.token);

    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ success: true });
    expect(state.users).toHaveLength(0);
    expect(state.purged).toEqual([`users/${session.user.id}/`]);
  });

  it('deletes an account whose owner can no longer recall the password', async () => {
    const session = await signUp('forgot@studio.design');
    const code = await issueCode(session);

    const res = await call('DELETE', '/auth/account', { code }, session.token);

    expect(res.status).toBe(200);
    expect(state.users).toHaveLength(0);
  });

  it('still honours the password path', async () => {
    const session = await signUp('keepme@studio.design');
    const wrong = await call('DELETE', '/auth/account', { password: 'nope' }, session.token);

    expect(wrong.status).toBe(401);
    expect(state.users).toHaveLength(1);

    const right = await call('DELETE', '/auth/account', { password: 'Passw0rd!' }, session.token);
    expect(right.status).toBe(200);
    expect(state.users).toHaveLength(0);
  });

  it('spends the code once and refuses a replay', async () => {
    const session = await seedPasswordless('once@studio.design');
    const code = await issueCode(session);
    await call('DELETE', '/auth/account', { code }, session.token);

    expect(state.users).toHaveLength(0);
    expect(deletionRows(true)).toHaveLength(0);
  });

  it('counts wrong codes and locks the code out before a guess can delete anything', async () => {
    const session = await seedPasswordless('guess@studio.design');
    const code = await issueCode(session);

    let last: any;
    for (let i = 0; i < 5; i += 1) {
      last = await call('DELETE', '/auth/account', { code: '000000' }, session.token);
    }

    expect(last.status).toBe(429);
    expect(last.body.error).toMatch(/Too many incorrect attempts/);
    expect(state.users).toHaveLength(1);
    expect(state.purged).toHaveLength(0);

    const after = await call('DELETE', '/auth/account', { code }, session.token);
    expect(after.status).toBe(400);
    expect(state.users).toHaveLength(1);
  });

  it('rejects an expired code without deleting the account', async () => {
    const session = await seedPasswordless('stale@studio.design');
    const code = await issueCode(session);
    lastDeletionRow().expires_at = new Date(Date.now() - 1000);

    const res = await call('DELETE', '/auth/account', { code }, session.token);

    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/expired/);
    expect(state.users).toHaveLength(1);
  });

  it('validates the shape of the code before touching storage', async () => {
    const session = await seedPasswordless('shape@studio.design');
    const res = await call('DELETE', '/auth/account', { code: '12ab' }, session.token);

    expect(res.status).toBe(400);
    expect(res.body.field).toBe('code');
    expect(state.purged).toHaveLength(0);
    expect(deletionRows()).toHaveLength(0);
  });
});

describe('credential held by a deleted account', () => {
  it('refuses the seven-day token once the account is gone', async () => {
    const session = await seedPasswordless('phantom@studio.design');
    const code = await issueCode(session);

    expect((await call('DELETE', '/auth/account', { code }, session.token)).status).toBe(200);

    const me = await call('GET', '/auth/me', undefined, session.token);
    expect(me.status).toBe(401);
  });

  it('refuses every protected route, not just the one that reports the account', async () => {
    const session = await seedPasswordless('echo@studio.design');
    const code = await issueCode(session);
    await call('DELETE', '/auth/account', { code }, session.token);

    const state = await call('GET', '/auth/verification', undefined, session.token);
    expect(state.status).toBe(401);

    const codeAgain = await call('POST', '/auth/account/delete-code', {}, session.token);
    expect(codeAgain.status).toBe(401);
  });

  it('keeps the credential dead across a restart because the cutoff is stored', async () => {
    const rows: { user_id: string; revoked_at: Date }[] = [];
    const store: RevocationStore = {
      async revokePrincipal(id, at) {
        rows.push({ user_id: id, revoked_at: at });
      },
      async listRevokedPrincipals(since) {
        return rows.filter((r) => r.revoked_at >= since);
      },
      async purgeRevokedPrincipals(before) {
        const kept = rows.filter((r) => r.revoked_at >= before);
        const dropped = rows.length - kept.length;
        rows.length = 0;
        rows.push(...kept);
        return dropped;
      },
      async revokeToken() {},
      async listRevokedTokens() {
        return [];
      },
      async purgeRevokedTokens() {
        return 0;
      },
    };
    configureRevocation(store);

    const session = await seedPasswordless('afterlife@studio.design');
    const minted = Math.floor(Date.now() / 1000) - 3_600;
    const code = await issueCode(session);
    const res = await call('DELETE', '/auth/account', { code }, session.token);

    expect(res.status).toBe(200);
    expect(rows.map((r) => r.user_id)).toEqual([session.user.id]);

    resetRevocation();
    configureRevocation(store);
    expect(await refreshRevocations()).toBe(1);
    expect(isRevokedPrincipal(session.user.id, minted)).toBe(true);
  });
});

describe('GET /auth/verification', () => {
  it('tells the client which confirmation method the account can use', async () => {
    const withPassword = await signUp('pw@studio.design');
    const pwState = await call('GET', '/auth/verification', undefined, withPassword.token);

    const session = await seedPasswordless('nopw@studio.design');
    const noPwState = await call('GET', '/auth/verification', undefined, session.token);

    expect(pwState.body.has_password).toBe(true);
    expect(noPwState.body.has_password).toBe(false);
    expect(noPwState.body.delivery).toMatchObject({ email: true });
  });
});
