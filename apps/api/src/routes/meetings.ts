import { Router } from 'express';
import { z } from 'zod';
import {
  Database,
  Queryable,
  MeetingRepository,
  ActionItemRepository,
  AuditLogRepository,
  IAuditLogStore,
  IMeetingQuestionStore,
  IMeetingReader,
  IMeetingWriter,
  IMeetingLifecycle,
  IMeetingSearch,
} from '@meeti/database';
import { config } from '../config';
import { authenticate, AuthRequest } from '../middleware/auth';
import { AppError } from '../middleware/error-handler';
import { rateLimit } from '../middleware/rate-limit';
import { queueMeeting } from '../workers/process-meeting';
import { emailService } from '../services/email';
import { StorageService } from '../services/storage';
import { getUsageService } from '../services/usage';
import { contextFromRequest, createMeetingAuditRecorder, MEETING_RESOURCE } from '../services/audit';
import {
  AUTO_DETECT,
  isNotesLanguage,
  isSupportedLanguage,
  normalizeLanguageCode,
} from '../services/languages';

const router = Router();
const db: Queryable = new Database(config.database);
const storage = new StorageService();
const usage = getUsageService(db);
const meetingRepo: IMeetingReader & IMeetingWriter & IMeetingLifecycle & IMeetingSearch =
  new MeetingRepository(db);
const questionRepo: IMeetingQuestionStore = new ActionItemRepository(db);
const auditStore: IAuditLogStore = new AuditLogRepository(db);

function auditMeeting(
  req: AuthRequest,
  meetingId: string,
  action: string,
  metadata?: Record<string, unknown>,
): Promise<void> {
  return createMeetingAuditRecorder(auditStore, meetingId, contextFromRequest(req)).record(action, metadata);
}

router.use(authenticate);

const LINK_BASED_PLATFORMS = ['google-meet', 'zoom', 'microsoft-teams', 'webex'] as const;

const sourceLanguageField = z
  .string()
  .trim()
  .min(2)
  .max(40)
  .refine(isSupportedLanguage, 'Choose a supported meeting language')
  .transform((value) => normalizeLanguageCode(value)!);

const outputLanguageField = z
  .string()
  .trim()
  .min(2)
  .max(40)
  .refine(isNotesLanguage, 'Choose a supported notes language')
  .transform((value) => normalizeLanguageCode(value)!);

export const createMeetingSchema = z.object({
  title: z.string().min(1, 'Title is required'),
  meetingType: z.string().optional(),
  sourceLanguage: sourceLanguageField.optional(),
  outputLanguage: outputLanguageField.optional(),
  platform: z.enum(['in-person', 'phone', 'whatsapp', 'telegram', 'other', ...LINK_BASED_PLATFORMS]).optional(),
  meetingLink: z.string().trim().url('Enter a valid meeting link').optional().or(z.literal('')),
}).refine(
  (data) => !data.platform || LINK_BASED_PLATFORMS.includes(data.platform as any) || !data.meetingLink,
  { message: 'A meeting link is not required for this platform', path: ['meetingLink'] },
).refine(
  (data) => !data.platform || !LINK_BASED_PLATFORMS.includes(data.platform as any) || !!data.meetingLink?.trim(),
  { message: 'This platform requires a meeting link to join', path: ['meetingLink'] },
);

const updateMeetingSchema = z.object({
  title: z.string().optional(),
  meetingType: z.string().optional(),
  outputLanguage: outputLanguageField.optional(),
  platform: z.enum(['in-person', 'phone', 'whatsapp', 'telegram', 'other', ...LINK_BASED_PLATFORMS]).optional(),
  meetingLink: z.string().trim().url('Enter a valid meeting link').optional().or(z.literal('')),
});

router.post(
  '/',
  rateLimit({
    name: 'meeting.create',
    windowMs: config.security.rateLimit.meetingWindowMs,
    max: config.security.rateLimit.meetingMax,
    message: 'You are creating meetings too quickly. Please try again later.',
    failOpen: false,
  }),
  async (req: AuthRequest, res, next) => {
  try {
    const data = createMeetingSchema.parse(req.body);
    let notesLanguage = data.outputLanguage;
    if (!notesLanguage || notesLanguage === AUTO_DETECT) {
      const profile = await db.queryOne<{ output_language?: string }>(
        'SELECT output_language FROM profiles WHERE user_id = $1',
        [req.userId],
      );
      const fallback = normalizeLanguageCode(profile?.output_language);
      notesLanguage = fallback && fallback !== AUTO_DETECT ? fallback : undefined;
    }
    const meeting = await meetingRepo.create(req.userId!, {
      title: data.title,
      meeting_type: data.meetingType,
      source_language: data.sourceLanguage && data.sourceLanguage !== AUTO_DETECT ? data.sourceLanguage : undefined,
      output_language: notesLanguage,
      metadata: data.platform
        ? { platform: data.platform, meeting_link: data.meetingLink?.trim() || null }
        : undefined,
    });

    res.status(201).json(meeting);
  } catch (error) {
    next(error);
  }
});

const CONSENT_VERSION = 'v1';
router.post('/:id/consent', async (req: AuthRequest, res, next) => {
  try {
    const meeting = await meetingRepo.findById(req.params.id);
    if (!meeting) throw new AppError(404, 'Meeting not found');
    if (meeting.user_id !== req.userId) throw new AppError(403, 'Access denied');

    await db.query(
      `UPDATE meetings
       SET consent_confirmed = true, consent_confirmed_at = NOW(), consent_version = $1
       WHERE id = $2 AND user_id = $3`,
      [CONSENT_VERSION, req.params.id, req.userId],
    );
    res.json({ ok: true, consentVersion: CONSENT_VERSION });
  } catch (error) {
    next(error);
  }
});

router.get('/', async (req: AuthRequest, res, next) => {
  try {
    const meetings = await meetingRepo.findByUserId(req.userId!);
    res.json(meetings);
  } catch (error) {
    next(error);
  }
});

router.get('/search', async (req: AuthRequest, res, next) => {
  try {
    const query = typeof req.query.q === 'string' ? req.query.q.trim() : '';
    if (!query) {
      const allMeetings = await meetingRepo.findByUserId(req.userId!);
      return res.json(allMeetings);
    }
    const results = await meetingRepo.search(req.userId!, query);
    res.json(results);
  } catch (error) {
    next(error);
  }
});

router.get('/:id', async (req: AuthRequest, res, next) => {
  try {
    const meeting = await meetingRepo.findById(req.params.id);
    if (!meeting) {
      throw new AppError(404, 'Meeting not found');
    }
    if (meeting.user_id !== req.userId) {
      throw new AppError(403, 'Access denied');
    }
    res.json(meeting);
  } catch (error) {
    next(error);
  }
});

router.patch('/:id', async (req: AuthRequest, res, next) => {
  try {
    const meeting = await meetingRepo.findById(req.params.id);
    if (!meeting) {
      throw new AppError(404, 'Meeting not found');
    }
    if (meeting.user_id !== req.userId) {
      throw new AppError(403, 'Access denied');
    }

    const data = updateMeetingSchema.parse(req.body);
    const metadata = data.platform
      ? {
          ...(meeting.metadata || {}),
          platform: data.platform,
          meeting_link: data.meetingLink?.trim() || null,
        }
      : undefined;
    const updated = await meetingRepo.update(req.params.id, {
      title: data.title,
      meeting_type: data.meetingType,
      output_language: data.outputLanguage,
      metadata,
    });

    const changed = [
      data.title !== undefined && 'title',
      data.meetingType !== undefined && 'type',
      data.outputLanguage !== undefined && 'language',
      data.platform !== undefined && 'platform',
    ].filter(Boolean) as string[];
    await auditMeeting(req, req.params.id, 'meeting.updated', { fields: changed });

    res.json(updated);
  } catch (error) {
    next(error);
  }
});

router.post('/:id/start', async (req: AuthRequest, res, next) => {
  try {
    const meeting = await meetingRepo.findById(req.params.id);
    if (!meeting) {
      throw new AppError(404, 'Meeting not found');
    }
    if (meeting.user_id !== req.userId) {
      throw new AppError(403, 'Access denied');
    }

    await meetingRepo.startRecording(req.params.id);
    await auditMeeting(req, req.params.id, 'recording.started', { title: meeting.title });
    res.json({ status: 'recording' });
  } catch (error) {
    next(error);
  }
});

router.post('/:id/stop', async (req: AuthRequest, res, next) => {
  try {
    const meeting = await meetingRepo.findById(req.params.id);
    if (!meeting) {
      throw new AppError(404, 'Meeting not found');
    }
    if (meeting.user_id !== req.userId) {
      throw new AppError(403, 'Access denied');
    }

    const estimatedSeconds = meeting.started_at
      ? Math.floor((Date.now() - new Date(meeting.started_at).getTime()) / 1000)
      : 0;
    await usage.assertCanProcessRecording(req.userId!, estimatedSeconds);

    await meetingRepo.stopRecording(req.params.id);
    await auditMeeting(req, req.params.id, 'recording.stopped', { duration_seconds: estimatedSeconds });
    await queueMeeting(req.params.id);

    res.json({ status: 'processing' });
  } catch (error) {
    next(error);
  }
});

router.post('/:id/process', async (req: AuthRequest, res, next) => {
  try {
    const meeting = await meetingRepo.findById(req.params.id);
    if (!meeting) {
      throw new AppError(404, 'Meeting not found');
    }
    if (meeting.user_id !== req.userId) {
      throw new AppError(403, 'Access denied');
    }

    await usage.assertCanProcessRecording(req.userId!, meeting.duration_seconds || 0);

    await queueMeeting(req.params.id);
    await auditMeeting(req, req.params.id, 'processing.queued', { trigger: 'manual' });
    res.json({ status: 'processing' });
  } catch (error) {
    next(error);
  }
});

router.get('/:id/summary', async (req: AuthRequest, res, next) => {
  try {
    const meeting = await meetingRepo.findById(req.params.id);
    if (!meeting) {
      throw new AppError(404, 'Meeting not found');
    }
    if (meeting.user_id !== req.userId) {
      throw new AppError(403, 'Access denied');
    }

    const summary = await db.queryOne(
      'SELECT * FROM meeting_summaries WHERE meeting_id = $1 ORDER BY created_at DESC LIMIT 1',
      [req.params.id]
    );

    res.json(summary || {});
  } catch (error) {
    next(error);
  }
});

router.get('/:id/decisions', async (req: AuthRequest, res, next) => {
  try {
    const meeting = await meetingRepo.findById(req.params.id);
    if (!meeting) {
      throw new AppError(404, 'Meeting not found');
    }
    if (meeting.user_id !== req.userId) {
      throw new AppError(403, 'Access denied');
    }

    const decisions = await db.query(
      'SELECT * FROM meeting_decisions WHERE meeting_id = $1 ORDER BY created_at ASC',
      [req.params.id]
    );

    res.json(decisions);
  } catch (error) {
    next(error);
  }
});

router.get('/:id/questions', async (req: AuthRequest, res, next) => {
  try {
    const meeting = await meetingRepo.findById(req.params.id);
    if (!meeting) {
      throw new AppError(404, 'Meeting not found');
    }
    if (meeting.user_id !== req.userId) {
      throw new AppError(403, 'Access denied');
    }

    res.json(await questionRepo.getQuestionsByMeeting(req.params.id));
  } catch (error) {
    next(error);
  }
});

router.get('/:id/activity', async (req: AuthRequest, res, next) => {
  try {
    const meeting = await meetingRepo.findById(req.params.id);
    if (!meeting) {
      throw new AppError(404, 'Meeting not found');
    }
    if (meeting.user_id !== req.userId) {
      throw new AppError(403, 'Access denied');
    }

    const entries = await auditStore.listByResource(MEETING_RESOURCE, req.params.id);
    res.json(entries);
  } catch (error) {
    next(error);
  }
});

router.post('/:id/questions', async (req: AuthRequest, res, next) => {
  try {
    const meeting = await meetingRepo.findById(req.params.id);
    if (!meeting) {
      throw new AppError(404, 'Meeting not found');
    }
    if (meeting.user_id !== req.userId) {
      throw new AppError(403, 'Access denied');
    }

    const parsed = z
      .object({
        question: z.string().trim().min(1).max(500),
        context: z.string().trim().max(2000).optional(),
        owner: z.string().trim().max(120).optional(),
        sourceTimestamp: z.number().finite().min(0).max(86400).optional(),
      })
      .parse(req.body);

    const created = await questionRepo.createQuestion(req.params.id, parsed.question, {
      context: parsed.context,
      owner: parsed.owner,
      sourceTimestamp: parsed.sourceTimestamp,
    });

    res.status(201).json(created);
  } catch (error) {
    next(error);
  }
});

router.patch('/questions/:questionId/answer', async (req: AuthRequest, res, next) => {
  try {
    const parsed = z.object({ answer: z.string().trim().min(1).max(4000) }).parse(req.body);

    const updated = await questionRepo.answerQuestion(req.params.questionId, parsed.answer, req.userId!);
    if (!updated) {
      throw new AppError(404, 'Question not found');
    }

    res.json(updated);
  } catch (error) {
    next(error);
  }
});

router.get('/:id/risks', async (req: AuthRequest, res, next) => {
  try {
    const meeting = await meetingRepo.findById(req.params.id);
    if (!meeting) {
      throw new AppError(404, 'Meeting not found');
    }
    if (meeting.user_id !== req.userId) {
      throw new AppError(403, 'Access denied');
    }

    const risks = await db.query(
      'SELECT * FROM meeting_risks WHERE meeting_id = $1 ORDER BY created_at ASC',
      [req.params.id]
    );

    res.json(risks);
  } catch (error) {
    next(error);
  }
});

router.get('/:id/followups', async (req: AuthRequest, res, next) => {
  try {
    const meeting = await meetingRepo.findById(req.params.id);
    if (!meeting) {
      throw new AppError(404, 'Meeting not found');
    }
    if (meeting.user_id !== req.userId) {
      throw new AppError(403, 'Access denied');
    }

    const followUps = await db.query(
      'SELECT * FROM meeting_followups WHERE meeting_id = $1 ORDER BY created_at ASC',
      [req.params.id]
    );

    res.json(followUps);
  } catch (error) {
    next(error);
  }
});

router.delete('/:id', async (req: AuthRequest, res, next) => {
  try {
    const meeting = await meetingRepo.findById(req.params.id);
    if (!meeting) {
      throw new AppError(404, 'Meeting not found');
    }
    if (meeting.user_id !== req.userId) {
      throw new AppError(403, 'Access denied');
    }

    try {
      await storage.deleteByPrefix(`users/${meeting.user_id}/meetings/${req.params.id}/`);
    } catch (err) {
      console.error('Failed to purge recordings for meeting', req.params.id, err);
    }

    await auditMeeting(req, req.params.id, 'meeting.deleted', { title: meeting.title });
    await meetingRepo.delete(req.params.id);
    res.json({ success: true });
  } catch (error) {
    next(error);
  }
});

router.get('/:id/action-items', async (req: AuthRequest, res, next) => {
  try {
    const meeting = await meetingRepo.findById(req.params.id);
    if (!meeting) {
      throw new AppError(404, 'Meeting not found');
    }
    if (meeting.user_id !== req.userId) {
      throw new AppError(403, 'Access denied');
    }

    const actionItems = await db.query(
      'SELECT * FROM action_items WHERE meeting_id = $1 ORDER BY created_at ASC',
      [req.params.id]
    );

    res.json(actionItems);
  } catch (error) {
    next(error);
  }
});

router.post('/:id/translate', async (req: AuthRequest, res, next) => {
  try {
    const meeting = await meetingRepo.findById(req.params.id);
    if (!meeting) {
      throw new AppError(404, 'Meeting not found');
    }
    if (meeting.user_id !== req.userId) {
      throw new AppError(403, 'Access denied');
    }

    const requestedTarget = normalizeLanguageCode(req.body.targetLanguage) || 'en';
    if (requestedTarget === AUTO_DETECT || !isNotesLanguage(requestedTarget)) {
      throw new AppError(400, 'Choose a supported language to translate into');
    }
    const targetLanguage = requestedTarget;
    const { translateSegments, translateDecisions, translateActionItems } = req.body;

    const { AnalysisService } = await import('../services/analysis');
    const analyzer = new AnalysisService();

    const result: any = {
      targetLanguage,
    };

    const summary = await db.queryOne(
      'SELECT * FROM meeting_summaries WHERE meeting_id = $1 ORDER BY created_at DESC LIMIT 1',
      [req.params.id]
    );

    if (summary) {
      result.originalSummary = summary.summary_text;
      result.translatedSummary = await analyzer.translate(summary.summary_text, targetLanguage);
      if (summary.executive_summary) {
        result.translatedExecutiveSummary = await analyzer.translate(summary.executive_summary, targetLanguage);
      }
    }

    if (translateSegments) {
      const segments = await db.query(
        'SELECT id, text FROM transcript_segments WHERE transcript_id IN (SELECT id FROM transcripts WHERE meeting_id = $1) ORDER BY segment_index',
        [req.params.id]
      );

      result.translatedSegments = [];
      for (const segment of segments) {
        const translatedText = await analyzer.translate(segment.text, targetLanguage);
        result.translatedSegments.push({
          id: segment.id,
          originalText: segment.text,
          translatedText,
        });

        await db.query(
          'UPDATE transcript_segments SET translated_text = $1 WHERE id = $2',
          [translatedText, segment.id]
        );
      }
    }

    if (translateDecisions) {
      const decisions = await db.query(
        'SELECT id, decision FROM meeting_decisions WHERE meeting_id = $1',
        [req.params.id]
      );

      result.translatedDecisions = [];
      for (const decision of decisions) {
        const translatedDecision = await analyzer.translate(decision.decision, targetLanguage);
        result.translatedDecisions.push({
          id: decision.id,
          originalDecision: decision.decision,
          translatedDecision,
        });
      }
    }

    if (translateActionItems) {
      const actionItems = await db.query(
        'SELECT id, task FROM action_items WHERE meeting_id = $1',
        [req.params.id]
      );

      result.translatedActionItems = [];
      for (const item of actionItems) {
        const translatedTask = await analyzer.translate(item.task, targetLanguage);
        result.translatedActionItems.push({
          id: item.id,
          originalTask: item.task,
          translatedTask,
        });
      }
    }

    await auditMeeting(req, req.params.id, 'notes.translated', {
      target_language: targetLanguage,
      segments: Boolean(translateSegments),
      decisions: Boolean(translateDecisions),
      action_items: Boolean(translateActionItems),
    });

    res.json(result);
  } catch (error) {
    next(error);
  }
});

router.post('/:id/share/email', async (req: AuthRequest, res, next) => {
  try {
    const meeting = await meetingRepo.findById(req.params.id);
    if (!meeting) {
      throw new AppError(404, 'Meeting not found');
    }
    if (meeting.user_id !== req.userId) {
      throw new AppError(403, 'Access denied');
    }

    const { recipients, subject, message } = req.body;
    if (!recipients || !Array.isArray(recipients) || recipients.length === 0) {
      throw new AppError(400, 'At least one recipient email is required');
    }

    if (!emailService.isConfigured()) {
      throw new AppError(503, 'Email delivery is not configured on this server');
    }

    const [summary, actionItems] = await Promise.all([
      db.queryOne(
        'SELECT summary_text FROM meeting_summaries WHERE meeting_id = $1 ORDER BY created_at DESC LIMIT 1',
        [req.params.id]
      ),
      db.query(
        'SELECT task, assignee, due_date FROM action_items WHERE meeting_id = $1 ORDER BY created_at ASC',
        [req.params.id]
      ),
    ]);

    const notesBody =
      message && message.trim() ? message : summary?.summary_text || 'Meeting notes are ready for review.';
    const actionLines = actionItems
      .map(
        (item: any) =>
          `- ${item.task}${item.assignee ? ` (${item.assignee})` : ''}${item.due_date ? ` due ${item.due_date}` : ''}`
      )
      .join('\n');
    const actionHtml = actionItems.length
      ? `<h3>Action Items</h3><ul>${actionItems
          .map((item: any) => `<li><strong>${item.task}</strong>${item.assignee ? ` - ${item.assignee}` : ''}${item.due_date ? ` (Due: ${item.due_date})` : ''}</li>`)
          .join('')}</ul>`
      : '';

    await emailService.send({
      to: recipients,
      subject: subject || `Meeting notes: ${meeting.title}`,
      html: `<div style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;line-height:1.6;color:#111827"><h2>${meeting.title}</h2><p style="color:#6b7280;font-size:14px">${new Date(meeting.created_at || Date.now()).toLocaleString()}</p><p>${notesBody.replace(/\n/g, '<br>')}</p>${actionHtml}</div>`,
      text: `${notesBody}${actionItems.length ? `\n\nAction Items:\n${actionLines}` : ''}`,
    });

    await auditMeeting(req, req.params.id, 'recap.sent', { recipients: recipients.length });

    res.json({
      success: true,
      recipients,
      meetingTitle: meeting.title,
      sentAt: new Date().toISOString(),
    });
  } catch (error) {
    next(error);
  }
});

router.get('/:id/export/html', async (req: AuthRequest, res, next) => {
  try {
    const meeting = await meetingRepo.findById(req.params.id);
    if (!meeting) {
      throw new AppError(404, 'Meeting not found');
    }
    if (meeting.user_id !== req.userId) {
      throw new AppError(403, 'Access denied');
    }

    const [summary, actionItems, transcript] = await Promise.all([
      db.queryOne('SELECT * FROM meeting_summaries WHERE meeting_id = $1 ORDER BY created_at DESC LIMIT 1', [req.params.id]),
      db.query('SELECT * FROM action_items WHERE meeting_id = $1 ORDER BY created_at ASC', [req.params.id]),
      db.query('SELECT * FROM transcripts WHERE meeting_id = $1 ORDER BY start_time ASC', [req.params.id]),
    ]);

    const html = `<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8">
  <title>${meeting.title} - Meeting Minutes</title>
  <style>
    body { font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; line-height: 1.6; color: #111827; max-width: 800px; margin: 40px auto; padding: 0 20px; }
    h1 { border-bottom: 2px solid #2563eb; padding-bottom: 8px; margin-bottom: 4px; }
    .meta { color: #6b7280; font-size: 14px; margin-bottom: 24px; }
    h2 { color: #1f2937; margin-top: 24px; border-bottom: 1px solid #e5e7eb; padding-bottom: 4px; }
    .card { background: #f9fafb; border: 1px solid #e5e7eb; border-radius: 8px; padding: 16px; margin-bottom: 16px; }
    ul { padding-left: 20px; }
    li { margin-bottom: 6px; }
    .task-item { display: flex; align-items: center; margin-bottom: 8px; }
    .badge { font-size: 12px; font-weight: 600; padding: 2px 8px; border-radius: 4px; background: #e0e7ff; color: #3730a3; margin-left: 8px; }
  </style>
</head>
<body>
  <h1>${meeting.title}</h1>
  <div class="meta">
    <span>Date: ${new Date(meeting.created_at || Date.now()).toLocaleDateString()}</span> |
    <span>Duration: ${Math.round((meeting.duration_seconds || 0) / 60)} minutes</span> |
    <span>Status: ${meeting.status.toUpperCase()}</span>
  </div>

  <h2>Executive Summary</h2>
  <p>${summary?.executive_summary || summary?.summary_text || 'No summary available.'}</p>

  <h2>Key Discussion</h2>
  <p>${summary?.summary_text || 'No discussion notes available.'}</p>

  <h2>Action Items</h2>
  ${actionItems && actionItems.length > 0 ? `
    <ul>
      ${actionItems.map((item: any) => `
        <li>
          <strong>${item.task}</strong>
          ${item.assignee ? ` - Assigned to: ${item.assignee}` : ''}
          ${item.due_date ? ` (Due: ${item.due_date})` : ''}
          <span class="badge">${item.priority.toUpperCase()}</span>
        </li>
      `).join('')}
    </ul>
  ` : '<p>No action items identified.</p>'}

  <h2>Transcript</h2>
  ${transcript && transcript.length > 0 ? `
    <div>
      ${transcript.map((t: any) => `
        <p><strong>${t.speaker || 'Speaker'}:</strong> ${t.text}</p>
      `).join('')}
    </div>
  ` : '<p>No transcript recorded.</p>'}
</body>
</html>`;

    res.setHeader('Content-Type', 'text/html');
    res.send(html);
  } catch (error) {
    next(error);
  }
});

export { router as meetingsRouter };

