import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from 'vitest';
import { createHash } from 'crypto';
import type { Server } from 'http';
import type { AddressInfo } from 'net';

const h = vi.hoisted(() => {
  process.env.BCRYPT_ROUNDS = '4';
  process.env.GOOGLE_CLIENT_ID = 'client.apps.googleusercontent.com';
  process.env.GOOGLE_CLIENT_SECRET = 'gross-secret';
  process.env.GOOGLE_REDIRECT_URI = 'https://meeti.org.uk/auth/google/callback';
  process.env.GOOGLE_RATE_LIMIT_MAX = '1000';

  const state = {
    users: [] as any[],
    oauthAccounts: [] as any[],
    states: [] as any[],
    tokenCalls: [] as any[],
    tokenEndpoint: '',
    closeGoogle: null as null | (() => void),
    logs: [] as string[],
    userinfo: null as any,
    userinfoFails: false,
    emailVerifiedWrites: [] as string[],
    seq: 0,
  };

  class Database {
    constructor(_config?: unknown) {}
    async query(text: string, params: any[] = []) {
      if (text.includes('INSERT INTO oauth_accounts')) {
        state.oauthAccounts.push({
          id: `oa-${(state.seq += 1)}`,
          user_id: params[0],
          provider: params[1],
          provider_user_id: params[2],
          access_token: params[3],
          refresh_token: params[4],
          expires_at: params[5],
          scope: params[6],
        });
        return [];
      }
      if (text.includes('UPDATE oauth_accounts')) {
        const row = state.oauthAccounts.find((r) => r.id === params[params.length - 1]);
        if (row) {
          row.access_token = params[0];
          row.refresh_token = params[1];
          row.scope = params[3];
        }
        return [];
      }
      if (text.includes('UPDATE users SET email_verified')) {
        const user = state.users.find((u) => u.id === params[0]);
        if (user) user.email_verified = true;
        return [];
      }
      if (text.includes('UPDATE profiles SET profile_photo_url')) return [];
      if (text.includes('DELETE FROM oauth_accounts')) {
        state.oauthAccounts = state.oauthAccounts.filter((r) => r.user_id !== params[0]);
        return [];
      }
      if (text.includes('FROM oauth_accounts WHERE user_id')) {
        return state.oauthAccounts.filter((r) => r.user_id === params[0]);
      }
      throw new Error(`unexpected sql: ${text}`);
    }
    async queryOne(text: string, params: any[] = []) {
      if (text.includes('SELECT * FROM oauth_accounts WHERE provider')) {
        return (
          state.oauthAccounts.find(
            (r) => r.provider === params[0] && r.provider_user_id === params[1]
          ) || null
        );
      }
      if (text.includes('SELECT * FROM oauth_accounts WHERE user_id')) {
        return (
          state.oauthAccounts.find(
            (r) => r.provider === params[1] && r.user_id === params[0]
          ) || null
        );
      }
      throw new Error(`unexpected sql: ${text}`);
    }
  }

  class UserRepository {
    async findByEmail(email: string) {
      return state.users.find((u) => u.email === email) ?? null;
    }
    async findById(id: string) {
      return state.users.find((u) => u.id === id) ?? null;
    }
    async create(email: string) {
      const user = {
        id: `user-${(state.seq += 1)}`,
        email,
        email_verified: false,
        status: 'active',
      };
      state.users.push(user);
      return user;
    }
    async setEmailVerified(id: string, verified: boolean) {
      state.emailVerifiedWrites.push(`${id}:${verified}`);
      const user = state.users.find((u) => u.id === id);
      if (user) user.email_verified = verified;
    }
    async createProfile() {
      return null;
    }
    async updateLastActive() {
      return undefined;
    }
  }

  class OAuthStateRepository {
    async issue(input: any) {
      // Mirrors the real schema: oauth_states.user_id REFERENCES users(id).
      if (input.userId && !state.users.some((u) => u.id === input.userId)) {
        const error: any = new Error('insert or update on table "oauth_states" violates foreign key constraint');
        error.code = '23503';
        throw error;
      }
      const row = {
        id: `state-${(state.seq += 1)}`,
        user_id: input.userId ?? null,
        purpose: input.purpose,
        scopes: input.scopes ?? null,
        state_hash: input.stateHash,
        code_verifier: input.codeVerifier ?? null,
        expires_at: input.expiresAt,
        consumed_at: null as Date | null,
        created_at: new Date(),
      };
      state.states.push(row);
      return row;
    }
    async consume(stateHash: string, purpose: string, userId?: string | null) {
      const row = state.states.find(
        (r) =>
          r.state_hash === stateHash &&
          r.purpose === purpose &&
          !r.consumed_at &&
          r.expires_at > new Date() &&
          (!userId || r.user_id === userId)
      );
      if (!row) return null;
      row.consumed_at = new Date();
      return row;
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

vi.mock('../lib/crypto', () => ({
  encryptSecret: (value: string) => (value ? `enc:${value}` : value),
  decryptSecret: (value: string) => value,
}));

vi.mock('google-auth-library', async () => {
  const actual = await vi.importActual<typeof import('google-auth-library')>('google-auth-library');
  const http = await import('http');

  const google = http.createServer((req, res) => {
    let raw = '';
    req.on('data', (chunk) => (raw += chunk));
    req.on('end', () => {
      h.state.tokenCalls.push(Object.fromEntries(new URLSearchParams(raw)));
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(
        JSON.stringify({
          access_token: 'ya29.google-access-token',
          refresh_token: 'google-refresh-token-keep-me',
          expires_in: 3600,
          scope: 'https://www.googleapis.com/auth/calendar.events',
        })
      );
    });
  });
  await new Promise((resolve) => google.listen(0, '127.0.0.1', resolve));
  h.state.tokenEndpoint = `http://127.0.0.1:${(google.address() as any).port}/token`;
  h.state.closeGoogle = () => google.close();

  class TestOAuth2Client extends actual.OAuth2Client {
    constructor(clientId?: string, clientSecret?: string, redirectUri?: string) {
      super({
        clientId,
        clientSecret,
        redirectUri,
        endpoints: { oauth2TokenUrl: h.state.tokenEndpoint },
      });
    }
  }

  return { ...actual, OAuth2Client: TestOAuth2Client };
});

vi.mock('axios', () => ({
  default: {
    async get(url: string, config: any) {
      if (!url.includes('userinfo')) throw new Error(`unexpected url ${url}`);
      if (h.state.userinfoFails) {
        const error: any = new Error('Request failed with status code 400');
        error.config = config;
        error.response = { status: 400 };
        throw error;
      }
      return { data: h.state.userinfo };
    },
  },
}));

const { state } = h;

let server: Server;
let base = '';

async function call(
  method: 'GET' | 'POST' | 'DELETE',
  path: string,
  body?: unknown,
  token?: string
): Promise<{ status: number; body: any }> {
  const headers: Record<string, string> = { 'content-type': 'application/json' };
  if (token) headers.authorization = `Bearer ${token}`;
  const res = await fetch(`${base}${path}`, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : null };
}

function challengeFrom(verifier: string): string {
  return createHash('sha256').update(verifier).digest('base64url');
}

function googleIdentity(overrides: Record<string, unknown> = {}) {
  return {
    id: 'g-1001',
    email: 'Rivan@Studio.Design',
    verified_email: true,
    name: 'Rivan',
    picture: 'https://lh3.googleusercontent.com/a',
    ...overrides,
  };
}

async function issueUrl(scopes = 'calendar', token?: string, flow?: 'login' | 'connect') {
  const query = new URLSearchParams({ scopes });
  if (flow) query.set('flow', flow);
  const res = await call('GET', `/oauth/google/url?${query}`, undefined, token);
  expect(res.status).toBe(200);
  return res.body as { authUrl: string; state: string };
}

function signedInAs(userId: string) {
  state.users.push({ id: userId, email: `${userId}@studio.design`, email_verified: true });
}

beforeAll(async () => {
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
  h.state.closeGoogle?.();
});

beforeEach(() => {
  state.users = [];
  state.oauthAccounts = [];
  state.states = [];
  state.tokenCalls = [];
  state.logs = [];
  state.userinfo = googleIdentity();
  state.userinfoFails = false;
  state.emailVerifiedWrites = [];
  state.seq = 0;
  vi.spyOn(console, 'error').mockImplementation((...args: unknown[]) => {
    state.logs.push(args.map(String).join(' '));
  });
});

describe('GET /oauth/google/url', () => {
  it('issues an unguessable state and stores only its sha256 hash', async () => {
    const first = await issueUrl();
    const second = await issueUrl();

    expect(first.state).not.toBe(second.state);
    expect(first.state).toHaveLength(32);
    expect(/[A-Za-z0-9_-]+/.test(first.state)).toBe(true);

    const row = state.states[0];
    expect(row.state_hash).toHaveLength(64);
    expect(row.state_hash).not.toBe(first.state);
    expect(state.states.some((r) => Object.values(r).includes(first.state))).toBe(false);
  });

  it('binds a PKCE challenge so a stolen code cannot be redeemed elsewhere', async () => {
    const { authUrl, state: issued } = await issueUrl();
    const row = state.states[0];
    const params = new URL(authUrl).searchParams;

    expect(params.get('code_challenge_method')).toBe('S256');
    expect(params.get('code_challenge')).toBe(challengeFrom(row.code_verifier));
    expect(params.get('state')).toBe(issued);
    expect(params.get('prompt')).toBe('consent');
    expect(params.get('access_type')).toBe('offline');
    expect(params.get('scope')).toContain('calendar.events');
    expect(row.code_verifier).toBeTruthy();
    expect(row.code_verifier).not.toBe(params.get('code_challenge'));
    expect(authUrl).not.toContain(row.code_verifier);
  });

  it('requests exactly the capability combination it is handed', async () => {
    const { authUrl } = await issueUrl('drive,gmail');
    const scope = new URL(authUrl).searchParams.get('scope') || '';

    expect(scope).toContain('userinfo.email');
    expect(scope).toContain('drive.file');
    expect(scope).toContain('gmail.send');
    expect(scope).not.toContain('calendar.events');
    expect(state.states[0].scopes).toBe('drive,gmail');
  });

  it('expands full into every capability so one consent switches them all on', async () => {
    const { authUrl } = await issueUrl('full');
    const scope = new URL(authUrl).searchParams.get('scope') || '';

    expect(['drive.file', 'gmail.send', 'calendar.events'].every((name) => scope.includes(name))).toBe(true);
  });

  it('refuses to forward an unlisted scope name to Google', async () => {
    const { authUrl } = await issueUrl('drive,https://www.googleapis.com/auth/drive');
    const scope = new URL(authUrl).searchParams.get('scope') || '';

    expect(scope.split(' ')).toEqual([
      'https://www.googleapis.com/auth/userinfo.email',
      'https://www.googleapis.com/auth/userinfo.profile',
      'https://www.googleapis.com/auth/drive.file',
    ]);
  });

  it('asks for profile scopes only when the tier is unrecognised', async () => {
    const { authUrl } = await issueUrl('bogus');
    const scope = new URL(authUrl).searchParams.get('scope') || '';

    expect(scope).not.toContain('drive.file');
    expect(scope.split(' ')).toHaveLength(2);
  });

  it('keeps a sign-in a sign-in even when a session token is attached', async () => {
    const { config } = await import('../config');
    const jwt = (await import('jsonwebtoken')).default;
    signedInAs('user-9');
    const token = jwt.sign({ userId: 'user-9' }, config.jwt.secret);

    await issueUrl('basic', token);

    // /oauth/google/callback only consumes 'login' states, so silently promoting a
    // signed-in visitor's state to 'connect' would break their sign-in with a 400.
    expect(state.states[0].purpose).toBe('login');
    expect(state.states[0].user_id).toBeNull();
  });

  it('binds the state to the caller only when the connect flow is asked for', async () => {
    const { config } = await import('../config');
    const jwt = (await import('jsonwebtoken')).default;
    signedInAs('user-9');
    const token = jwt.sign({ userId: 'user-9' }, config.jwt.secret);

    await issueUrl('calendar', token, 'connect');

    expect(state.states[0].purpose).toBe('connect');
    expect(state.states[0].user_id).toBe('user-9');
  });

  it('refuses to start a connect without a session', async () => {
    const res = await call('GET', '/oauth/google/url?scopes=calendar&flow=connect');

    expect(res.status).toBe(401);
    expect(state.states).toHaveLength(0);
  });

  it('rejects a session whose account is gone instead of failing with a 500', async () => {
    // Live production case: oauth_states.user_id has a foreign key, so issuing a connect
    // state for a deleted account threw and the UI blamed the server for Google being off.
    const { config } = await import('../config');
    const jwt = (await import('jsonwebtoken')).default;
    const orphan = jwt.sign({ userId: 'user-deleted' }, config.jwt.secret);

    const res = await call('GET', '/oauth/google/url?scopes=calendar&flow=connect', undefined, orphan);

    expect(res.status).toBe(401);
    expect(res.status).not.toBe(500);
    expect(state.states).toHaveLength(0);
  });

  it('refuses an unknown flow', async () => {
    const res = await call('GET', '/oauth/google/url?scopes=calendar&flow=admin');

    expect(res.status).toBe(400);
    expect(state.states).toHaveLength(0);
  });
});

describe('POST /oauth/google/callback', () => {
  it('refuses to redeem a code when no state accompanies it', async () => {
    const res = await call('POST', '/oauth/google/callback', { code: 'suspect-code' });

    expect(res.status).toBe(400);
    expect(state.tokenCalls).toHaveLength(0);
  });

  it('refuses a forged state and never contacts Google', async () => {
    const res = await call('POST', '/oauth/google/callback', {
      code: 'suspect-code',
      state: 'a'.repeat(32),
    });

    expect(res.status).toBe(400);
    expect(state.tokenCalls).toHaveLength(0);
    expect(state.oauthAccounts).toHaveLength(0);
  });

  it('exchanges with the stored code_verifier and signs the user in once', async () => {
    const { state: issued } = await issueUrl();
    const verifier = state.states[0].code_verifier;

    const first = await call('POST', '/oauth/google/callback', { code: 'good-code', state: issued });
    expect(first.status).toBe(200);
    expect(first.body.token).toBeTruthy();
    expect(first.body.user.email).toBe('rivan@studio.design');
    expect(state.tokenCalls[0]).toMatchObject({
      grant_type: 'authorization_code',
      code: 'good-code',
      code_verifier: verifier,
    });

    const replay = await call('POST', '/oauth/google/callback', { code: 'good-code', state: issued });
    expect(replay.status).toBe(400);
    expect(state.tokenCalls).toHaveLength(1);
  });

  it('never trusts an email Google says is unverified', async () => {
    state.userinfo = googleIdentity({ verified_email: false });
    state.users.push({ id: 'user-victim', email: 'rivan@studio.design', email_verified: false });
    const { state: issued } = await issueUrl();

    const res = await call('POST', '/oauth/google/callback', { code: 'good-code', state: issued });

    expect(res.status).toBe(403);
    expect(state.oauthAccounts).toHaveLength(0);
    expect(res.body.token).toBeUndefined();
    expect(state.emailVerifiedWrites).toHaveLength(0);
  });

  it('signs the owner in instead of locking them out when Google vouches for the address', async () => {
    // Live production case: an account created with a password never confirmed its email
    // code, so Google sign-in answered 409 and the customer was thrown back to sign in.
    // Google proving the mailbox is the proof the code was meant to supply.
    state.users.push({ id: 'user-victim', email: 'rivan@studio.design', email_verified: false });
    const { state: issued } = await issueUrl();

    const res = await call('POST', '/oauth/google/callback', { code: 'good-code', state: issued });

    expect(res.status).toBe(200);
    expect(res.body.user.id).toBe('user-victim');
    expect(res.body.user.emailVerified).toBe(true);
    expect(res.body.isNewUser).toBe(false);
    expect(state.emailVerifiedWrites).toEqual(['user-victim:true']);
    expect(state.oauthAccounts[0].user_id).toBe('user-victim');
    expect(state.users[0].email_verified).toBe(true);
  });

  it('links by verified email and stores tokens encrypted', async () => {
    state.users.push({ id: 'user-owner', email: 'rivan@studio.design', email_verified: true });
    const { state: issued } = await issueUrl();

    const res = await call('POST', '/oauth/google/callback', { code: 'good-code', state: issued });

    expect(res.status).toBe(200);
    expect(res.body.user.id).toBe('user-owner');
    expect(res.body.isNewUser).toBe(false);
    const stored = state.oauthAccounts[0];
    expect(stored.user_id).toBe('user-owner');
    expect(stored.access_token).toBe('enc:ya29.google-access-token');
    expect(stored.refresh_token).toBe('enc:google-refresh-token-keep-me');
    expect(stored.scope).toContain('calendar.events');
  });
});

describe('POST /oauth/google/connect', () => {
  async function session(userId: string) {
    const { config } = await import('../config');
    const jwt = (await import('jsonwebtoken')).default;
    return jwt.sign({ userId }, config.jwt.secret);
  }

  it('requires a state and an authenticated session', async () => {
    const anonymous = await call('POST', '/oauth/google/connect', { code: 'x', state: 'y'.repeat(32) });
    expect(anonymous.status).toBe(401);

    const token = await session('user-a');
    const missing = await call('POST', '/oauth/google/connect', { code: 'x' }, token);
    expect(missing.status).toBe(400);
    expect(state.tokenCalls).toHaveLength(0);
  });

  it('rejects a connect state issued for somebody else without burning it', async () => {
    signedInAs('user-a');
    signedInAs('user-b');
    const mine = await session('user-a');
    const { state: issued } = await issueUrl('calendar', mine, 'connect');

    const attacker = await session('user-b');
    const stolen = await call('POST', '/oauth/google/connect', { code: 'x', state: issued }, attacker);

    expect(stolen.status).toBe(400);
    expect(state.oauthAccounts).toHaveLength(0);
    expect(state.tokenCalls).toHaveLength(0);

    const owner = await call('POST', '/oauth/google/connect', { code: 'x', state: issued }, mine);
    expect(owner.status).toBe(200);
    expect(state.oauthAccounts[0].user_id).toBe('user-a');

    const replay = await call('POST', '/oauth/google/connect', { code: 'x', state: issued }, mine);
    expect(replay.status).toBe(400);
    expect(state.tokenCalls).toHaveLength(1);
  });

  it('links the callers own Google identity for their own calendar', async () => {
    signedInAs('user-a');
    const token = await session('user-a');
    const { state: issued } = await issueUrl('calendar', token, 'connect');

    const res = await call('POST', '/oauth/google/connect', { code: 'x', state: issued }, token);

    expect(res.status).toBe(200);
    expect(state.oauthAccounts[0].user_id).toBe('user-a');
    expect(state.tokenCalls[0].code_verifier).toBe(state.states[0].code_verifier);
  });
});

describe('DELETE /oauth/google', () => {
  async function session(userId: string) {
    const { config } = await import('../config');
    const jwt = (await import('jsonwebtoken')).default;
    return jwt.sign({ userId }, config.jwt.secret);
  }

  async function connectedToken(userId: string) {
    signedInAs(userId);
    const token = await session(userId);
    const { state: issued } = await issueUrl('calendar', token, 'connect');
    const linked = await call('POST', '/oauth/google/connect', { code: 'x', state: issued }, token);
    expect(linked.status).toBe(200);
    return token;
  }

  it('cuts the grant at Google instead of only forgetting it locally', async () => {
    const { OAuth2Client } = await import('google-auth-library');
    const revoked: string[] = [];
    const spy = vi.spyOn(OAuth2Client.prototype as any, 'revokeToken').mockImplementation(async (value: string) => {
      revoked.push(value);
      return { data: {}, status: 200 };
    });
    const token = await connectedToken('user-a');

    const res = await call('DELETE', '/oauth/google', undefined, token);

    expect(res.status).toBe(200);
    expect(revoked).toHaveLength(1);
    expect(revoked[0]).toContain('google-refresh-token-keep-me');
    expect(state.oauthAccounts).toHaveLength(0);
    expect(res.body.revoked).toBe(true);
    spy.mockRestore();
  });

  it('still forgets the account when Google will not revoke, without logging the token', async () => {
    const { OAuth2Client } = await import('google-auth-library');
    const spy = vi.spyOn(OAuth2Client.prototype as any, 'revokeToken').mockImplementation(async () => {
      throw new Error('Request failed with status code 400: https://oauth2.googleapis.com/revoke?token=ya29.leak-me');
    });
    const token = await connectedToken('user-b');

    const res = await call('DELETE', '/oauth/google', undefined, token);

    expect(res.body).toMatchObject({ success: true, revoked: false });
    expect(state.oauthAccounts).toHaveLength(0);
    expect(state.logs.join('\n')).not.toContain('ya29.leak-me');
    spy.mockRestore();
  });

  it('answers success for an account that never connected', async () => {
    signedInAs('user-c');
    const token = await session('user-c');

    const res = await call('DELETE', '/oauth/google', undefined, token);

    expect(res).toMatchObject({ status: 200, body: { success: true, revoked: false } });
  });
});

describe('failure logging', () => {
  it('does not write Google bearer tokens into the server logs', async () => {
    state.userinfoFails = true;
    const { state: issued } = await issueUrl();

    const res = await call('POST', '/oauth/google/callback', { code: 'good-code', state: issued });

    expect(res.status).toBe(400);
    const dump = state.logs.join('\n');
    expect(dump).toBeTruthy();
    expect(dump).not.toContain('ya29.google-access-token');
    expect(dump).not.toContain('google-refresh-token-keep-me');
    expect(dump).not.toContain('good-code');
    expect(dump).not.toContain(issued);
  });
});
