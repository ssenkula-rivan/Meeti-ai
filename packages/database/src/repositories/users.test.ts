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
