import { describe, it, expect } from 'vitest';
import { AssistantRepository } from './assistant';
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
  id: 'm1',
  user_id: 'u1',
  role: 'assistant',
  content: 'answer',
  mode: 'ai',
  model: 'gpt-4o',
  tokens: 128,
  sources: [{ meetingId: 'x', title: 'Standup', kind: 'summary' }],
  created_at: new Date(),
};

describe('AssistantRepository.append', () => {
  it('binds every column to its own placeholder with no drift', async () => {
    const db = makeDb([ROW]);
    await new AssistantRepository(db).append({
      userId: 'u1',
      role: 'assistant',
      content: 'answer',
      mode: 'ai',
      model: 'gpt-4o',
      tokens: 128,
      sources: [{ meetingId: 'x', title: 'Standup', kind: 'summary' }],
    });

    const call = db.calls[0];
    expect(highestPlaceholder(call.text)).toBe(call.params.length);
    expect(call.params).toEqual([
      'u1',
      'assistant',
      'answer',
      'ai',
      'gpt-4o',
      128,
      JSON.stringify([{ meetingId: 'x', title: 'Standup', kind: 'summary' }]),
    ]);
  });

  it('stores a user turn without mode, model or sources instead of writing nulls blindly', async () => {
    const db = makeDb([{ ...ROW, role: 'user', mode: null, model: null, sources: null }]);
    await new AssistantRepository(db).append({ userId: 'u1', role: 'user', content: 'question' });

    const [, role, content, mode, model, tokens, sources] = db.calls[0].params;
    expect(role).toBe('user');
    expect(content).toBe('question');
    expect(mode).toBeNull();
    expect(model).toBeNull();
    expect(tokens).toBe(0);
    expect(sources).toBeNull();
  });

  it('refuses to report success when the insert returns nothing', async () => {
    const db = makeDb([]);
    await expect(
      new AssistantRepository(db).append({ userId: 'u1', role: 'user', content: 'q' })
    ).rejects.toThrow('Failed to store assistant message');
  });
});

describe('AssistantRepository.listRecent', () => {
  it('scopes the thread to one user and returns it oldest first', async () => {
    const db = makeDb([]);
    await new AssistantRepository(db).listRecent('u1', 20);

    const call = db.calls[0];
    expect(highestPlaceholder(call.text)).toBe(call.params.length);
    expect(call.params).toEqual(['u1', 20]);
    expect(call.text).toContain('WHERE user_id = $1');
    expect(call.text).toMatch(/ORDER BY created_at DESC[\s\S]*ORDER BY created_at ASC/);
  });

  it('never asks for fewer than one message', async () => {
    const db = makeDb([]);
    await new AssistantRepository(db).listRecent('u1', 0);
    expect(db.calls[0].params[1]).toBe(1);

    await new AssistantRepository(db).listRecent('u1', -5);
    expect(db.calls[1].params[1]).toBe(1);
  });
});

describe('AssistantRepository.clear', () => {
  it('deletes only the caller thread and reports how many rows went', async () => {
    const db = makeDb([{ id: 'a' }, { id: 'b' }]);
    const removed = await new AssistantRepository(db).clear('u1');

    expect(db.calls[0].text).toContain('DELETE FROM assistant_messages WHERE user_id = $1');
    expect(db.calls[0].params).toEqual(['u1']);
    expect(removed).toBe(2);
  });
});

describe('AssistantRepository.listMeetingDigests', () => {
  const raw = {
    id: 'mt1',
    title: 'Website redesign',
    status: 'completed',
    occurred_at: new Date('2026-12-01T10:00:00Z'),
    executive_summary: 'Shipped the new landing page.',
    summary: 'The team agreed to launch on the 12th.',
    decisions: ['Launch on the 12th'],
    actions: '[{"value":"Rewrite the pricing copy"}]',
    questions: null,
  };

  it('reads only the callers own finished meetings', async () => {
    const db = makeDb([raw]);
    await new AssistantRepository(db).listMeetingDigests('u1', 8);

    const call = db.calls[0];
    expect(highestPlaceholder(call.text)).toBe(call.params.length);
    expect(call.params).toEqual(['u1', 8]);
    expect(call.text).toContain('WHERE m.user_id = $1');
    expect(call.text).toContain("m.status IN ('completed', 'archived')");
  });

  it('accepts parsed json, json strings and missing arrays alike', async () => {
    const db = makeDb([raw]);
    const [digest] = await new AssistantRepository(db).listMeetingDigests('u1');

    expect(digest.decisions).toEqual(['Launch on the 12th']);
    expect(digest.actions).toEqual(['Rewrite the pricing copy']);
    expect(digest.questions).toEqual([]);
    expect(digest.executive_summary).toBe('Shipped the new landing page.');
  });

  it('flattens record-shaped json_agg output to plain strings', async () => {
    const db = makeDb([{ ...raw, decisions: [{ value: 'a' }, { value: '   ' }, 'b'] }]);
    const [digest] = await new AssistantRepository(db).listMeetingDigests('u1');
    expect(digest.decisions).toEqual(['a', 'b']);
  });
});
