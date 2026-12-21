import { Queue, Worker } from 'bullmq';
import IORedis from 'ioredis';
import * as path from 'path';
import * as fs from 'fs';
import { config } from '../config';
import { createMeetingAuditRecorder } from '../services/audit';
import {
  Database,
  Queryable,
  MeetingRepository,
  TranscriptRepository,
  ActionItemRepository,
  AuditLogRepository,
  IAuditLogStore,
  IMeetingReader,
  IMeetingLifecycle,
  IAudioRecordingStore,
  ITranscriptLifecycle,
  ITranscriptSegmentStore,
  ISpeakerStore,
  IActionItemWriter,
  IMeetingSummaryStore,
  IMeetingDecisionStore,
  IMeetingQuestionStore,
} from '@meeti/database';
import {
  TranscriptionService,
  SpeechTranscriber,
  AnalysisService,
  MeetingAnalyzer,
  NotificationService,
  MeetingNotifier,
  webhookService,
  WebhookDispatcher,
  slackService,
  SlackMeetingNotifier,
} from '../services';
import { getUsageService } from '../services/usage';
import { normalizeLanguageCode, resolveSttLanguage } from '../services/languages';

let connection: IORedis | null = null;

if (config.redis.enabled) {
  try {
    if (config.redis.url && config.redis.token) {
      connection = new IORedis(config.redis.url, {
        maxRetriesPerRequest: null,
        retryStrategy: () => null,
        lazyConnect: true,
      });
    } else {
      connection = new IORedis({
        host: config.redis.host,
        port: config.redis.port,
        maxRetriesPerRequest: null,
        retryStrategy: () => null,
        lazyConnect: true,
      });
    }
  } catch (err) {
    console.warn('Failed to initialize Redis connection, running in direct async mode:', err);
    connection = null;
  }
}

export const meetingQueue = connection ? new Queue('meeting-processing', { connection }) : null;

export type MeetingStore = IMeetingReader & IMeetingLifecycle & IAudioRecordingStore;
export type TranscriptStore = ITranscriptLifecycle & ITranscriptSegmentStore & ISpeakerStore;
export type ActionItemStore = IActionItemWriter & IMeetingSummaryStore & IMeetingDecisionStore & IMeetingQuestionStore;

const db: Queryable = new Database(config.database);
const meetingRepo: MeetingStore = new MeetingRepository(db);
const transcriptRepo: TranscriptStore = new TranscriptRepository(db);
const actionItemRepo: ActionItemStore = new ActionItemRepository(db);
const auditRepo: IAuditLogStore = new AuditLogRepository(db);

function logMeetingActivity(
  meeting: { user_id?: string; organization_id?: string },
  meetingId: string,
  action: string,
  metadata?: Record<string, unknown>,
): Promise<void> {
  return createMeetingAuditRecorder(auditRepo, meetingId, {
    userId: meeting.user_id,
    organizationId: meeting.organization_id,
  }).record(action, metadata);
}
const transcriptionService: SpeechTranscriber = new TranscriptionService();
const analyzer: MeetingAnalyzer = new AnalysisService();
const notificationService: MeetingNotifier = new NotificationService(db);
const webhookDispatcher: WebhookDispatcher = webhookService;
const slackNotifier: SlackMeetingNotifier = slackService;
const usage = getUsageService(db);

interface MeetingJob {
  meetingId: string;
}

export async function processMeeting(meetingId: string): Promise<void> {
  console.log(`Processing meeting ${meetingId}`);

  try {
    const meeting = await meetingRepo.findById(meetingId);
    if (!meeting) throw new Error(`Meeting ${meetingId} not found`);

    if (meeting.status === 'completed') {
      console.log(`Meeting ${meetingId} already completed; skipping duplicate processing`);
      return;
    }

    await meetingRepo.updateStatus(meetingId, 'processing');
    await logMeetingActivity(meeting, meetingId, 'processing.started', { title: meeting.title });

    try {
      await db.query(`UPDATE meetings SET metadata = metadata - 'failureReason' WHERE id = $1`, [meetingId]);
    } catch (_) {
    }

    const recording = await meetingRepo.getRecordingByMeetingId(meetingId);
    let audioFilePath = '';

    if (recording && recording.storage_path) {
      const candidatePaths = [
        recording.storage_path,
        path.join(process.cwd(), 'uploads', recording.storage_path),
        path.join(process.cwd(), recording.storage_path),
      ];

      for (const p of candidatePaths) {
        if (fs.existsSync(p)) {
          audioFilePath = p;
          break;
        }
      }
    }

    let transcript = await transcriptRepo.findByMeetingId(meetingId);
    if (!transcript) {
      transcript = await transcriptRepo.create(meetingId, config.ai.sttProvider);
    }
    await transcriptRepo.updateStatus(transcript.id, 'processing');

    const transcriptionResult = await transcriptionService.transcribe(
      audioFilePath,
      resolveSttLanguage(meeting.source_language),
    );

    const existingSpeakers = await transcriptRepo.getSpeakers(meetingId);
    const speakerMap: Record<string, string> = {};

    for (const seg of transcriptionResult.segments) {
      const label = seg.speaker || 'Speaker 1';
      if (!speakerMap[label]) {
        const found = existingSpeakers.find(s => s.speaker_label === label);
        if (found) {
          speakerMap[label] = found.id;
        } else {
          const newSpeaker = await transcriptRepo.createSpeaker(meetingId, label);
          speakerMap[label] = newSpeaker.id;
        }
      }
    }

    await db.query('DELETE FROM transcript_segments WHERE transcript_id = $1', [transcript.id]);

    const detectedLanguage = transcriptionResult.language || 'en';
    const uniqueLanguages = new Set([detectedLanguage]);

    for (let i = 0; i < transcriptionResult.segments.length; i++) {
      const segment = transcriptionResult.segments[i];
      await transcriptRepo.createSegment({
        transcript_id: transcript.id,
        segment_index: i,
        start_time: segment.start,
        end_time: segment.end,
        text: segment.text,
        language: detectedLanguage,
        speaker_id: segment.speaker ? speakerMap[segment.speaker] : undefined,
      });
    }

    await db.query('UPDATE transcripts SET language = $1 WHERE id = $2', [detectedLanguage, transcript.id]);

    await db.query('UPDATE meetings SET detected_languages = $1 WHERE id = $2', [Array.from(uniqueLanguages), meetingId]);

    await transcriptRepo.updateStatus(transcript.id, 'completed');

    const meteredSeconds =
      meeting.duration_seconds ||
      (transcriptionResult.segments.length
        ? Math.ceil(transcriptionResult.segments[transcriptionResult.segments.length - 1].end)
        : 0) ||
      (recording?.duration_seconds || 0);
    try {
      await usage.meterTranscription(meeting.user_id, meetingId, meteredSeconds);
    } catch (meterErr) {
      console.error(`Failed to meter transcription usage for ${meetingId}:`, meterErr);
    }

    let notesLanguage = normalizeLanguageCode(meeting.output_language);
    if (!notesLanguage || notesLanguage === 'auto') {
      const profileRow = await db.queryOne<{ output_language?: string }>(
        'SELECT output_language FROM profiles WHERE user_id = $1',
        [meeting.user_id],
      );
      notesLanguage = normalizeLanguageCode(profileRow?.output_language);
    }
    if (!notesLanguage || notesLanguage === 'auto') {
      notesLanguage = undefined;
    } else if (normalizeLanguageCode(meeting.output_language) !== notesLanguage) {
      try {
        await db.query('UPDATE meetings SET output_language = $1 WHERE id = $2', [notesLanguage, meetingId]);
      } catch (syncErr) {
        console.error(`Failed to store notes language for ${meetingId}:`, syncErr);
      }
    }

    const analysis = await analyzer.analyzeMeeting(
      transcriptionResult.text,
      meeting.meeting_type,
      meeting.title,
      notesLanguage,
    );

    await actionItemRepo.createSummary(
      meetingId,
      analysis.summary,
      analysis.executiveSummary,
      analysis.sentiment,
      analysis.keyPoints
    );

    for (const decision of analysis.decisions) {
      await actionItemRepo.createDecision(
        meetingId,
        decision.decision,
        decision.timestamp
      );
    }

    for (const question of analysis.questions) {
      await actionItemRepo.createQuestion(meetingId, question.question, {
        context: question.context,
        owner: question.owner,
        sourceTimestamp: question.timestamp,
      });
    }

    for (const risk of analysis.risks) {
      await db.query(
        'INSERT INTO meeting_risks (meeting_id, risk) VALUES ($1, $2)',
        [meetingId, risk]
      );
    }

    for (const followUp of analysis.followUps) {
      await db.query(
        'INSERT INTO meeting_followups (meeting_id, follow_up) VALUES ($1, $2)',
        [meetingId, followUp]
      );
    }

    for (const item of analysis.actionItems) {
      await actionItemRepo.create(meetingId, {
        task: item.task,
        assignee: item.assignee,
        assignee_user_id: meeting.user_id,
        due_date: item.dueDate ? new Date(item.dueDate) : undefined,
        priority: item.priority,
      });
    }

    try {
      const combinedSearchText = [
        meeting.title,
        meeting.meeting_type,
        analysis.summary,
        analysis.executiveSummary,
        analysis.decisions.map(d => d.decision).join(' '),
        analysis.actionItems.map(a => a.task).join(' '),
        analysis.questions.map(q => q.question).join(' '),
        analysis.risks.join(' '),
        analysis.followUps.join(' '),
        transcriptionResult.text,
      ].filter(Boolean).join(' ');

      await db.query('DELETE FROM search_index WHERE meeting_id = $1', [meetingId]);
      await db.query(
        `INSERT INTO search_index (meeting_id, user_id, document)
         VALUES ($1, $2, to_tsvector('english', $3))`,
        [meetingId, meeting.user_id, combinedSearchText]
      );
    } catch (searchErr) {
      console.warn('Failed to update search index:', searchErr);
    }

    await meetingRepo.updateStatus(meetingId, 'completed');
    await logMeetingActivity(meeting, meetingId, 'processing.completed', {
      passages: transcriptionResult.segments.length,
      speakers: Object.keys(speakerMap).length,
      detected_language: detectedLanguage,
      decisions: analysis.decisions.length,
      questions: analysis.questions.length,
      action_items: analysis.actionItems.length,
    });

    try {
      await notificationService.notifyMeetingComplete(
        meeting.user_id,
        meetingId,
        meeting.title
      );
    } catch (notifErr) {
      console.warn('Failed to send completion notification:', notifErr);
    }

    try {
      const finalSummary = await db.queryOne(
        'SELECT executive_summary FROM meeting_summaries WHERE meeting_id = $1 ORDER BY created_at DESC LIMIT 1',
        [meetingId]
      );
      const finalActions = await db.query(
        'SELECT task, assignee, due_date FROM action_items WHERE meeting_id = $1',
        [meetingId]
      );
      await webhookDispatcher.dispatchEvent(meeting.user_id, 'meeting.completed', {
        meeting_id: meetingId,
        title: meeting.title,
        duration_seconds: meeting.duration_seconds,
        summary: finalSummary?.executive_summary,
        action_item_count: finalActions?.length ?? 0,
      });
    } catch (webhookErr) {
      console.warn('Webhook dispatch failed:', webhookErr);
    }

    try {
      const slackIntegration = await slackNotifier.getIntegration(meeting.user_id);
      if (slackIntegration?.notify_on_complete) {
        const slackSummary = await db.queryOne(
          'SELECT executive_summary, summary FROM meeting_summaries WHERE meeting_id = $1 ORDER BY created_at DESC LIMIT 1',
          [meetingId]
        );
        const slackActions = await db.query(
          'SELECT task, assignee, due_date FROM action_items WHERE meeting_id = $1',
          [meetingId]
        );
        await slackNotifier.sendMeetingNotes(meeting.user_id, {
          meetingId,
          title: meeting.title,
          duration: meeting.duration_seconds || 0,
          summary: slackSummary?.executive_summary || slackSummary?.summary,
          actionItems: slackActions || [],
        });
      }
    } catch (slackErr) {
      console.warn('Slack notification failed:', slackErr);
    }

    console.log(`Meeting ${meetingId} processed successfully`);
  } catch (error) {
    console.error(`Failed to process meeting ${meetingId}:`, error);
    const failedMeeting = await meetingRepo.findById(meetingId).catch(() => null);
    await logMeetingActivity(failedMeeting || {}, meetingId, 'processing.failed', {
      reason: (error as Error)?.message ? String((error as Error).message).slice(0, 300) : 'unknown',
    });
    await meetingRepo.updateStatus(meetingId, 'failed');

    const reason = error instanceof Error ? error.message : String(error);
    try {
      await db.query(
        `UPDATE meetings
         SET metadata = jsonb_set(COALESCE(metadata, '{}'::jsonb), '{failureReason}', to_jsonb($2::text))
         WHERE id = $1`,
        [meetingId, reason.slice(0, 500)]
      );
    } catch (_) {
    }

    const meeting = await meetingRepo.findById(meetingId);
    if (meeting) {
      try {
        await notificationService.notifyMeetingFailed(
          meeting.user_id,
          meetingId,
          meeting.title
        );
      } catch (e) {
      }
    }

    throw error;
  }
}

export async function queueMeeting(meetingId: string): Promise<void> {
  if (meetingQueue) {
    try {
      await meetingQueue.add(
        'process-meeting',
        { meetingId },
        {
          jobId: `meeting:${meetingId}`,
          removeOnComplete: true,
          removeOnFail: true,
        }
      );
      return;
    } catch (err) {
      console.warn('Failed to add job to queue, running directly:', err);
    }
  }

  setImmediate(async () => {
    try {
      await processMeeting(meetingId);
    } catch (err) {
      console.error(`Background processing failed for meeting ${meetingId}:`, err);
    }
  });
}

let meetingWorker: Worker<MeetingJob> | null = null;

if (config.redis.enabled && connection) {
  try {
    meetingWorker = new Worker<MeetingJob>(
      'meeting-processing',
      async (job) => {
        await processMeeting(job.data.meetingId);
      },
      {
        connection,
        concurrency: 3,
      }
    );

    meetingWorker.on('completed', (job) => {
      console.log(`Job ${job.id} completed`);
    });

    meetingWorker.on('failed', (job, err) => {
      console.error(`Job ${job?.id} failed:`, err);
    });
  } catch (err) {
    console.warn('Worker initialization skipped:', err);
  }
}
