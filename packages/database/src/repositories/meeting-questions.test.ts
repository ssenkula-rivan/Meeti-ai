import { describe, it, expect } from 'vitest';
import { ActionItemRepository } from './action-items';
import { Queryable } from '../interfaces';

type Call = { text: string; params: any[] };

function makeDb(rows: any[] = []): Queryable & { calls: Call[] } {
  const calls: Call[] = [];
  return {
    calls,
    async query<T = any>(text: string, params: any[] = []): Promise<T[]> {
      calls.push({ text, params });
      return rows as T[];
    },
    async queryOne<T = any>(text: string, params: any[] = []): Promise<T | null> {
      calls.push({ text, params });
      return (rows[0] ?? null) as T | null;
    },
  };
}

function highestPlaceholder(text: string): number {
  return [...text.matchAll(/\$(\d+)/g)].reduce((max, m) => Math.max(max, Number(m[1])), 0);
}

const ROW = {
  id: 'q1',
  meeting_id: 'm1',
  question: 'Who owns the migration?',
  context: null,
  owner: null,
  answered: false,
  answer: null,
  source_timestamp: null,
  created_at: new Date(),
};

describe('meeting question persistence', () => {
  it('binds every question column to a parameter with no placeholder drift', async () => {
    const db = makeDb([ROW]);
    await new ActionItemRepository(db).createQuestion('m1', 'Who owns the migration?', {
      context: 'raised at 120s',
      owner: 'Priya',
      sourceTimestamp: 120,
    });

    const call = db.calls[0];
    expect(highestPlaceholder(call.text)).toBe(call.params.length);
    expect(call.params).toEqual(['m1', 'Who owns the migration?', 'raised at 120s', 'Priya', 120]);
    for (const column of ['meeting_id', 'question', 'context', 'owner', 'source_timestamp']) {
      expect(call.text).toContain(column);
    }
  });

  it('omits context, owner and timestamp from the bound values when they were not extracted', async () => {
    const db = makeDb([ROW]);
    await new ActionItemRepository(db).createQuestion('m1', 'What is the budget?');

    expect(db.calls[0].params).toEqual(['m1', 'What is the budget?', undefined, undefined, undefined]);
  });

  it('throws rather than reporting a question that the insert did not return', async () => {
    const db = makeDb([]);
    await expect(new ActionItemRepository(db).createQuestion('m1', 'x')).rejects.toThrow(
      'Failed to create question',
    );
  });

  it('lists open questions ahead of answered ones for the same meeting', async () => {
    const db = makeDb([ROW]);
    await new ActionItemRepository(db).getQuestionsByMeeting('m1');

    const call = db.calls[0];
    expect(call.text).toContain('meeting_id = $1');
    expect(call.params).toEqual(['m1']);
    expect(call.text.replace(/\s+/g, ' ')).toContain('ORDER BY answered ASC, created_at ASC');
  });

  it('scopes an answer update to rows in a meeting the caller owns', async () => {
    const db = makeDb([{ ...ROW, answered: true, answer: 'Priya' }]);
    const updated = await new ActionItemRepository(db).answerQuestion('q1', 'Priya', 'u1');

    expect(updated).toMatchObject({ answered: true, answer: 'Priya' });
    const call = db.calls[0];
    expect(highestPlaceholder(call.text)).toBe(call.params.length);
    expect(call.params).toEqual(['q1', 'Priya', 'u1']);
    expect(call.text.replace(/\s+/g, ' ')).toContain('FROM meetings m WHERE mq.id = $1 AND m.id = mq.meeting_id AND m.user_id = $3');
    expect(call.text).toContain('answered = TRUE');
  });

  it('returns null, and writes nothing, when the question belongs to another user', async () => {
    const db = makeDb([]);
    const updated = await new ActionItemRepository(db).answerQuestion('q1', 'Priya', 'attacker');

    expect(updated).toBeNull();
    expect(db.calls[0].params[2]).toBe('attacker');
  });
});
