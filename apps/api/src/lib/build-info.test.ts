import { describe, it, expect, afterEach } from 'vitest';
import { buildInfo, capabilities } from './build-info';
import { config } from '../config';

const original = { ...process.env };

afterEach(() => {
  process.env.GIT_COMMIT = original.GIT_COMMIT;
  process.env.APP_VERSION = original.APP_VERSION;
});

describe('buildInfo', () => {
  it('defaults to unknown when no build metadata is injected', () => {
    delete process.env.GIT_COMMIT;
    delete process.env.APP_VERSION;
    const info = buildInfo();
    expect(info.commit).toBe('unknown');
    expect(info.version).toBe('unknown');
    expect(typeof info.env).toBe('string');
  });

  it('reports the commit the deploy workflow injected', () => {
    process.env.GIT_COMMIT = 'c3363d8';
    expect(buildInfo().commit).toBe('c3363d8');
  });
});

describe('capabilities', () => {
  it('exposes only booleans so no secret can leak through /health', () => {
    for (const [key, value] of Object.entries(capabilities())) {
      expect(typeof value, key).toBe('boolean');
    }
  });

  it('flags the mock AI fallback that makes analysis produce no real summary', () => {
    const caps = capabilities();
    expect(caps.ai_mock).toBe(!caps.ai);
  });

  it('flags the fallback signing key using the same literal config falls back to', () => {
    expect(capabilities().jwt_default).toBe(config.jwt.secret === 'change-this-secret');
  });
});
