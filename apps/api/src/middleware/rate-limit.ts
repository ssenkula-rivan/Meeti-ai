import { Request, Response, NextFunction } from 'express';
import jwt from 'jsonwebtoken';
import IORedis from 'ioredis';
import { config } from '../config';
import {
  RateLimitStore,
  MemoryRateLimitStore,
  RedisRateLimitStore,
} from '../lib/rate-limit-store';


export interface RateLimitOptions {
  windowMs: number;
  max: number;
  name?: string;
  message?: string;
  standardHeaders?: boolean;
  failOpen?: boolean;
  store?: RateLimitStore;
}

let configuredStore: RateLimitStore | null = null;

export function configureRateLimitStore(store: RateLimitStore | null): void {
  configuredStore = store;
}

export function configureFromRedis(): RateLimitStore | null {
  if (!config.redis.enabled || !config.redis.tlsUrl) {
    configuredStore = null;
    return null;
  }
  try {
    const client = new IORedis(config.redis.tlsUrl, {
      maxRetriesPerRequest: 2,
      enableOfflineQueue: false,
      lazyConnect: true,
    });
    const store = new RedisRateLimitStore(client);
    configuredStore = store;
    return store;
  } catch (err) {
    console.warn('Redis rate-limit store unavailable, using in-memory:', err);
    configuredStore = null;
    return null;
  }
}

function resolveStore(explicit?: RateLimitStore): RateLimitStore {
  return explicit ?? configuredStore ?? new MemoryRateLimitStore();
}

function clientKey(req: Request): string {
  const authHeader = req.headers.authorization;
  if (authHeader && authHeader.startsWith('Bearer ')) {
    try {
      const decoded = jwt.verify(authHeader.substring(7), config.jwt.secret) as { userId?: string };
      if (decoded.userId) return `user:${decoded.userId}`;
    } catch {
    }
  }
  const ip = req.ip || req.socket?.remoteAddress || 'unknown';
  return `ip:${ip}`;
}

export function rateLimit(options: RateLimitOptions) {
  const {
    windowMs,
    max,
    name = 'default',
    message = 'Too many requests, please try again later.',
    standardHeaders = true,
    failOpen = true,
  } = options;
  const store = resolveStore(options.store);
  const windowSeconds = Math.max(1, Math.ceil(windowMs / 1000));

  return async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    const key = `${name}:${clientKey(req)}`;
    let record: { total: number; resetAt: number };
    try {
      record = await store.increment(key, windowMs);
    } catch (err) {
      console.warn(`Rate-limit store error (${name}):`, err);
      if (failOpen) {
        next();
        return;
      }
      res.setHeader('Retry-After', '1');
      res.status(503).json({ error: 'Rate limiting temporarily unavailable.', status: 503 });
      return;
    }

    const now = Date.now();
    const resetSeconds = Math.max(0, Math.ceil((record.resetAt - now) / 1000));
    const remaining = Math.max(0, max - record.total);

    if (standardHeaders) {
      res.setHeader('RateLimit', `limit=${max}, remaining=${remaining}, reset=${resetSeconds}`);
      res.setHeader('RateLimit-Policy', `${max};w=${windowSeconds}`);
      res.setHeader('X-RateLimit-Limit', String(max));
      res.setHeader('X-RateLimit-Remaining', String(remaining));
      res.setHeader('X-RateLimit-Reset', String(record.resetAt));
    }

    if (record.total > max) {
      res.setHeader('Retry-After', String(Math.max(1, resetSeconds)));
      res.status(429).json({ error: message, status: 429 });
      return;
    }

    next();
  };
}
