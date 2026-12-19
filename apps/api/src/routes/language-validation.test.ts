import { describe, it, expect, vi } from 'vitest';
import { ZodError } from 'zod';

vi.mock('../workers/process-meeting', () => ({
  queueMeeting: vi.fn(),
  processMeeting: vi.fn(),
  meetingQueue: null,
}));

import { createMeetingSchema } from './meetings';
import { updateProfileSchema } from './auth';
import { errorHandler, AppError } from '../middleware/error-handler';
import { AUTO_DETECT } from '../services/languages';

function zodIssues(error: unknown) {
  return error instanceof ZodError ? error.issues : [];
}

function firstMessage(result: { success: boolean; error?: unknown }) {
  return zodIssues(result.error)[0]?.message;
}

function firstPath(result: { success: boolean; error?: unknown }) {
  const issue = zodIssues(result.error)[0];
  return (issue?.path || []).join('.');
}

describe('profile language validation', () => {
  it('stores a normalized code whatever the client sent', () => {
    expect(updateProfileSchema.parse({ preferred_language: 'Swahili', output_language: 'LG' })).toMatchObject({
      preferred_language: 'sw',
      output_language: 'lg',
    });
  });

  it('rejects unknown languages with a readable message instead of storing junk', () => {
    const result = updateProfileSchema.safeParse({ output_language: 'Klingon' });
    expect(result.success).toBe(false);
    expect(firstMessage(result)).toMatch(/supported/i);
    expect(firstPath(result)).toBe('output_language');
  });

  it('rejects auto-detect as a notes or interface language', () => {
    expect(updateProfileSchema.safeParse({ output_language: AUTO_DETECT }).success).toBe(false);
    expect(updateProfileSchema.safeParse({ preferred_language: AUTO_DETECT }).success).toBe(false);
  });

  it('rejects values that would overflow the VARCHAR(10) column', () => {
    expect(updateProfileSchema.safeParse({ output_language: 'x'.repeat(60) }).success).toBe(false);
    expect(updateProfileSchema.safeParse({ output_language: 'e'.repeat(12) }).success).toBe(false);
  });

  it('leaves untouched fields undefined', () => {
    expect(updateProfileSchema.parse({ full_name: 'Ada' })).not.toHaveProperty('output_language');
  });
});

describe('meeting language validation', () => {
  it('normalizes the spoken and notes languages', () => {
    const parsed = createMeetingSchema.parse({
      title: 'Weekly sync',
      sourceLanguage: 'kiswahili',
      outputLanguage: 'English',
    });
    expect(parsed.sourceLanguage).toBe('sw');
    expect(parsed.outputLanguage).toBe('en');
  });

  it('accepts auto-detect only for the spoken language', () => {
    expect(createMeetingSchema.safeParse({ title: 'T', sourceLanguage: AUTO_DETECT }).success).toBe(true);
    expect(createMeetingSchema.safeParse({ title: 'T', outputLanguage: AUTO_DETECT }).success).toBe(false);
  });

  it('rejects an unsupported notes language on update-shaped payloads', () => {
    const result = createMeetingSchema.safeParse({ title: 'T', outputLanguage: 'zz' });
    expect(result.success).toBe(false);
    expect(firstMessage(result)).toMatch(/notes language/i);
  });
});

describe('error handler status mapping', () => {
  function dispatch(error: unknown) {
    const out: { status?: number; body?: any } = {};
    const res: any = {
      status(code: number) {
        out.status = code;
        return res;
      },
      json(body: unknown) {
        out.body = body;
        return res;
      },
    };
    errorHandler(error as Error, {} as any, res, (() => {}) as any);
    return out;
  }

  it('turns a validation failure into 400 with the field name', () => {
    const result = updateProfileSchema.safeParse({ output_language: 'Klingon' });
    const response = dispatch(result.error);
    expect(response.status).toBe(400);
    expect(response.body?.error).toMatch(/supported/i);
    expect(response.body?.field).toBe('output_language');
  });

  it('keeps AppError statuses intact', () => {
    const response = dispatch(new AppError(403, 'Not your meeting'));
    expect(response.status).toBe(403);
    expect(response.body?.error).toBe('Not your meeting');
  });

  it('still hides unexpected failures behind 500', () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const response = dispatch(new Error('driver exploded'));
    expect(response.status).toBe(500);
    expect(response.body?.error).toBe('Internal server error');
    spy.mockRestore();
  });
});
