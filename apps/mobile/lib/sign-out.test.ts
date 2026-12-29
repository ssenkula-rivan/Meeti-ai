import { describe, expect, it } from 'vitest';
import { signOutFailure } from './sign-out';

function http(status: number, error?: string) {
  return { response: { status, data: error === undefined ? {} : { error } } };
}

describe('mobile signOutFailure', () => {
  it('treats a refused credential as an ended session', () => {
    for (const status of [401, 403]) {
      expect(signOutFailure(http(status)).ended).toBe(true);
    }
  });

  it('reports an unreachable server as still signed in', () => {
    const outcome = signOutFailure({ message: 'Network Error' });
    expect(outcome.ended).toBe(false);
    expect(outcome.message).toMatch(/still signed in/i);
  });

  it('keeps the server wording for an unrecorded closure', () => {
    const outcome = signOutFailure(http(503, 'We could not end your session. Please try again.'));
    expect(outcome.ended).toBe(false);
    expect(outcome.message).toBe('We could not end your session. Please try again.');
  });

  it('treats unrecognised statuses as unconfirmed', () => {
    for (const status of [404, 500, 502]) {
      expect(signOutFailure(http(status)).ended).toBe(false);
    }
  });

  it('never claims an ended session when it cannot prove one', () => {
    for (const value of [undefined, null, new Error('offline'), http(404), http(500), http(503)]) {
      const outcome = signOutFailure(value);
      expect(outcome.ended).toBe(false);
      expect(outcome.message).toMatch(/still signed in|did not confirm|could not be reached|could not record/i);
      expect(outcome.message).not.toMatch(/you are signed out|signed out successfully|has ended/i);
    }
  });
});
