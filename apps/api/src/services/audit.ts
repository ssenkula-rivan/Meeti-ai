import { Request } from 'express';
import { isIP } from 'node:net';
import { IAuditLogStore, AuditEntryInput } from '@meeti/database';

export const MEETING_RESOURCE = 'meeting';
const MAX_USER_AGENT = 512;

export interface AuditContext {
  userId?: string;
  organizationId?: string;
  ipAddress?: string;
  userAgent?: string;
}

export function safeIpAddress(value: unknown): string | undefined {
  return typeof value === 'string' && isIP(value) !== 0 ? value : undefined;
}

export function contextFromRequest(req: Request & { userId?: string }, organizationId?: string): AuditContext {
  return {
    userId: req.userId,
    organizationId,
    ipAddress: safeIpAddress(req.ip),
    userAgent: typeof req.headers['user-agent'] === 'string' ? req.headers['user-agent'].slice(0, MAX_USER_AGENT) : undefined,
  };
}

export interface MeetingAuditRecorder {
  record(action: string, metadata?: Record<string, unknown>): Promise<void>;
}

export function createMeetingAuditRecorder(
  store: IAuditLogStore,
  meetingId: string,
  context: AuditContext,
): MeetingAuditRecorder {
  return {
    async record(action, metadata) {
      const entry: AuditEntryInput = {
        ...context,
        action,
        resourceType: MEETING_RESOURCE,
        resourceId: meetingId,
        metadata,
      };
      try {
        await store.record(entry);
      } catch (error) {
        console.error(`[audit] failed to record ${action} for meeting ${meetingId}:`, (error as Error)?.message || error);
      }
    },
  };
}
