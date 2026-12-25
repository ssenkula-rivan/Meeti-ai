import { config } from '../config';
import { smsService } from '../services/sms';
import { storageDegradation } from '../services/storage';

const JWT_FALLBACK_SECRET = 'change-this-secret';

export interface BuildInfo {
  version: string;
  commit: string;
  env: string;
}

export interface Capabilities {
  ai: boolean;
  ai_mock: boolean;
  storage_local: boolean;
  slack: boolean;
  google: boolean;
  zoom: boolean;
  mail: boolean;
  sms: boolean;
  redis: boolean;
  encryption: boolean;
  billing: boolean;
  jwt_default: boolean;
}

export function buildInfo(): BuildInfo {
  return {
    version: process.env.APP_VERSION || 'unknown',
    commit: process.env.GIT_COMMIT || 'unknown',
    env: config.nodeEnv,
  };
}

export function capabilities(): Capabilities {
  const aiConfigured = Boolean(config.ai.openaiApiKey);
  return {
    ai: aiConfigured,
    ai_mock: !aiConfigured,
    storage_local: config.storage.provider === 'local' || Boolean(storageDegradation()),
    slack: Boolean(process.env.SLACK_CLIENT_ID && process.env.SLACK_CLIENT_SECRET),
    google: Boolean(process.env.GOOGLE_CLIENT_ID && process.env.GOOGLE_CLIENT_SECRET),
    zoom: Boolean(process.env.ZOOM_CLIENT_ID && process.env.ZOOM_CLIENT_SECRET),
    mail: Boolean(config.mail.host),
    sms: smsService.isConfigured(),
    redis: config.redis.enabled,
    encryption: Boolean(config.encryption.key),
    billing: Boolean(config.billing.secretKey && config.billing.webhookSecret),
    jwt_default: config.jwt.secret === JWT_FALLBACK_SECRET,
  };
}
