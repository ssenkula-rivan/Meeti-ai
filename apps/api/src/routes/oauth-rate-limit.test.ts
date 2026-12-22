import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from 'vitest';
import type { Server } from 'http';
import type { AddressInfo } from 'net';

const h = vi.hoisted(() => {
  process.env.BCRYPT_ROUNDS = '4';
  process.env.GOOGLE_CLIENT_ID = 'client.apps.googleusercontent.com';
  process.env.GOOGLE_CLIENT_SECRET = 'gross-secret';
  process.env.GOOGLE_REDIRECT_URI = 'https://meeti.org.uk/auth/google/callback';
  process.env.GOOGLE_RATE_LIMIT_WINDOW_MS = '60000';
  process.env.GOOGLE_RATE_LIMIT_MAX = '4';

  const state = {
    storeFails: false,
    issued: 0,
    counts: new Map<string, number>(),
    keys: [] as string[],
  };

  class Database {
    constructor(_config?: unknown) {}
    async query() {
      return [];
    }
    async queryOne() {
      return null;
    }
  }

  class UserRepository {
    async findByEmail() {
      return null;
    }
    async findById() {
      return null;
    }
  }

  class OAuthStateRepository {
    async issue() {
      state.issued += 1;
      return { id: `state-${state.issued}` };
    }
    async consume() {
      return null;
    }
    async purgeExpired() {
      return 0;
    }
  }

  return { state, Database, UserRepository, OAuthStateRepository };
});

vi.mock('@meeti/database', () => ({
  Database: h.Database,
  UserRepository: h.UserRepository,
  OAuthStateRepository: h.OAuthStateRepository,
}));

const { state } = h;

let server: Server;
let base = '';

async function get(path: string, token?: string) {
  const headers: Record<string, string> = {};
  if (token) headers.authorization = `Bearer ${token}`;
  const res = await fetch(`${base}${path}`, { headers });
  return { status: res.status, body: await res.json().catch(() => null), headers: res.headers };
}

beforeAll(async () => {
  const { configureRateLimitStore } = await import('../middleware/rate-limit');

  configureRateLimitStore({
    async increment(key: string, windowMs: number) {
      if (state.storeFails) throw new Error('store unreachable');
      state.keys.push(`${key}|${windowMs}`);
      const total = (state.counts.get(key) || 0) + 1;
      state.counts.set(key, total);
      return { total, resetAt: Date.now() + windowMs };
    },
  });

  const express = (await import('express')).default;
  const { oauthRouter } = await import('./oauth');
  const { errorHandler } = await import('../middleware/error-handler');

  const app = express();
  app.use(express.json());
  app.use('/oauth', oauthRouter);
  app.use(errorHandler);

  server = app.listen(0);
  await new Promise((resolve) => server.once('listening', resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}, 120_000);

afterAll(() => {
  server?.close();
});

beforeEach(() => {
  state.storeFails = false;
  state.issued = 0;
  state.counts.clear();
  state.keys = [];
});

describe('google oauth rate limit tier', () => {
  it('runs on the standard one minute window, not the fifteen minute auth window', async () => {
    const { config } = await import('../config');
    expect(config.security.rateLimit.googleWindowMs).toBe(60_000);
    expect(config.security.rateLimit.googleMax).toBe(4);

    const res = await get('/oauth/google/url?scopes=calendar');
    expect(res.status).toBe(200);
    expect(res.headers.get('ratelimit-policy')).toBe('4;w=60');
    expect(res.headers.get('ratelimit')).toContain('limit=4');
    expect(state.keys[0]).toMatch(/^google:ip:.*127\.0\.0\.1\|60000$/);
  });

  it('blocks the fifth handoff attempt inside the same minute', async () => {
    for (let i = 0; i < 4; i += 1) {
      const ok = await get('/oauth/google/url?scopes=basic');
      expect(ok.status).toBe(200);
    }

    const blocked = await get('/oauth/google/url?scopes=basic');
    expect(blocked.status).toBe(429);
    expect(blocked.body).toEqual({
      error: 'Too many Google authorisation attempts. Please try again later.',
      status: 429,
    });
    expect(state.issued).toBe(4);
  });

  it('counts a signed-in caller per user, so a shared office ip is not one bucket', async () => {
    const { config } = await import('../config');
    const jwt = (await import('jsonwebtoken')).default;

    const res = await get('/oauth/google/url?scopes=basic', jwt.sign({ userId: 'user-77' }, config.jwt.secret));

    expect(res.status).toBe(200);
    expect(state.keys[0]).toMatch(/^google:user:user-77\|60000$/);
  });

  it('fails closed when the counting store is unreachable', async () => {
    state.storeFails = true;

    const res = await get('/oauth/google/url?scopes=basic');

    expect(res.status).toBe(503);
    expect(res.body).toEqual({ error: 'Rate limiting temporarily unavailable.', status: 503 });
    expect(state.issued).toBe(0);
  });
});
