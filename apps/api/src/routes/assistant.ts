import { Router } from 'express';
import { z } from 'zod';
import {
  AssistantRepository,
  Database,
  MeetingRepository,
  Queryable,
} from '@meeti/database';
import { config } from '../config';
import { authenticate, AuthRequest } from '../middleware/auth';
import { rateLimit } from '../middleware/rate-limit';
import { AppError } from '../middleware/error-handler';
import { getUsageService } from '../services/usage';
import {
  OpenAiAssistantService,
  answerQuestion,
  renderContext,
  selectDigests,
  tokenize,
} from '../services/assistant';

const router = Router();
const db: Queryable = new Database(config.database);
const assistantStore = new AssistantRepository(db);
const meetingRepo = new MeetingRepository(db);
const usage = getUsageService(db);
const assistantService = new OpenAiAssistantService();

const HISTORY_TURNS = 12;
const DIGEST_POOL = 16;
const CONTEXT_MEETINGS = 4;

const assistantLimit = rateLimit({
  name: 'assistant',
  windowMs: config.security.rateLimit.assistantWindowMs,
  max: config.security.rateLimit.assistantMax,
  message: 'Too many questions at once. Give the assistant a moment, then ask again.',
  failOpen: false,
});

router.use(assistantLimit, authenticate);

const askSchema = z.object({
  content: z.string().trim().min(1, 'Ask something first.').max(2000, 'Keep the question under 2000 characters.'),
  meetingId: z.string().uuid().optional(),
});

const listSchema = z.object({
  limit: z.coerce.number().int().min(1).max(50).optional(),
});

function shape(message: any) {
  return {
    id: message.id,
    role: message.role,
    content: message.content,
    mode: message.mode ?? null,
    model: message.model ?? null,
    sources: Array.isArray(message.sources) ? message.sources : null,
    created_at: message.created_at,
  };
}

router.get('/messages', async (req: AuthRequest, res, next) => {
  try {
    const query = listSchema.safeParse(req.query);
    if (!query.success) throw new AppError(400, 'Limit must be a number between 1 and 50.');

    const messages = await assistantStore.listRecent(req.userId!, query.data.limit ?? 40);
    res.json({ messages: messages.map(shape) });
  } catch (error) {
    next(error);
  }
});

router.post('/messages', async (req: AuthRequest, res, next) => {
  try {
    const parsed = askSchema.safeParse(req.body || {});
    if (!parsed.success) {
      const first = parsed.error.issues[0];
      throw new AppError(400, first?.message || 'That question could not be sent.');
    }
    const { content, meetingId } = parsed.data;
    const userId = req.userId!;

    await usage.assertAssistantTokens(userId);

    const pool = await assistantStore.listMeetingDigests(userId, DIGEST_POOL);
    let scoped = pool;
    if (meetingId) {
      const meeting = await meetingRepo.findById(meetingId);
      if (!meeting) throw new AppError(404, 'Meeting not found');
      if (meeting.user_id !== userId) throw new AppError(403, 'Access denied');
      scoped = pool.filter((digest) => digest.id === meetingId);
    }

    const picked = meetingId ? scoped : selectDigests(pool, tokenize(content), { maxMeetings: CONTEXT_MEETINGS });
    const thread = await assistantStore.listRecent(userId, HISTORY_TURNS);
    const history = thread.map((turn) => ({ role: turn.role as 'user' | 'assistant', content: turn.content }));

    await assistantStore.append({ userId, role: 'user', content });

    const reply = await answerQuestion(assistantService, {
      question: content,
      context: renderContext(picked),
      history,
    }, picked);

    const stored = await assistantStore.append({
      userId,
      role: 'assistant',
      content: reply.content,
      mode: reply.mode,
      model: reply.model,
      tokens: reply.tokens,
      sources: reply.sources,
    });

    if (reply.mode === 'ai' && reply.tokens > 0) {
      await usage.meterAssistantTurn(userId, reply.tokens, reply.model);
    }

    res.status(201).json({
      mode: reply.mode,
      sources: reply.sources,
      assistant: shape(stored),
    });
  } catch (error) {
    next(error);
  }
});

router.delete('/messages', async (req: AuthRequest, res, next) => {
  try {
    const removed = await assistantStore.clear(req.userId!);
    res.json({ removed });
  } catch (error) {
    next(error);
  }
});

export { router as assistantRouter };
