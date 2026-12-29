import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { signOutFailure } from './sign-out';

function http(status: number, error?: string) {
  return { response: { status, data: error === undefined ? {} : { error } } };
}

describe('signOutFailure', () => {
  it('treats a credential the server already refused as an ended session', () => {
    for (const status of [401, 403]) {
      const outcome = signOutFailure(http(status));
      expect(outcome.ended).toBe(true);
      expect(outcome.message).toMatch(/already ended/i);
    }
  });

  it('reports an unreachable server as still signed in', () => {
    const outcome = signOutFailure({ message: 'Network Error' });
    expect(outcome.ended).toBe(false);
    expect(outcome.message).toMatch(/still signed in/i);
  });

  it('keeps the server wording when the closure could not be recorded', () => {
    const outcome = signOutFailure(http(503, 'We could not end your session. Please try again.'));
    expect(outcome.ended).toBe(false);
    expect(outcome.message).toBe('We could not end your session. Please try again.');
  });

  it('does not claim an end when the server replies 503 without wording', () => {
    const outcome = signOutFailure(http(503));
    expect(outcome.ended).toBe(false);
    expect(outcome.message).toMatch(/still signed in/i);
  });

  it('treats an unrecognised status as an unconfirmed sign-out', () => {
    for (const status of [404, 500, 502]) {
      const outcome = signOutFailure(http(status));
      expect(outcome.ended).toBe(false);
      expect(outcome.message).toMatch(/still signed in/i);
    }
  });

  it('trims whitespace out of the server message', () => {
    const outcome = signOutFailure(http(503, '  Try again later.  '));
    expect(outcome.message).toBe('Try again later.');
  });

  it('survives errors that are not HTTP responses at all', () => {
    for (const value of [undefined, null, 'boom', {}, { response: null }, new Error('offline')]) {
      const outcome = signOutFailure(value);
      expect(outcome.ended).toBe(false);
      expect(typeof outcome.message).toBe('string');
    }
  });

  it('keeps the mobile copy of the decision table identical', () => {
    const web = readFileSync(join(process.cwd(), 'apps', 'web', 'lib', 'sign-out.ts'), 'utf8');
    const mobile = readFileSync(join(process.cwd(), 'apps', 'mobile', 'lib', 'sign-out.ts'), 'utf8');
    expect(mobile).toBe(web);
  });

  it('never claims an ended session when it cannot prove one', () => {
    const cases = [undefined, null, new Error('offline'), http(404), http(500), http(503), http(502), http(429, ' ')];
    for (const value of cases) {
      const outcome = signOutFailure(value);
      expect(outcome.ended).toBe(false);
      expect(outcome.message).toMatch(/still signed in|did not confirm|could not be reached|could not record/i);
      expect(outcome.message).not.toMatch(/you are signed out|signed out successfully|has ended/i);
    }
  });
});
