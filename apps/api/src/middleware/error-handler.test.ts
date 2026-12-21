import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import express from 'express';
import { Server } from 'http';
import { AddressInfo } from 'net';
import { z } from 'zod';
import { errorHandler, AppError } from './error-handler';

let server: Server;
let base: string;

beforeAll(async () => {
  const app = express();
  app.use(express.json({ limit: '1kb' }));

  app.post('/echo', (req, res) => {
    res.json({ got: req.body });
  });

  app.post('/boom', (req, res, next) => {
    next(new AppError(Number(req.query.status) || 418, String(req.query.message || 'teapot')));
  });

  app.post('/crash', (req, res, next) => {
    next(new Error('database exploded'));
  });

  app.post('/validate', (req, res, next) => {
    try {
      z.object({ email: z.string().email() }).parse(req.body);
      res.json({ ok: true });
    } catch (error) {
      next(error);
    }
  });

  app.use(errorHandler);

  server = app.listen(0);
  await new Promise((resolve) => server.once('listening', resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterAll(() => {
  server?.close();
});

function post(path: string, body: unknown, headers: Record<string, string> = {}) {
  return fetch(base + path, {
    method: 'POST',
    body: body as never,
    headers: { 'content-type': 'application/json', ...headers },
  });
}

async function jsonOf(res: Response) {
  return (await res.json()) as { error?: string; status?: number; field?: string };
}

describe('errorHandler status mapping', () => {
  it('accepts a well-formed JSON body', async () => {
    const res = await post('/echo', JSON.stringify({ hello: 'world' }));
    expect(res.status).toBe(200);
    expect(await jsonOf(res)).toEqual({ got: { hello: 'world' } });
  });

  it('returns 400 for a malformed JSON body instead of 500', async () => {
    const res = await post('/echo', '{"email": "a@b.co",}');
    const payload = await jsonOf(res);
    expect(res.status).toBe(400);
    expect(payload.status).toBe(400);
    expect(payload.error).toMatch(/json/i);
    expect(payload.error).not.toBe('Internal server error');
  });

  it('returns 400 when the body is truncated mid-value', async () => {
    const res = await post('/echo', '{"a":');
    expect(res.status).toBe(400);
    expect((await jsonOf(res)).error).not.toBe('Internal server error');
  });

  it('returns 413 when the body exceeds the configured limit', async () => {
    const res = await post('/echo', JSON.stringify({ blob: 'x'.repeat(4096) }));
    const payload = await jsonOf(res);
    expect(res.status).toBe(413);
    expect(payload.status).toBe(413);
    expect(payload.error).toMatch(/1 KB/);
    expect(payload.error).not.toBe('Internal server error');
  });

  it('returns 415 for an unsupported content encoding', async () => {
    const res = await post('/echo', JSON.stringify({ a: 1 }), { 'content-encoding': 'br2' });
    expect(res.status).toBe(415);
    expect((await jsonOf(res)).error).not.toBe('Internal server error');
  });

  it('keeps AppError statuses intact (negative control)', async () => {
    const teapot = await post('/boom?status=418&message=teapot', '{}');
    expect(teapot.status).toBe(418);
    expect(await jsonOf(teapot)).toEqual({ error: 'teapot', status: 418 });

    const conflict = await post('/boom?status=409&message=in%20use', '{}');
    expect(conflict.status).toBe(409);
  });

  it('keeps an unexpected failure at 500 and does not leak it (negative control)', async () => {
    const res = await post('/crash', '{}');
    const payload = await jsonOf(res);
    expect(res.status).toBe(500);
    expect(payload).toEqual({ error: 'Internal server error', status: 500 });
  });

  it('keeps Zod validation errors at 400 with the field name (negative control)', async () => {
    const res = await post('/validate', JSON.stringify({ email: 'nope' }));
    const payload = await jsonOf(res);
    expect(res.status).toBe(400);
    expect(payload.field).toBe('email');
  });
});
