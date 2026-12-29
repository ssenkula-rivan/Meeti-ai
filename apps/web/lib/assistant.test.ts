import { describe, expect, it } from 'vitest';
import {
  assistantCopy,
  ASSISTANT_SUGGESTIONS,
  canSend,
  failTurn,
  MAX_ASSISTANT_INPUT,
  meetingHref,
  mergeIncoming,
  modeLabel,
  optimisticTurn,
  settleTurn,
  sourceLabel,
  threadFrom,
  timeLabel,
  toRenderLines,
  toScope,
  toView,
} from './assistant';

const STAMP = 1_700_000_000_000;

function err(status: number | undefined, message?: string) {
  return { response: { status, data: message ? { error: message } : undefined } };
}

describe('toView', () => {
  it('reads a stored message into a renderable turn', () => {
    expect(toView({ id: 'a1', role: 'user', content: 'Hi', created_at: '2026-03-04T10:00:00.000Z' })).toEqual({
      id: 'a1',
      role: 'user',
      content: 'Hi',
      mode: null,
      sources: [],
      at: Date.parse('2026-03-04T10:00:00.000Z'),
    });
  });

  it('keeps only the two roles the panel knows how to draw', () => {
    expect(toView({ id: 'a2', role: 'assistant', content: 'x' }).role).toBe('assistant');
    expect(toView({ id: 'a3', role: 'system', content: 'x' }).role).toBe('assistant');
  });

  it('drops an unknown mode instead of labelling a turn with it', () => {
    expect(toView({ id: 'a4', role: 'assistant', content: 'x', mode: 'streaming' }).mode).toBeNull();
    expect(toView({ id: 'a5', role: 'assistant', content: 'x', mode: 'search' }).mode).toBe('search');
  });

  it('drops a source chip that cannot link anywhere', () => {
    const view = toView({
      id: 'a6',
      role: 'assistant',
      content: 'x',
      sources: [
        { meetingId: 'm1', title: 'Pricing', kind: 'summary' },
        { meetingId: '', title: 'Orphan', kind: 'summary' },
      ],
    });
    expect(view.sources).toHaveLength(1);
    expect(view.sources[0].meetingId).toBe('m1');
  });

  it('invents a stable id and a fresh timestamp for junk payloads', () => {
    const view = toView({ id: '', role: 'assistant', content: 'x' }, 3);
    expect(view.id).toBe('local-3');
    expect(Number.isFinite(view.at)).toBe(true);
    expect(view.at).toBeGreaterThan(0);
  });

  it('never throws on a malformed source list', () => {
    expect(toView({ id: 'a7', role: 'assistant', content: 'x', sources: null as any }).sources).toEqual([]);
    expect(toView({ id: 'a8', role: 'assistant', content: 'x', sources: 'nope' as any }).sources).toEqual([]);
  });
});

describe('threadFrom', () => {
  it('maps every stored message in order', () => {
    const thread = threadFrom([
      { id: 'b1', role: 'user', content: 'one', created_at: '2026-03-04T10:00:00.000Z' },
      { id: 'b2', role: 'assistant', content: 'two', mode: 'ai', created_at: '2026-03-04T10:00:05.000Z' },
    ]);
    expect(thread.map((turn) => turn.id)).toEqual(['b1', 'b2']);
    expect(thread[1].mode).toBe('ai');
  });

  it('survives a missing array', () => {
    expect(threadFrom(undefined as any)).toEqual([]);
  });
});

describe('optimisticTurn', () => {
  it('shows the question and a waiting answer', () => {
    const thread = optimisticTurn([], 'What did we decide?', STAMP);
    expect(thread).toHaveLength(2);
    expect(thread[0]).toMatchObject({ id: `pending-user-${STAMP}`, role: 'user', content: 'What did we decide?' });
    expect(thread[1]).toMatchObject({ id: `pending-assistant-${STAMP}`, role: 'assistant', content: '' });
  });
});

describe('settleTurn', () => {
  it('replaces both placeholders with the real exchange', () => {
    const started = optimisticTurn(
      threadFrom([{ id: 'c0', role: 'assistant', content: 'earlier' }]),
      'Any open actions?',
      STAMP
    );
    const done = settleTurn(started, STAMP, {
      id: 'c1',
      role: 'assistant',
      content: 'Two are open.',
      mode: 'search',
      sources: [{ meetingId: 'm9', title: 'Roadmap', kind: 'action' }],
      created_at: new Date(STAMP + 800).toISOString(),
    });

    expect(done.map((turn) => turn.id)).toEqual(['c0', `local-user-${STAMP}`, 'c1']);
    expect(done[1].content).toBe('Any open actions?');
    expect(done[2]).toMatchObject({ content: 'Two are open.', mode: 'search' });
    expect(done[2].sources[0].title).toBe('Roadmap');
    expect(done.some((turn) => turn.id.startsWith('pending-'))).toBe(false);
  });

  it('keeps the reply when the api returns an id-less row', () => {
    const done = settleTurn(optimisticTurn([], 'q', STAMP), STAMP, { id: '', role: 'assistant', content: 'a' });
    expect(done[1].id).toBe(`local-assistant-${STAMP}`);
    expect(done[1].content).toBe('a');
  });
});

describe('failTurn', () => {
  it('keeps the question visible and marks the assistant turn as failed', () => {
    const done = failTurn(optimisticTurn([], 'q', STAMP), STAMP, 'Meeti could not reach the assistant just now.');
    expect(done).toHaveLength(2);
    expect(done[0]).toMatchObject({ role: 'user', content: 'q' });
    expect(done[1]).toMatchObject({ role: 'assistant', failed: true });
    expect(done[1].content).toContain('could not reach');
    expect(done.some((turn) => turn.id.startsWith('pending-'))).toBe(false);
  });
});

describe('mergeIncoming', () => {
  it('appends only turns the panel does not already show', () => {
    const local = threadFrom([{ id: 'd1', role: 'user', content: 'a', created_at: new Date(STAMP).toISOString() }]);
    const fetched = threadFrom([
      { id: 'd1', role: 'user', content: 'a', created_at: new Date(STAMP).toISOString() },
      { id: 'd2', role: 'assistant', content: 'b', created_at: new Date(STAMP + 1000).toISOString() },
    ]);
    expect(mergeIncoming(local, fetched).map((turn) => turn.id)).toEqual(['d1', 'd2']);
  });

  it('sorts by time so a late-landing turn cannot sit above a newer one', () => {
    const local = threadFrom([{ id: 'e1', role: 'user', content: 'a', created_at: new Date(STAMP + 5000).toISOString() }]);
    const fetched = threadFrom([{ id: 'e2', role: 'assistant', content: 'b', created_at: new Date(STAMP).toISOString() }]);
    expect(mergeIncoming(local, fetched).map((turn) => turn.id)).toEqual(['e2', 'e1']);
  });
});

describe('assistantCopy', () => {
  it('asks for a new sign-in instead of blaming the user', () => {
    expect(assistantCopy(err(401))).toContain('Sign in again');
  });

  it('passes the plan limit sentence through so the numbers stay honest', () => {
    const server = "You've used the 100k AI tokens included in the Free plan this month.";
    expect(assistantCopy(err(402, server))).toBe(server);
    expect(assistantCopy(err(402))).toContain('allowance');
  });

  it('explains a meeting that is not yours without leaking internals', () => {
    expect(assistantCopy(err(403))).toContain('not part of your workspace');
    expect(assistantCopy(err(404))).toContain('no longer here');
  });

  it('names throttling as a wait, not a failure', () => {
    expect(assistantCopy(err(429))).toContain('moment');
  });

  it('gives a retry path for server trouble', () => {
    expect(assistantCopy(err(500))).toContain('Try again');
    expect(assistantCopy(err(502))).toContain('Try again');
  });

  it('falls back to the server wording for a rejected question', () => {
    expect(assistantCopy(err(400, 'Ask something first.'))).toBe('Ask something first.');
    expect(assistantCopy(err(400))).toContain('wording');
  });

  it('handles a network failure with no response at all', () => {
    expect(assistantCopy(new Error('Network Error'))).toContain('connection');
    expect(assistantCopy(undefined)).toContain('connection');
  });

  it('never renders undefined or a status code to a customer', () => {
    for (const error of [err(undefined), err(418), { response: {} }, {}]) {
      const copy = assistantCopy(error);
      expect(copy).toBeTruthy();
      expect(copy).not.toContain('undefined');
      expect(copy).not.toMatch(/\b[45]\d\d\b/);
    }
  });
});

describe('canSend', () => {
  it('refuses while an answer is on the way', () => {
    expect(canSend('anything', true)).toBe(false);
  });

  it('refuses blank and oversized questions', () => {
    expect(canSend('   ', false)).toBe(false);
    expect(canSend('a'.repeat(MAX_ASSISTANT_INPUT + 1), false)).toBe(false);
    expect(canSend('a'.repeat(MAX_ASSISTANT_INPUT), false)).toBe(true);
  });

  it('stops exactly where the api stops', () => {
    expect(MAX_ASSISTANT_INPUT).toBe(2000);
  });
});

describe('timeLabel', () => {
  it('renders a short local clock time', () => {
    expect(timeLabel(new Date(2026, 2, 4, 14, 5).getTime(), 'en-GB')).toBe('14:05');
  });

  it('renders nothing rather than Invalid Date', () => {
    expect(timeLabel(Number.NaN)).toBe('');
  });
});

describe('modeLabel', () => {
  it('names the notes only when the answer cites them', () => {
    expect(modeLabel('search', 2)).toBe('from your meeting notes');
    expect(modeLabel('search', 0)).toBe('');
    expect(modeLabel('search')).toBe('');
  });

  it('labels a generated answer whatever the citation count', () => {
    expect(modeLabel('ai', 0)).toBe('AI answer');
    expect(modeLabel('ai', 3)).toBe('AI answer');
  });

  it('stays silent when the server reported no mode', () => {
    expect(modeLabel(null, 4)).toBe('');
  });
});

describe('toScope', () => {
  it('keeps a real meeting so the panel can name its source', () => {
    expect(toScope('6f1a', 'Q1 pricing review')).toEqual({ meetingId: '6f1a', title: 'Q1 pricing review' });
  });

  it('trims the title so the chip never shows padding', () => {
    expect(toScope(' 6f1a ', '  Kickoff  ')).toEqual({ meetingId: '6f1a', title: 'Kickoff' });
  });

  it('drops a scope with no usable id rather than linking to a meeting that cannot exist', () => {
    expect(toScope(undefined, 'Kickoff')).toBeNull();
    expect(toScope(null, 'Kickoff')).toBeNull();
    expect(toScope('   ', 'Kickoff')).toBeNull();
    expect(toScope('undefined', 'Kickoff')).toBeNull();
    expect(toScope('null', 'Kickoff')).toBeNull();
  });

  it('still answers with an empty title', () => {
    expect(toScope('6f1a')).toEqual({ meetingId: '6f1a', title: '' });
  });
});

describe('meetingHref', () => {
  it('links a source chip to its meeting', () => {
    expect(meetingHref('6f1a')).toBe('/dashboard/meetings/6f1a');
  });

  it('escapes so an id cannot escape the path', () => {
    expect(meetingHref('../settings')).toBe('/dashboard/meetings/..%2Fsettings');
  });
});

describe('toRenderLines', () => {
  it('turns plain answer text into readable lines', () => {
    expect(toRenderLines('### Decided\n- ship on friday\n• pricing **locked**\n\n')).toEqual([
      { text: 'Decided', bullet: false },
      { text: 'ship on friday', bullet: true },
      { text: 'pricing locked', bullet: true },
    ]);
  });

  it('keeps prose intact', () => {
    expect(toRenderLines('Nothing matched that.')).toEqual([{ text: 'Nothing matched that.', bullet: false }]);
  });

  it('caps the block so a runaway reply cannot flood the panel', () => {
    const long = Array.from({ length: 60 }, (_unused, index) => `line ${index}`).join('\n');
    expect(toRenderLines(long, 3)).toHaveLength(3);
  });

  it('returns nothing for empty text', () => {
    expect(toRenderLines('')).toEqual([]);
    expect(toRenderLines(undefined as any)).toEqual([]);
  });
});

describe('sourceLabel', () => {
  it('falls back when a meeting has no title', () => {
    expect(sourceLabel({ meetingId: 'm1', title: 'Roadmap', kind: 'summary' })).toBe('Roadmap');
    expect(sourceLabel({ meetingId: 'm1', title: '   ', kind: 'summary' })).toBe('Untitled meeting');
    expect(sourceLabel({ meetingId: 'm1', title: '', kind: 'summary' })).toBe('Untitled meeting');
    expect(sourceLabel({ meetingId: 'm1', kind: 'summary' } as any)).toBe('Untitled meeting');
  });
});

describe('ASSISTANT_SUGGESTIONS', () => {
  it('offers questions a customer can actually ask', () => {
    expect(ASSISTANT_SUGGESTIONS.length).toBeGreaterThan(2);
    for (const suggestion of ASSISTANT_SUGGESTIONS) {
      expect(suggestion.length).toBeLessThanOrEqual(MAX_ASSISTANT_INPUT);
      expect(suggestion).not.toMatch(/\b(todo|lorem|mock|fake|fixture|sample|test|debug|admin)\b/i);
    }
  });
});
