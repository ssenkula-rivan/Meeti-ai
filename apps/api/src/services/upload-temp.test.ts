import { describe, it, expect, beforeAll, afterAll, afterEach, vi } from 'vitest';
import * as fs from 'fs';
import * as path from 'path';
import {
  STALE_UPLOAD_MS,
  UPLOAD_TEMP_DIR,
  discardUpload,
  listUploadTempFiles,
  startUploadTempSweep,
  stopUploadTempSweep,
  sweepStaleUploads,
} from './upload-temp';

vi.hoisted(() => {
  process.env.UPLOAD_TEMP_DIR = `${process.cwd().replace(/\\/g, '/')}/uploads/temp-unit-${Date.now()}`;
});

const dir = UPLOAD_TEMP_DIR;

function touch(name: string, ageMs: number): string {
  const full = path.join(dir, name);
  fs.writeFileSync(full, 'audio');
  const stamp = new Date(Date.now() - ageMs);
  fs.utimesSync(full, stamp, stamp);
  return full;
}

beforeAll(() => {
  fs.mkdirSync(dir, { recursive: true });
});

afterEach(() => {
  for (const name of listUploadTempFiles(dir)) {
    fs.rmSync(path.join(dir, name), { recursive: true, force: true });
  }
});

afterAll(() => {
  fs.rmSync(dir, { recursive: true, force: true });
});

describe('discardUpload', () => {
  it('removes the file multer wrote', () => {
    const full = touch('chunk-a', 0);
    expect(discardUpload({ path: full })).toBe(true);
    expect(fs.existsSync(full)).toBe(false);
  });

  it('says nothing when the request never carried a file', () => {
    expect(discardUpload(undefined)).toBe(false);
    expect(discardUpload({})).toBe(false);
  });

  it('treats an already vanished upload as discarded', () => {
    const full = touch('chunk-b', 0);
    fs.rmSync(full);
    expect(discardUpload({ path: full })).toBe(true);
  });
});

describe('sweepStaleUploads', () => {
  it('removes only uploads older than the retention window', () => {
    const stale = touch('old.webm', STALE_UPLOAD_MS + 60_000);
    const fresh = touch('new.webm', 60_000);
    expect(sweepStaleUploads(Date.now(), STALE_UPLOAD_MS, dir)).toBe(1);
    expect(fs.existsSync(stale)).toBe(false);
    expect(fs.existsSync(fresh)).toBe(true);
  });

  it('leaves directories alone', () => {
    fs.mkdirSync(path.join(dir, 'someone-elses-scratch'));
    expect(sweepStaleUploads(Date.now(), 0, dir)).toBe(0);
    expect(fs.existsSync(path.join(dir, 'someone-elses-scratch'))).toBe(true);
  });

  it('reports nothing when the directory does not exist yet', () => {
    expect(sweepStaleUploads(Date.now(), 0, path.join(dir, 'missing'))).toBe(0);
    expect(listUploadTempFiles(path.join(dir, 'missing'))).toEqual([]);
  });

  it('sweeps at start and stops cleanly', () => {
    touch('boot-residue.webm', STALE_UPLOAD_MS + 60_000);
    expect(startUploadTempSweep(1_000)).toBe(1);
    expect(listUploadTempFiles(dir)).toEqual([]);
    stopUploadTempSweep();
  });
});
