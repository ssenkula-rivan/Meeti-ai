import { describe, it, expect, beforeEach, vi } from 'vitest';
import jwt from 'jsonwebtoken';
import { authenticate, AuthRequest } from './auth';
import { config } from '../config';
import { AppError } from './error-handler';
import { resetRevocation, revokePrincipal } from '../services/session-revocation';

function run(header?: string) {
  const req = { headers: header ? { authorization: header } : {} } as unknown as AuthRequest;
  const next = vi.fn();
  authenticate(req, {} as never, next);
  return { req, next };
}

function captureThrow(fn: () => void): AppError {
  try {
    fn();
  } catch (e) {
    return e as AppError;
  }
  throw new Error('expected authenticate() to throw');
}

describe('authenticate', () => {
  beforeEach(() => {
    resetRevocation();
  });

  it('throws 401 when there is no Authorization header', () => {
    const err = captureThrow(() => run());
    expect(err).toBeInstanceOf(AppError);
    expect(err.statusCode).toBe(401);
  });

  it('throws 401 when the header is not a Bearer token', () => {
    const err = captureThrow(() => run('Basic abc123'));
    expect(err.statusCode).toBe(401);
    expect(err.message).toMatch(/Authentication required/);
  });

  it('accepts a valid token and attaches the userId', () => {
    const token = jwt.sign({ userId: 'user-123' }, config.jwt.secret);
    const { req, next } = run(`Bearer ${token}`);
    expect(req.userId).toBe('user-123');
    expect(next).toHaveBeenCalledTimes(1);
  });

  it('throws 401 for a token signed with the wrong secret (cannot forge identity)', () => {
    const token = jwt.sign({ userId: 'attacker' }, 'not-the-real-secret');
    const err = captureThrow(() => run(`Bearer ${token}`));
    expect(err.statusCode).toBe(401);
    expect(err.message).toMatch(/Invalid or expired/);
  });

  it('throws 401 for an expired token', () => {
    const token = jwt.sign({ userId: 'user-1' }, config.jwt.secret, { expiresIn: '-1s' });
    const err = captureThrow(() => run(`Bearer ${token}`));
    expect(err.statusCode).toBe(401);
  });

  it('throws 401 for a token that is still correctly signed but belongs to a closed account', async () => {
    const token = jwt.sign({ userId: 'user-deleted' }, config.jwt.secret, { expiresIn: '7d' });
    await revokePrincipal('user-deleted');

    const err = captureThrow(() => run(`Bearer ${token}`));
    expect(err.statusCode).toBe(401);
    expect(err.message).toMatch(/session has ended/);
  });

  it('still accepts a token minted after the principal was last revoked', async () => {
    await revokePrincipal('user-back', new Date(Date.now() - 5 * 60_000));
    const token = jwt.sign({ userId: 'user-back' }, config.jwt.secret, { expiresIn: '7d' });
    const { req, next } = run(`Bearer ${token}`);

    expect(req.userId).toBe('user-back');
    expect(next).toHaveBeenCalledTimes(1);
  });

  it('refuses a token minted in the same second as the closure rather than assuming it is newer', async () => {
    await revokePrincipal('user-tie');
    const token = jwt.sign({ userId: 'user-tie' }, config.jwt.secret, { expiresIn: '7d' });

    expect(captureThrow(() => run(`Bearer ${token}`)).statusCode).toBe(401);
  });
});
