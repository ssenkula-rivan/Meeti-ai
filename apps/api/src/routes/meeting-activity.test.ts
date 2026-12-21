import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from 'vitest';
import type { Server } from 'http';
import type { AddressInfo } from 'net';

const state = vi.hoisted(() => ({
  owners: {} as Record<string, string>,
  trail: [] as any[],
  writes: [] as any[],
  answers: [] as any[],
  questions: [] as any[],
}));

vi.mock('../workers/process-meeting', () => ({
  queueMeeting: vi.fn(() => Promise.resolve()),
  processMeeting: vi.fn(),
  meetingQueue: null,
}));

vi.mock('../services/usage', () => ({
  getUsageService: () => ({
    assertCanProcessRecording: vi.fn(() => Promise.resolve()),
    meterTranscription: vi.fn(() => Promise.resolve()),
  }),
}));

vi.mock('../middleware/auth', () => ({
  authenticate: (req: any, res: any, next: any) => {
    const user = req.header('x-test-user');
    if (!user) {
      res.status(401).json({ error: 'Authentication required' });
      return;
    }
    req.userId = user;
    next();
  },
}));

vi.mock('@meeti/database', () => {
  class Database {
    async query() {
      return [];
    }
    async queryOne() {
      return null;
    }
  }
  class MeetingRepository {
    async findById(id: string) {
      const owner = state.owners[id];
      return owner ? { id, user_id: owner, title: 'Standup', status: 'recording' } : null;
    }
    async stopRecording(id: string) {
      state.writes.push(['stopRecording', id]);
    }
  }
  class ActionItemRepository {
    async getQuestionsByMeeting(id: string) {
      return state.questions.filter((q) => q.meeting_id === id);
    }
    async createQuestion(id: string, question: string, options: any) {
      const row = { id: 'q-new', meeting_id: id, question, ...options };
      state.questions.push(row);
      return row;
    }
    async answerQuestion(questionId: string, answer: string, userId: string) {
      state.answers.push([questionId, answer, userId]);
      const row = state.questions.find((q) => q.id === questionId && state.owners[q.meeting_id] === userId);
      return row ? { ...row, answered: true, answer } : null;
    }
  }
  class AuditLogRepository {
    async record(entry: any) {
      state.writes.push(['record', entry]);
      return { id: 'a-new', ...entry };
    }
    async listByResource(resourceType: string, resourceId: string) {
      return state.trail.filter((e) => e.resource_type === resourceType && e.resource_id === resourceId);
    }
  }
  return { Database, MeetingRepository, ActionItemRepository, AuditLogRepository };
});

import { meetingsRouter } from './meetings';
import { errorHandler } from '../middleware/error-handler';

let server: Server;
let base = '';

async function call(method: string, path: string, body?: unknown, user?: string) {
  const headers: Record<string, string> = {};
  if (user) headers['x-test-user'] = user;
  if (body !== undefined) headers['content-type'] = 'application/json';
  const res = await fetch(`${base}${path}`, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : null };
}

const ENTRY = {
  id: 'a1',
  action: 'recording.stopped',
  resource_type: 'meeting',
  resource_id: 'm1',
  actor_name: 'Rivan',
  created_at: '2026-12-20T09:00:00.000Z',
};

beforeAll(async () => {
  const express = (await import('express')).default;
  const app = express();
  app.set('trust proxy', 1);
  app.use(express.json());
  app.use('/meetings', meetingsRouter);
  app.use(errorHandler);

  server = app.listen(0);
  await new Promise((resolve) => server.once('listening', resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterAll(() => {
  server?.close();
});

beforeEach(() => {
  state.owners = { m1: 'u1' };
  state.trail = [ENTRY, { ...ENTRY, id: 'a2', action: 'meeting.updated', created_at: '2026-12-20T10:00:00.000Z' }];
  state.writes = [];
  state.answers = [];
  state.questions = [{ id: 'q1', meeting_id: 'm1', question: 'Who owns it?', answered: false }];
});

describe('GET /meetings/:id/activity', () => {
  it('refuses an unauthenticated caller before touching the trail', async () => {
    const res = await call('GET', '/meetings/m1/activity');

    expect(res.status).toBe(401);
    expect(state.trail).toHaveLength(2);
  });

  it('gives the owner the recorded events', async () => {
    const res = await call('GET', '/meetings/m1/activity', undefined, 'u1');

    expect(res.status).toBe(200);
    expect(res.body.map((e: any) => e.id)).toEqual(['a1', 'a2']);
    expect(res.body[0]).toMatchObject({ action: 'recording.stopped', actor_name: 'Rivan' });
  });

  it('answers 404 for a meeting that does not exist', async () => {
    const res = await call('GET', '/meetings/nope/activity', undefined, 'u1');

    expect(res.status).toBe(404);
    expect(res.body).not.toBeInstanceOf(Array);
  });

  it('answers 403, not a silent empty list, when the meeting belongs to someone else', async () => {
    const res = await call('GET', '/meetings/m1/activity', undefined, 'intruder');

    expect(res.status).toBe(403);
    expect(JSON.stringify(res.body)).not.toContain('recording.stopped');
  });

  it('proves the 403 came from ownership rather than a missing route', async () => {
    const stranger = await call('GET', '/meetings/m1/activity', undefined, 'intruder');
    const owner = await call('GET', '/meetings/m1/activity', undefined, 'u1');

    expect(stranger.status).toBe(403);
    expect(owner.status).toBe(200);
  });
});

describe('POST /meetings/:id/stop leaves an attributable trail', () => {
  it('writes one entry naming the caller and the meeting', async () => {
    const res = await call('POST', '/meetings/m1/stop', {}, 'u1');

    expect(res.status).toBe(200);
    const audited = state.writes.filter(([kind]) => kind === 'record');
    expect(audited).toHaveLength(1);
    expect(audited[0][1]).toMatchObject({
      action: 'recording.stopped',
      resourceType: 'meeting',
      resourceId: 'm1',
      userId: 'u1',
    });
  });

  it('writes nothing when the caller does not own the meeting', async () => {
    const res = await call('POST', '/meetings/m1/stop', {}, 'intruder');

    expect(res.status).toBe(403);
    expect(state.writes).toHaveLength(0);
  });
});

describe('meeting questions over http', () => {
  it('lists only the questions belonging to the meeting asked for', async () => {
    state.questions.push({ id: 'q2', meeting_id: 'm2', question: 'Other meeting' });
    const res = await call('GET', '/meetings/m1/questions', undefined, 'u1');

    expect(res.status).toBe(200);
    expect(res.body.map((q: any) => q.id)).toEqual(['q1']);
  });

  it('hides a questions list belonging to another user behind 403', async () => {
    const res = await call('GET', '/meetings/m1/questions', undefined, 'intruder');

    expect(res.status).toBe(403);
    expect(JSON.stringify(res.body)).not.toContain('Who owns it?');
  });

  it('stores a manually raised question with its owner', async () => {
    const res = await call('POST', '/meetings/m1/questions', { question: 'What is the budget?', owner: 'Priya' }, 'u1');

    expect(res.status).toBe(201);
    expect(state.questions).toHaveLength(2);
    expect(state.questions[1]).toMatchObject({ question: 'What is the budget?', owner: 'Priya' });
  });

  it('rejects a blank question without writing it', async () => {
    const res = await call('POST', '/meetings/m1/questions', { question: '   ' }, 'u1');

    expect(res.status).toBe(400);
    expect(state.questions).toHaveLength(1);
  });

  it('answers a question for its owner', async () => {
    const res = await call('PATCH', '/meetings/questions/q1/answer', { answer: 'Priya' }, 'u1');

    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ answered: true, answer: 'Priya' });
    expect(state.answers[0]).toEqual(['q1', 'Priya', 'u1']);
  });

  it('cannot answer a question on a meeting owned by someone else', async () => {
    state.owners.m1 = 'other';
    const stolen = await call('PATCH', '/meetings/questions/q1/answer', { answer: 'hijacked' }, 'intruder');

    expect(stolen.status).toBe(404);
    expect(state.answers).toEqual([['q1', 'hijacked', 'intruder']]);

    const allowed = await call('PATCH', '/meetings/questions/q1/answer', { answer: 'Priya' }, 'other');

    expect(allowed.status).toBe(200);
    expect(allowed.body).toMatchObject({ answered: true, answer: 'Priya' });
  });
});
