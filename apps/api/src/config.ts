import dotenv from 'dotenv';

dotenv.config();

import { PLANS } from './config/plans';

export const config = {
  port: parseInt(process.env.PORT || '3000', 10),
  nodeEnv: process.env.NODE_ENV || 'development',

  database: {
    host: process.env.DB_HOST || 'localhost',
    port: parseInt(process.env.DB_PORT || '5432', 10),
    database: process.env.DB_NAME || 'meeti',
    user: process.env.DB_USER || 'postgres',
    password: process.env.DB_PASSWORD || '',
    max: parseInt(process.env.DB_POOL_MAX || '20', 10),
    idleTimeoutMillis: parseInt(process.env.DB_POOL_IDLE_TIMEOUT_MS || '30000', 10),
    connectionTimeoutMillis: parseInt(process.env.DB_POOL_CONNECTION_TIMEOUT_MS || '10000', 10),
    keepAlive: process.env.DB_POOL_KEEP_ALIVE !== 'false',
    statementTimeoutMs: parseInt(process.env.DB_STATEMENT_TIMEOUT_MS || '30000', 10),
  },
  
  redis: {
    enabled: process.env.REDIS_ENABLED === 'true',
    url: process.env.UPSTASH_REDIS_REST_URL || '',
    token: process.env.UPSTASH_REDIS_REST_TOKEN || '',
    host: process.env.REDIS_HOST || 'localhost',
    port: parseInt(process.env.REDIS_PORT || '6379', 10),
    tlsUrl: process.env.REDIS_URL || process.env.REDIS_TLS_URL || '',
  },
  
  jwt: {
    secret: process.env.JWT_SECRET || 'change-this-secret',
    expiresIn: '7d',
  },

  password: {
    rounds: Math.max(4, Math.min(15, parseInt(process.env.BCRYPT_ROUNDS || '12', 10) || 12)),
  },

  app: {
    url: (process.env.WEB_APP_URL || 'https://meeti.org.uk').replace(/\/+$/, ''),
  },

  sms: {
    accountSid: process.env.TWILIO_ACCOUNT_SID || '',
    authToken: process.env.TWILIO_AUTH_TOKEN || '',
    from: process.env.TWILIO_FROM_NUMBER || '',
  },

  encryption: {
    key: process.env.APP_ENCRYPTION_KEY || '',
  },
  
  storage: {
    provider: process.env.STORAGE_PROVIDER || 's3',
    bucket: process.env.STORAGE_BUCKET || 'meeti-recordings',
    region: process.env.STORAGE_REGION || 'us-east-1',
    endpoint: process.env.STORAGE_ENDPOINT || '',
    forcePathStyle: process.env.STORAGE_FORCE_PATH_STYLE === 'true',
  },
  
  ai: {
    sttProvider: process.env.STT_PROVIDER || 'openai',
    llmProvider: process.env.LLM_PROVIDER || 'openai',
    openaiApiKey: process.env.OPENAI_API_KEY || '',
    transcriptionModel: process.env.OPENAI_TRANSCRIPTION_MODEL || 'whisper-1',
    analysisModel: process.env.OPENAI_ANALYSIS_MODEL || 'gpt-4o',
    analysisFallbackModel: process.env.OPENAI_ANALYSIS_FALLBACK_MODEL || 'gpt-4o-mini',
  },

  limits: {
    maxRecordingSeconds: parseInt(process.env.MAX_RECORDING_SECONDS || '7200', 10),
    maxUploadBytes: parseInt(process.env.MAX_UPLOAD_BYTES || String(200 * 1024 * 1024), 10),
  },

  costs: {
    transcriptionUsdPerMinute: parseFloat(process.env.AI_TRANSCRIPTION_USD_PER_MIN || '0.006'),
    analysisUsdPerCall: parseFloat(process.env.AI_ANALYSIS_USD_PER_CALL || '0.01'),
    assistantUsdPerMTokens: parseFloat(process.env.AI_USD_PER_MTOKENS || '5'),
  },

  billing: {
    secretKey: process.env.STRIPE_SECRET_KEY || '',
    webhookSecret: process.env.STRIPE_WEBHOOK_SECRET || '',
    currency: (process.env.STRIPE_CURRENCY || 'usd').toLowerCase(),
    successUrl: process.env.STRIPE_SUCCESS_URL || 'https://meeti.org.uk/dashboard/billing?checkout=success',
    cancelUrl: process.env.STRIPE_CANCEL_URL || 'https://meeti.org.uk/dashboard/billing?checkout=cancelled',
  },

  mail: {
    host: process.env.SMTP_HOST || '',
    port: parseInt(process.env.SMTP_PORT || '587', 10),
    secure: process.env.SMTP_SECURE === 'true',
    user: process.env.SMTP_USER || '',
    password: process.env.SMTP_PASSWORD || '',
    from: process.env.MAIL_FROM || process.env.SMTP_USER || '',
  },

  security: {
    allowedOrigins: (process.env.ALLOWED_ORIGINS ||
      [
        'https://meeti.org.uk',
        'https://www.meeti.org.uk',
        'https://meeti-web.pages.dev',
        'http://localhost:3000',
        'http://localhost:3001',
      ].join(','))
      .split(',')
      .map((o) => o.trim())
      .filter(Boolean),
    rateLimit: {
      windowMs: parseInt(process.env.RATE_LIMIT_WINDOW_MS || '60000', 10),
      max: parseInt(process.env.RATE_LIMIT_MAX || '300', 10),
      authWindowMs: parseInt(process.env.AUTH_RATE_LIMIT_WINDOW_MS || '900000', 10),
      authMax: parseInt(process.env.AUTH_RATE_LIMIT_MAX || '20', 10),
      googleWindowMs: parseInt(process.env.GOOGLE_RATE_LIMIT_WINDOW_MS || '60000', 10),
      googleMax: parseInt(process.env.GOOGLE_RATE_LIMIT_MAX || '20', 10),
      uploadWindowMs: parseInt(process.env.UPLOAD_RATE_LIMIT_WINDOW_MS || '3600000', 10),
      uploadMax: parseInt(process.env.UPLOAD_RATE_LIMIT_MAX || '30', 10),
      meetingWindowMs: parseInt(process.env.MEETING_RATE_LIMIT_WINDOW_MS || '3600000', 10),
      meetingMax: parseInt(process.env.MEETING_RATE_LIMIT_MAX || '60', 10),
      exportWindowMs: parseInt(process.env.EXPORT_RATE_LIMIT_WINDOW_MS || '3600000', 10),
      exportMax: parseInt(process.env.EXPORT_RATE_LIMIT_MAX || '20', 10),
      assistantWindowMs: parseInt(process.env.ASSISTANT_RATE_LIMIT_WINDOW_MS || '60000', 10),
      assistantMax: parseInt(process.env.ASSISTANT_RATE_LIMIT_MAX || '15', 10),
    },
  },

  health: {
    dbTimeoutMs: parseInt(process.env.HEALTH_DB_TIMEOUT_MS || '2000', 10),
  },

  plans: PLANS,
};

if (config.nodeEnv === 'production' && !process.env.JWT_SECRET) {
  throw new Error('FATAL: JWT_SECRET must be set in production. Refusing to start with the default signing key.');
}

if (config.nodeEnv === 'production' && !process.env.APP_ENCRYPTION_KEY) {
  throw new Error('FATAL: APP_ENCRYPTION_KEY must be set in production so OAuth tokens are not stored in plaintext.');
}

if (config.nodeEnv === 'production' && config.password.rounds < 10) {
  throw new Error(`FATAL: BCRYPT_ROUNDS is ${config.password.rounds} in production. Password hashes must cost at least 10.`);
}
