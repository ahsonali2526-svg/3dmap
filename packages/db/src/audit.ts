import type { DatabaseOrTransaction } from './client';
import { auditLog, type AuditActorRole } from './schema/audit';

export interface AuditEntry {
  /** `users.id` of the actor, or null for `system` / `anonymous`. */
  actorUserId: string | null;
  actorRole: AuditActorRole;
  /** Dotted verb, e.g. `user.set_role`. */
  action: string;
  targetType?: string | null;
  targetId?: string | null;
  /** State before / after the change. Must not contain secrets (password hashes, tokens). */
  before?: Record<string, unknown> | null;
  after?: Record<string, unknown> | null;
  ip?: string | null;
  userAgent?: string | null;
  requestId?: string | null;
}

/**
 * Append one audit row. Pass the transaction that performs the change so both
 * commit or roll back together. Returns the new row's id.
 */
export async function recordAudit(db: DatabaseOrTransaction, entry: AuditEntry): Promise<string> {
  const [row] = await db
    .insert(auditLog)
    .values({
      actorUserId: entry.actorUserId,
      actorRole: entry.actorRole,
      action: entry.action,
      targetType: entry.targetType ?? null,
      targetId: entry.targetId ?? null,
      before: entry.before ?? null,
      after: entry.after ?? null,
      ip: entry.ip ?? null,
      userAgent: entry.userAgent ?? null,
      requestId: entry.requestId ?? null,
    })
    .returning({ id: auditLog.id });
  if (row === undefined) throw new Error('audit_log insert returned no row');
  return row.id;
}
