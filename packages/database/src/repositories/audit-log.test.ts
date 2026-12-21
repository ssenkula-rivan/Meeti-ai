import { describe, it, expect } from 'vitest';
import { AuditLogRepository } from './audit-log';
import { Queryable } from '../interfaces';

type Call = { method: string; text: string; params: any[] };

function makeDb(rows: any[] = []): Queryable & { calls: Call[] } {
  const calls: Call[] = [];
  return {
    calls,
    async query<T = any>(text: string, params: any[] = []): Promise<T[]> {
      calls.push({ method: 'query', text, params });
      return rows as T[];
    },
    async queryOne<T = any>(text: string, params: any[] = []): Promise<T | null> {
      calls.push({ method: 'queryOne', text, params });
      return (rows[0] ?? null) as T | null;
    },
  };
}

function highestPlaceholder(text: string): number {
  return [...text.matchAll(/\$(\d+)/g)].reduce((max, m) => Math.max(max, Number(m[1])), 0);
}

const ROW = {
  id: 'a1',
  user_id: 'u1',
  organization_id: null,
  action: 'meeting.updated',
  resource_type: 'meeting',
  resource_id: 'm1',
  ip_address: '203.0.113.7',
  user_agent: 'jest',
  metadata: { fields: ['title'] },
  created_at: new Date(),
};

describe('AuditLogRepository.record', () => {
  it('binds every audit column to a parameter with no placeholder drift', async () => {
    const db = makeDb([ROW]);
    await new AuditLogRepository(db).record({
      userId: 'u1',
      organizationId: 'o1',
      action: 'meeting.updated',
      resourceType: 'meeting',
      resourceId: 'm1',
      ipAddress: '203.0.113.7',
      userAgent: 'jest',
      metadata: { fields: ['title'] },
    });

    const call = db.calls[0];
    expect(highestPlaceholder(call.text)).toBe(call.params.length);
    expect(call.params).toEqual([
      'u1',
      'o1',
      'meeting.updated',
      'meeting',
      'm1',
      '203.0.113.7',
      'jest',
      { fields: ['title'] },
    ]);
    for (const column of [
      'user_id',
      'organization_id',
      'action',
      'resource_type',
      'resource_id',
      'ip_address',
      'user_agent',
      'metadata',
    ]) {
      expect(call.text).toContain(column);
    }
  });

  it('stores nulls, not undefined, for context the request never carried', async () => {
    const db = makeDb([ROW]);
    await new AuditLogRepository(db).record({ action: 'meeting.deleted', resourceId: 'm1' });

    expect(db.calls[0].params).toEqual([null, null, 'meeting.deleted', null, 'm1', null, null, {}]);
  });

  it('returns the row the insert wrote, echoing bound values the way RETURNING does', async () => {
    const bound: any[] = [];
    const db = {
      async query<T>(): Promise<T[]> {
        return [];
      },
      async queryOne<T>(text: string, params: any[] = []): Promise<T | null> {
        bound.push(...params);
        return { action: params[2], resource_type: params[3], resource_id: params[4] } as T;
      },
    } as unknown as Queryable;

    const stored = await new AuditLogRepository(db).record({
      action: 'recording.started',
      resourceType: 'meeting',
      resourceId: 'm1',
    });

    expect(stored).toMatchObject({
      action: 'recording.started',
      resource_type: 'meeting',
      resource_id: 'm1',
    });
    expect(bound.length).toBe(8);
  });
});

describe('AuditLogRepository.listByResource', () => {
  it('reads one resource timeline newest first, naming the actor from profiles', async () => {
    const db = makeDb([ROW]);
    const rows = await new AuditLogRepository(db).listByResource('meeting', 'm1');

    const call = db.calls[0];
    expect(rows).toHaveLength(1);
    expect(highestPlaceholder(call.text)).toBe(call.params.length);
    expect(call.params).toEqual(['meeting', 'm1', 100]);
    expect(call.text).toContain('a.resource_type = $1');
    expect(call.text).toContain('a.resource_id = $2');
    expect(call.text).toContain('LEFT JOIN profiles p ON p.user_id = a.user_id');
    expect(call.text).toContain('p.full_name AS actor_name');
    expect(call.text.replace(/\s+/g, ' ')).toContain('ORDER BY a.created_at DESC, a.id DESC LIMIT $3');
  });

  it.each([
    [0, 1],
    [-5, 1],
    [Number.NaN, 1],
    [12.7, 12],
    [5000, 500],
    [Infinity, 500],
  ])('clamps a requested limit of %j to %j rows', async (requested, expected) => {
    const db = makeDb([]);
    await new AuditLogRepository(db).listByResource('meeting', 'm1', requested);

    expect(db.calls[0].params[2]).toBe(expected);
  });

  it('keeps the default window when no limit is given', async () => {
    const db = makeDb([]);
    await new AuditLogRepository(db).listByResource('meeting', 'm1');

    expect(db.calls[0].params[2]).toBe(100);
  });
});
