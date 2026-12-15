import { randomUUID } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { recordAudit } from './audit';
import type { Database } from './client';
import { hashPassword } from './password';
import { accounts, users } from './schema/auth';

/** better-auth's provider id for email + password accounts. */
export const CREDENTIAL_PROVIDER_ID = 'credential';

export interface SeedAdminInput {
  email: string;
  password: string;
  name: string;
}

export type SeedAdminResult =
  | { status: 'created'; userId: string }
  /** An account with this email already exists; nothing was changed. */
  | { status: 'exists'; userId: string; role: string };

/**
 * Create the first administrator if no account has this email.
 *
 * Idempotent and conservative: an existing account is never modified (not its
 * password, not its role), so re-running the seed on every deploy is safe.
 *
 * Writes exactly what better-auth itself writes on sign-up (a `users` row plus a
 * `credential` row in `accounts` holding the argon2id hash), in one transaction
 * with an `audit_log` entry. `test/seed.test.ts` signs in through better-auth
 * with the seeded account to prove the two stay compatible.
 */
export async function seedAdmin(db: Database, input: SeedAdminInput): Promise<SeedAdminResult> {
  const email = input.email.trim().toLowerCase();
  // Hash outside the transaction: it is slow by design and needs no lock.
  const passwordHash = await hashPassword(input.password);

  return db.transaction(async (tx) => {
    const userId = randomUUID();
    const inserted = await tx
      .insert(users)
      .values({ id: userId, name: input.name, email, emailVerified: true, role: 'admin' })
      // The id is fresh, so the only possible conflict is the unique index on
      // lower(email): the account exists, or a concurrent seed got there first.
      .onConflictDoNothing()
      .returning({ id: users.id });

    if (inserted.length === 0) {
      const [existing] = await tx
        .select({ id: users.id, role: users.role })
        .from(users)
        .where(sql`lower(${users.email}) = ${email}`)
        .limit(1);
      if (existing === undefined) {
        throw new Error('Admin seed: insert was skipped but no account with that email exists');
      }
      return { status: 'exists', userId: existing.id, role: existing.role };
    }

    await tx.insert(accounts).values({
      id: randomUUID(),
      accountId: userId,
      providerId: CREDENTIAL_PROVIDER_ID,
      userId,
      password: passwordHash,
    });

    await recordAudit(tx, {
      actorUserId: null,
      actorRole: 'system',
      action: 'user.seed_admin',
      targetType: 'user',
      targetId: userId,
      before: null,
      after: { email, name: input.name, role: 'admin' },
    });

    return { status: 'created', userId };
  });
}
