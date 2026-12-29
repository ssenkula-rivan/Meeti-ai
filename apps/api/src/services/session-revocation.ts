import { Queryable, UserRepository } from '@meeti/database';

export interface RevocationStore {
  revokePrincipal(id: string, revokedAt: Date): Promise<void>;
  listRevokedPrincipals(since: Date): Promise<{ user_id: string; revoked_at: Date }[]>;
  purgeRevokedPrincipals(before: Date): Promise<number>;
  revokeToken(tokenId: string, userId: string, expiresAt: Date): Promise<void>;
  listRevokedTokens(notBefore: Date): Promise<{ token_id: string; user_id: string; expires_at: Date }[]>;
  purgeRevokedTokens(before: Date): Promise<number>;
}

export interface Credential {
  userId: string;
  issuedAt?: number;
  expiresAt?: number;
  tokenId?: string;
}

export interface CredentialClaims {
  userId?: unknown;
  iat?: unknown;
  exp?: unknown;
  jti?: unknown;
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
let deadCredentials = new Map<string, number>();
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
  deadCredentials.clear();
  lastPurgeAt = 0;
}

export function revokedPrincipalCount(): number {
  return revoked.size;
}

export function deadCredentialCount(): number {
  return deadCredentials.size;
}

function timestamp(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
}

export function parseCredential(claims: CredentialClaims): Credential | null {
  if (typeof claims.userId !== 'string' || !claims.userId) return null;
  return {
    userId: claims.userId,
    issuedAt: timestamp(claims.iat),
    expiresAt: timestamp(claims.exp),
    tokenId: typeof claims.jti === 'string' && claims.jti ? claims.jti : undefined,
  };
}

export function isRevokedPrincipal(userId: unknown, issuedAt?: unknown): boolean {
  if (typeof userId !== 'string') return false;
  const revokedAt = revoked.get(userId);
  if (revokedAt === undefined) return false;
  if (typeof issuedAt !== 'number' || !Number.isFinite(issuedAt)) return true;
  return issuedAt * SECOND_MS <= revokedAt;
}

export function isRevokedCredential(credential: Credential | null): boolean {
  if (!credential) return true;
  if (isRevokedPrincipal(credential.userId, credential.issuedAt)) return true;
  if (!credential.tokenId) return false;
  const expiresAt = deadCredentials.get(credential.tokenId);
  if (expiresAt === undefined) return false;
  return Date.now() < expiresAt;
}

export async function revokePrincipal(userId: string, revokedAt: Date = new Date()): Promise<boolean> {
  revoked.set(userId, revokedAt.getTime());
  if (!store) return false;
  try {
    await store.revokePrincipal(userId, revokedAt);
    return true;
  } catch (error) {
    log('persist', error);
    return false;
  }
}

export async function revokeCredential(credential: Credential, closedAt: Date = new Date()): Promise<boolean> {
  if (!credential.tokenId) return revokePrincipal(credential.userId, closedAt);

  const expiresAt = credential.expiresAt
    ? credential.expiresAt * SECOND_MS
    : closedAt.getTime() + TOKEN_LIFETIME_MS;

  deadCredentials.set(credential.tokenId, expiresAt);
  if (!store) return false;

  try {
    await store.revokeToken(credential.tokenId, credential.userId, new Date(expiresAt));
    return true;
  } catch (error) {
    log('persist_credential', error);
    return false;
  }
}

export async function refreshRevocations(): Promise<number> {
  if (!store) return revoked.size;
  const now = Date.now();
  const cutoff = new Date(now - REVOKE_WINDOW_MS);
  const [principals, tokens] = await Promise.all([
    store.listRevokedPrincipals(cutoff),
    store.listRevokedTokens(new Date(now)),
  ]);

  for (const row of principals) {
    const revokedAt = new Date(row.revoked_at).getTime();
    const known = revoked.get(row.user_id);
    if (known === undefined || revokedAt > known) revoked.set(row.user_id, revokedAt);
  }
  for (const [userId, revokedAt] of revoked) {
    if (revokedAt < cutoff.getTime()) revoked.delete(userId);
  }
  for (const row of tokens) {
    const expiresAt = new Date(row.expires_at).getTime();
    if (expiresAt > now) deadCredentials.set(row.token_id, expiresAt);
  }
  for (const [tokenId, expiresAt] of deadCredentials) {
    if (expiresAt <= now) deadCredentials.delete(tokenId);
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
    const principals = await store.purgeRevokedPrincipals(new Date(now - REVOKE_WINDOW_MS));
    const tokens = await store.purgeRevokedTokens(new Date(now));
    return principals + tokens;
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
