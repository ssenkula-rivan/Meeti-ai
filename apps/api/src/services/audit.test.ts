import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import {
  MEETING_RESOURCE,
  contextFromRequest,
  createMeetingAuditRecorder,
  safeIpAddress,
} from './audit';
import { AuditEntryInput, IAuditLogStore } from '@meeti/database';

function makeReq(overrides: Partial<{ ip: string; userId: string; userAgent: string }> = {}) {
  return {
    ip: overrides.ip ?? '203.0.113.7',
    userId: overrides.userId,
    headers: overrides.userAgent === undefined ? {} : { 'user-agent': overrides.userAgent },
  } as any;
}

function makeStore(): IAuditLogStore & { entries: AuditEntryInput[]; failure?: Error } {
  const store = {
    entries: [] as AuditEntryInput[],
    failure: undefined as Error | undefined,
    async record(entry: AuditEntryInput) {
      if (store.failure) throw store.failure;
      store.entries.push(entry);
      return null;
    },
    async listByResource() {
      return [];
    },
  };
  return store as any;
}

describe('safeIpAddress', () => {
  it.each(['203.0.113.7', '::1', '127.0.0.1', '2001:db8::1'])('keeps a real address %s', (value) => {
    expect(safeIpAddress(value)).toBe(value);
  });

  it.each([['not-an-ip'], ['203.0.113.999'], ['1.2.3.4:8080'], [''], [undefined], [null], [42]])(
    'drops %j rather than let it fail the whole insert',
    (value) => {
      expect(safeIpAddress(value)).toBeUndefined();
    },
  );
});

describe('contextFromRequest', () => {
  it('takes the address Express resolved, not a header the caller controls', () => {
    const req = makeReq({ ip: '203.0.113.7' });
    req.headers['x-forwarded-for'] = '1.1.1.1';

    expect(contextFromRequest(req).ipAddress).toBe('203.0.113.7');
  });

  it('carries the authenticated user and optional organization', () => {
    expect(contextFromRequest(makeReq({ userId: 'u1' }), 'o1')).toMatchObject({
      userId: 'u1',
      organizationId: 'o1',
    });
  });

  it('bounds a user agent the client can pad without limit', () => {
    const context = contextFromRequest(makeReq({ userAgent: 'a'.repeat(5000) }));

    expect(context.userAgent).toHaveLength(512);
  });

  it('omits a user agent that is absent or not a string', () => {
    expect(contextFromRequest(makeReq()).userAgent).toBeUndefined();

    const req = makeReq();
    req.headers['user-agent'] = { toString: () => 'object shaped' };
    expect(contextFromRequest(req).userAgent).toBeUndefined();
  });
});

describe('createMeetingAuditRecorder', () => {
  let errors: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    errors = vi.spyOn(console, 'error').mockImplementation(() => {});
  });

  afterEach(() => {
    errors.mockRestore();
  });

  it('tags every entry as a meeting action on the meeting it describes', async () => {
    const store = makeStore();
    await createMeetingAuditRecorder(store, 'm1', contextFromRequest(makeReq({ userId: 'u1' })))
      .record('recording.started', { title: 'Standup' });

    expect(store.entries).toHaveLength(1);
    expect(store.entries[0]).toMatchObject({
      action: 'recording.started',
      resourceType: MEETING_RESOURCE,
      resourceId: 'm1',
      userId: 'u1',
      ipAddress: '203.0.113.7',
      metadata: { title: 'Standup' },
    });
  });

  it('still writes an entry when the action has no metadata to attach', async () => {
    const store = makeStore();
    await createMeetingAuditRecorder(store, 'm1', { userId: 'u1' }).record('meeting.updated');

    expect(store.entries[0].metadata).toBeUndefined();
  });

  it('survives a database that refuses the write instead of failing the user action', async () => {
    const store = makeStore();
    store.failure = new Error('audit_logs is unreachable');

    await expect(
      createMeetingAuditRecorder(store, 'm1', contextFromRequest(makeReq())).record('meeting.deleted'),
    ).resolves.toBeUndefined();

    expect(store.entries).toHaveLength(0);
    expect(errors).toHaveBeenCalledTimes(1);
    expect(String(errors.mock.calls[0][0])).toContain('meeting.deleted');
    expect(String(errors.mock.calls[0][0])).toContain('m1');
  });

  it('survives a store that throws a non-Error value', async () => {
    const store = makeStore();
    store.record = async () => {
      throw 'written as a bare string';
    };

    await expect(
      createMeetingAuditRecorder(store, 'm1', {}).record('notes.translated'),
    ).resolves.toBeUndefined();
    expect(errors).toHaveBeenCalledOnce();
  });
});
