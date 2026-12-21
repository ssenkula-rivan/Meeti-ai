import { describe, it, expect, vi, beforeEach } from 'vitest';

const mocks = vi.hoisted(() => ({
  findById: vi.fn(),
  updateStatus: vi.fn(),
  transcribe: vi.fn(),
  analyzeMeeting: vi.fn(),
  findTranscriptByMeetingId: vi.fn(),
  transcriptUpdateStatus: vi.fn(),
  getSpeakers: vi.fn(),
  createSegment: vi.fn(),
  query: vi.fn(),
  queryOne: vi.fn(),
  createSummary: vi.fn(),
  createDecision: vi.fn(),
  createQuestion: vi.fn(),
  auditRecord: vi.fn(),
  notifyMeetingComplete: vi.fn(),
  notifyMeetingFailed: vi.fn(),
  createActionItem: vi.fn(),
}));

vi.mock('@meeti/database', () => {
  class Database {
    query() { return mocks.query.apply(this, arguments as any); }
    queryOne() { return mocks.queryOne.apply(this, arguments as any); }
  }
  class MeetingRepository {
    findById() { return mocks.findById.apply(this, arguments as any); }
    updateStatus() { return mocks.updateStatus.apply(this, arguments as any); }
    getRecordingByMeetingId() { return Promise.resolve(null); }
    createRecording() { return Promise.resolve(undefined); }
  }
  class TranscriptRepository {
    findByMeetingId() { return mocks.findTranscriptByMeetingId.apply(this, arguments as any); }
    create() { return Promise.resolve({ id: 't1' }); }
    updateStatus() { return mocks.transcriptUpdateStatus.apply(this, arguments as any); }
    getSpeakers() { return mocks.getSpeakers.apply(this, arguments as any); }
    createSpeaker() { return Promise.resolve({ id: 's1' }); }
    createSegment() { return mocks.createSegment.apply(this, arguments as any); }
  }
  class ActionItemRepository {
    createSummary() { return mocks.createSummary.apply(this, arguments as any); }
    createDecision() { return mocks.createDecision.apply(this, arguments as any); }
    createQuestion() { return mocks.createQuestion.apply(this, arguments as any); }
    create() { return mocks.createActionItem.apply(this, arguments as any); }
  }
  class AuditLogRepository {
    record() { return mocks.auditRecord.apply(this, arguments as any); }
    listByResource() { return Promise.resolve([]); }
  }
  return { Database, MeetingRepository, TranscriptRepository, ActionItemRepository, AuditLogRepository };
});

vi.mock('../services', () => ({
  TranscriptionService: class {
    transcribe() { return mocks.transcribe.apply(this, arguments as any); }
  },
  AnalysisService: class {
    analyzeMeeting() { return mocks.analyzeMeeting.apply(this, arguments as any); }
  },
  NotificationService: class {
    notifyMeetingComplete() { return mocks.notifyMeetingComplete.apply(this, arguments as any); }
    notifyMeetingFailed() { return mocks.notifyMeetingFailed.apply(this, arguments as any); }
  },
  webhookService: { dispatchEvent: vi.fn() },
  slackService: { getIntegration: vi.fn() },
}));

vi.mock('../services/usage', () => ({
  getUsageService: () => ({ meterTranscription: vi.fn() }),
}));

import { processMeeting } from './process-meeting';

const STOP = new Error('stop-after-analysis');

defaults();

function defaults() {
  mocks.query.mockImplementation(() => Promise.resolve({ rows: [] }));
  mocks.queryOne.mockImplementation(() => Promise.resolve(null));
  mocks.findTranscriptByMeetingId.mockImplementation(() => Promise.resolve({ id: 't1' }));
  mocks.transcriptUpdateStatus.mockImplementation(() => Promise.resolve(undefined));
  mocks.getSpeakers.mockImplementation(() => Promise.resolve([]));
  mocks.createSegment.mockImplementation(() => Promise.resolve(undefined));
  mocks.transcribe.mockImplementation(() =>
    Promise.resolve({ text: 'we decided to ship on friday', language: 'sw', segments: [] }),
  );
  mocks.createSummary.mockImplementation(() => Promise.resolve({}));
  mocks.createDecision.mockImplementation(() => Promise.resolve({}));
  mocks.createQuestion.mockImplementation(() => Promise.resolve({}));
  mocks.createActionItem.mockImplementation(() => Promise.resolve({}));
  mocks.auditRecord.mockImplementation(() => Promise.resolve({}));
  mocks.notifyMeetingComplete.mockImplementation(() => Promise.resolve(undefined));
  mocks.notifyMeetingFailed.mockImplementation(() => Promise.resolve(undefined));
  mocks.analyzeMeeting.mockImplementation(() => Promise.reject(STOP));
}

describe('processMeeting idempotency guard', () => {
  beforeEach(() => {
    mocks.findById.mockReset();
    mocks.updateStatus.mockReset();
    mocks.transcribe.mockReset();
    mocks.analyzeMeeting.mockReset();
    mocks.query.mockReset();
    mocks.queryOne.mockReset();
    defaults();
  });

  it('skips a meeting that is already completed (no re-processing, no double cost)', async () => {
    mocks.findById.mockResolvedValue({ id: 'm1', user_id: 'u1', status: 'completed', title: 'X', meeting_type: 'business' });

    await processMeeting('m1');

    expect(mocks.findById).toHaveBeenCalledWith('m1');
    expect(mocks.updateStatus).not.toHaveBeenCalled();
  });

  it('does not block a non-completed meeting (guard lets it advance)', async () => {
    mocks.findById.mockResolvedValue({ id: 'm2', user_id: 'u1', status: 'failed', title: 'X', meeting_type: 'business' });

    await processMeeting('m2').catch(() => {});

    expect(mocks.updateStatus).toHaveBeenCalledWith('m2', 'processing');
  });
});

describe('processMeeting language wiring', () => {
  const meeting = (overrides: Record<string, unknown> = {}) => ({
    id: 'm3',
    user_id: 'u1',
    status: 'recording',
    title: 'Weekly sync',
    meeting_type: 'business',
    ...overrides,
  });

  beforeEach(() => {
    mocks.findById.mockReset();
    mocks.updateStatus.mockReset();
    mocks.transcribe.mockReset();
    mocks.analyzeMeeting.mockReset();
    mocks.query.mockReset();
    mocks.queryOne.mockReset();
    defaults();
  });

  async function run(overrides: Record<string, unknown> = {}) {
    mocks.findById.mockResolvedValue(meeting(overrides));
    await processMeeting('m3').catch(() => {});
    return {
      stt: mocks.transcribe.mock.calls[0]?.[1],
      notes: mocks.analyzeMeeting.mock.calls[0]?.[3],
      stored: mocks.query.mock.calls
        .filter(([sql]) => String(sql).includes('UPDATE meetings SET output_language'))
        .map(([, params]) => (params as string[])[0]),
    };
  }

  it('generates notes in the language stored on the meeting', async () => {
    const result = await run({ output_language: 'sw', source_language: 'sw' });
    expect(result.notes).toBe('sw');
    expect(result.stt).toBe('sw');
    expect(result.stored).toEqual([]);
  });

  it('normalizes a language name stored on the meeting before prompting', async () => {
    const result = await run({ output_language: 'Swahili' });
    expect(result.notes).toBe('sw');
  });

  it('falls back to the profile notes language and stores it on the meeting', async () => {
    mocks.queryOne.mockImplementation((sql: string) =>
      Promise.resolve(String(sql).includes('FROM profiles') ? { output_language: 'Kiswahili' } : null),
    );
    const result = await run({ output_language: 'auto' });
    expect(result.notes).toBe('sw');
    expect(result.stored).toEqual(['sw']);
  });

  it('leaves notes language undefined when nothing is configured (provider default)', async () => {
    const result = await run({});
    expect(result.notes).toBeUndefined();
    expect(result.stored).toEqual([]);
  });

  it('asks the provider to auto-detect for languages it cannot select', async () => {
    const result = await run({ source_language: 'lg', output_language: 'en' });
    expect(result.stt).toBe('auto');
    expect(result.notes).toBe('en');
  });

  it('asks the provider to auto-detect when the meeting language is unknown', async () => {
    const result = await run({ source_language: 'Klingon', output_language: 'xx' });
    expect(result.stt).toBe('auto');
    expect(result.notes).toBeUndefined();
  });

  it('records the language the provider reported, not the requested one', async () => {
    mocks.transcribe.mockImplementation(() =>
      Promise.resolve({ text: 'talk', language: 'lg', segments: [] }),
    );
    await run({ source_language: 'lg', output_language: 'en' });
    const languages = mocks.query.mock.calls
      .filter(([sql]) => String(sql).includes('UPDATE transcripts SET language'))
      .map(([, params]) => (params as string[])[0]);
    expect(languages).toEqual(['lg']);
  });
});

describe('processMeeting question persistence', () => {
  const analysis = {
    summary: 's',
    executiveSummary: 'e',
    topics: ['launch'],
    decisions: [{ decision: 'ship on friday' }],
    actionItems: [{ task: 'write the runbook', priority: 'high' as const }],
    questions: [
      { question: 'Who owns the migration?', context: 'needs a name', owner: 'Priya', timestamp: 120 },
      { question: 'What is the budget?' },
    ],
    risks: ['vendor lead time'],
    followUps: ['reprice in june'],
    sentiment: 'neutral' as const,
    keyPoints: ['friday launch'],
  };

  beforeEach(() => {
    mocks.findById.mockReset();
    mocks.updateStatus.mockReset();
    mocks.transcribe.mockReset();
    mocks.analyzeMeeting.mockReset();
    mocks.query.mockReset();
    mocks.queryOne.mockReset();
    mocks.createSummary.mockReset();
    mocks.createDecision.mockReset();
    mocks.createQuestion.mockReset();
    mocks.createActionItem.mockReset();
    defaults();
  });

  it('writes every extracted question instead of discarding it', async () => {
    mocks.findById.mockResolvedValue({ id: 'm4', user_id: 'u1', status: 'recording', title: 'X', meeting_type: 'business' });
    mocks.analyzeMeeting.mockResolvedValue(analysis);

    await processMeeting('m4').catch(() => {});

    expect(mocks.createQuestion.mock.calls.map(([meetingId, question]) => [meetingId, question])).toEqual([
      ['m4', 'Who owns the migration?'],
      ['m4', 'What is the budget?'],
    ]);
  });

  it('carries the owner, follow-up note and source position into the stored question', async () => {
    mocks.findById.mockResolvedValue({ id: 'm7', user_id: 'u1', status: 'recording', title: 'X', meeting_type: 'business' });
    mocks.analyzeMeeting.mockResolvedValue(analysis);

    await processMeeting('m7').catch(() => {});

    expect(mocks.createQuestion.mock.calls[0][2]).toEqual({
      context: 'needs a name',
      owner: 'Priya',
      sourceTimestamp: 120,
    });
    expect(mocks.createQuestion.mock.calls[1][2]).toEqual({
      context: undefined,
      owner: undefined,
      sourceTimestamp: undefined,
    });
  });

  it('indexes question text so a search over transcripts finds the meeting', async () => {
    mocks.findById.mockResolvedValue({ id: 'm5', user_id: 'u1', status: 'recording', title: 'X', meeting_type: 'business' });
    mocks.analyzeMeeting.mockResolvedValue(analysis);

    await processMeeting('m5').catch(() => {});

    const insert = mocks.query.mock.calls.find(([sql]) => String(sql).includes('INSERT INTO search_index'));
    expect(insert).toBeDefined();
    expect(String((insert![1] as unknown[])[2])).toContain('Who owns the migration?');
  });

  it('persists nothing when the analysis produced no questions', async () => {
    mocks.findById.mockResolvedValue({ id: 'm6', user_id: 'u1', status: 'recording', title: 'X', meeting_type: 'business' });
    mocks.analyzeMeeting.mockResolvedValue({ ...analysis, questions: [] });

    await processMeeting('m6').catch(() => {});

    expect(mocks.createQuestion).not.toHaveBeenCalled();
    expect(mocks.createDecision).toHaveBeenCalledTimes(1);
  });
});

describe('processMeeting activity trail', () => {
  const meeting = { id: 'm8', user_id: 'u1', organization_id: 'o1', status: 'recording', title: 'X', meeting_type: 'business' };
  const finishedAnalysis = {
    summary: 's',
    executiveSummary: 'e',
    topics: [],
    decisions: [{ decision: 'ship' }],
    actionItems: [{ task: 'runbook', priority: 'high' as const }],
    questions: [{ question: 'Who owns it?' }],
    risks: [],
    followUps: [],
    sentiment: 'neutral' as const,
    keyPoints: [],
  };

  beforeEach(() => {
    vi.resetAllMocks();
    defaults();
  });

  const actions = () => mocks.auditRecord.mock.calls.map(([entry]) => (entry as { action: string }).action);

  it('records that processing began, attributed to the meeting owner', async () => {
    mocks.findById.mockResolvedValue(meeting);

    await processMeeting('m8').catch(() => {});

    expect(actions()).toContain('processing.started');
    const started = mocks.auditRecord.mock.calls.find(([e]) => (e as { action: string }).action === 'processing.started');
    expect(started![0]).toMatchObject({
      userId: 'u1',
      organizationId: 'o1',
      resourceType: 'meeting',
      resourceId: 'm8',
    });
  });

  it('records completion with the counts the activity tab renders', async () => {
    mocks.findById.mockResolvedValue(meeting);
    mocks.analyzeMeeting.mockResolvedValue(finishedAnalysis);

    await processMeeting('m8').catch(() => {});

    const completed = mocks.auditRecord.mock.calls.find(([e]) => (e as { action: string }).action === 'processing.completed');
    expect(completed).toBeDefined();
    expect((completed![0] as { metadata: Record<string, unknown> }).metadata).toMatchObject({
      passages: 0,
      decisions: 1,
      questions: 1,
      action_items: 1,
    });
  });

  it('records the failure reason instead of leaving the run invisible', async () => {
    mocks.findById.mockResolvedValue(meeting);
    mocks.analyzeMeeting.mockRejectedValue(new Error('provider 503'));

    await processMeeting('m8').catch(() => {});

    const failed = mocks.auditRecord.mock.calls.find(([e]) => (e as { action: string }).action === 'processing.failed');
    expect((failed![0] as { metadata: Record<string, unknown> }).metadata).toEqual({ reason: 'provider 503' });
  });

  it('still finishes the run when the audit write itself fails', async () => {
    mocks.findById.mockResolvedValue(meeting);
    mocks.analyzeMeeting.mockResolvedValue(finishedAnalysis);
    mocks.auditRecord.mockRejectedValue(new Error('audit table missing'));

    await processMeeting('m8');

    expect(mocks.updateStatus).toHaveBeenLastCalledWith('m8', 'completed');
  });

  it('writes nothing for a meeting that is already completed', async () => {
    mocks.findById.mockResolvedValue({ ...meeting, status: 'completed' });

    await processMeeting('m8');

    expect(mocks.auditRecord).not.toHaveBeenCalled();
  });
});

describe('processMeeting owner notifications', () => {
  const meeting = { id: 'm9', user_id: 'u1', status: 'recording', title: 'Kickoff', meeting_type: 'business' };

  beforeEach(() => {
    vi.resetAllMocks();
    defaults();
  });

  it('tells the owner the notes are ready, addressed to the meeting', async () => {
    mocks.findById.mockResolvedValue(meeting);
    mocks.analyzeMeeting.mockResolvedValue({
      summary: 's',
      executiveSummary: 'e',
      topics: [],
      decisions: [],
      actionItems: [],
      questions: [],
      risks: [],
      followUps: [],
      sentiment: 'neutral' as const,
      keyPoints: [],
    });

    await processMeeting('m9');

    expect(mocks.notifyMeetingComplete).toHaveBeenCalledWith('u1', 'm9', 'Kickoff');
    expect(mocks.notifyMeetingFailed).not.toHaveBeenCalled();
  });

  it('tells the owner processing failed instead of leaving the meeting stuck silently', async () => {
    mocks.findById.mockResolvedValue(meeting);
    mocks.analyzeMeeting.mockRejectedValue(new Error('provider 503'));

    await processMeeting('m9').catch(() => {});

    expect(mocks.notifyMeetingFailed).toHaveBeenCalledWith('u1', 'm9', 'Kickoff');
    expect(mocks.notifyMeetingComplete).not.toHaveBeenCalled();
  });

  it('still reports success when the notification itself cannot be delivered', async () => {
    mocks.findById.mockResolvedValue(meeting);
    mocks.analyzeMeeting.mockResolvedValue({
      summary: 's',
      executiveSummary: 'e',
      topics: [],
      decisions: [],
      actionItems: [],
      questions: [],
      risks: [],
      followUps: [],
      sentiment: 'neutral' as const,
      keyPoints: [],
    });
    mocks.notifyMeetingComplete.mockRejectedValue(new Error('notifications table missing'));

    await processMeeting('m9');

    expect(mocks.updateStatus).toHaveBeenLastCalledWith('m9', 'completed');
  });
});
