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
  class ActionItemRepository {}
  return { Database, MeetingRepository, TranscriptRepository, ActionItemRepository };
});

vi.mock('../services', () => ({
  TranscriptionService: class {
    transcribe() { return mocks.transcribe.apply(this, arguments as any); }
  },
  AnalysisService: class {
    analyzeMeeting() { return mocks.analyzeMeeting.apply(this, arguments as any); }
  },
  NotificationService: class {},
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
