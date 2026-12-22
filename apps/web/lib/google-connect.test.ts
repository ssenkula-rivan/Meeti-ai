import { describe, expect, it } from 'vitest';
import {
  connectFailureMessage,
  isSafeReturnPath,
  loginFailureMessage,
  parseGoogleIntent,
  readAuthCode,
  readGoogleNotice,
  resolveGoogleOutcome,
  serializeGoogleIntent,
  stripAuthCode,
  withGoogleNotice,
} from './google-connect';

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

describe('isSafeReturnPath', () => {
  it('accepts same-origin app routes', () => {
    expect(isSafeReturnPath('/dashboard/settings')).toBe(true);
    expect(isSafeReturnPath('/permissions?tab=google')).toBe(true);
  });

  it('refuses protocol relative and absolute targets', () => {
    expect(isSafeReturnPath('//evil.example')).toBe(false);
    expect(isSafeReturnPath('https://evil.example')).toBe(false);
    expect(isSafeReturnPath('dashboard')).toBe(false);
  });
});

describe('google intent storage', () => {
  it('round-trips a valid intent', () => {
    const intent = { flow: 'connect' as const, state: 'abc123', returnTo: '/permissions' };
    expect(parseGoogleIntent(serializeGoogleIntent(intent))).toEqual(intent);
  });

  it('pins an unsafe return path to the app root', () => {
    expect(parseGoogleIntent(serializeGoogleIntent({ flow: 'connect', state: 'abc', returnTo: 'https://evil.example' })))
      .toEqual({ flow: 'connect', state: 'abc', returnTo: '/' });
  });

  it('rejects tampered or unknown payloads', () => {
    expect(parseGoogleIntent(null)).toBeNull();
    expect(parseGoogleIntent('not json')).toBeNull();
    expect(parseGoogleIntent(JSON.stringify({ flow: 'admin', state: 'a', returnTo: '/' }))).toBeNull();
    expect(parseGoogleIntent(JSON.stringify({ flow: 'login', state: 7, returnTo: '/' }))).toBeNull();
    expect(parseGoogleIntent(JSON.stringify({ flow: 'login', state: 'a', returnTo: '//evil.example' }))).toBeNull();
  });
});

describe('resolveGoogleOutcome', () => {
  const intent = { flow: 'connect' as const, state: 'abc123', returnTo: '/permissions' };

  it('reports a cancelled consent instead of inventing a success', () => {
    expect(resolveGoogleOutcome('?error=access_denied&state=abc123', intent, true)).toEqual({ kind: 'denied' });
  });

  it('stays idle when Google returned nothing to exchange', () => {
    expect(resolveGoogleOutcome('?tab=google', intent, true)).toEqual({ kind: 'idle' });
  });

  it('refuses a code whose state is not the one this browser asked for', () => {
    expect(resolveGoogleOutcome('?code=xyz&state=other', intent, true)).toEqual({ kind: 'mismatch' });
  });

  it('exchanges for the flow the button asked for', () => {
    expect(resolveGoogleOutcome('?code=xyz&state=abc123', intent, true)).toEqual({
      kind: 'exchange',
      code: 'xyz',
      flow: 'connect',
      returnTo: '/permissions',
    });
  });

  it('links a returning visitor to their own settings when the intent is gone', () => {
    expect(resolveGoogleOutcome('?code=xyz&state=abc123', null, true)).toEqual({
      kind: 'exchange',
      code: 'xyz',
      flow: 'connect',
      returnTo: '/dashboard/settings',
    });
  });

  it('signs in a visitor with no session when the intent is gone', () => {
    expect(resolveGoogleOutcome('?code=xyz', null, false)).toEqual({
      kind: 'exchange',
      code: 'xyz',
      flow: 'login',
      returnTo: '/dashboard',
    });
  });
});

describe('returning notices', () => {
  it('only accepts the notices the callback can produce', () => {
    expect(readGoogleNotice('?google=connected')).toBe('connected');
    expect(readGoogleNotice('?google=mismatch')).toBe('mismatch');
    expect(readGoogleNotice('?google=%3Cscript%3E')).toBe('');
    expect(readGoogleNotice('?tab=google')).toBe('');
  });

  it('adds the notice without dropping existing params or the hash', () => {
    expect(withGoogleNotice('/permissions', 'connected')).toBe('/permissions?google=connected');
    expect(withGoogleNotice('/dashboard/settings?tab=google#linked', 'failed')).toBe(
      '/dashboard/settings?tab=google&google=failed#linked'
    );
  });
});

describe('loginFailureMessage', () => {
  it('names the unconfigured-server case', () => {
    expect(loginFailureMessage({ response: { status: 500 } })).toContain('not configured');
  });

  it('reports an unreachable server distinctly', () => {
    expect(loginFailureMessage({})).toContain('Could not reach');
  });

  it('surfaces the server reason for a rejected code', () => {
    expect(loginFailureMessage({ response: { status: 400, data: { error: 'Invalid authorization code' } } }))
      .toBe('Invalid authorization code');
  });
});
