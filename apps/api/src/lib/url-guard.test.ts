import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import axios from 'axios';
import * as http from 'http';
import type { AddressInfo } from 'net';
import {
  INTERNAL_TARGET_MESSAGE,
  OUTBOUND_REQUEST_OPTIONS,
  buildOutboundAgents,
  createGuardedLookup,
  isPrivateAddress,
  validateOutboundTarget,
  validateOutboundUrl,
} from './url-guard';

type LookupCallback = (
  error: NodeJS.ErrnoException | null,
  address?: string | Array<{ address: string; family: number }>,
  family?: number,
) => void;

describe('validateOutboundUrl (SSRF guard)', () => {
  describe('blocks dangerous and internal targets', () => {
    const blocked = [
      'http://169.254.169.254/latest/meta-data/iam/',
      'http://169.254.1.1',
      'http://127.0.0.1:3000/api',
      'http://localhost/webhook',
      'http://api.localhost/webhook',
      'http://10.0.0.5/internal',
      'http://172.16.0.1/internal',
      'http://172.31.255.255/internal',
      'http://192.168.1.1/admin',
      'http://0.0.0.0/',
      'http://100.64.0.1/',
      'http://198.18.0.1/',
      'http://224.0.0.1/',
      'http://255.255.255.255/',
      'http://metadata.google.internal/',
      'http://db.internal:5432/',
      'http://[::1]/',
      'http://[fd00::1]/',
      'http://[fe80::1]/',
      'http://[::ffff:169.254.169.254]/',
      'file:///etc/passwd',
      'ftp://internal/secret',
      'gopher://127.0.0.1:6379/',
      'not a url',
    ];

    for (const url of blocked) {
      it(`blocks ${url}`, () => {
        expect(validateOutboundUrl(url)).toBeTypeOf('string');
      });
    }
  });

  describe('allows legitimate public endpoints', () => {
    const allowed = [
      'https://example.com/webhook',
      'https://hooks.slack.com/services/T00000/B00000/XXXX',
      'http://93.184.216.34/webhook',
      'https://[2606:4700:4700::1111]/webhook',
      'https://sub.domain.co.uk:8443/a/b?c=d#frag',
    ];

    for (const url of allowed) {
      it(`allows ${url}`, () => {
        expect(validateOutboundUrl(url)).toBeNull();
      });
    }
  });

  it('distinguishes 172.16 (private) from 172.15 (public)', () => {
    expect(validateOutboundUrl('http://172.15.0.1/')).toBeNull();
    expect(validateOutboundUrl('http://172.16.0.1/')).toBeTypeOf('string');
  });

  it('distinguishes 100.64 (CGNAT) from 100.63 (public)', () => {
    expect(validateOutboundUrl('http://100.63.0.1/')).toBeNull();
    expect(validateOutboundUrl('http://100.64.0.1/')).toBeTypeOf('string');
  });
});

describe('isPrivateAddress', () => {
  const internal = ['127.0.0.1', '127.1.2.3', '169.254.169.254', '10.1.2.3', '172.16.5.5',
    '192.168.0.9', '100.64.0.1', '0.0.0.0', '::1', 'fd00::1', 'fe80::1', '::ffff:127.0.0.1', ''];
  for (const address of internal) {
    it(`treats ${address || 'empty'} as internal`, () => {
      expect(isPrivateAddress(address)).toBe(true);
    });
  }

  const external = ['93.184.216.34', '8.8.8.8', '172.15.255.255', '100.63.0.1', '2606:4700:4700::1111'];
  for (const address of external) {
    it(`treats ${address} as public`, () => {
      expect(isPrivateAddress(address)).toBe(false);
    });
  }
});

describe('validateOutboundTarget', () => {
  it('keeps every literal rule from validateOutboundUrl', async () => {
    expect(await validateOutboundTarget('http://169.254.169.254/latest/meta-data/'))
      .toBeTypeOf('string');
    expect(await validateOutboundTarget('gopher://127.0.0.1:6379/')).toBeTypeOf('string');
  });

  it('accepts a public IP literal without resolving it', async () => {
    await expect(validateOutboundTarget('https://93.184.216.34/hook')).resolves.toBeNull();
  });

  it('is async so a resolved address can be judged', () => {
    expect(validateOutboundTarget('https://example.com/hook')).toBeInstanceOf(Promise);
  });
});

describe('createGuardedLookup', () => {
  it('refuses a host that resolves to a loopback address', async () => {
    const guarded = createGuardedLookup((_host, _opts, cb) => cb(null, '127.0.0.1', 4));
    const outcome = await new Promise<{ message?: string; code?: string; address?: unknown }>(
      (resolve) => guarded('rebind.example', {}, (error, address) =>
        resolve(error ? { message: error.message, code: error.code } : { address })));
    expect(outcome.message).toBe(INTERNAL_TARGET_MESSAGE);
    expect(outcome.code).toBe('EADDRNOTAVAIL');
  });

  it('refuses when any record of a multi-answer host is internal', async () => {
    const guarded = createGuardedLookup((_host, _opts, cb) =>
      cb(null, [{ address: '93.184.216.34', family: 4 }, { address: '::1', family: 6 }]));
    const outcome = await new Promise<{ message?: string; address?: unknown }>((resolve) =>
      guarded('rebind.example', {}, (error, address) =>
        resolve(error ? { message: error.message } : { address })));
    expect(outcome.message).toBe(INTERNAL_TARGET_MESSAGE);
  });

  it('passes a public answer through untouched', async () => {
    const guarded = createGuardedLookup((_host, _opts, cb) => cb(null, '93.184.216.34', 4));
    const outcome = await new Promise<{ address?: unknown; family?: number; message?: string }>(
      (resolve) => guarded('public.example', {}, (error, address, family) =>
        resolve(error ? { message: error.message } : { address, family })));
    expect(outcome.message).toBeUndefined();
    expect(outcome.address).toBe('93.184.216.34');
    expect(outcome.family).toBe(4);
  });

  it('keeps a resolver failure visible', async () => {
    const guarded = createGuardedLookup((_host, _opts, cb) =>
      cb(Object.assign(new Error('No such host'), { code: 'ENOTFOUND' })));  
    const outcome = await new Promise<{ code?: string }>((resolve) =>
      guarded('gone.example', {}, (error) => resolve({ code: error?.code })));
    expect(outcome.code).toBe('ENOTFOUND');
  });
});

describe('outbound transport', () => {
  const resolveTo = (...entries: Array<{ address: string; family: number }>) =>
    (_host: string, options: unknown, cb: LookupCallback) => {
      if ((options as { all?: boolean })?.all) return cb(null, entries);
      return cb(null, entries[0].address, entries[0].family);
    };

  let inner: http.Server;
  let outer: http.Server;
  let innerPort = 0;
  let innerUrl = '';
  let outerUrl = '';
  let innerHits = 0;

  beforeAll(async () => {
    inner = http.createServer((_req, res) => {
      innerHits += 1;
      res.writeHead(200, { 'Content-Type': 'text/plain' });
      res.end('inner-secret');
    });
    await new Promise<void>((resolve) => inner.listen(0, '127.0.0.1', resolve));
    innerPort = (inner.address() as AddressInfo).port;
    innerUrl = `http://127.0.0.1:${innerPort}/latest/meta-data/`;

    outer = http.createServer((_req, res) => {
      res.writeHead(302, { Location: innerUrl });
      res.end();
    });
    await new Promise<void>((resolve) => outer.listen(0, '127.0.0.1', resolve));
    outerUrl = `http://127.0.0.1:${(outer.address() as AddressInfo).port}/hook`;
  });

  afterAll(async () => {
    await new Promise<void>((resolve) => outer.close(() => resolve()));
    await new Promise<void>((resolve) => inner.close(() => resolve()));
  });

  it('shows the bypass: axios follows a redirect into an internal address', async () => {
    const before = innerHits;
    const response = await axios.get(outerUrl, { timeout: 5000, maxRedirects: 5 });
    expect(response.data).toBe('inner-secret');
    expect(innerHits).toBe(before + 1);
  });

  it('refuses the redirect hop itself even with an unguarded agent', async () => {
    const before = innerHits;
    await expect(axios.get(outerUrl, {
      timeout: 5000,
      ...OUTBOUND_REQUEST_OPTIONS,
      ...buildOutboundAgents(resolveTo({ address: '127.0.0.1', family: 4 })),
    })).rejects.toBeTruthy();
    expect(innerHits).toBe(before);
  });

  it('makes the same internal address unreachable with production options', async () => {
    const before = innerHits;
    await expect(axios.get(outerUrl, { timeout: 5000, ...OUTBOUND_REQUEST_OPTIONS }))
      .rejects.toBeTruthy();
    expect(innerHits).toBe(before);
  });

  it('shows a rebinding host can reach an internal address when unguarded', async () => {
    const before = innerHits;
    const response = await axios.get(`http://rebind.example:${innerPort}/`, {
      timeout: 5000,
      maxRedirects: 0,
      ...buildOutboundAgents(resolveTo({ address: '127.0.0.1', family: 4 })),
    });
    expect(response.data).toBe('inner-secret');
    expect(innerHits).toBe(before + 1);
  });

  it('blocks that same rebinding host once the lookup is guarded', async () => {
    const before = innerHits;
    const agents = buildOutboundAgents(
      createGuardedLookup(resolveTo({ address: '127.0.0.1', family: 4 })));
    await expect(axios.get(`http://rebind.example:${innerPort}/`, {
      timeout: 5000,
      maxRedirects: 0,
      ...agents,
    })).rejects.toBeTruthy();
    expect(innerHits).toBe(before);
  });

  it('blocks a host whose records mix a public and an internal answer', async () => {
    const before = innerHits;
    const agents = buildOutboundAgents(createGuardedLookup(resolveTo(
      { address: '93.184.216.34', family: 4 },
      { address: '127.0.0.1', family: 4 },
    )));
    await expect(axios.get(`http://rebind.example:${innerPort}/`, {
      timeout: 5000,
      maxRedirects: 0,
      ...agents,
    })).rejects.toBeTruthy();
    expect(innerHits).toBe(before);
  });

  it('carries both controls in the exported options', () => {
    expect(OUTBOUND_REQUEST_OPTIONS.maxRedirects).toBe(0);
    expect(OUTBOUND_REQUEST_OPTIONS.httpAgent).toBeInstanceOf(http.Agent);
  });
});
