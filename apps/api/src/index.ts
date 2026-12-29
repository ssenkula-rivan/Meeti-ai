import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import { config } from './config';
import { Database } from '@meeti/database';
import { errorHandler } from './middleware/error-handler';
import { rateLimit, configureFromRedis } from './middleware/rate-limit';
import { corsOriginDelegate } from './middleware/cors';
import { authRouter } from './routes/auth';
import { oauthRouter } from './routes/oauth';
import { meetingsRouter } from './routes/meetings';
import { notesRouter } from './routes/notes';
import { actionItemsRouter } from './routes/action-items';
import { assistantRouter } from './routes/assistant';
import { uploadRouter } from './routes/upload';
import { transcriptsRouter } from './routes/transcripts';
import { integrationsRouter } from './routes/integrations';
import { exportsRouter } from './routes/exports';
import organizationsRouter from './routes/organizations';
import subscriptionsRouter from './routes/subscriptions';
import { stripeWebhookHandler } from './routes/stripe-webhook';
import { slackRouter } from './routes/slack';
import { webhooksRouter } from './routes/webhooks';
import { apiKeysRouter } from './routes/api-keys';
import { searchRouter } from './routes/search';
import { foldersRouter } from './routes/folders';
import { tagsRouter } from './routes/tags';
import { publicApiRouter } from './routes/public-api';
import { zoomRouter } from './routes/zoom';
import {
  configureRevocationFromDatabase,
  startRevocationSweep,
} from './services/session-revocation';
import { startUploadTempSweep } from './services/upload-temp';
import { buildInfo, capabilities } from './lib/build-info';

const rateLimitStore = configureFromRedis();

const readinessDb = new Database(config.database);

configureRevocationFromDatabase(readinessDb);
void startRevocationSweep();

const discardedUploads = startUploadTempSweep();
if (discardedUploads > 0) {
  console.log(`discarded ${discardedUploads} unfinished upload temp file(s)`);
}

const app = express();

app.set('trust proxy', 1);

app.use(helmet());
app.use(
  cors({
    origin: corsOriginDelegate(config.security.allowedOrigins),
    credentials: false,
    methods: ['GET', 'POST', 'PATCH', 'PUT', 'DELETE', 'OPTIONS'],
    maxAge: 600,
  })
);
app.post(
  '/billing/stripe/webhook',
  express.raw({ type: 'application/json' }),
  stripeWebhookHandler
);
app.use(express.json({ limit: '10mb' }));

app.use(
  rateLimit({
    name: 'global',
    windowMs: config.security.rateLimit.windowMs,
    max: config.security.rateLimit.max,
  })
);

app.get('/health', (req, res) => {
  res.json({
    status: 'ok',
    timestamp: new Date().toISOString(),
    build: buildInfo(),
    capabilities: capabilities(),
  });
});

app.get('/ready', async (req, res) => {
  const checks: Record<string, string> = {};

  const dbResult = await Promise.race([
    readinessDb.ping().then(() => 'up').catch(() => 'down'),
    new Promise<string>((resolve) => setTimeout(() => resolve('timeout'), config.health.dbTimeoutMs)),
  ]);
  checks.database = dbResult;

  if (config.redis.enabled) {
    checks.redis = rateLimitStore ? 'configured' : 'in-memory';
  }

  const ready = dbResult === 'up';
  res.status(ready ? 200 : 503).json({
    status: ready ? 'ready' : 'not_ready',
    checks,
    timestamp: new Date().toISOString(),
  });
});

app.use(
  '/auth',
  rateLimit({
    name: 'auth',
    windowMs: config.security.rateLimit.authWindowMs,
    max: config.security.rateLimit.authMax,
    message: 'Too many authentication attempts. Please try again later.',
    failOpen: false,
  }),
  authRouter
);
app.use('/oauth', oauthRouter);
app.use('/meetings', meetingsRouter);
app.use('/notes', notesRouter);
app.use('/action-items', actionItemsRouter);
app.use('/assistant', assistantRouter);
app.use(
  '/upload',
  rateLimit({
    name: 'upload',
    windowMs: config.security.rateLimit.uploadWindowMs,
    max: config.security.rateLimit.uploadMax,
    message: 'Too many uploads. Please try again later.',
    failOpen: false,
  }),
  uploadRouter
);
app.use('/transcripts', transcriptsRouter);
app.use('/integrations', integrationsRouter);
app.use(
  '/exports',
  rateLimit({
    name: 'export',
    windowMs: config.security.rateLimit.exportWindowMs,
    max: config.security.rateLimit.exportMax,
    message: 'Too many exports. Please try again later.',
    failOpen: false,
  }),
  exportsRouter
);
app.use('/organizations', organizationsRouter);
app.use('/billing', subscriptionsRouter);
app.use('/slack', slackRouter);
app.use('/webhooks', webhooksRouter);
app.use('/api-keys', apiKeysRouter);
app.use('/search', searchRouter);
app.use('/folders', foldersRouter);
app.use('/tags', tagsRouter);
app.use('/v1', publicApiRouter);
app.use('/zoom', zoomRouter);

app.use(errorHandler);

app.listen(config.port, '0.0.0.0', () => {
  console.log(`API server running on port ${config.port}`);
});
