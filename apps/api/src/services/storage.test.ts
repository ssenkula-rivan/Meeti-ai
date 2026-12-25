import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

const captured = vi.hoisted(() => ({
  clients: [] as Array<Record<string, unknown>>,
  logs: [] as string[],
}));

vi.mock('@aws-sdk/client-s3', () => {
  class S3Client {
    constructor(options: Record<string, unknown>) {
      captured.clients.push(options);
    }
    send() {
      return Promise.resolve({});
    }
  }
  const command = () => class {
    constructor(input: unknown) {
      Object.assign(this, input);
    }
  };
  return {
    S3Client,
    PutObjectCommand: command(),
    GetObjectCommand: command(),
    ListObjectsV2Command: command(),
    DeleteObjectsCommand: command(),
  };
});

vi.mock('@aws-sdk/s3-request-presigner', () => ({
  getSignedUrl: () => Promise.resolve('https://signed.example/object'),
}));

vi.mock('../config', () => ({
  config: {
    storage: {
      provider: 's3',
      bucket: 'meeti-recordings',
      region: 'us-east-1',
      endpoint: '',
      forcePathStyle: false,
    },
  },
}));

import { config } from '../config';
import { resolveS3Options, StorageService, storageDegradation } from './storage';

const storageConfig = config.storage as {
  provider: string;
  bucket: string;
  region: string;
  endpoint: string;
  forcePathStyle: boolean;
};

function setStorage(overrides: Partial<typeof storageConfig>) {
  Object.assign(storageConfig, { endpoint: '', forcePathStyle: false, provider: 's3', region: 'us-east-1' }, overrides);
}

let errorSpy: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  captured.clients.length = 0;
  captured.logs.length = 0;
  errorSpy = vi.spyOn(console, 'error').mockImplementation((...args: unknown[]) => {
    captured.logs.push(args.map(String).join(' '));
  });
});

afterEach(() => {
  errorSpy.mockRestore();
  setStorage({});
});

describe('resolveS3Options', () => {
  it('omits the endpoint entirely for AWS', () => {
    const options = resolveS3Options({ provider: 's3', bucket: 'b', region: 'eu-west-2', endpoint: '' });
    expect(options).toEqual({ region: 'eu-west-2' });
    expect(Object.prototype.hasOwnProperty.call(options, 'endpoint')).toBe(false);
    expect(Object.prototype.hasOwnProperty.call(options, 'forcePathStyle')).toBe(false);
  });

  it('routes a Cloudflare R2 bucket through its own host', () => {
    const options = resolveS3Options({
      provider: 's3',
      bucket: 'recordings',
      region: 'auto',
      endpoint: 'https://abc123.r2.cloudflarestorage.com',
    });
    expect(options.endpoint).toBe('https://abc123.r2.cloudflarestorage.com');
    expect(options.region).toBe('auto');
    expect(options.forcePathStyle).toBe(false);
  });

  it('honours path style for a single-origin server such as MinIO', () => {
    const options = resolveS3Options({
      provider: 's3',
      bucket: 'recordings',
      region: 'us-east-1',
      endpoint: 'http://127.0.0.1:9000',
      forcePathStyle: true,
    });
    expect(options.forcePathStyle).toBe(true);
  });

  it('strips a trailing slash so the key is not double separated', () => {
    const options = resolveS3Options({
      provider: 's3',
      bucket: 'b',
      region: 'r',
      endpoint: 'https://storage.example.com///',
    });
    expect(options.endpoint).toBe('https://storage.example.com');
  });

  it('keeps a usable region when the operator left it blank', () => {
    expect(resolveS3Options({ provider: 's3', bucket: 'b', region: '  ' }).region).toBe('us-east-1');
  });

  it.each([['ftp://storage.example.com'], ['storage.example.com'], ['javascript:alert(1)'], ['file:///etc/passwd']] as const)(
    'refuses the non-http endpoint %j instead of handing it to the SDK',
    (endpoint) => {
      expect(() => resolveS3Options({ provider: 's3', bucket: 'b', region: 'r', endpoint })).toThrow(/absolute http\(s\) URL/);
    }
  );
});

describe('StorageService wiring', () => {
  it('passes the configured endpoint through to the client', () => {
    setStorage({ region: 'auto', endpoint: 'https://abc123.r2.cloudflarestorage.com' });
    new StorageService();
    expect(captured.clients).toHaveLength(1);
    expect(captured.clients[0]).toEqual({
      region: 'auto',
      endpoint: 'https://abc123.r2.cloudflarestorage.com',
      forcePathStyle: false,
    });
    expect(storageDegradation()).toBe('');
  });

  it('still builds a plain AWS client when no endpoint is set', () => {
    setStorage({});
    new StorageService();
    expect(captured.clients[0]).toEqual({ region: 'us-east-1' });
  });

  it('never reaches the SDK for the local provider', () => {
    setStorage({ provider: 'local' });
    new StorageService();
    expect(captured.clients).toHaveLength(0);
  });

  it('degrades to local, logs it structurally and reports it', () => {
    setStorage({ endpoint: 'ftp://nope.example' });
    expect(() => new StorageService()).not.toThrow();
    expect(captured.clients).toHaveLength(0);
    expect(storageDegradation()).toBe('s3_client_init_failed');
    const line = captured.logs.find((entry) => entry.includes('"scope":"storage"'));
    expect(line).toBeTruthy();
    expect(JSON.parse(line as string).label).toBe('client init');
  });

  it('serves uploads locally once degraded rather than failing the request', async () => {
    setStorage({ endpoint: 'not a url' });
    const service = new StorageService();
    const signed = await service.getSignedUploadUrl('u1', 'm1', 'take-1.webm');
    expect(signed.url).toBe(`local://${signed.key}`);
    expect(signed.key).toContain('users/u1/meetings/m1/');
  });

  it('clears the degradation flag when a later client is healthy', () => {
    setStorage({ endpoint: 'ftp://nope.example' });
    new StorageService();
    expect(storageDegradation()).toBe('s3_client_init_failed');
    setStorage({ endpoint: 'https://abc123.r2.cloudflarestorage.com' });
    new StorageService();
    expect(storageDegradation()).toBe('');
  });
});
