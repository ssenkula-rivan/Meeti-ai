import { Queryable, UserRepository } from '@meeti/database';

export interface RevocationStore {
  revokePrincipal(id: string, revokedAt: Date): Promise<void>;
  listRevokedPrincipals(since: Date): Promise<{ user_id: string; revoked_at: Date }[]>;
  purgeRevokedPrincipals(before: Date): Promise<number>;
}

const SECOND_MS = 1000;
const DAY_MS = 86_400 * SECOND_MS;
const HOUR_MS = 3_600 * SECOND_MS;

export const TOKEN_LIFETIME_MS = 7 * DAY_MS;
const REVOKE_WINDOW_MS = TOKEN_LIFETIME_MS + DAY_MS;
const REFRESH_INTERVAL_MS = 15 * SECOND_MS;
const PURGE_INTERVAL_MS = 6 * HOUR_MS;

let store: RevocationStore | null = null;
let revoked = new Map<string, number>();
let timer: ReturnType<typeof setInterval> | null = null;
let lastPurgeAt = 0;

function log(label: string, error?: unknown): void {
  console.error(
    JSON.stringify({
      scope: 'session_revocation',
      label,
      detail: error instanceof Error ? error.message : String(error ?? 'unknown'),
    })
  );
}

export function configureRevocation(next: RevocationStore | null): void {
  store = next;
}

export function configureRevocationFromDatabase(db: Queryable): void {
  configureRevocation(new UserRepository(db));
}

export function resetRevocation(): void {
  stopRevocationSweep();
  store = null;
  revoked.clear();
  lastPurgeAt = 0;
}

export function revokedPrincipalCount(): number {
  return revoked.size;
}

export function isRevokedPrincipal(userId: unknown, issuedAt?: unknown): boolean {
  if (typeof userId !== 'string') return false;
  const revokedAt = revoked.get(userId);
  if (revokedAt === undefined) return false;
  if (typeof issuedAt !== 'number' || !Number.isFinite(issuedAt)) return true;
  return issuedAt * SECOND_MS <= revokedAt;
}

export async function revokePrincipal(userId: string, revokedAt: Date = new Date()): Promise<void> {
  revoked.set(userId, revokedAt.getTime());
  if (!store) return;
  try {
    await store.revokePrincipal(userId, revokedAt);
  } catch (error) {
    log('persist', error);
  }
}

export async function refreshRevocations(): Promise<number> {
  if (!store) return revoked.size;
  const cutoff = new Date(Date.now() - REVOKE_WINDOW_MS);
  const rows = await store.listRevokedPrincipals(cutoff);

  for (const row of rows) {
    const revokedAt = new Date(row.revoked_at).getTime();
    const known = revoked.get(row.user_id);
    if (known === undefined || revokedAt > known) revoked.set(row.user_id, revokedAt);
  }
  for (const [userId, revokedAt] of revoked) {
    if (revokedAt < cutoff.getTime()) revoked.delete(userId);
  }
  return revoked.size;
}

async function refreshQuietly(): Promise<number> {
  try {
    return await refreshRevocations();
  } catch (error) {
    log('refresh', error);
    return revoked.size;
  }
}

async function purgeQuietly(now: number): Promise<number> {
  if (!store || now - lastPurgeAt < PURGE_INTERVAL_MS) return 0;
  lastPurgeAt = now;
  try {
    return await store.purgeRevokedPrincipals(new Date(now - REVOKE_WINDOW_MS));
  } catch (error) {
    log('purge', error);
    return 0;
  }
}

export async function startRevocationSweep(intervalMs: number = REFRESH_INTERVAL_MS): Promise<number> {
  if (timer) clearInterval(timer);
  const size = await refreshQuietly();
  await purgeQuietly(Date.now());

  timer = setInterval(() => {
    void refreshQuietly();
    void purgeQuietly(Date.now());
  }, intervalMs);

  if (timer && typeof timer === 'object' && 'unref' in timer) timer.unref();
  return size;
}

export function stopRevocationSweep(): void {
  if (timer) clearInterval(timer);
  timer = null;
}
