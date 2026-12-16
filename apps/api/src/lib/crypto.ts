import crypto from 'crypto';
import { config } from '../config';

const PREFIX = 'gcm$';
const ALGO = 'aes-256-gcm';
const IV_BYTES = 12;
const KEY_BYTES = 32;

function getKey(): Buffer {
  const b64 = config.encryption.key;
  if (!b64) {
    throw new Error(
      'APP_ENCRYPTION_KEY is not configured; refusing to store secrets unencrypted.'
    );
  }
  const key = Buffer.from(b64, 'base64');
  if (key.length !== KEY_BYTES) {
    throw new Error('APP_ENCRYPTION_KEY must decode to 32 bytes (base64).');
  }
  return key;
}

export function encryptSecret(plain: string): string;
export function encryptSecret(plain: null | undefined): null | undefined;
export function encryptSecret(plain: string | null | undefined): string | null | undefined;
export function encryptSecret(plain: string | null | undefined): string | null | undefined {
  if (plain === null || plain === undefined) return plain;
  if (typeof plain !== 'string' || plain.length === 0) return plain;
  if (plain.startsWith(PREFIX)) return plain;

  const key = getKey();
  const iv = crypto.randomBytes(IV_BYTES);
  const cipher = crypto.createCipheriv(ALGO, key, iv);
  const ciphertext = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${PREFIX}${iv.toString('base64')}.${tag.toString('base64')}.${ciphertext.toString('base64')}`;
}

export function decryptSecret(stored: string): string;
export function decryptSecret(stored: null | undefined): null | undefined;
export function decryptSecret(stored: string | null | undefined): string | null | undefined;
export function decryptSecret(stored: string | null | undefined): string | null | undefined {
  if (stored === null || stored === undefined) return stored;
  if (typeof stored !== 'string' || !stored.startsWith(PREFIX)) {
    return stored;
  }

  const key = getKey();
  const [ivB64, tagB64, ctB64] = stored.slice(PREFIX.length).split('.');
  if (!ivB64 || !tagB64 || !ctB64) {
    throw new Error('Malformed encrypted secret.');
  }
  const iv = Buffer.from(ivB64, 'base64');
  const tag = Buffer.from(tagB64, 'base64');
  const ciphertext = Buffer.from(ctB64, 'base64');
  const decipher = crypto.createDecipheriv(ALGO, key, iv);
  decipher.setAuthTag(tag);
  const plaintext = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
  return plaintext.toString('utf8');
}
