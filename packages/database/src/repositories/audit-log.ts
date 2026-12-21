import { Queryable, IAuditLogStore, AuditEntryInput } from '../interfaces';
import { AuditLog, AuditLogWithActor } from '../types';

const MAX_LIMIT = 500;

export class AuditLogRepository implements IAuditLogStore {
  constructor(private db: Queryable) {}

  async record(entry: AuditEntryInput): Promise<AuditLog | null> {
    return this.db.queryOne<AuditLog>(
      `INSERT INTO audit_logs (user_id, organization_id, action, resource_type, resource_id, ip_address, user_agent, metadata)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
       RETURNING *`,
      [
        entry.userId ?? null,
        entry.organizationId ?? null,
        entry.action,
        entry.resourceType ?? null,
        entry.resourceId ?? null,
        entry.ipAddress ?? null,
        entry.userAgent ?? null,
        entry.metadata ?? {},
      ],
    );
  }

  async listByResource(resourceType: string, resourceId: string, limit = 100): Promise<AuditLogWithActor[]> {
    const bounded = Math.max(1, Math.min(Math.trunc(limit) || 1, MAX_LIMIT));
    return this.db.query<AuditLogWithActor>(
      `SELECT a.*, p.full_name AS actor_name
       FROM audit_logs a
       LEFT JOIN profiles p ON p.user_id = a.user_id
       WHERE a.resource_type = $1 AND a.resource_id = $2
       ORDER BY a.created_at DESC, a.id DESC LIMIT $3`,
      [resourceType, resourceId, bounded],
    );
  }
}
