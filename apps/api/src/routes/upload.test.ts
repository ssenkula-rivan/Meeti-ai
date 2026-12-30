import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import * as fs from 'fs';
import type { Server } from 'http';
import type { AddressInfo } from 'net';
import { listUploadTempFiles } from '../services/upload-temp';

const scratch = vi.hoisted(() => {
  const dir = `${process.cwd().replace(/\\/g, '/')}/uploads/temp-route-${Date.now()}`;
  process.env.UPLOAD_TEMP_DIR = dir;
  process.env.MAX_UPLOAD_BYTES = '4096';
  return { dir };
});

const state = vi.hoisted(() => ({
  owners: {} as Record<string, string>,
  stored: [] as string[],
  chunks: [] as any[],
  audit: [] as any[],
}));

vi.mock('../workers/process-meeting', () => ({
  queueMeeting: vi.fn(() => Promise.resolve()),
}));

vi.mock('../services/usage', () => ({
  getUsageService: () => ({
    assertCanProcessRecording: vi.fn(() => Promise.resolve()),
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

vi.mock('../services/storage', () => ({
  StorageService: class StorageService {
    async uploadAudioChunk(userId: string, meetingId: string, chunkIndex: number, buffer: Buffer) {
      const key = `users/${userId}/meetings/${meetingId}/chunk-${chunkIndex}.webm`;
      state.stored.push(`${key}:${buffer.length}`);
      return key;
    }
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
    async createRecording(meetingId: string, key: string) {
      return { id: 'rec-1', meeting_id: meetingId, storage_path: key };
    }
    async createAudioChunk(recordingId: string, chunkIndex: number, key: string) {
      state.chunks.push([recordingId, chunkIndex, key]);
    }
  }
  class AuditLogRepository {
    async record(entry: any) {
      state.audit.push(entry);
      return null;
    }
  }
  return { Database, MeetingRepository, AuditLogRepository };
});

let server: Server;
let base = '';

function body(bytes: number): Buffer {
  const boundary = 'meeti-test-boundary';
  const head = Buffer.from(
    `--${boundary}\r\nContent-Disposition: form-data; name="audio"; filename="take.webm"\r\nContent-Type: audio/webm\r\n\r\n`
  );
  const tail = Buffer.from('\r\n');
  return Buffer.concat([head, Buffer.alloc(bytes, 7), tail, Buffer.from(`--${boundary}--\r\n`)]);
}

async function post(pathname: string, user: string, bytes: number) {
  const res = await fetch(`${base}${pathname}`, {
    method: 'POST',
    headers: {
      'x-test-user': user,
      'content-type': 'multipart/form-data; boundary=meeti-test-boundary',
    },
    body: body(bytes),
  });
  let payload: any = null;
  try {
    payload = await res.json();
  } catch {
    payload = null;
  }
  return { status: res.status, payload };
}

function leftovers(): string[] {
  return listUploadTempFiles();
}

beforeAll(async () => {
  fs.mkdirSync(scratch.dir, { recursive: true });
  const express = (await import('express')).default;
  const { uploadRouter } = await import('./upload');
  const { errorHandler } = await import('../middleware/error-handler');

  const app = express();
  app.use('/upload', uploadRouter);
  app.use(errorHandler);

  server = app.listen(0);
  await new Promise((resolve) => server.once('listening', resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

  await post('/upload/meeting/warm-up-not-a-meeting/upload', 'u-1', 16);
});

afterAll(() => {
  server?.close();
  fs.rmSync(scratch.dir, { recursive: true, force: true });
});

describe('upload temp retention', () => {
  it('does not keep audio for a meeting that does not exist', async () => {
    const res = await post('/upload/meeting/missing/upload', 'u-1', 1024);
    expect(res.status).toBe(404);
    expect(leftovers()).toEqual([]);
  });

  it('does not keep audio addressed to another user meeting', async () => {
    state.owners['m-other'] = 'u-2';
    const res = await post('/upload/meeting/m-other/upload', 'u-1', 1024);
    expect(res.status).toBe(403);
    expect(leftovers()).toEqual([]);
  });

  it('does not keep audio once the recording is stored', async () => {
    state.owners['m-mine'] = 'u-1';
    const res = await post('/upload/meeting/m-mine/upload', 'u-1', 1024);
    expect(res.status).toBe(200);
    expect(state.stored.length).toBe(1);
    expect(leftovers()).toEqual([]);
  });

  it('refuses an upload above the configured limit without pretending to be our failure', async () => {
    state.owners['m-big'] = 'u-1';
    const res = await post('/upload/meeting/m-big/upload', 'u-1', 8192);
    expect(res.status).toBe(413);
    expect(String(res.payload?.error)).toContain('4 KB');
    expect(leftovers()).toEqual([]);
  });
});
