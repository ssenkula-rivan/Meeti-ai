import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import {
  RevocationStore,
  configureRevocation,
  deadCredentialCount,
  isRevokedCredential,
  isRevokedPrincipal,
  parseCredential,
  refreshRevocations,
  resetRevocation,
  revokedPrincipalCount,
  revokeCredential,
  revokePrincipal,
  startRevocationSweep,
  stopRevocationSweep,
  TOKEN_LIFETIME_MS,
} from './session-revocation';

const DAY = 86_400_000;
const nowSeconds = () => Math.floor(Date.now() / 1000);

type Row = { user_id: string; revoked_at: Date };
type TokenRow = { token_id: string; user_id: string; expires_at: Date };

const noTokens = {
  async revokeToken() {},
  async listRevokedTokens(): Promise<TokenRow[]> {
    return [];
  },
  async purgeRevokedTokens() {
    return 0;
  },
};

function fakeStore(rows: Row[] = [], tokenRows: TokenRow[] = []) {
  const calls = {
    revoke: [] as [string, Date][],
    list: [] as Date[],
    purge: [] as Date[],
    revokeToken: [] as [string, string, Date][],
    listTokens: [] as Date[],
    purgeTokens: [] as Date[],
  };
  const store: RevocationStore = {
    async revokePrincipal(id: string, at: Date) {
      calls.revoke.push([id, at]);
      const existing = rows.find((r) => r.user_id === id);
      if (existing) {
        if (new Date(at) > new Date(existing.revoked_at)) existing.revoked_at = at;
        return;
      }
      rows.push({ user_id: id, revoked_at: at });
    },
    async listRevokedPrincipals(since: Date) {
      calls.list.push(since);
      return rows.filter((r) => new Date(r.revoked_at) >= since);
    },
    async purgeRevokedPrincipals(before: Date) {
      calls.purge.push(before);
      let dropped = 0;
      for (let i = rows.length - 1; i >= 0; i -= 1) {
        if (new Date(rows[i].revoked_at) < before) {
          rows.splice(i, 1);
          dropped += 1;
        }
      }
      return dropped;
    },
    async revokeToken(tokenId: string, userId: string, expiresAt: Date) {
      calls.revokeToken.push([tokenId, userId, expiresAt]);
      if (!tokenRows.some((r) => r.token_id === tokenId)) tokenRows.push({ token_id: tokenId, user_id: userId, expires_at: expiresAt });
    },
    async listRevokedTokens(notBefore: Date) {
      calls.listTokens.push(notBefore);
      return tokenRows.filter((r) => new Date(r.expires_at) >= notBefore);
    },
    async purgeRevokedTokens(before: Date) {
      calls.purgeTokens.push(before);
      let dropped = 0;
      for (let i = tokenRows.length - 1; i >= 0; i -= 1) {
        if (new Date(tokenRows[i].expires_at) < before) {
          tokenRows.splice(i, 1);
          dropped += 1;
        }
      }
      return dropped;
    },
  };
  return { store, calls, rows, tokenRows };
}

let spy: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  resetRevocation();
  spy = vi.spyOn(console, 'error').mockImplementation(() => {});
});

afterEach(() => {
  stopRevocationSweep();
  resetRevocation();
  spy.mockRestore();
});

describe('isRevokedPrincipal', () => {
  it('allows a credential for an account nobody revoked', () => {
    expect(isRevokedPrincipal('user-1', nowSeconds() - 60)).toBe(false);
  });

  it('refuses a credential minted before the account was closed', async () => {
    await revokePrincipal('user-1');
    expect(isRevokedPrincipal('user-1', nowSeconds() - 3_600)).toBe(true);
  });

  it('refuses a revoked credential that carries no issue time', async () => {
    await revokePrincipal('user-2');
    expect(isRevokedPrincipal('user-2', undefined)).toBe(true);
    expect(isRevokedPrincipal('user-2', 'not-a-number')).toBe(true);
  });

  it('accepts a fresh sign-in made after an earlier revocation', async () => {
    await revokePrincipal('user-3', new Date(Date.now() - 2 * 60_000));
    expect(isRevokedPrincipal('user-3', nowSeconds())).toBe(false);
  });

  it('ignores a malformed subject instead of throwing inside the middleware', () => {
    expect(isRevokedPrincipal(undefined, nowSeconds())).toBe(false);
    expect(isRevokedPrincipal(42, nowSeconds())).toBe(false);
  });
});

describe('revokePrincipal', () => {
  it('still kills the session when no store is wired', async () => {
    await revokePrincipal('user-4');
    expect(isRevokedPrincipal('user-4', nowSeconds() - 3_600)).toBe(true);
    expect(revokedPrincipalCount()).toBe(1);
  });

  it('persists the same instant it caches so a reload cannot weaken the cutoff', async () => {
    const { store, calls } = fakeStore();
    configureRevocation(store);
    const at = new Date();
    await revokePrincipal('user-5', at);

    expect(calls.revoke).toEqual([['user-5', at]]);
    expect(isRevokedPrincipal('user-5', nowSeconds() - 3_600)).toBe(true);
  });

  it('keeps the account usable when the tombstone write fails', async () => {
    configureRevocation({
      async revokePrincipal() {
        throw new Error('connection reset by peer');
      },
      async listRevokedPrincipals() {
        return [];
      },
      async purgeRevokedPrincipals() {
        return 0;
      },
      ...noTokens,
    });

    await expect(revokePrincipal('user-6')).resolves.toBe(false);
    expect(isRevokedPrincipal('user-6', nowSeconds() - 3_600)).toBe(true);
    expect(spy).toHaveBeenCalledWith(expect.stringContaining('session_revocation'));
  });
});

describe('refreshRevocations', () => {
  it('rebuilds the deny list from the store after a restart', async () => {
    const { store } = fakeStore();
    configureRevocation(store);
    const minted = nowSeconds() - 3_600;
    await revokePrincipal('user-7');

    resetRevocation();
    configureRevocation(store);
    const size = await refreshRevocations();

    expect(size).toBe(1);
    expect(isRevokedPrincipal('user-7', minted)).toBe(true);
  });

  it('never lowers a cutoff the cache already knows', async () => {
    const later = new Date(Date.now() - 60_000);
    const older = new Date(Date.now() - 5 * DAY);
    configureRevocation({
      async revokePrincipal() {},
      async listRevokedPrincipals() {
        return [{ user_id: 'user-8', revoked_at: older }];
      },
      async purgeRevokedPrincipals() {
        return 0;
      },
      ...noTokens,
    });

    await revokePrincipal('user-8', later);
    await refreshRevocations();

    expect(isRevokedPrincipal('user-8', nowSeconds() - 3 * 60_000)).toBe(true);
  });

  it('forgets tombstones older than the longest credential still in the wild', async () => {
    configureRevocation({
      async revokePrincipal() {},
      async listRevokedPrincipals() {
        return [{ user_id: 'user-9', revoked_at: new Date(Date.now() - TOKEN_LIFETIME_MS - 2 * DAY) }];
      },
      async purgeRevokedPrincipals() {
        return 0;
      },
      ...noTokens,
    });

    await revokePrincipal('user-9', new Date(Date.now() - TOKEN_LIFETIME_MS - 2 * DAY));
    const size = await refreshRevocations();

    expect(size).toBe(0);
    expect(isRevokedPrincipal('user-9', nowSeconds() - 3_600)).toBe(false);
  });

  it('reports the failure to the caller when the store is unreachable', async () => {
    configureRevocation({
      async revokePrincipal() {},
      async listRevokedPrincipals() {
        throw new Error('too many connections');
      },
      async purgeRevokedPrincipals() {
        return 0;
      },
      ...noTokens,
    });

    await expect(refreshRevocations()).rejects.toThrow(/too many connections/);
  });
});

describe('startRevocationSweep', () => {
  it('loads the deny list and trims dead tombstones without throwing', async () => {
    const dead = new Date(Date.now() - TOKEN_LIFETIME_MS - 3 * DAY);
    const alive = new Date(Date.now() - DAY);
    const { store, calls, rows } = fakeStore([
      { user_id: 'user-10', revoked_at: dead },
      { user_id: 'user-11', revoked_at: alive },
    ]);
    configureRevocation(store);

    const size = await startRevocationSweep(1_000);

    expect(size).toBe(1);
    expect(isRevokedPrincipal('user-11', nowSeconds() - 2 * DAY)).toBe(true);
    expect(calls.list.length).toBe(1);
    expect(calls.purge.length).toBe(1);
    expect(rows.map((r) => r.user_id)).toEqual(['user-11']);
  });

  it('still serves traffic when the first load fails', async () => {
    configureRevocation({
      async revokePrincipal() {},
      async listRevokedPrincipals() {
        throw new Error('database is starting up');
      },
      async purgeRevokedPrincipals() {
        throw new Error('database is starting up');
      },
      ...noTokens,
    });

    await expect(startRevocationSweep(1_000)).resolves.toBe(0);
    expect(spy).toHaveBeenCalledWith(expect.stringContaining('session_revocation'));
  });
});

describe('parseCredential', () => {
  it('reads the identity and the credential id out of verified claims', () => {
    expect(parseCredential({ userId: 'u-1', iat: 500, exp: 900, jti: 'tok-1' })).toEqual({
      userId: 'u-1',
      issuedAt: 500,
      expiresAt: 900,
      tokenId: 'tok-1',
    });
  });

  it('refuses to build a credential with nobody behind it', () => {
    expect(parseCredential({ iat: 500 })).toBeNull();
    expect(parseCredential({ userId: '' })).toBeNull();
    expect(parseCredential({ userId: 7 })).toBeNull();
  });

  it('treats an empty credential id as no id at all', () => {
    expect(parseCredential({ userId: 'u-1', jti: '' })).toMatchObject({ tokenId: undefined });
  });

  it('drops a claim that is not a number instead of trusting it', () => {
    expect(parseCredential({ userId: 'u-1', iat: '500', exp: null, jti: 'tok-1' })).toEqual({
      userId: 'u-1',
      issuedAt: undefined,
      expiresAt: undefined,
      tokenId: 'tok-1',
    });
  });
});

describe('revokeCredential', () => {
  it('stores the credential until the instant it was going to die anyway', async () => {
    const { store, calls, tokenRows } = fakeStore();
    configureRevocation(store);
    const expires = nowSeconds() + 600;

    expect(await revokeCredential({ userId: 'u-2', tokenId: 'tok-2', expiresAt: expires })).toBe(true);

    expect(calls.revokeToken).toHaveLength(1);
    expect(calls.revokeToken[0][0]).toBe('tok-2');
    expect(calls.revokeToken[0][1]).toBe('u-2');
    expect(new Date(calls.revokeToken[0][2]).getTime()).toBe(expires * 1000);
    expect(tokenRows).toHaveLength(1);
  });

  it('closes the whole account when the credential predates token ids', async () => {
    const { store, calls, tokenRows } = fakeStore();
    configureRevocation(store);

    expect(await revokeCredential({ userId: 'u-3', issuedAt: nowSeconds() - 60 })).toBe(true);

    expect(calls.revokeToken).toHaveLength(0);
    expect(tokenRows).toHaveLength(0);
    expect(calls.revoke.map((r) => r[0])).toEqual(['u-3']);
    expect(isRevokedCredential({ userId: 'u-3' })).toBe(true);
  });

  it('gives a credential with no expiry the full lifetime of a sign-in', async () => {
    const { store, calls } = fakeStore();
    configureRevocation(store);

    await revokeCredential({ userId: 'u-4', tokenId: 'tok-4' });

    const stored = calls.revokeToken[0][2].getTime() - Date.now();
    expect(stored).toBeGreaterThan(TOKEN_LIFETIME_MS - 5_000);
  });

  it('says so when nothing could be stored, instead of letting the route lie', async () => {
    expect(await revokeCredential({ userId: 'u-5', tokenId: 'tok-5', expiresAt: nowSeconds() + 600 })).toBe(false);
    expect(isRevokedCredential({ userId: 'u-5', tokenId: 'tok-5' })).toBe(true);
  });

  it('reports a failed write and still blocks the credential in this process', async () => {
    configureRevocation({
      ...noTokens,
      async revokePrincipal() {},
      async listRevokedPrincipals() {
        return [];
      },
      async purgeRevokedPrincipals() {
        return 0;
      },
      async revokeToken() {
        throw new Error('connection reset by peer');
      },
    });

    expect(await revokeCredential({ userId: 'u-6', tokenId: 'tok-6', expiresAt: nowSeconds() + 600 })).toBe(false);
    expect(isRevokedCredential({ userId: 'u-6', tokenId: 'tok-6' })).toBe(true);
    expect(spy).toHaveBeenCalledWith(expect.stringContaining('persist_credential'));
  });
});

describe('isRevokedCredential', () => {
  it('refuses only the credential that was signed out', async () => {
    await revokeCredential({ userId: 'u-7', tokenId: 'tok-7', expiresAt: nowSeconds() + 600 });

    expect(isRevokedCredential({ userId: 'u-7', tokenId: 'tok-7' })).toBe(true);
    expect(isRevokedCredential({ userId: 'u-7', tokenId: 'tok-8' })).toBe(false);
  });

  it('stops refusing once the credential could no longer authenticate anyway', async () => {
    await revokeCredential({ userId: 'u-8', tokenId: 'tok-9', expiresAt: nowSeconds() - 10 });

    expect(isRevokedCredential({ userId: 'u-8', tokenId: 'tok-9' })).toBe(false);
  });

  it('still honours the account cutoff for a credential without an id', async () => {
    await revokePrincipal('u-9');

    expect(isRevokedCredential({ userId: 'u-9', issuedAt: nowSeconds() - 3_600 })).toBe(true);
    expect(isRevokedCredential({ userId: 'u-9', issuedAt: nowSeconds() + 60 })).toBe(false);
  });
});

describe('credential cache against the store', () => {
  it('rebuilds the signed-out list after a restart', async () => {
    const { store } = fakeStore([], []);
    configureRevocation(store);
    await revokeCredential({ userId: 'u-10', tokenId: 'tok-10', expiresAt: nowSeconds() + 600 });

    resetRevocation();
    configureRevocation(store);
    await refreshRevocations();

    expect(deadCredentialCount()).toBe(1);
    expect(isRevokedCredential({ userId: 'u-10', tokenId: 'tok-10' })).toBe(true);
  });

  it('asks the store only for credentials that are still alive', async () => {
    const expired: TokenRow = { token_id: 'tok-11', user_id: 'u-11', expires_at: new Date(Date.now() - 1000) };
    const alive: TokenRow = { token_id: 'tok-12', user_id: 'u-12', expires_at: new Date(Date.now() + 60_000) };
    const { store, calls } = fakeStore([], [expired, alive]);
    configureRevocation(store);

    await refreshRevocations();

    expect(calls.listTokens[0].getTime()).toBeLessThanOrEqual(Date.now());
    expect(deadCredentialCount()).toBe(1);
    expect(isRevokedCredential({ userId: 'u-12', tokenId: 'tok-12' })).toBe(true);
    expect(isRevokedCredential({ userId: 'u-11', tokenId: 'tok-11' })).toBe(false);
  });

  it('trims credential rows that can no longer authenticate', async () => {
    const stale: TokenRow = { token_id: 'tok-13', user_id: 'u-13', expires_at: new Date(Date.now() - 1000) };
    const fresh: TokenRow = { token_id: 'tok-14', user_id: 'u-14', expires_at: new Date(Date.now() + DAY) };
    const { store, calls, tokenRows } = fakeStore([], [stale, fresh]);
    configureRevocation(store);

    await startRevocationSweep(1_000);

    expect(calls.purgeTokens).toHaveLength(1);
    expect(tokenRows.map((r) => r.token_id)).toEqual(['tok-14']);
  });

  it('cannot be revived by a second refresh that no longer returns the row', async () => {
    const { store, tokenRows } = fakeStore();
    configureRevocation(store);
    await revokeCredential({ userId: 'u-15', tokenId: 'tok-15', expiresAt: nowSeconds() + 600 });

    tokenRows.length = 0;
    await refreshRevocations();

    expect(isRevokedCredential({ userId: 'u-15', tokenId: 'tok-15' })).toBe(true);
  });
});
