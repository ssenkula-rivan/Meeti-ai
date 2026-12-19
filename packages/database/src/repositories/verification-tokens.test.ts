import { describe, it, expect } from 'vitest';
import { VerificationTokenRepository } from './verification-tokens';
import { UserRepository } from './users';
import { Queryable } from '../interfaces';

type Call = { text: string; params: any[] };

function makeDb(rows: any[] = []): Queryable & { calls: Call[] } {
  const calls: Call[] = [];
  return {
    calls,
    async query<T = any>(text: string, params: any[] = []): Promise<T[]> {
      calls.push({ text, params });
      return rows as T[];
    },
    async queryOne<T = any>(text: string, params: any[] = []): Promise<T | null> {
      calls.push({ text, params });
      return (rows[0] ?? null) as T | null;
    },
  };
}

function highestPlaceholder(text: string): number {
  return [...text.matchAll(/\$(\d+)/g)].reduce((max, m) => Math.max(max, Number(m[1])), 0);
}

const ROW = {
  id: 'token-1',
  user_id: 'user-A',
  purpose: 'email',
  token_hash: 'a'.repeat(64),
  expires_at: new Date(),
  attempts: 0,
  consumed_at: null,
  created_at: new Date(),
};

describe('VerificationTokenRepository', () => {
  it('inserts only the hash and keeps every placeholder bound to a parameter', async () => {
    const db = makeDb([ROW]);
    const repo = new VerificationTokenRepository(db);
    const expiresAt = new Date('2030-01-01T00:00:00.000Z');

    const created = await repo.create({
      userId: 'user-A',
      purpose: 'password_reset',
      tokenHash: 'b'.repeat(64),
      expiresAt,
    });

    expect(created).toEqual(ROW);
    const q = db.calls[0];
    expect(q.text).toMatch(/INSERT INTO verification_tokens/);
    expect(q.text).toMatch(/RETURNING \*/);
    expect(q.params).toEqual(['user-A', 'password_reset', 'b'.repeat(64), expiresAt]);
    expect(highestPlaceholder(q.text)).toBe(q.params.length);
  });

  it('never writes a plaintext value into token_hash', async () => {
    const db = makeDb([ROW]);
    const repo = new VerificationTokenRepository(db);
    await repo.create({ userId: 'user-A', purpose: 'email', tokenHash: 'c'.repeat(64), expiresAt: new Date() });

    expect(JSON.stringify(db.calls[0].params)).not.toMatch(/"123456"/);
    expect(db.calls[0].params[2]).toHaveLength(64);
  });

  it('finds only unconsumed tokens, newest first, scoped to the purpose', async () => {
    const db = makeDb([ROW]);
    const repo = new VerificationTokenRepository(db);
    await repo.findLatest('user-A', 'phone');

    const q = db.calls[0];
    expect(q.params).toEqual(['user-A', 'phone']);
    expect(q.text).toMatch(/consumed_at IS NULL/);
    expect(q.text).toMatch(/ORDER BY created_at DESC LIMIT 1/);
    expect(highestPlaceholder(q.text)).toBe(q.params.length);
  });

  it('looks a token up by hash alone and refuses a consumed row', async () => {
    const db = makeDb([ROW]);
    const repo = new VerificationTokenRepository(db);
    await repo.findByHash('d'.repeat(64));

    const q = db.calls[0];
    expect(q.params).toEqual(['d'.repeat(64)]);
    expect(q.text).toMatch(/token_hash = \$1/);
    expect(q.text).toMatch(/consumed_at IS NULL/);
  });

  it('consumes a row once, so a replayed confirm changes nothing', async () => {
    const db = makeDb([ROW]);
    const repo = new VerificationTokenRepository(db);
    await repo.markConsumed('token-1');

    const q = db.calls[0];
    expect(q.text).toMatch(/SET consumed_at = NOW\(\)/);
    expect(q.text).toMatch(/id = \$1 AND consumed_at IS NULL/);
    expect(q.params).toEqual(['token-1']);
  });

  it('increments attempts in SQL instead of overwriting a concurrent count', async () => {
    const db = makeDb();
    const repo = new VerificationTokenRepository(db);
    await repo.registerAttempt('token-1');

    expect(db.calls[0].text).toMatch(/attempts = attempts \+ 1/);
    expect(db.calls[0].params).toEqual(['token-1']);
  });

  it('revokes every live row for a user and purpose in one statement', async () => {
    const db = makeDb();
    const repo = new VerificationTokenRepository(db);
    await repo.revoke('user-A', 'email');

    const q = db.calls[0];
    expect(q.params).toEqual(['user-A', 'email']);
    expect(q.text).toMatch(/consumed_at IS NULL/);
    expect(q.text).toMatch(/user_id = \$1 AND purpose = \$2/);
  });

  it('returns null instead of throwing when no row matches', async () => {
    const repo = new VerificationTokenRepository(makeDb([]));
    await expect(repo.findLatest('user-A', 'email')).resolves.toBeNull();
    await expect(repo.findByHash('missing')).resolves.toBeNull();
  });

  it('throws when the INSERT comes back without a row', async () => {
    const repo = new VerificationTokenRepository(makeDb([]));
    await expect(
      repo.create({ userId: 'user-A', purpose: 'email', tokenHash: 'e'.repeat(64), expiresAt: new Date() })
    ).rejects.toThrow(/verification token/i);
  });
});

describe('UserRepository - identity writes', () => {
  it('setEmail resets the verification flag with the address', async () => {
    const db = makeDb();
    await new UserRepository(db).setEmail('user-A', 'new@studio.design');

    const q = db.calls[0];
    expect(q.text).toMatch(/UPDATE users SET email = \$2, email_verified = FALSE/);
    expect(q.text).toMatch(/updated_at = NOW\(\)/);
    expect(q.params).toEqual(['user-A', 'new@studio.design']);
    expect(highestPlaceholder(q.text)).toBe(q.params.length);
  });

  it('setPhone clears the phone verification flag', async () => {
    const db = makeDb();
    await new UserRepository(db).setPhone('user-A', '+256700000000');

    const q = db.calls[0];
    expect(q.text).toMatch(/UPDATE users SET phone = \$2, phone_verified = FALSE/);
    expect(q.params).toEqual(['user-A', '+256700000000']);
    expect(highestPlaceholder(q.text)).toBe(q.params.length);
  });

  it('setEmailVerified and setPhoneVerified write their own column only', async () => {
    const db = makeDb();
    const repo = new UserRepository(db);
    await repo.setEmailVerified('user-A', true);
    await repo.setPhoneVerified('user-A', true);

    expect(db.calls[0].text).toMatch(/SET email_verified = \$2/);
    expect(db.calls[0].text).not.toMatch(/phone_verified/);
    expect(db.calls[1].text).toMatch(/SET phone_verified = \$2/);
    expect(db.calls[1].text).not.toMatch(/email_verified/);
    expect(db.calls[1].params).toEqual(['user-A', true]);
  });

  it('setPasswordHash touches only the hash and the bookkeeping columns', async () => {
    const db = makeDb();
    await new UserRepository(db).setPasswordHash('user-A', 'bcrypt-hash');

    const q = db.calls[0];
    expect(q.text).toMatch(/SET password_hash = \$2/);
    expect(q.text).toMatch(/updated_at = NOW\(\)/);
    expect(q.text).not.toMatch(/email_verified|phone_verified/);
    expect(q.params).toEqual(['user-A', 'bcrypt-hash']);
  });
});
