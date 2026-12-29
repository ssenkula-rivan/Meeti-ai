import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from 'vitest';
import type { Server } from 'http';
import type { AddressInfo } from 'net';
import {
  RevocationStore,
  configureRevocation,
  isRevokedCredential,
  parseCredential,
  refreshRevocations,
  resetRevocation,
} from '../services/session-revocation';

const h = vi.hoisted(() => {
  process.env.BCRYPT_ROUNDS = '4';
  const state = {
    users: [] as any[],
    emails: [] as any[],
    principals: [] as { user_id: string; revoked_at: Date }[],
    tokens: [] as { token_id: string; user_id: string; expires_at: Date }[],
    mail: false,
    persistFails: false,
    seq: 0,
  };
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
        email_verified: true,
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
  }

  class VerificationTokenRepository {
    async create() {
      return null;
    }
    async findLatest() {
      return null;
    }
    async revoke() {
      return undefined;
    }
  }

  class StorageService {
    async deleteByPrefix() {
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
      h.state.emails.push(message);
    },
  },
}));

vi.mock('../services/sms', () => ({
  smsService: { isConfigured: () => false, async send() {} },
}));

const { state } = h;

function fakeStore(): RevocationStore {
  return {
    async revokePrincipal(id, at) {
      if (state.persistFails) throw new Error('database unreachable');
      state.principals.push({ user_id: id, revoked_at: at });
    },
    async listRevokedPrincipals(since) {
      return state.principals.filter((r) => r.revoked_at >= since);
    },
    async purgeRevokedPrincipals(before) {
      const kept = state.principals.filter((r) => r.revoked_at >= before);
      const dropped = state.principals.length - kept.length;
      state.principals.length = 0;
      state.principals.push(...kept);
      return dropped;
    },
    async revokeToken(tokenId, userId, expiresAt) {
      if (state.persistFails) throw new Error('database unreachable');
      if (!state.tokens.some((r) => r.token_id === tokenId)) state.tokens.push({ token_id: tokenId, user_id: userId, expires_at: expiresAt });
    },
    async listRevokedTokens(notBefore) {
      return state.tokens.filter((r) => r.expires_at >= notBefore);
    },
    async purgeRevokedTokens(before) {
      const kept = state.tokens.filter((r) => r.expires_at >= before);
      const dropped = state.tokens.length - kept.length;
      state.tokens.length = 0;
      state.tokens.push(...kept);
      return dropped;
    },
  };
}

function payload(token: string): Record<string, unknown> {
  return JSON.parse(Buffer.from(token.split('.')[1], 'base64url').toString('utf8'));
}

async function signedIn(email: string) {
  const session = await signUp(email);
  configureRevocation(fakeStore());
  return session;
}

let server: Server;
let base = '';

async function call(
  method: 'GET' | 'POST',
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

async function signUp(email: string, password = 'Passw0rd!') {
  const res = await call('POST', '/auth/register', { email, password, fullName: 'Rivan' });
  expect(res.status).toBe(201);
  return res.body;
}

async function secondSession(email: string) {
  const res = await call('POST', '/auth/login', { email, password: 'Passw0rd!' });
  expect(res.status).toBe(200);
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
});

beforeEach(() => {
  state.users = [];
  state.emails = [];
  state.principals = [];
  state.tokens = [];
  state.mail = false;
  state.persistFails = false;
  state.seq = 0;
  resetRevocation();
});

describe('POST /auth/logout', () => {
  it('needs a signed-in caller', async () => {
    expect((await call('POST', '/auth/logout')).status).toBe(401);
  });

  it('gives every sign-in its own credential id', async () => {
    const session = await signedIn('mint@studio.design');
    const newer = await secondSession('mint@studio.design');

    expect(typeof payload(session.token).jti).toBe('string');
    expect(payload(newer.token).jti).not.toBe(payload(session.token).jti);
  });

  it('ends the credential the customer just signed out of', async () => {
    const session = await signedIn('out@studio.design');

    expect((await call('GET', '/auth/me', undefined, session.token)).status).toBe(200);

    const out = await call('POST', '/auth/logout', {}, session.token);
    expect(out.status).toBe(200);
    expect(out.body.message).toMatch(/session has ended/i);

    const after = await call('GET', '/auth/me', undefined, session.token);
    expect(after.status).toBe(401);
    expect(after.body.error).toMatch(/session has ended/i);
  });

  it('refuses the signed-out credential on every protected route', async () => {
    const session = await signedIn('wide@studio.design');
    await call('POST', '/auth/logout', {}, session.token);

    expect((await call('GET', '/auth/verification', undefined, session.token)).status).toBe(401);
    expect((await call('POST', '/auth/account/delete-code', {}, session.token)).status).toBe(401);
  });

  it('stores the closure so the credential cannot outlive a restart', async () => {
    const session = await signedIn('durable@studio.design');
    await call('POST', '/auth/logout', {}, session.token);

    expect(state.tokens).toHaveLength(1);
    expect(state.tokens[0].user_id).toBe(session.user.id);
    expect(state.tokens[0].expires_at.getTime()).toBeGreaterThan(Date.now());

    resetRevocation();
    configureRevocation(fakeStore());
    await refreshRevocations();

    expect(isRevokedCredential(parseCredential(payload(session.token)))).toBe(true);
  });

  it('leaves a session opened after the signed-out one usable', async () => {
    const session = await signedIn('two@studio.design');
    const newer = await secondSession('two@studio.design');

    expect((await call('POST', '/auth/logout', {}, session.token)).status).toBe(200);

    expect((await call('GET', '/auth/me', undefined, session.token)).status).toBe(401);
    expect((await call('GET', '/auth/me', undefined, newer.token)).status).toBe(200);
  });

  it('closes a credential that carries no token id instead of pretending', async () => {
    const { config } = await import('../config');
    const jwt = (await import('jsonwebtoken')).default;
    const legacy = jwt.sign({ userId: 'user-1' }, config.jwt.secret, { expiresIn: '7d' });
    state.users.push({ id: 'user-1', email: 'legacy@studio.design', password_hash: 'x', status: 'active' });
    configureRevocation(fakeStore());

    expect((await call('GET', '/auth/me', undefined, legacy)).status).toBe(200);
    expect((await call('POST', '/auth/logout', {}, legacy)).status).toBe(200);

    expect(state.principals.map((r) => r.user_id)).toEqual(['user-1']);
    expect((await call('GET', '/auth/me', undefined, legacy)).status).toBe(401);
  });

  it('refuses to claim the session ended when the closure could not be stored', async () => {
    const session = await signedIn('stalled@studio.design');
    state.persistFails = true;

    const out = await call('POST', '/auth/logout', {}, session.token);
    expect(out.status).toBe(503);
    expect(out.body.error).toMatch(/could not end your session/i);
    expect(state.tokens).toHaveLength(0);

    resetRevocation();
    configureRevocation(fakeStore());
    expect(isRevokedCredential(parseCredential(payload(session.token)))).toBe(false);
  });

  it('cannot be replayed with an already ended credential', async () => {
    const session = await signedIn('twice@studio.design');
    await call('POST', '/auth/logout', {}, session.token);

    expect((await call('POST', '/auth/logout', {}, session.token)).status).toBe(401);
    expect(state.tokens).toHaveLength(1);
  });
});
