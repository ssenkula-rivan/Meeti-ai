
export interface RetryOptions {
  attempts?: number;
  baseDelayMs?: number;
  maxDelayMs?: number;
  jitter?: boolean;
  retryOn?: (err: unknown, attempt: number) => boolean;
  sleep?: (ms: number) => Promise<void>;
  random?: () => number;
}

const defaultSleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

export function backoffDelay(
  attempt: number,
  opts: { baseDelayMs: number; maxDelayMs: number; jitter: boolean; random: () => number },
): number {
  const exp = Math.min(opts.maxDelayMs, opts.baseDelayMs * 2 ** (attempt - 1));
  if (!opts.jitter) return exp;
  const half = exp / 2;
  return Math.round(half + opts.random() * half);
}

export async function retryAsync<T>(fn: () => Promise<T>, options: RetryOptions = {}): Promise<T> {
  const attempts = Math.max(1, options.attempts ?? 3);
  const baseDelayMs = options.baseDelayMs ?? 200;
  const maxDelayMs = options.maxDelayMs ?? 5000;
  const jitter = options.jitter !== false;
  const retryOn = options.retryOn ?? (() => true);
  const sleep = options.sleep ?? defaultSleep;
  const random = options.random ?? Math.random;

  let lastErr: unknown;
  for (let attempt = 1; attempt <= attempts; attempt++) {
    try {
      return await fn();
    } catch (err) {
      lastErr = err;
      const canRetry = attempt < attempts && retryOn(err, attempt);
      if (!canRetry) throw err;
      await sleep(backoffDelay(attempt, { baseDelayMs, maxDelayMs, jitter, random }));
    }
  }
  throw lastErr;
}

export class CircuitOpenError extends Error {
  constructor(public readonly retryAfterMs: number) {
    super('Circuit breaker is open');
    this.name = 'CircuitOpenError';
  }
}

export interface CircuitBreakerOptions {
  failureThreshold?: number;
  resetTimeoutMs?: number;
  halfOpenMax?: number;
  isFailure?: (err: unknown) => boolean;
  now?: () => number;
}

export type CircuitState = 'closed' | 'open' | 'half-open';

export class CircuitBreaker {
  private state: CircuitState = 'closed';
  private consecutiveFailures = 0;
  private openedAt = 0;
  private halfOpenInFlight = 0;

  private readonly failureThreshold: number;
  private readonly resetTimeoutMs: number;
  private readonly halfOpenMax: number;
  private readonly isFailure: (e: unknown) => boolean;
  private readonly now: () => number;

  constructor(opts: CircuitBreakerOptions = {}) {
    this.failureThreshold = Math.max(1, opts.failureThreshold ?? 5);
    this.resetTimeoutMs = opts.resetTimeoutMs ?? 30_000;
    this.halfOpenMax = Math.max(1, opts.halfOpenMax ?? 1);
    this.isFailure = opts.isFailure ?? (() => true);
    this.now = opts.now ?? (() => Date.now());
  }

  get currentState(): CircuitState {
    return this.state;
  }

  async execute<T>(fn: () => Promise<T>): Promise<T> {
    const now = this.now();

    if (this.state === 'open') {
      const elapsed = now - this.openedAt;
      if (elapsed < this.resetTimeoutMs) {
        throw new CircuitOpenError(this.resetTimeoutMs - elapsed);
      }
      this.state = 'half-open';
      this.halfOpenInFlight = 0;
    }

    let tookHalfOpenSlot = false;
    if (this.state === 'half-open') {
      if (this.halfOpenInFlight >= this.halfOpenMax) {
        throw new CircuitOpenError(this.resetTimeoutMs);
      }
      this.halfOpenInFlight += 1;
      tookHalfOpenSlot = true;
    }

    try {
      const result = await fn();
      this.onSuccess();
      return result;
    } catch (err) {
      if (this.isFailure(err)) this.onFailure(now);
      else this.onSuccess();
      throw err;
    } finally {
      if (tookHalfOpenSlot) this.halfOpenInFlight = Math.max(0, this.halfOpenInFlight - 1);
    }
  }

  private onSuccess() {
    this.consecutiveFailures = 0;
    this.state = 'closed';
    this.openedAt = 0;
  }

  private onFailure(now: number) {
    this.consecutiveFailures += 1;
    if (this.state === 'half-open' || this.consecutiveFailures >= this.failureThreshold) {
      this.state = 'open';
      this.openedAt = now;
    }
  }
}

export function isRetryableHttpStatus(status?: number): boolean {
  if (status == null) return true;
  return status === 429 || status >= 500;
}
