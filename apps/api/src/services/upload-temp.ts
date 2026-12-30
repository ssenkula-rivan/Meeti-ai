import * as fs from 'fs';
import * as path from 'path';

export const UPLOAD_TEMP_DIR = (process.env.UPLOAD_TEMP_DIR || path.join('uploads', 'temp')).replace(/[\\/]+$/, '');
export const STALE_UPLOAD_MS = 60 * 60 * 1000;
const SWEEP_INTERVAL_MS = 5 * 60 * 1000;

export interface DiscardableUpload {
  path?: string;
}

export function discardUpload(file: DiscardableUpload | undefined): boolean {
  const target = file?.path;
  if (!target) return false;
  try {
    fs.rmSync(target, { force: true });
    return true;
  } catch {
    return false;
  }
}

export function listUploadTempFiles(dir: string = UPLOAD_TEMP_DIR): string[] {
  try {
    return fs.readdirSync(dir);
  } catch {
    return [];
  }
}

export function sweepStaleUploads(
  now: number = Date.now(),
  maxAgeMs: number = STALE_UPLOAD_MS,
  dir: string = UPLOAD_TEMP_DIR
): number {
  let removed = 0;
  for (const name of listUploadTempFiles(dir)) {
    const full = path.join(dir, name);
    try {
      const stat = fs.statSync(full);
      if (!stat.isFile()) continue;
      if (now - stat.mtimeMs <= maxAgeMs) continue;
      fs.rmSync(full, { force: true });
      removed += 1;
    } catch {
      continue;
    }
  }
  return removed;
}

let timer: ReturnType<typeof setInterval> | null = null;

export function startUploadTempSweep(intervalMs: number = SWEEP_INTERVAL_MS): number {
  if (timer) clearInterval(timer);
  const removed = sweepStaleUploads();

  timer = setInterval(() => {
    sweepStaleUploads();
  }, intervalMs);

  if (timer && typeof timer === 'object' && 'unref' in timer) timer.unref();
  return removed;
}

export function stopUploadTempSweep(): void {
  if (timer) clearInterval(timer);
  timer = null;
}
