import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from 'vitest';
import type { Server } from 'http';
import type { AddressInfo } from 'net';

const h = vi.hoisted(() => {
  process.env.BCRYPT_ROUNDS = '4';
  process.env.ASSISTANT_RATE_LIMIT_WINDOW_MS = '60000';
  process.env.ASSISTANT_RATE_LIMIT_MAX = '4';

  const state = {
    storeFails: false,
    reads: 0,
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

  class AssistantRepository {
    async listRecent() {
      state.reads += 1;
      return [];
    }
    async clear() {
      state.reads += 1;
      return 0;
    }
  }

  class MeetingRepository {
    async findById() {
      return null;
    }
  }

  return { state, Database, AssistantRepository, MeetingRepository };
});

vi.mock('@meeti/database', () => ({
  Database: h.Database,
  AssistantRepository: h.AssistantRepository,
  MeetingRepository: h.MeetingRepository,
}));

const { state } = h;

let server: Server;
let base = '';
let token = '';

async function get(path: string, auth = token) {
  const headers: Record<string, string> = {};
  if (auth) headers.authorization = `Bearer ${auth}`;
  const res = await fetch(`${base}${path}`, { headers });
  return { status: res.status, body: await res.json().catch(() => null), headers: res.headers };
}

beforeAll(async () => {
  const { config } = await import('../config');
  const jwt = (await import('jsonwebtoken')).default;
  token = jwt.sign({ userId: 'user-1' }, config.jwt.secret);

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
  const { assistantRouter } = await import('./assistant');
  const { errorHandler } = await import('../middleware/error-handler');

  const app = express();
  app.use(express.json());
  app.use('/assistant', assistantRouter);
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
  state.reads = 0;
  state.counts.clear();
  state.keys = [];
});

describe('assistant rate limit tier', () => {
  it('runs on its own one minute tier, not the fifteen minute auth window', async () => {
    const { config } = await import('../config');
    expect(config.security.rateLimit.assistantWindowMs).toBe(60_000);
    expect(config.security.rateLimit.assistantMax).toBe(4);

    const res = await get('/assistant/messages', '');
    expect(res.status).toBe(401);
    expect(res.headers.get('ratelimit-policy')).toBe('4;w=60');
    expect(res.headers.get('ratelimit')).toContain('limit=4');
    expect(state.keys[0]).toMatch(/^assistant:ip:.*127\.0\.0\.1\|60000$/);
    expect(state.reads).toBe(0);
  });

  it('blocks the fifth question inside the same minute before it costs anything', async () => {
    for (let i = 0; i < 4; i += 1) {
      const ok = await get('/assistant/messages');
      expect(ok.status).toBe(200);
    }

    const blocked = await get('/assistant/messages');
    expect(blocked.status).toBe(429);
    expect(blocked.body).toEqual({
      error: 'Too many questions at once. Give the assistant a moment, then ask again.',
      status: 429,
    });
    expect(state.reads).toBe(4);
  });

  it('counts a signed-in caller per user, so a shared office ip is not one bucket', async () => {
    const res = await get('/assistant/messages');

    expect(res.status).toBe(200);
    expect(state.keys[0]).toMatch(/^assistant:user:user-1\|60000$/);
  });

  it('fails closed when the counting store is unreachable', async () => {
    state.storeFails = true;

    const res = await get('/assistant/messages');

    expect(res.status).toBe(503);
    expect(res.body).toEqual({ error: 'Rate limiting temporarily unavailable.', status: 503 });
    expect(state.reads).toBe(0);
  });
});
