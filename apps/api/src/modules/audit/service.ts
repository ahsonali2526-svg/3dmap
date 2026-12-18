import { isIP } from 'node:net';
import { and, desc, eq, gte, lte, sql, type SQL } from 'drizzle-orm';
import type { FastifyRequest } from 'fastify';
import {
  auditLog,
  recordAudit,
  type AuditActorRole,
  type AuditEntry,
  type Database,
  type DatabaseOrTransaction,
  users,
} from '@pk3d/db';
import type { AuditItem } from '@pk3d/shared';
import type { AuthContext } from '../../auth/session';
import { badRequest } from '../../errors';

/** Who did it and from where: attached to every audit row a request produces. */
export interface AuditContext {
  actorUserId: string | null;
  actorRole: AuditActorRole;
  ip: string | null;
  userAgent: string | null;
  requestId: string | null;
}

/** What happened; combined with an `AuditContext` to make a row. */
export interface AuditEvent {
  /** Dotted verb, e.g. `user.set_role`. See `AUDIT_ACTIONS`. */
  action: AuditAction;
  targetType?: string | null;
  targetId?: string | null;
  before?: Record<string, unknown> | null;
  after?: Record<string, unknown> | null;
}

/** Every action the API writes in Phase 0. (`user.seed_admin` is written by the seed.) */
export const AUDIT_ACTIONS = [
  'auth.login',
  'auth.login_failed',
  'auth.login_failed_suppressed',
  'auth.login_throttled',
  'auth.logout',
  'auth.password_change',
  'auth.password_change_failed',
  'user.signup',
  'user.create',
  'user.set_role',
  'user.disable',
  'user.enable',
  'user.revoke_sessions',
] as const;

export type AuditAction = (typeof AUDIT_ACTIONS)[number];

const MAX_USER_AGENT_LENGTH = 512;
const SECRET_KEY = /pass(word)?|secret|token|hash|cookie|authorization|api[-_]?key/i;
const MAX_DEPTH = 6;

/**
 * Deep copy of a before/after snapshot with anything secret-looking replaced.
 * A safety net: callers should not pass secrets in the first place.
 */
export function sanitizeAuditState(
  state: Record<string, unknown> | null | undefined,
): Record<string, unknown> | null {
  if (state == null) return null;
  return sanitizeObject(state, 0);
}

function sanitizeObject(value: Record<string, unknown>, depth: number): Record<string, unknown> {
  const result: Record<string, unknown> = {};
  for (const [key, entry] of Object.entries(value)) {
    result[key] = SECRET_KEY.test(key) ? '[redacted]' : sanitizeValue(entry, depth + 1);
  }
  return result;
}

function sanitizeValue(value: unknown, depth: number): unknown {
  if (value === null || typeof value !== 'object') return value;
  if (value instanceof Date) return value.toISOString();
  if (depth >= MAX_DEPTH) return '[truncated]';
  if (Array.isArray(value)) return value.map((item) => sanitizeValue(item, depth + 1));
  return sanitizeObject(value as Record<string, unknown>, depth);
}

/** The audit context of a request: actor from the session (if any), plus IP, user agent and request id. */
export function auditContextOf(
  request: Pick<FastifyRequest, 'ip' | 'headers' | 'id'>,
  auth: AuthContext | null,
): AuditContext {
  const userAgent = request.headers['user-agent'];
  return {
    actorUserId: auth?.user.id ?? null,
    actorRole: auth?.user.role ?? 'anonymous',
    // The column is `inet`; anything that is not an address would fail the insert.
    ip: isIP(request.ip) === 0 ? null : request.ip,
    userAgent: userAgent === undefined ? null : userAgent.slice(0, MAX_USER_AGENT_LENGTH),
    requestId: request.id,
  };
}

/**
 * Append one audit row. Pass the transaction that performs the change, so the
 * change and its audit row commit or roll back together.
 */
export function writeAudit(
  db: DatabaseOrTransaction,
  context: AuditContext,
  event: AuditEvent,
): Promise<string> {
  const entry: AuditEntry = {
    ...context,
    action: event.action,
    targetType: event.targetType ?? null,
    targetId: event.targetId ?? null,
    before: sanitizeAuditState(event.before),
    after: sanitizeAuditState(event.after),
  };
  return recordAudit(db, entry);
}

// ---------------------------------------------------------------------------
// Reading
// ---------------------------------------------------------------------------

export interface AuditQuery {
  actorUserId?: string | undefined;
  action?: string | undefined;
  /** Inclusive lower bound on `occurred_at`. */
  from?: Date | undefined;
  /** Inclusive upper bound on `occurred_at`. */
  to?: Date | undefined;
  limit: number;
  /** `nextCursor` of the previous page. */
  cursor?: string | undefined;
}

export interface AuditPage {
  items: AuditItem[];
  /** Pass as `cursor` for the next (older) page; null on the last page. */
  nextCursor: string | null;
}

interface Cursor {
  /** `occurred_at` with PostgreSQL's full microsecond precision. */
  at: string;
  id: string;
}

const MICRO_TIMESTAMP = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{6}Z$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function encodeCursor(cursor: Cursor): string {
  return Buffer.from(`${cursor.at}|${cursor.id}`, 'utf8').toString('base64url');
}

export function decodeCursor(value: string): Cursor {
  const [at, id, ...rest] = Buffer.from(value, 'base64url').toString('utf8').split('|');
  if (at === undefined || id === undefined || rest.length > 0) throw badRequest('Invalid cursor.');
  if (!MICRO_TIMESTAMP.test(at) || !UUID.test(id)) throw badRequest('Invalid cursor.');
  return { at, id };
}

/** UTC text of `occurred_at` keeping microseconds (a JS Date would drop them). */
const occurredAtText = sql<string>`to_char(${auditLog.occurredAt} at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`;

/** Newest first, keyset-paginated on (occurred_at, id). */
export async function listAudit(db: Database, query: AuditQuery): Promise<AuditPage> {
  const conditions: SQL[] = [];
  if (query.actorUserId !== undefined) {
    conditions.push(eq(auditLog.actorUserId, query.actorUserId));
  }
  if (query.action !== undefined) conditions.push(eq(auditLog.action, query.action));
  if (query.from !== undefined) conditions.push(gte(auditLog.occurredAt, query.from));
  if (query.to !== undefined) conditions.push(lte(auditLog.occurredAt, query.to));
  if (query.cursor !== undefined) {
    const cursor = decodeCursor(query.cursor);
    conditions.push(
      sql`(${auditLog.occurredAt}, ${auditLog.id}) < (${cursor.at}::timestamptz, ${cursor.id}::uuid)`,
    );
  }

  const rows = await db
    .select({
      id: auditLog.id,
      occurredAt: occurredAtText,
      actorUserId: auditLog.actorUserId,
      // Null for system/anonymous rows and once the account has been deleted.
      actorEmail: users.email,
      actorRole: auditLog.actorRole,
      action: auditLog.action,
      targetType: auditLog.targetType,
      targetId: auditLog.targetId,
      before: auditLog.before,
      after: auditLog.after,
      ip: auditLog.ip,
      userAgent: auditLog.userAgent,
      requestId: auditLog.requestId,
    })
    .from(auditLog)
    .leftJoin(users, eq(users.id, auditLog.actorUserId))
    .where(conditions.length === 0 ? undefined : and(...conditions))
    .orderBy(desc(auditLog.occurredAt), desc(auditLog.id))
    .limit(query.limit + 1);

  const items = rows.slice(0, query.limit);
  const last = items.at(-1);
  const nextCursor =
    rows.length > query.limit && last !== undefined
      ? encodeCursor({ at: last.occurredAt, id: last.id })
      : null;
  return { items, nextCursor };
}
