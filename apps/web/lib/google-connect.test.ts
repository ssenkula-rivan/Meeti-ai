import { describe, expect, it } from 'vitest';
import {
  classifyGoogleError,
  connectFailureMessage,
  exchangeFailureNotice,
  GOOGLE_NOTICE_COPY,
  googleFallback,
  isSafeReturnPath,
  isScopeTier,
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

  it('keeps the requested scopes so a retry asks for the same access', () => {
    const intent = { flow: 'connect' as const, state: 'abc', returnTo: '/permissions', scopes: 'calendar' as const };
    expect(parseGoogleIntent(serializeGoogleIntent(intent))).toEqual(intent);
  });

  it('drops an invented scope name instead of trusting stored JSON', () => {
    expect(parseGoogleIntent(JSON.stringify({ flow: 'login', state: 'a', returnTo: '/', scopes: 'owner' })))
      .toEqual({ flow: 'login', state: 'a', returnTo: '/' });
  });
});

describe('classifyGoogleError', () => {
  it('names the Testing-mode allowlist instead of blaming the user', () => {
    expect(classifyGoogleError('access_denied', 'The app is in testing mode. Add a test user.')).toBe('blocked');
    expect(classifyGoogleError('access_denied', "This account isn't allowed because the app hasn't been verified")).toBe('blocked');
    expect(classifyGoogleError('access_denied', 'API access deactivated for project')).toBe('blocked');
  });

  it('calls a real cancellation a cancellation', () => {
    expect(classifyGoogleError('access_denied', 'The user has denied access to all application scopes.')).toBe('cancelled');
    expect(classifyGoogleError('access_denied')).toBe('cancelled');
  });

  it('flags credentials Google will never accept as the developer problem they are', () => {
    expect(classifyGoogleError('unauthorized_client')).toBe('rejected');
    expect(classifyGoogleError('redirect_uri_mismatch')).toBe('rejected');
    expect(classifyGoogleError('invalid_scope')).toBe('rejected');
  });

  it('separates a Google outage from a refusal', () => {
    expect(classifyGoogleError('server_error')).toBe('unavailable');
    expect(classifyGoogleError('temporarily_unavailable')).toBe('unavailable');
  });

  it('does not invent a cause for an unknown code', () => {
    expect(classifyGoogleError('brand_new_code')).toBe('failed');
  });
});

describe('googleFallback', () => {
  const refusal = { notice: 'blocked' as const, flow: 'login' as const, returnTo: '/', scopes: 'basic' as const };

  it('never points a stranger at a page that will throw them back to sign in', () => {
    expect(googleFallback(refusal, false)).toEqual({
      href: '/login?google=blocked',
      label: 'Continue with email',
    });
  });

  it('offers the dashboard only when a session actually exists', () => {
    expect(googleFallback(refusal, true)).toEqual({ href: '/dashboard', label: 'Go to dashboard' });
  });

  it('returns a failed connect to the page that started it, carrying the reason', () => {
    expect(
      googleFallback({ ...refusal, flow: 'connect', returnTo: '/dashboard/integrations' }, true)
    ).toEqual({ href: '/dashboard/integrations?google=blocked', label: 'Go back' });
  });
});

describe('exchangeFailureNotice', () => {
  it('names a spent authorisation link instead of blaming Google', () => {
    expect(exchangeFailureNotice({ response: { status: 400 } })).toBe('expired');
  });

  it('separates a Google side verdict from a Meeti server fault', () => {
    expect(exchangeFailureNotice({ response: { status: 403 } })).toBe('email_unverified');
    expect(exchangeFailureNotice({ response: { status: 500 } })).toBe('failed');
  });

  it('calls a rate limit something that clears on its own', () => {
    expect(exchangeFailureNotice({ response: { status: 429 } })).toBe('unavailable');
  });

  it('does not invent a status when the server never answered', () => {
    expect(exchangeFailureNotice(new Error('Network Error'))).toBe('failed');
  });

  it('carries the new reasons onto the sign in page with their own wording', () => {
    expect(readGoogleNotice('?google=expired')).toBe('expired');
    expect(readGoogleNotice('?google=email_unverified')).toBe('email_unverified');
    expect(GOOGLE_NOTICE_COPY.expired).toContain('Try Google again');
    expect(GOOGLE_NOTICE_COPY.email_unverified).toContain('not verified');
  });
});

describe('resolveGoogleOutcome', () => {
  const intent = { flow: 'connect' as const, state: 'abc123', returnTo: '/permissions' };

  it('reports a cancelled consent instead of inventing a success', () => {
    expect(resolveGoogleOutcome('?error=access_denied&state=abc123', intent)).toEqual({
      kind: 'refused',
      notice: 'cancelled',
      flow: 'connect',
      returnTo: '/permissions',
      scopes: 'basic',
    });
  });

  it('carries the allowlist reason and the originating flow so the card can retry correctly', () => {
    const scoped = { ...intent, scopes: 'calendar' as const };
    expect(
      resolveGoogleOutcome(
        '?error=access_denied&error_description=The+app+is+in+testing+mode&state=abc123',
        scoped
      )
    ).toEqual({
      kind: 'refused',
      notice: 'blocked',
      flow: 'connect',
      returnTo: '/permissions',
      scopes: 'calendar',
    });
  });

  it('stays idle when Google returned nothing to exchange', () => {
    expect(resolveGoogleOutcome('?tab=google', intent)).toEqual({ kind: 'idle' });
  });

  it('refuses a code whose state is not the one this browser asked for', () => {
    expect(resolveGoogleOutcome('?code=xyz&state=other', intent)).toEqual({
      kind: 'refused',
      notice: 'mismatch',
      flow: 'connect',
      returnTo: '/permissions',
      scopes: 'basic',
    });
  });

  it('exchanges for the flow the button asked for and carries the state back', () => {
    expect(resolveGoogleOutcome('?code=xyz&state=abc123', intent)).toEqual({
      kind: 'exchange',
      code: 'xyz',
      state: 'abc123',
      flow: 'connect',
      returnTo: '/permissions',
      scopes: 'basic',
    });
  });

  it('refuses a code that arrives with no intent stored in this browser', () => {
    expect(resolveGoogleOutcome('?code=xyz&state=abc123', null)).toEqual({
      kind: 'refused',
      notice: 'mismatch',
      flow: 'login',
      returnTo: '/',
      scopes: 'basic',
    });
  });

  it('refuses a code when the stored intent carries no state', () => {
    expect(resolveGoogleOutcome('?code=xyz&state=abc123', { ...intent, state: '' })).toEqual({
      kind: 'refused',
      notice: 'mismatch',
      flow: 'connect',
      returnTo: '/permissions',
      scopes: 'basic',
    });
  });
});

describe('returning notices', () => {
  it('only accepts the notices the callback can produce', () => {
    expect(readGoogleNotice('?google=connected')).toBe('connected');
    expect(readGoogleNotice('?google=mismatch')).toBe('mismatch');
    expect(readGoogleNotice('?google=blocked')).toBe('blocked');
    expect(readGoogleNotice('?google=%3Cscript%3E')).toBe('');
    expect(readGoogleNotice('?tab=google')).toBe('');
  });

  it('retires the blanket denied notice that hid the real cause', () => {
    expect(readGoogleNotice('?google=denied')).toBe('');
  });

  it('gives every failure its own actionable wording', () => {
    const copies = Object.values(GOOGLE_NOTICE_COPY);
    expect(new Set(copies).size).toBe(copies.length);
    expect(GOOGLE_NOTICE_COPY.blocked).toContain('unpublished');
    expect(GOOGLE_NOTICE_COPY.cancelled).not.toContain('was cancelled');
  });

  it('never hands a customer an operator instruction', () => {
    const text = Object.values(GOOGLE_NOTICE_COPY).join(' ').toLowerCase();
    expect(text).not.toContain('cloud console');
    expect(text).not.toContain('test user');
    expect(text).not.toContain('redirect address');
  });

  it('adds the notice without dropping existing params or the hash', () => {
    expect(withGoogleNotice('/permissions', 'connected')).toBe('/permissions?google=connected');
    expect(withGoogleNotice('/dashboard/settings?tab=google#linked', 'failed')).toBe(
      '/dashboard/settings?tab=google&google=failed#linked'
    );
    expect(withGoogleNotice('/login', 'blocked')).toBe('/login?google=blocked');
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

describe('isScopeTier', () => {
  it('accepts the single tiers', () => {
    expect(['basic', 'calendar', 'drive', 'gmail', 'full'].every(isScopeTier)).toBe(true);
  });

  it('accepts capability combinations so a partial turn-off survives the round trip', () => {
    expect(isScopeTier('drive,gmail')).toBe(true);
    expect(isScopeTier('calendar,drive,gmail')).toBe(true);
  });

  it('refuses invented scopes, duplicates and oversized values', () => {
    expect(isScopeTier('drive,openid')).toBe(false);
    expect(isScopeTier('drive,drive')).toBe(false);
    expect(isScopeTier('gmail,gmail,gmail,gmail')).toBe(false);
    expect(isScopeTier('https://www.googleapis.com/auth/drive')).toBe(false);
    expect(isScopeTier('')).toBe(false);
    expect(isScopeTier(undefined)).toBe(false);
  });
});

describe('connect intent with a combination tier', () => {
  it('keeps the exact scopes the user was asked to approve', () => {
    const intent = { flow: 'connect' as const, state: 'abc123', returnTo: '/dashboard/integrations', scopes: 'drive,gmail' as const };
    const restored = parseGoogleIntent(serializeGoogleIntent(intent));
    const outcome = resolveGoogleOutcome('?code=xyz&state=abc123', restored);

    expect(restored?.scopes).toBe('drive,gmail');
    expect(outcome).toMatchObject({ kind: 'exchange', scopes: 'drive,gmail', flow: 'connect' });
  });

  it('degrades an unknown tier to basic instead of forwarding it to Google', () => {
    const restored = parseGoogleIntent(JSON.stringify({ flow: 'connect', state: 'a'.repeat(20), returnTo: '/', scopes: 'drive,openid' }));
    expect(restored?.scopes).toBeUndefined();
    expect(resolveGoogleOutcome('', restored).kind).toBe('idle');
    expect(resolveGoogleOutcome('?code=xyz&state=' + 'a'.repeat(20), restored)).toMatchObject({ scopes: 'basic' });
  });
});
