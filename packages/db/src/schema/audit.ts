import { sql } from 'drizzle-orm';
import { check, index, inet, jsonb, pgTable, text, timestamp, uuid } from 'drizzle-orm/pg-core';
import { ROLES } from '@pk3d/shared/roles';

/**
 * Who acted. A signed-in user's role at the time of the action, or
 * `system` (seed, workers, scheduled jobs) or `anonymous` (e.g. a failed sign-in).
 */
export const AUDIT_ACTOR_ROLES = [...ROLES, 'system', 'anonymous'] as const;

export type AuditActorRole = (typeof AUDIT_ACTOR_ROLES)[number];

const actorRoleList = sql.raw(AUDIT_ACTOR_ROLES.map((role) => `'${role}'`).join(', '));

/**
 * Append-only record of every mutating request.
 *
 * - Rows are written in the same transaction as the change they describe.
 * - UPDATE, DELETE and TRUNCATE are rejected by triggers
 *   (migration `audit_log_append_only`), whatever the application does.
 * - `actor_user_id` is deliberately NOT a foreign key: the log must keep the id
 *   after the account is deleted, and a cascading `SET NULL` would itself be a
 *   forbidden UPDATE.
 */
export const auditLog = pgTable(
  'audit_log',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    occurredAt: timestamp('occurred_at', { withTimezone: true }).notNull().defaultNow(),
    /** `users.id` of the actor; null for `system` and `anonymous`. */
    actorUserId: text('actor_user_id'),
    actorRole: text('actor_role').$type<AuditActorRole>().notNull(),
    /** Dotted verb, e.g. `user.create`, `user.set_role`, `site.delete`. */
    action: text('action').notNull(),
    /** Kind of thing acted on, e.g. `user`, `site`. Null when there is none. */
    targetType: text('target_type'),
    targetId: text('target_id'),
    /** State before the change; null for a creation. Never contains secrets. */
    before: jsonb('before').$type<Record<string, unknown>>(),
    /** State after the change; null for a deletion. Never contains secrets. */
    after: jsonb('after').$type<Record<string, unknown>>(),
    ip: inet('ip'),
    userAgent: text('user_agent'),
    /** Id of the HTTP request (also in the server log and in error responses). */
    requestId: text('request_id'),
  },
  (table) => [
    index('audit_log_occurred_at_idx').on(table.occurredAt.desc()),
    index('audit_log_actor_idx').on(table.actorUserId, table.occurredAt.desc()),
    index('audit_log_target_idx').on(table.targetType, table.targetId, table.occurredAt.desc()),
    index('audit_log_action_idx').on(table.action, table.occurredAt.desc()),
    index('audit_log_request_id_idx').on(table.requestId),
    check('audit_log_actor_role_check', sql`${table.actorRole} in (${actorRoleList})`),
    check('audit_log_action_not_blank', sql`length(btrim(${table.action})) > 0`),
  ],
);

export type AuditLogRow = typeof auditLog.$inferSelect;
export type NewAuditLogRow = typeof auditLog.$inferInsert;
