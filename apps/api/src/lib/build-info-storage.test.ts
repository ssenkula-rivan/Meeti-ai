import { describe, it, expect, vi, beforeEach } from 'vitest';

const state = vi.hoisted(() => ({ degradation: '' }));

vi.mock('../config', () => ({
  config: {
    nodeEnv: 'test',
    ai: { openaiApiKey: 'sk-test' },
    storage: { provider: 's3' },
    mail: { host: '' },
    redis: { enabled: false },
    encryption: { key: 'k' },
    billing: { secretKey: '', webhookSecret: '' },
    jwt: { secret: 'real-secret' },
  },
}));

vi.mock('../services/sms', () => ({ smsService: { isConfigured: () => false } }));

vi.mock('../services/storage', () => ({
  storageDegradation: () => state.degradation,
}));

import { capabilities } from './build-info';
import { config } from '../config';

beforeEach(() => {
  state.degradation = '';
  (config.storage as { provider: string }).provider = 's3';
});

describe('capabilities.storage_local', () => {
  it('is false for a healthy object-storage backend', () => {
    expect(capabilities().storage_local).toBe(false);
  });

  it('is true when the operator chose local storage', () => {
    (config.storage as { provider: string }).provider = 'local';
    expect(capabilities().storage_local).toBe(true);
  });

  it('is true when the object-storage client silently fell back, so /health cannot claim a bucket it is not using', () => {
    state.degradation = 's3_client_init_failed';
    expect(capabilities().storage_local).toBe(true);
  });
});
