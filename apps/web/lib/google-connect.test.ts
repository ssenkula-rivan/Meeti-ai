import { describe, expect, it } from 'vitest';
import { connectFailureMessage, readAuthCode, stripAuthCode } from './google-connect';

describe('readAuthCode', () => {
  it('returns the code Google redirects with', () => {
    expect(readAuthCode('?code=4%2F0Acxs&state=abc')).toBe('4/0Acxs');
  });

  it('returns empty string when there is no code', () => {
    expect(readAuthCode('?tab=google')).toBe('');
    expect(readAuthCode('')).toBe('');
  });

  it('refuses a code when Google reported an error', () => {
    expect(readAuthCode('?error=access_denied&code=stale')).toBe('');
  });
});

describe('stripAuthCode', () => {
  it('removes the one-time credentials but keeps unrelated query params', () => {
    expect(stripAuthCode('?code=abc&state=xyz&tab=google')).toBe('?tab=google');
  });

  it('returns empty string when nothing is left', () => {
    expect(stripAuthCode('?code=abc&state=xyz')).toBe('');
  });
});

describe('connectFailureMessage', () => {
  it('names the unconfigured-server case instead of claiming success', () => {
    expect(connectFailureMessage({ response: { status: 500, data: { error: 'Google OAuth not configured' } } })).toContain('not configured');
  });

  it('asks for a new sign-in on an expired session', () => {
    expect(connectFailureMessage({ response: { status: 401 } })).toContain('Sign in again');
  });

  it('reports an unreachable server distinctly', () => {
    expect(connectFailureMessage({})).toContain('Could not reach');
    expect(connectFailureMessage(undefined)).toContain('Could not reach');
  });

  it('prefers the server message for other statuses', () => {
    expect(connectFailureMessage({ response: { status: 400, data: { error: 'This Google account is already linked to another user' } } }))
      .toBe('This Google account is already linked to another user');
  });

  it('falls back to actionable copy when the body carries no message', () => {
    expect(connectFailureMessage({ response: { status: 403 } })).toContain('Try again');
  });
});
