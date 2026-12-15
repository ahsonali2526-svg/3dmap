import { randomUUID } from 'node:crypto';
import { and, asc, count, desc, eq, ilike, inArray, isNull, or, sql, type SQL } from 'drizzle-orm';
import {
  CREDENTIAL_PROVIDER_ID,
  accounts,
  hashPassword,
  sessions,
  users,
  type Database,
  type Transaction,
} from '@pk3d/db';
import { can, rolesFor, type Role, type UserSummary } from '@pk3d/shared';
import { conflict, forbidden, notFound } from '../../errors';
import { writeAudit, type AuditContext } from '../audit/service';

const summaryColumns = {
  id: users.id,
  email: users.email,
  name: users.name,
  role: users.role,
  banned: users.banned,
  banReason: users.banReason,
  emailVerified: users.emailVerified,
  createdAt: users.createdAt,
  updatedAt: users.updatedAt,
};

interface SummaryRow {
  id: string;
  email: string;
  name: string;
  role: string;
  banned: boolean | null;
  banReason: string | null;
  emailVerified: boolean;
  createdAt: Date;
  updatedAt: Date;
}

function toSummary(row: SummaryRow): UserSummary {
  return {
    id: row.id,
    email: row.email,
    name: row.name,
    // The column has a CHECK constraint limiting it to ROLES.
    role: row.role as Role,
    disabled: row.banned === true,
    disabledReason: row.banned === true ? row.banReason : null,
    emailVerified: row.emailVerified,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

/** PostgreSQL error code of a failed query, looking through Drizzle's wrapper. */
function pgErrorCode(error: unknown): string | undefined {
  let current: unknown = error;
  for (let depth = 0; depth < 5 && current instanceof Error; depth += 1) {
    if ('code' in current && typeof current.code === 'string') return current.code;
    current = current.cause;
  }
  return undefined;
}

const UNIQUE_VIOLATION = '23505';

/** Escape `%`, `_` and `\` so user text is matched literally by ILIKE. */
function likePattern(text: string): string {
  return `%${text.replace(/[\\%_]/g, (char) => `\\${char}`)}%`;
}

export interface ListUsersQuery {
  page: number;
  pageSize: number;
  /** Matches part of the email or name, case-insensitively. */
  search?: string | undefined;
  role?: Role | undefined;
  disabled?: boolean | undefined;
}

export interface UserPage {
  items: UserSummary[];
  page: number;
  pageSize: number;
  total: number;
}

export async function listUsers(db: Database, query: ListUsersQuery): Promise<UserPage> {
  const conditions: SQL[] = [];
  if (query.search !== undefined && query.search !== '') {
    const pattern = likePattern(query.search);
    const match = or(ilike(users.email, pattern), ilike(users.name, pattern));
    if (match !== undefined) conditions.push(match);
  }
  if (query.role !== undefined) conditions.push(eq(users.role, query.role));
  if (query.disabled === true) conditions.push(eq(users.banned, true));
  if (query.disabled === false) {
    const enabled = or(isNull(users.banned), eq(users.banned, false));
    if (enabled !== undefined) conditions.push(enabled);
  }
  const where = conditions.length === 0 ? undefined : and(...conditions);

  const [rows, totals] = await Promise.all([
    db
      .select(summaryColumns)
      .from(users)
      .where(where)
      .orderBy(desc(users.createdAt), asc(users.id))
      .limit(query.pageSize)
      .offset((query.page - 1) * query.pageSize),
    db.select({ total: count() }).from(users).where(where),
  ]);
  return {
    items: rows.map(toSummary),
    page: query.page,
    pageSize: query.pageSize,
    total: totals[0]?.total ?? 0,
  };
}

/**
 * Lock every enabled admin row (in id order, so concurrent calls cannot
 * deadlock) and confirm the actor is still one of them.
 *
 * This serialises the admin-changing operations below. Together with "an admin
 * cannot demote or disable themself" it guarantees the system always keeps at
 * least one enabled admin, even when two admins act on each other at once: the
 * second transaction waits here, then sees it is no longer an admin and stops.
 */
async function lockAdminsAndRecheckActor(tx: Transaction, context: AuditContext): Promise<void> {
  const admins = await tx
    .select({ id: users.id, role: users.role })
    .from(users)
    .where(
      and(sql`${users.banned} is not true`, inArray(users.role, [...rolesFor('user:set-role')])),
    )
    .orderBy(asc(users.id))
    .for('update');
  const actor = admins.find((row) => row.id === context.actorUserId);
  if (actor === undefined || !can(actor.role, 'user:set-role')) {
    throw forbidden('Your account can no longer manage users.');
  }
}

async function lockUser(tx: Transaction, userId: string): Promise<SummaryRow> {
  const [row] = await tx
    .select(summaryColumns)
    .from(users)
    .where(eq(users.id, userId))
    .limit(1)
    .for('update');
  if (row === undefined) throw notFound('No account with that id.');
  return row;
}

export interface CreateUserInput {
  email: string;
  name: string;
  password: string;
  role: Role;
}

/**
 * Create an account the way better-auth does on sign-up (a `users` row plus a
 * `credential` row holding the argon2id hash), with its audit row, atomically.
 */
export async function createUser(
  db: Database,
  context: AuditContext,
  input: CreateUserInput,
): Promise<UserSummary> {
  const email = input.email.trim().toLowerCase();
  // Slow by design; done before the transaction so no lock is held meanwhile.
  const passwordHash = await hashPassword(input.password);
  try {
    return await db.transaction(async (tx) => {
      const id = randomUUID();
      const [row] = await tx
        .insert(users)
        // An admin vouches for the address, so it counts as verified.
        .values({ id, email, name: input.name, role: input.role, emailVerified: true })
        .returning(summaryColumns);
      if (row === undefined) throw new Error('users insert returned no row');
      await tx.insert(accounts).values({
        id: randomUUID(),
        accountId: id,
        providerId: CREDENTIAL_PROVIDER_ID,
        userId: id,
        password: passwordHash,
      });
      await writeAudit(tx, context, {
        action: 'user.create',
        targetType: 'user',
        targetId: id,
        before: null,
        after: { email, name: input.name, role: input.role },
      });
      return toSummary(row);
    });
  } catch (error) {
    if (pgErrorCode(error) === UNIQUE_VIOLATION) {
      throw conflict('An account with this email already exists.');
    }
    throw error;
  }
}

/** Change an account's role. An admin cannot change their own. */
export async function setUserRole(
  db: Database,
  context: AuditContext,
  userId: string,
  role: Role,
): Promise<UserSummary> {
  if (userId === context.actorUserId) {
    throw forbidden('You cannot change your own role. Ask another administrator.');
  }
  return db.transaction(async (tx) => {
    await lockAdminsAndRecheckActor(tx, context);
    const before = await lockUser(tx, userId);
    if (before.role === role) return toSummary(before);
    const [after] = await tx
      .update(users)
      .set({ role, updatedAt: new Date() })
      .where(eq(users.id, userId))
      .returning(summaryColumns);
    if (after === undefined) throw new Error('users update returned no row');
    await writeAudit(tx, context, {
      action: 'user.set_role',
      targetType: 'user',
      targetId: userId,
      before: { role: before.role },
      after: { role },
    });
    return toSummary(after);
  });
}

export interface SetDisabledResult {
  user: UserSummary;
  /** Sessions ended by this call (always 0 when enabling). */
  revokedSessions: number;
  /** False when the account was already in the requested state. */
  changed: boolean;
}

/**
 * Disable (sign-in blocked, every session ended) or re-enable an account.
 * An admin cannot disable themself.
 */
export async function setUserDisabled(
  db: Database,
  context: AuditContext,
  userId: string,
  input: { disabled: boolean; reason?: string | undefined },
): Promise<SetDisabledResult> {
  if (input.disabled && userId === context.actorUserId) {
    throw forbidden('You cannot disable your own account.');
  }
  return db.transaction(async (tx) => {
    await lockAdminsAndRecheckActor(tx, context);
    const before = await lockUser(tx, userId);
    const wasDisabled = before.banned === true;
    if (wasDisabled === input.disabled) {
      return { user: toSummary(before), revokedSessions: 0, changed: false };
    }
    const reason = input.disabled ? (input.reason ?? null) : null;
    const [after] = await tx
      .update(users)
      .set({ banned: input.disabled, banReason: reason, banExpires: null, updatedAt: new Date() })
      .where(eq(users.id, userId))
      .returning(summaryColumns);
    if (after === undefined) throw new Error('users update returned no row');

    let revokedSessions = 0;
    if (input.disabled) {
      const removed = await tx
        .delete(sessions)
        .where(eq(sessions.userId, userId))
        .returning({ id: sessions.id });
      revokedSessions = removed.length;
    }
    await writeAudit(tx, context, {
      action: input.disabled ? 'user.disable' : 'user.enable',
      targetType: 'user',
      targetId: userId,
      before: { disabled: wasDisabled, reason: before.banReason },
      after: input.disabled
        ? { disabled: true, reason, revokedSessions }
        : { disabled: false, reason: null },
    });
    return { user: toSummary(after), revokedSessions, changed: true };
  });
}

/** End every session of an account (it stays enabled and can sign in again). */
export async function revokeUserSessions(
  db: Database,
  context: AuditContext,
  userId: string,
): Promise<{ revokedSessions: number }> {
  return db.transaction(async (tx) => {
    await lockUser(tx, userId);
    const removed = await tx
      .delete(sessions)
      .where(eq(sessions.userId, userId))
      .returning({ id: sessions.id });
    await writeAudit(tx, context, {
      action: 'user.revoke_sessions',
      targetType: 'user',
      targetId: userId,
      before: null,
      after: { revokedSessions: removed.length },
    });
    return { revokedSessions: removed.length };
  });
}

/** One account by id, or null. */
export async function findUser(db: Database, userId: string): Promise<UserSummary | null> {
  const [row] = await db.select(summaryColumns).from(users).where(eq(users.id, userId)).limit(1);
  return row === undefined ? null : toSummary(row);
}

/** Id of the account with this email (case-insensitive), or null. */
export async function findUserIdByEmail(db: Database, email: string): Promise<string | null> {
  const [row] = await db
    .select({ id: users.id })
    .from(users)
    .where(sql`lower(${users.email}) = ${email.trim().toLowerCase()}`)
    .limit(1);
  return row?.id ?? null;
}
