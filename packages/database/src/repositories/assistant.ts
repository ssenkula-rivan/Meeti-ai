import {
  Queryable,
  IAssistantStore,
  AssistantMessageInput,
} from '../interfaces';
import { AssistantMessage, MeetingDigest } from '../types';

function toStringArray(value: unknown): string[] {
  if (Array.isArray(value)) {
    return value
      .map((entry) => (typeof entry === 'string' ? entry : (entry as any)?.value))
      .filter((entry): entry is string => typeof entry === 'string' && entry.trim().length > 0);
  }
  if (typeof value === 'string') {
    try {
      return toStringArray(JSON.parse(value));
    } catch {
      return [];
    }
  }
  return [];
}

export class AssistantRepository implements IAssistantStore {
  constructor(private db: Queryable) {}

  async append(message: AssistantMessageInput): Promise<AssistantMessage> {
    const row = await this.db.queryOne<AssistantMessage>(
      `INSERT INTO assistant_messages (user_id, role, content, mode, model, tokens, sources)
       VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING *`,
      [
        message.userId,
        message.role,
        message.content,
        message.mode ?? null,
        message.model ?? null,
        Math.trunc(message.tokens ?? 0),
        message.sources ? JSON.stringify(message.sources) : null,
      ]
    );
    if (!row) throw new Error('Failed to store assistant message');
    return { ...row, sources: row.sources ?? null };
  }

  async listRecent(userId: string, limit = 40): Promise<AssistantMessage[]> {
    const rows = await this.db.query<AssistantMessage>(
      `SELECT * FROM (
         SELECT * FROM assistant_messages
          WHERE user_id = $1
          ORDER BY created_at DESC, id DESC
          LIMIT $2
       ) recent
       ORDER BY created_at ASC, id ASC`,
      [userId, Math.max(1, Math.trunc(limit))]
    );
    return rows;
  }

  async clear(userId: string): Promise<number> {
    const rows = await this.db.query(
      `DELETE FROM assistant_messages WHERE user_id = $1 RETURNING id`,
      [userId]
    );
    return rows.length;
  }

  async listMeetingDigests(userId: string, limit = 12): Promise<MeetingDigest[]> {
    const rows = await this.db.query(
      `SELECT
         m.id,
         m.title,
         m.status,
         COALESCE(m.ended_at, m.started_at, m.meeting_date, m.created_at) AS occurred_at,
         ms.executive_summary,
         ms.summary,
         (
           SELECT json_agg(d.value) FROM (
             SELECT decision AS value FROM meeting_decisions
              WHERE meeting_id = m.id
              ORDER BY created_at DESC LIMIT 5
           ) d
         ) AS decisions,
         (
           SELECT json_agg(a.value) FROM (
             SELECT task AS value FROM action_items
              WHERE meeting_id = m.id AND status <> 'completed'
              ORDER BY due_date NULLS LAST LIMIT 5
           ) a
         ) AS actions,
         (
           SELECT json_agg(q.value) FROM (
             SELECT question AS value FROM meeting_questions
              WHERE meeting_id = m.id AND answered = FALSE
              ORDER BY created_at DESC LIMIT 5
           ) q
         ) AS questions
       FROM meetings m
       LEFT JOIN meeting_summaries ms ON ms.id = (
         SELECT id FROM meeting_summaries
          WHERE meeting_id = m.id
          ORDER BY version DESC, created_at DESC LIMIT 1
       )
       WHERE m.user_id = $1 AND m.status IN ('completed', 'archived')
       ORDER BY COALESCE(m.ended_at, m.started_at, m.meeting_date, m.created_at) DESC
       LIMIT $2`,
      [userId, Math.max(1, Math.trunc(limit))]
    );

    return rows.map((row) => ({
      id: row.id,
      title: row.title,
      status: row.status,
      occurred_at: row.occurred_at ?? null,
      executive_summary: row.executive_summary ?? null,
      summary: row.summary ?? null,
      decisions: toStringArray(row.decisions),
      actions: toStringArray(row.actions),
      questions: toStringArray(row.questions),
    }));
  }
}
