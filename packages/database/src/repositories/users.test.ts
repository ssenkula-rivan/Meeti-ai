import { describe, it, expect } from 'vitest';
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

const PHOTO = 'https://lh3.googleusercontent.com/a/ABCDEFG';

describe('UserRepository - profile photo persistence', () => {
  it('createProfile writes profile_photo_url into the INSERT column list', async () => {
    const db = makeDb([{ user_id: 'user-A', profile_photo_url: PHOTO }]);
    const repo = new UserRepository(db);
    await repo.createProfile('user-A', {
      full_name: 'Rivan Ssenkula',
      profile_photo_url: PHOTO,
      preferred_language: 'en',
      output_language: 'en',
      date_format: 'YYYY-MM-DD',
      time_format: '24h',
    });

    const q = db.calls[0];
    expect(q.text).toMatch(/INSERT INTO profiles \([^)]*profile_photo_url/);
    expect(q.text).toMatch(/\$10/);
    expect(q.params[2]).toBe(PHOTO);
  });

  it('createProfile keeps every other column aligned after the photo is inserted', async () => {
    const db = makeDb([{}]);
    const repo = new UserRepository(db);
    await repo.createProfile('user-A', {
      full_name: 'Rivan',
      profile_photo_url: PHOTO,
      country: 'UG',
      timezone: 'Africa/Kampala',
      preferred_language: 'fr',
      output_language: 'en',
      date_format: 'DD-MM-YYYY',
      time_format: '12h',
      use_case: 'work',
    });

    expect(db.calls[0].params).toEqual([
      'user-A',
      'Rivan',
      PHOTO,
      'UG',
      'Africa/Kampala',
      'fr',
      'en',
      'DD-MM-YYYY',
      '12h',
      'work',
    ]);
  });

  it('updateProfile persists profile_photo_url when supplied', async () => {
    const db = makeDb([{ user_id: 'user-A' }]);
    const repo = new UserRepository(db);
    await repo.updateProfile('user-A', { profile_photo_url: PHOTO });

    const q = db.calls.find((c) => /UPDATE profiles/.test(c.text));
    expect(q?.text).toMatch(/profile_photo_url = \$\d+/);
    expect(q?.params).toContain(PHOTO);
  });

  it('getProfile is scoped to the requesting user', async () => {
    const db = makeDb([{ user_id: 'user-A' }]);
    const repo = new UserRepository(db);
    await repo.getProfile('user-A');

    expect(db.calls[0].text).toMatch(/WHERE user_id = \$1/);
    expect(db.calls[0].params).toEqual(['user-A']);
  });
});

describe('UserRepository - revoked principals', () => {
  it('revokePrincipal upserts one tombstone per account and never lowers the cutoff', async () => {
    const db = makeDb([]);
    const at = new Date('2026-12-29T10:00:00.000Z');
    await new UserRepository(db).revokePrincipal('user-A', at);

    expect(db.calls).toHaveLength(1);
    expect(db.calls[0].text).toMatch(/INSERT INTO revoked_principals \(user_id, revoked_at\)/);
    expect(db.calls[0].text).toMatch(/ON CONFLICT \(user_id\) DO UPDATE/);
    expect(db.calls[0].text).toMatch(/GREATEST\(revoked_principals\.revoked_at, EXCLUDED\.revoked_at\)/);
    expect(db.calls[0].params).toEqual(['user-A', at]);
  });

  it('revokePrincipal stamps the present moment when the caller does not choose one', async () => {
    const db = makeDb([]);
    const before = Date.now();
    await new UserRepository(db).revokePrincipal('user-A');

    const stamped = new Date(db.calls[0].params[1]).getTime();
    expect(stamped).toBeGreaterThanOrEqual(before);
    expect(stamped).toBeLessThanOrEqual(Date.now());
  });

  it('delete writes the tombstone before removing the row so a crash cannot leave a live credential', async () => {
    const db = makeDb([]);
    await new UserRepository(db).delete('user-A');

    expect(db.calls.map((c) => c.text)).toEqual([
      expect.stringMatching(/INSERT INTO revoked_principals/),
      expect.stringMatching(/^DELETE FROM revoked_tokens WHERE user_id = \$1/),
      expect.stringMatching(/^DELETE FROM users WHERE id = \$1/),
    ]);
  });

  it('listRevokedPrincipals reads only tombstones inside the credential lifetime', async () => {
    const since = new Date('2026-12-22T00:00:00.000Z');
    const db = makeDb([{ user_id: 'user-A', revoked_at: since }]);
    const rows = await new UserRepository(db).listRevokedPrincipals(since);

    expect(db.calls[0].text).toMatch(/FROM revoked_principals WHERE revoked_at >= \$1/);
    expect(db.calls[0].params).toEqual([since]);
    expect(rows).toEqual([{ user_id: 'user-A', revoked_at: since }]);
  });

  it('purgeRevokedPrincipals reports how many tombstones it dropped', async () => {
    const db = makeDb([{ user_id: 'user-A' }, { user_id: 'user-B' }]);
    const before = new Date('2026-01-01T00:00:00.000Z');
    const count = await new UserRepository(db).purgeRevokedPrincipals(before);

    expect(db.calls[0].text).toMatch(/DELETE FROM revoked_principals WHERE revoked_at < \$1 RETURNING/);
    expect(db.calls[0].params).toEqual([before]);
    expect(count).toBe(2);
  });
});

describe('credential closure storage', () => {
  it('revokeToken stores one row per credential and never rewrites a longer sentence', async () => {
    const db = makeDb([]);
    const expires = new Date('2027-01-01T00:00:00.000Z');
    await new UserRepository(db).revokeToken('tok-A', 'user-A', expires);

    expect(db.calls).toHaveLength(1);
    expect(db.calls[0].text).toMatch(/INSERT INTO revoked_tokens \(token_id, user_id, expires_at\)/);
    expect(db.calls[0].text).toMatch(/ON CONFLICT \(token_id\) DO NOTHING/);
    expect(db.calls[0].text).not.toMatch(/DO UPDATE/);
    expect(db.calls[0].params).toEqual(['tok-A', 'user-A', expires]);
  });

  it('listRevokedTokens reads only credentials that have not expired yet', async () => {
    const notBefore = new Date('2026-12-22T00:00:00.000Z');
    const db = makeDb([{ token_id: 'tok-A', user_id: 'user-A', expires_at: notBefore }]);
    const rows = await new UserRepository(db).listRevokedTokens(notBefore);

    expect(db.calls[0].text).toMatch(/FROM revoked_tokens WHERE expires_at >= \$1/);
    expect(db.calls[0].text).toMatch(/ORDER BY expires_at/);
    expect(db.calls[0].params).toEqual([notBefore]);
    expect(rows).toEqual([{ token_id: 'tok-A', user_id: 'user-A', expires_at: notBefore }]);
  });

  it('purgeRevokedTokens drops the rows that can no longer authenticate', async () => {
    const db = makeDb([{ token_id: 'tok-A' }]);
    const before = new Date('2026-01-01T00:00:00.000Z');
    const count = await new UserRepository(db).purgeRevokedTokens(before);

    expect(db.calls[0].text).toMatch(/DELETE FROM revoked_tokens WHERE expires_at < \$1 RETURNING token_id/);
    expect(db.calls[0].params).toEqual([before]);
    expect(count).toBe(1);
  });

  it('delete sweeps the closed credentials of the account it is erasing', async () => {
    const db = makeDb([]);
    await new UserRepository(db).delete('user-A');

    const sweep = db.calls.find((c) => /DELETE FROM revoked_tokens WHERE user_id = \$1/.test(c.text));
    expect(sweep?.params).toEqual(['user-A']);
    expect(db.calls.findIndex((c) => /DELETE FROM revoked_tokens/.test(c.text))).toBeLessThan(
      db.calls.findIndex((c) => /DELETE FROM users/.test(c.text))
    );
  });
});
