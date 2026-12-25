import { describe, it, expect, vi, afterEach } from 'vitest';
import { AppError } from '../middleware/error-handler';
import {
  MAX_DETAIL_LENGTH,
  describeGoogleError,
  logBookkeepingError,
  logGoogleError,
  mapGoogleError,
  readGoogleError,
  sanitizeGoogleDetail,
} from './google-error';

const FALLBACK = 'Failed to create calendar event';

function gaxiosError(status: number, body: Record<string, any>, extra: Record<string, unknown> = {}) {
  const error: any = new Error(body?.error?.message ?? 'Request failed');
  error.response = {
    status,
    data: body,
    config: {
      url: 'https://www.googleapis.com/calendar/v3/calendars/primary/events',
      method: 'POST',
      headers: {
        authorization: 'Bearer ya29.a0AQYShKtKe0d6mZ7-hidden-secret-value',
        'content-type': 'application/json',
      },
    },
  };
  return Object.assign(error, extra);
}

describe('readGoogleError', () => {
  it('reads the REST error envelope', () => {
    const facts = readGoogleError(gaxiosError(403, {
      error: {
        code: 403,
        message: 'Access Not Configured. Google Calendar API has not been used in project 891752189133 before or it is disabled.',
        errors: [{ domain: 'usageLimits', reason: 'accessNotConfigured', message: 'Access Not Configured.' }],
      },
    }));

    expect(facts).toEqual({
      status: 403,
      code: null,
      reason: 'accessNotConfigured',
      detail: expect.stringContaining('Google Calendar API has not been used'),
    });
  });

  it('reads the OAuth token error shape where error is a string', () => {
    const facts = readGoogleError(gaxiosError(400, {
      error: 'invalid_grant',
      error_description: 'Bad Request',
    }));

    expect(facts.status).toBe(400);
    expect(facts.reason).toBe('invalid_grant');
    expect(facts.detail).toContain('invalid_grant: Bad Request');
  });

  it('falls back to the top level code when there is no response', () => {
    const facts = readGoogleError(Object.assign(new Error('getaddrinfo EAI_AGAIN oauth2.googleapis.com'), {
      code: 'EAI_AGAIN',
    }));

    expect(facts.status).toBeNull();
    expect(facts.code).toBe('EAI_AGAIN');
  });

  it.each([[undefined], [null], ['a string'], [42], [{}], [[]]])('survives a malformed error %j', (value) => {
    expect(() => readGoogleError(value)).not.toThrow();
    const facts = readGoogleError(value);
    expect(facts.status).toBeNull();
    expect(facts.reason).toBeNull();
  });
});

describe('sanitizeGoogleDetail', () => {
  it('removes the link Google embeds in accessNotConfigured', () => {
    const detail = sanitizeGoogleDetail('Enable it by visiting https://console.developers.google.com/apis/api/calendar-json.googleapis.com/overview?project=891752189133 then retry.');
    expect(detail).not.toContain('https://');
    expect(detail).toContain('[url]');
  });

  it('removes access, refresh and bearer tokens', () => {
    const detail = sanitizeGoogleDetail('token ya29.a0AQYShKt-hidden-value refresh 1//dQw4w9WgXcQ-hidden-value header Bearer ya29.a0AQYShKt-again owner-wrapped:Zm9vYmFyLXZhbHVl sya/sya-secret-value');
    expect(detail).not.toContain('a0AQYShKt');
    expect(detail).not.toContain('dQw4w9WgXcQ');
    expect(detail).not.toContain('Zm9vYmFy');
    expect(detail).toContain('[token]');
  });

  it('removes client secrets and API keys', () => {
    const detail = sanitizeGoogleDetail('secret GOCSPX-aRealClientSecretValue key AIzaSyA-real-api-key-value-here json client_secret_4x-abcdef and "client_secret": "GOCSPX-x"');
    expect(detail).not.toContain('GOCSPX');
    expect(detail).not.toContain('AIzaSyA');
    expect(detail).not.toContain('client_secret_4x');
    expect(detail).toContain('[secret]');
  });

  it('collapses control characters and caps the length', () => {
    const control = String.fromCharCode(1) + String.fromCharCode(7);
    const detail = sanitizeGoogleDetail(`line ${control} break\n${'x'.repeat(900)}`);
    expect(detail).not.toContain(control[0]);
    expect(detail).not.toContain(control[1]);
    expect(detail).not.toContain('\n');
    expect(detail!.length).toBeLessThanOrEqual(MAX_DETAIL_LENGTH);
    expect(detail!.endsWith(String.fromCharCode(0x2026))).toBe(true);
  });

  it.each([[null], [''], ['   ']])('turns %j into null', (value) => {
    expect(sanitizeGoogleDetail(value)).toBeNull();
  });
});

describe('mapGoogleError', () => {
  it('turns accessNotConfigured into a named 502 instead of an opaque 500', () => {
    const error = mapGoogleError(FALLBACK, gaxiosError(403, {
      error: {
        code: 403,
        message: 'Access Not Configured. Google Calendar API has not been used in project 891752189133 before or it is disabled. Enable it by visiting https://console.developers.google.com/apis/api/calendar-json.googleapis.com/overview?project=1 then retry.',
        errors: [{ reason: 'accessNotConfigured' }],
      },
    }));

    expect(error).toBeInstanceOf(AppError);
    expect(error.statusCode).toBe(502);
    expect(error.message).toContain('calendar api');
    expect(error.message).not.toContain('Internal server error');
    expect(error.message).not.toContain('891752189133');
  });

  it('names the API that is missing rather than guessing', () => {
    const error = mapGoogleError(FALLBACK, gaxiosError(403, {
      error: { code: 403, message: 'Access Not Configured. Google Drive API has not been used in project 5 before or it is disabled.', errors: [{ reason: 'accessNotConfigured' }] },
    }));
    expect(error.message).toContain('drive api');
  });

  it('asks for a reconnect when the granted scopes are insufficient', () => {
    const error = mapGoogleError(FALLBACK, gaxiosError(403, {
      error: { code: 403, message: 'Insufficient Permission: Request had insufficient authentication scopes.', errors: [{ reason: 'insufficientPermissions' }] },
    }));

    expect(error.statusCode).toBe(401);
    expect(error.message).toContain('Reconnect your Google account');
  });

  it('treats a revoked grant as a session problem', () => {
    const error = mapGoogleError(FALLBACK, gaxiosError(400, {
      error: 'invalid_grant',
      error_description: 'revoke_all',
    }));

    expect(error.statusCode).toBe(401);
    expect(error.message).toContain('no longer valid');
  });

  it('does not blame the user when our own client is rejected', () => {
    const error = mapGoogleError(FALLBACK, gaxiosError(401, {
      error: 'unauthorized_client',
      error_description: 'The client is not authorized.',
    }));

    expect(error.statusCode).toBe(502);
    expect(error.message).toContain('does not recognise this integration');
  });

  it('echoes a fixable validation problem', () => {
    const error = mapGoogleError(FALLBACK, gaxiosError(400, {
      error: { code: 400, message: 'Invalid value at \'start.date\' (1), Invalid date time: not-a-date.', errors: [{ reason: 'badRequest' }] },
    }));

    expect(error.statusCode).toBe(400);
    expect(error.message).toContain('Invalid value at');
  });

  it('keeps a refusal as 403 without leaking the request config', () => {
    const error = mapGoogleError(FALLBACK, gaxiosError(403, {
      error: { code: 403, message: 'The user does not have sufficient permissions.', errors: [{ reason: 'forbidden' }] },
    }));

    expect(error.statusCode).toBe(403);
    expect(error.message).toContain('Google said');
    expect(error.message).not.toContain('ya29');
  });

  it.each([
    [404, 404, 'could not find'],
    [409, 409, 'already has a matching item'],
    [410, 410, 'no longer exists'],
    [429, 429, 'rate limiting'],
    [500, 502, 'temporarily unavailable'],
    [503, 502, 'temporarily unavailable'],
    [504, 502, 'temporarily unavailable'],
  ])('maps an upstream %i to %i', (upstream, expected, phrase) => {
    const error = mapGoogleError(FALLBACK, gaxiosError(upstream, {
      error: { code: upstream, message: 'Backend error.', errors: [{ reason: 'backendError' }] },
    }));

    expect(error.statusCode).toBe(expected);
    expect(error.message).toContain(phrase);
  });

  it('maps a transport failure with no response', () => {
    const error = mapGoogleError(FALLBACK, Object.assign(new Error('getaddrinfo ENOTFOUND www.googleapis.com'), {
      code: 'ENOTFOUND',
    }));

    expect(error.statusCode).toBe(502);
    expect(error.message).toBe('Google is not responding. Try again in a moment.');
  });

  it('keeps a truly unknown failure at 500 with the caller fallback', () => {
    const error = mapGoogleError(FALLBACK, new Error('something internal'));
    expect(error.statusCode).toBe(500);
    expect(error.message).toBe(FALLBACK);
  });

  it('never copies an upstream secret into the client message', () => {
    const error = mapGoogleError(FALLBACK, gaxiosError(400, {
      error: {
        code: 400,
        message: 'Cannot use token ya29.a0AQYShKt-live-access-token with client_secret_4x-abcdef for GOCSPX-managed-secret',
        errors: [{ reason: 'badRequest' }],
      },
    }));

    expect(error.message).not.toContain('live-access-token');
    expect(error.message).not.toContain('client_secret_4x');
    expect(error.message).not.toContain('managed-secret');
    expect(error.message).toContain('Google rejected the request');
  });
});

describe('google error logging', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('logs a single structured line and no raw error object', () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const source = gaxiosError(403, {
      error: { code: 403, message: 'Access Not Configured. Google Calendar API has not been used in project 891752189133 before or it is disabled.', errors: [{ reason: 'accessNotConfigured' }] },
    });
    (source as any).response.config.data = JSON.stringify({ refresh_token: '1//dQw4w9WgXcQ-secret', client_secret: 'GOCSPX-aSecretValue' });

    expect(() => logGoogleError('calendar event', source)).not.toThrow();

    expect(spy).toHaveBeenCalledTimes(1);
    const line = spy.mock.calls[0][0];
    expect(typeof line).toBe('string');
    expect(line).not.toContain('\n');

    const parsed = JSON.parse(line);
    expect(parsed).toEqual({
      scope: 'google',
      label: 'calendar event',
      status: 403,
      code: null,
      reason: 'accessNotConfigured',
      detail: expect.stringContaining('Access Not Configured'),
    });

    expect(line).not.toContain('ya29');
    expect(line).not.toContain('dQw4w9WgXcQ');
    expect(line).not.toContain('GOCSPX');
    expect(line).not.toContain('[Function');
  });

  it('describes an error without logging it', () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const record = describeGoogleError('gmail send', gaxiosError(429, {
      error: { code: 429, message: 'Capricious', errors: [{ reason: 'rateLimitExceeded' }] },
    }));

    expect(spy).not.toHaveBeenCalled();
    expect(record.status).toBe(429);
    expect(record.reason).toBe('rateLimitExceeded');
  });

  it('labels a database failure as bookkeeping, not Google', () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
    logBookkeepingError('calendar event record', Object.assign(new Error('duplicate key value violates unique constraint "exports_pkey"'), {
      code: '23505',
    }));

    const parsed = JSON.parse(spy.mock.calls[0][0] as string);
    expect(parsed.scope).toBe('bookkeeping');
    expect(parsed.label).toBe('calendar event record');
    expect(parsed.code).toBe('23505');
    expect(parsed.status).toBeNull();
  });

  it('maps without logging so the caller owns the log line', () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const error = mapGoogleError(FALLBACK, gaxiosError(503, {
      error: { code: 503, message: 'Backend Error', errors: [{ reason: 'backendError' }] },
    }));

    expect(error.statusCode).toBe(502);
    expect(spy).not.toHaveBeenCalled();
  });
});
