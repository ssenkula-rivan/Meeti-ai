import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createServer, type Server } from 'http';
import type { AddressInfo } from 'net';

interface Seen {
  method: string;
  path: string;
  authorization: string | undefined;
}

const seen: Seen[] = [];
let server: Server;
let base = '';

function makeStore(token: string | null) {
  const values = new Map<string, string>();
  if (token) values.set('auth_token', token);
  return {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => void values.set(key, value),
    removeItem: (key: string) => void values.delete(key),
  };
}

function installStorage(token: string | null) {
  const window = { localStorage: makeStore(token), sessionStorage: makeStore(null) };
  (globalThis as any).window = window;
  (globalThis as any).localStorage = window.localStorage;
  (globalThis as any).sessionStorage = window.sessionStorage;
}

async function readBody(data: any): Promise<string> {
  if (typeof data === 'string') return data;
  if (data && typeof data.text === 'function') return await data.text();
  if (Buffer.isBuffer(data)) return data.toString();
  if (data instanceof ArrayBuffer) return Buffer.from(data).toString();
  if (data && typeof data.on === 'function') {
    const chunks: Buffer[] = [];
    for await (const chunk of data) chunks.push(Buffer.from(chunk));
    return Buffer.concat(chunks).toString();
  }
  return String(data);
}

beforeAll(async () => {
  server = createServer((req, res) => {
    seen.push({ method: req.method || '', path: req.url || '', authorization: req.headers.authorization });
    const url = req.url || '';
    const authorized = req.headers.authorization === 'Bearer live-session-token';
    if (!authorized) {
      res.writeHead(401, { 'content-type': 'application/json', connection: 'close' });
      res.end(JSON.stringify({ error: 'Authentication required', status: 401 }));
      return;
    }
    res.writeHead(200, {
      'content-type': url.endsWith('docx')
        ? 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
        : 'application/pdf',
      connection: 'close',
    });
    res.end('%PDF-1.4 export body');
  });
  await new Promise<void>((resolve) => { server.listen(0, '127.0.0.1', () => resolve()); });
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterAll(() => {
  (server as any).closeAllConnections?.();
  server?.close();
  delete (globalThis as any).window;
});

describe('export download transport', () => {
  beforeAll(() => {
    process.env.NEXT_PUBLIC_API_URL = base;
    installStorage('live-session-token');
  });

  it('sends the session token that browser navigation cannot attach', async () => {
    const { exportsApi } = await import('./api');
    const response = await exportsApi.downloadPDF('m-77');

    expect(seen.at(-1)).toEqual({ method: 'GET', path: '/exports/meeting/m-77/pdf', authorization: 'Bearer live-session-token' });
    const body = await readBody(response.data);
    expect(body).toBe('%PDF-1.4 export body');
    expect(response.status).toBe(200);
  }, 30_000);

  it('routes docx through the same authenticated client', async () => {
    const { exportsApi } = await import('./api');
    const response = await exportsApi.downloadDOCX('m-77');

    expect(seen.at(-1)?.path).toBe('/exports/meeting/m-77/docx');
    expect(seen.at(-1)?.authorization).toBe('Bearer live-session-token');
    expect(response.status).toBe(200);
  });

  it('reproduces the unauthenticated refusal the old download links hit', async () => {
    installStorage(null);
    const { exportsApi } = await import('./api');
    const failure = await exportsApi.downloadPDF('m-77').then(() => null, (error) => error);

    expect(seen.at(-1)?.authorization).toBeUndefined();
    expect(failure?.response?.status).toBe(401);
  });
});
