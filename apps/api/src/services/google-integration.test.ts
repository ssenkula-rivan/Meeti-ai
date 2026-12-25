import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { inspect } from 'util';
import { AppError } from '../middleware/error-handler';

const ACCESS_TOKEN = 'ya29.a0AQYShKt-service-probe-access';
const REFRESH_TOKEN = '1//dQw4w9WgXcQ-service-probe-refresh';
const CLIENT_SECRET = 'GOCSPX-service-probe-client-secret';

const state = vi.hoisted(() => ({
  row: null as Record<string, unknown> | null,
  queries: [] as Array<{ sql: string; params: unknown[] }>,
  insertFailure: null as Error | null,
  refreshFailure: null as Error | null,
  tokenInfo: null as Record<string, unknown> | null,
  tokenInfoFailure: null as Error | null,
  services: {} as Record<string, any>,
}));

vi.mock('../config', () => ({ config: { database: {} } }));

vi.mock('../lib/crypto', () => ({
  encryptSecret: (value: unknown) => `enc:${value}`,
  decryptSecret: (value: unknown) => String(value).replace(/^enc:/, ''),
}));

vi.mock('@meeti/database', () => ({
  Database: class {
    async query(sql: string, params: unknown[] = []) {
      state.queries.push({ sql, params });
      if (sql.trim().toUpperCase().startsWith('INSERT') && state.insertFailure) throw state.insertFailure;
      return { rows: [] };
    }
    async queryOne() {
      return state.row;
    }
  },
}));

vi.mock('google-auth-library', () => ({
  OAuth2Client: class {
    credentials: Record<string, unknown> = {};
    constructor(public clientId?: string, public clientSecret?: string, public redirect?: string) {}
    setCredentials(credentials: Record<string, unknown>) {
      this.credentials = credentials;
    }
    async refreshAccessToken() {
      if (state.refreshFailure) throw state.refreshFailure;
      return {
        credentials: {
          access_token: 'refreshed-access',
          refresh_token: 'refreshed-refresh',
          expiry_date: Date.now() + 3_600_000,
        },
      };
    }
    async getTokenInfo() {
      if (state.tokenInfoFailure) throw state.tokenInfoFailure;
      return state.tokenInfo ?? { scopes: [] };
    }
  },
}));

vi.mock('googleapis', () => {
  const ok = (payload: unknown) => vi.fn(async () => payload);
  const services = {
    events: {
      insert: ok({ data: { id: 'evt-9', htmlLink: 'https://calendar.google.com/calendar/event?eid=evt-9' } }),
      get: ok({ data: { description: 'Agenda' } }),
      update: ok({ data: { id: 'evt-9' } }),
    },
    files: { create: ok({ data: { id: 'file-9', webViewLink: 'https://drive.google.com/file/d/9' } }) },
    users: { messages: { send: ok({ data: {} }) } },
  };
  state.services = services;
  return {
    google: {
      calendar: () => ({ events: services.events }),
      drive: () => ({ files: services.files }),
      gmail: () => ({ users: services.users }),
    },
  };
});

import { GoogleIntegrationService } from './google-integration';

function gaxiosLike(status: number, body: Record<string, unknown>) {
  const detail = typeof body.error === 'string' ? body.error : (body.error as Record<string, unknown>)?.message;
  const error: Record<string, any> = new Error(String(detail ?? 'Request failed'));
  error.response = {
    status,
    data: body,
    config: {
      url: 'https://www.googleapis.com/calendar/v3/calendars/primary/events',
      headers: { authorization: `Bearer ${ACCESS_TOKEN}` },
      data: { refresh_token: REFRESH_TOKEN, client_secret: CLIENT_SECRET, access_type: 'offline' },
    },
  };
  return error;
}

function apiError(status: number, reason: string, message: string) {
  return gaxiosLike(status, {
    error: { code: status, message, errors: [{ reason }] },
  });
}

function connectedWithCalendar() {
  state.row = {
    id: 'oauth-1',
    user_id: 'user-1',
    provider: 'google',
    access_token: `enc:${ACCESS_TOKEN}`,
    refresh_token: `enc:${REFRESH_TOKEN}`,
    expires_at: null,
  };
}

let logged: string[];
let logSpy: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  state.row = null;
  state.queries = [];
  state.insertFailure = null;
  state.refreshFailure = null;
  state.tokenInfo = null;
  state.tokenInfoFailure = null;
  state.services.events.insert.mockClear();
  state.services.events.get.mockClear();
  state.services.events.update.mockClear();
  state.services.files.create.mockClear();
  state.services.users.messages.send.mockClear();
  logged = [];
  logSpy = vi.spyOn(console, 'error').mockImplementation((...args: unknown[]) => {
    logged.push(args.map((arg) => (typeof arg === 'string' ? arg : inspect(arg, { depth: 6 }))).join(' '));
  });
});

afterEach(() => {
  vi.restoreAllMocks();
});

function assertNoSecretInLogs() {
  const blob = logged.join('\n');
  expect(blob).not.toContain(CLIENT_SECRET);
  expect(blob).not.toContain(REFRESH_TOKEN);
  expect(blob).not.toContain(ACCESS_TOKEN);
}

describe('GoogleIntegrationService error surfacing', () => {
  it('proves the sentinels really are inside the upstream error object', () => {
    const error = apiError(403, 'accessNotConfigured', 'Access Not Configured. Google Calendar API has not been used in project 891752189133 before or it is disabled.');
    const dump = inspect(error, { depth: 6 });
    expect(dump).toContain(CLIENT_SECRET);
    expect(dump).toContain(REFRESH_TOKEN);
    expect(dump).toContain(ACCESS_TOKEN);
  });

  it('surfaces a disabled API as a precise 502 instead of an opaque 500', async () => {
    connectedWithCalendar();
    state.services.events.insert.mockRejectedValueOnce(
      apiError(403, 'accessNotConfigured', 'Access Not Configured. Google Calendar API has not been used in project 891752189133 before or it is disabled. Enable it by visiting https://console.developers.google.com/apis/api/calendar-json.googleapis.com/overview?project=1 then retry.'),
    );

    const service = new GoogleIntegrationService();
    const failure = await service
      .createCalendarEvent('user-1', 'meeting-1', 'Title', 'Desc', new Date(), new Date(Date.now() + 3_600_000))
      .catch((error) => error);

    expect(failure).toBeInstanceOf(AppError);
    expect(failure.statusCode).toBe(502);
    expect(failure.message).toContain('calendar api');
    expect(failure.message).toContain('Google Cloud Console');
    expect(failure.message).not.toContain('https://');
    expect(failure.message).not.toContain('891752189133');
    expect(state.queries.some((q) => q.sql.includes('INSERT INTO calendar_events'))).toBe(false);
    assertNoSecretInLogs();
  });

  it('asks for a reconnect when Google rejects the stored grant', async () => {
    connectedWithCalendar();
    state.services.events.insert.mockRejectedValueOnce(gaxiosLike(400, {
      error: 'invalid_grant',
      error_description: 'Token has been expired or revoked.',
    }));

    const service = new GoogleIntegrationService();
    const failure = await service
      .createCalendarEvent('user-1', 'meeting-1', 'Title', 'Desc', new Date(), new Date())
      .catch((error) => error);

    expect(failure).toBeInstanceOf(AppError);
    expect(failure.statusCode).toBe(401);
    expect(failure.message).toContain('Reconnect your Google account');
    assertNoSecretInLogs();
  });

  it('keeps a created event successful when only the bookkeeping row fails', async () => {
    connectedWithCalendar();
    state.insertFailure = Object.assign(new Error('duplicate key value violates unique constraint "calendar_events_pkey"'), { code: '23505' });

    const service = new GoogleIntegrationService();
    const result = await service.createCalendarEvent(
      'user-1',
      'meeting-1',
      'Title',
      'Desc',
      new Date('2026-12-20T10:00:00.000Z'),
      new Date('2026-12-20T11:00:00.000Z'),
    );

    expect(result.eventId).toBe('evt-9');
    expect(result.htmlLink).toContain('eid=evt-9');
    expect(state.services.events.insert).toHaveBeenCalledTimes(1);
    expect(logged.join('\n')).toContain('"scope":"bookkeeping"');
    assertNoSecretInLogs();
  });

  it('records the calendar event and returns the Google identifiers', async () => {
    connectedWithCalendar();
    const service = new GoogleIntegrationService();
    const result = await service.createCalendarEvent(
      'user-1',
      'meeting-1',
      'Title',
      'Desc',
      new Date('2026-12-20T10:00:00.000Z'),
      new Date('2026-12-20T11:00:00.000Z'),
    );

    expect(result).toEqual({
      htmlLink: 'https://calendar.google.com/calendar/event?eid=evt-9',
      eventId: 'evt-9',
    });

    const insert = state.queries.find((q) => q.sql.includes('INSERT INTO calendar_events'));
    expect(insert?.params.slice(0, 5)).toEqual(['user-1', 'meeting-1', 'google', 'evt-9', 'Title']);
    expect(insert?.params[5]).toEqual(new Date('2026-12-20T10:00:00.000Z'));
    expect(insert?.params[6]).toEqual(new Date('2026-12-20T11:00:00.000Z'));
  });

  it('does not send an email twice when only the export row fails', async () => {
    connectedWithCalendar();
    state.insertFailure = Object.assign(new Error('connection terminated'), { code: '08006' });

    const service = new GoogleIntegrationService();
    await expect(service.sendEmail('user-1', ['a@example.com'], 'Subject', 'Body', 'meeting-1')).resolves.toBe(true);
    expect(state.services.users.messages.send).toHaveBeenCalledTimes(1);
    expect(state.queries.filter((q) => q.sql.includes('INSERT INTO exports'))).toHaveLength(1);
  });

  it('maps a Drive refusal without exposing the request config', async () => {
    connectedWithCalendar();
    state.services.files.create.mockRejectedValueOnce(apiError(403, 'insufficientPermissions', 'Insufficient Permission: Request had insufficient authentication scopes.'));

    const service = new GoogleIntegrationService();
    const failure = await service.saveToDrive('user-1', 'meeting-1', 'Title', 'body').catch((error) => error);

    expect(failure.statusCode).toBe(401);
    expect(state.queries.some((q) => q.sql.includes('INSERT INTO exports'))).toBe(false);
    assertNoSecretInLogs();
  });

  it('reports a missing connection as a 409 rather than a 500', async () => {
    const service = new GoogleIntegrationService();
    const failure = await service
      .createCalendarEvent('user-1', 'meeting-1', 'Title', 'Desc', new Date(), new Date())
      .catch((error) => error);

    expect(failure).toBeInstanceOf(AppError);
    expect(failure.statusCode).toBe(409);
    expect(failure.message).toContain('Connect your Google account');
  });

  it('degrades the status probe when the refresh fails and logs nothing sensitive', async () => {
    connectedWithCalendar();
    (state.row as Record<string, unknown>).expires_at = new Date(Date.now() - 60_000);
    state.refreshFailure = gaxiosLike(400, {
      error: 'invalid_grant',
      error_description: 'Bad Request',
    });

    const service = new GoogleIntegrationService();
    const status = await service.getIntegrationStatus('user-1');

    expect(status).toEqual({
      connected: false,
      scopes: [],
      canUseDrive: false,
      canUseGmail: false,
      canUseCalendar: false,
    });
    expect(logged).toHaveLength(1);
    assertNoSecretInLogs();
  });

  it('propagates a refresh failure to the action caller as a precise reconnect error', async () => {
    connectedWithCalendar();
    (state.row as Record<string, unknown>).expires_at = new Date(Date.now() - 60_000);
    state.refreshFailure = gaxiosLike(400, { error: 'invalid_grant', error_description: 'Bad Request' });

    const service = new GoogleIntegrationService();
    const failure = await service
      .createCalendarEvent('user-1', 'meeting-1', 'Title', 'Desc', new Date(), new Date())
      .catch((error) => error);

    expect(failure).toBeInstanceOf(AppError);
    expect(failure.statusCode).toBe(401);
    expect(failure.message).toContain('no longer valid');
    assertNoSecretInLogs();
  });

  it('reads the granted scopes from the live token info', async () => {
    connectedWithCalendar();
    state.tokenInfo = {
      scopes: [
        'https://www.googleapis.com/auth/drive.file',
        'https://www.googleapis.com/auth/calendar.events',
      ],
    };

    const service = new GoogleIntegrationService();
    const status = await service.getIntegrationStatus('user-1');

    expect(status.connected).toBe(true);
    expect(status.canUseCalendar).toBe(true);
    expect(status.canUseDrive).toBe(true);
    expect(status.canUseGmail).toBe(false);
  });

  it('attaches notes by updating the resolved event', async () => {
    connectedWithCalendar();
    const service = new GoogleIntegrationService();
    await expect(service.attachNotesToCalendarEvent('user-1', 'meeting-1', 'evt-9', 'Notes')).resolves.toBe(true);
    expect(state.services.events.update).toHaveBeenCalledWith(expect.objectContaining({ eventId: 'evt-9' }));
  });

  it('surfaces a deleted event as a 404 the user can act on', async () => {
    connectedWithCalendar();
    state.services.events.get.mockRejectedValueOnce(apiError(404, 'notFound', 'The calendar event has been deleted.'));

    const service = new GoogleIntegrationService();
    const failure = await service
      .attachNotesToCalendarEvent('user-1', 'meeting-1', 'evt-9', 'Notes')
      .catch((error) => error);

    expect(failure.statusCode).toBe(404);
    expect(failure.message).toContain('could not find');
  });
});
