import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import {
  RevocationStore,
  configureRevocation,
  isRevokedPrincipal,
  refreshRevocations,
  resetRevocation,
  revokedPrincipalCount,
  revokePrincipal,
  startRevocationSweep,
  stopRevocationSweep,
  TOKEN_LIFETIME_MS,
} from './session-revocation';

const DAY = 86_400_000;
const nowSeconds = () => Math.floor(Date.now() / 1000);

type Row = { user_id: string; revoked_at: Date };

function fakeStore(rows: Row[] = []) {
  const calls = { revoke: [] as [string, Date][], list: [] as Date[], purge: [] as Date[] };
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
  };
  return { store, calls, rows };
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
    });

    await expect(revokePrincipal('user-6')).resolves.toBeUndefined();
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
    });

    await expect(startRevocationSweep(1_000)).resolves.toBe(0);
    expect(spy).toHaveBeenCalledWith(expect.stringContaining('session_revocation'));
  });
});
