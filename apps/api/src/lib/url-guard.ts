import * as net from 'net';
import * as dns from 'dns';
import * as http from 'http';
import * as https from 'https';
import { URL } from 'url';

export const INTERNAL_TARGET_MESSAGE =
  'Webhook hosts must not resolve to an internal address.';

type LookupAddresses = Array<{ address: string; family: number }>;
type LookupCallback = (
  error: NodeJS.ErrnoException | null,
  address?: string | LookupAddresses,
  family?: number,
) => void;
type BaseLookup = (hostname: string, options: unknown, callback: LookupCallback) => void;

export function isPrivateAddress(address: string): boolean {
  const host = address.replace(/^\[|\]$/g, '');
  const version = net.isIP(host);
  if (version === 4) return isPrivateIPv4(host);
  if (version === 6) return isPrivateIPv6(host);
  return true;
}

function privateTarget(entries: string[]): string | null {
  return entries.find(isPrivateAddress) ?? null;
}

function ipv4ToInt(ip: string): number {
  const parts = ip.split('.').map(Number);
  return ((parts[0] << 24) | (parts[1] << 16) | (parts[2] << 8) | parts[3]) >>> 0;
}

function isPrivateIPv4(ip: string): boolean {
  const n = ipv4ToInt(ip);
  if ((n >>> 24) === 0) return true;
  if ((n >>> 24) === 10) return true;
  if ((n >>> 22) === (ipv4ToInt('100.64.0.0') >>> 22)) return true;
  if ((n >>> 24) === 127) return true;
  if ((n >>> 16) === (ipv4ToInt('169.254.0.0') >>> 16)) return true;
  if ((n >>> 20) === (ipv4ToInt('172.16.0.0') >>> 20)) return true;
  if ((n >>> 16) === (ipv4ToInt('192.0.0.0') >>> 16)) return true;
  if ((n >>> 16) === (ipv4ToInt('192.168.0.0') >>> 16)) return true;
  if ((n >>> 23) === (ipv4ToInt('198.18.0.0') >>> 23)) return true;
  if ((n >>> 28) === 0xe) return true;
  if ((n >>> 28) >= 0xf) return true;
  return false;
}

function expandIPv6(ip: string): number[] | null {
  const lower = ip.toLowerCase().replace(/^\[|\]$/g, '');
  if (!lower.includes(':')) return null;
  const halves = lower.split('::');
  if (halves.length > 2) return null;
  const toGroups = (s: string): number[] =>
    s ? s.split(':').map((g) => parseInt(g, 16)) : [];
  if (halves.length === 1) {
    const g = toGroups(halves[0]);
    if (g.length !== 8 || g.some((x) => Number.isNaN(x))) return null;
    return g;
  }
  const head = toGroups(halves[0]);
  const tail = toGroups(halves[1]);
  const fill = 8 - head.length - tail.length;
  if (fill < 0) return null;
  return [...head, ...Array(fill).fill(0), ...tail];
}

function isPrivateIPv6(ip: string): boolean {
  const g = expandIPv6(ip);
  if (!g) return false;
  const zeros = (arr: number[]) => arr.every((x) => x === 0);
  if (zeros(g.slice(0, 7)) && (g[7] === 0 || g[7] === 1)) return true;
  if ((g[0] & 0xfe00) === 0xfc00) return true;
  if ((g[0] & 0xffc0) === 0xfe80) return true;
  if (zeros(g.slice(0, 5)) && (g[5] === 0x0000 || g[5] === 0xffff)) {
    const v4 = `${g[6] >> 8}.${g[6] & 0xff}.${g[7] >> 8}.${g[7] & 0xff}`;
    if (isPrivateIPv4(v4)) return true;
  }
  return false;
}

export function validateOutboundUrl(raw: string): string | null {
  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    return 'Invalid URL format.';
  }

  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    return 'Only http and https URLs are allowed.';
  }

  const hostname = parsed.hostname;
  if (!hostname) return 'Missing hostname.';

  if (
    hostname === 'localhost' ||
    hostname.endsWith('.localhost') ||
    hostname === 'metadata.google.internal' ||
    hostname.endsWith('.internal')
  ) {
    return 'Internal hostnames are not allowed.';
  }

  const hostNoBrackets = hostname.replace(/^\[|\]$/g, '');
  const ipVersion = net.isIP(hostNoBrackets);
  if (ipVersion === 4 && isPrivateIPv4(hostNoBrackets)) {
    return 'Private, loopback, link-local, or reserved IPv4 addresses are blocked.';
  }
  if (ipVersion === 6 && isPrivateIPv6(hostNoBrackets)) {
    return 'Private, loopback, link-local, or reserved IPv6 addresses are blocked.';
  }

  return null;
}

export function createGuardedLookup(base: BaseLookup = dns.lookup as unknown as BaseLookup) {
  return function guardedLookup(hostname: string, options: unknown, callback?: LookupCallback) {
    const done = typeof options === 'function' ? (options as LookupCallback) : callback;
    const settings = typeof options === 'function' ? {} : options;
    if (typeof done !== 'function') {
      throw new TypeError('A lookup callback is required.');
    }
    return base(hostname, settings, (error, address, family) => {
      if (error) return done(error);
      const entries = Array.isArray(address) ? address : [String(address)];
      const blocked = privateTarget(entries.map((entry) =>
        typeof entry === 'string' ? entry : entry.address));
      if (blocked) {
        return done(
          Object.assign(new Error(INTERNAL_TARGET_MESSAGE), { code: 'EADDRNOTAVAIL' }),
        );
      }
      if (Array.isArray(address)) return done(null, address);
      return done(null, address, family);
    });
  };
}

export function buildOutboundAgents(lookup: unknown = createGuardedLookup()) {
  return {
    httpAgent: new http.Agent({ lookup } as http.AgentOptions),
    httpsAgent: new https.Agent({ lookup } as https.AgentOptions),
  };
}

export const OUTBOUND_REQUEST_OPTIONS = {
  maxRedirects: 0,
  ...buildOutboundAgents(),
};

export async function validateOutboundTarget(raw: string): Promise<string | null> {
  const literal = validateOutboundUrl(raw);
  if (literal) return literal;

  const hostname = new URL(raw).hostname.replace(/^\[|\]$/g, '');
  if (net.isIP(hostname)) return null;

  let entries: LookupAddresses;
  try {
    entries = await dns.promises.lookup(hostname, { all: true, verbatim: true });
  } catch (error) {
    const code = (error as NodeJS.ErrnoException)?.code;
    if (code === 'ENOTFOUND' || code === 'EAI_AGAIN' || code === 'ERR_INVALID_ARG_VALUE') {
      return 'The webhook host does not resolve.';
    }
    throw error;
  }

  const blocked = privateTarget(entries.map((entry) => entry.address));
  return blocked ? INTERNAL_TARGET_MESSAGE : null;
}
