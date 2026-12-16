
export interface RateLimitRecord {
  total: number;
  resetAt: number;
}

export interface RateLimitStore {
  increment(key: string, windowMs: number): Promise<RateLimitRecord>;
}

export class MemoryRateLimitStore implements RateLimitStore {
  private buckets = new Map<string, RateLimitRecord>();

  constructor() {
    const sweeper = setInterval(() => this.sweep(), 60_000);
    if (typeof (sweeper as { unref?: () => void }).unref === 'function') {
      (sweeper as { unref: () => void }).unref();
    }
  }

  increment(key: string, windowMs: number): Promise<RateLimitRecord> {
    const now = Date.now();
    let bucket = this.buckets.get(key);
    if (!bucket || bucket.resetAt <= now) {
      bucket = { total: 0, resetAt: now + windowMs };
      this.buckets.set(key, bucket);
    }
    bucket.total += 1;
    return Promise.resolve({ ...bucket });
  }

  sweep(now = Date.now()): number {
    let removed = 0;
    for (const [key, bucket] of this.buckets) {
      if (bucket.resetAt <= now) {
        this.buckets.delete(key);
        removed += 1;
      }
    }
    return removed;
  }
}

interface RedisLike {
  eval(script: string, numKeys: number, ...args: (string | number)[]): Promise<any>;
}

const INCR_WINDOW_SCRIPT = `
local total = redis.call('INCR', KEYS[1])
if total == 1 then
  redis.call('PEXPIRE', KEYS[1], ARGV[1])
end
local ttl = redis.call('PTTL', KEYS[1])
return { total, ttl }
`;

export class RedisRateLimitStore implements RateLimitStore {
  constructor(private readonly redis: RedisLike, private readonly prefix = 'rl') {}

  async increment(key: string, windowMs: number): Promise<RateLimitRecord> {
    const res = await this.redis.eval(
      INCR_WINDOW_SCRIPT,
      1,
      `${this.prefix}:${key}`,
      String(windowMs),
    );
    const total = Number(Array.isArray(res) ? res[0] : res);
    const ttl = Number(Array.isArray(res) ? res[1] : windowMs);
    const safeTtl = Number.isFinite(ttl) && ttl > 0 ? ttl : windowMs;
    return {
      total: Number.isFinite(total) ? total : 1,
      resetAt: Date.now() + safeTtl,
    };
  }
}
