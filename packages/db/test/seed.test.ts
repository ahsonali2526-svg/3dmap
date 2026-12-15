import { betterAuth } from 'better-auth';
import { drizzleAdapter } from 'better-auth/adapters/drizzle';
import { admin } from 'better-auth/plugins';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { hashPassword, verifyPassword } from '../src/password';
import { accounts, auditLog, authSchema, sessions, users } from '../src/schema/index';
import { seedAdmin } from '../src/seed';
import { createScratchDatabase, hasTestDatabase, type ScratchDatabase } from './helpers';

const EMAIL = 'first.admin@example.org';
const PASSWORD = 'correct horse battery staple';

describe.skipIf(!hasTestDatabase)('seedAdmin (live database)', () => {
  let scratch: ScratchDatabase;

  beforeAll(async () => {
    scratch = await createScratchDatabase({ migrate: true });
  });

  afterAll(async () => {
    await scratch.destroy();
  });

  it('creates the admin, a credential account and an audit row', async () => {
    const result = await seedAdmin(scratch.db, {
      email: 'First.Admin@Example.org',
      password: PASSWORD,
      name: 'First Admin',
    });
    expect(result.status).toBe('created');

    const [user] = await scratch.db.select().from(users);
    expect(user).toMatchObject({
      id: result.userId,
      email: EMAIL,
      name: 'First Admin',
      role: 'admin',
      emailVerified: true,
    });

    const [account] = await scratch.db.select().from(accounts);
    expect(account).toMatchObject({
      userId: result.userId,
      accountId: result.userId,
      providerId: 'credential',
    });
    expect(account?.password).toMatch(/^\$argon2id\$/);
    expect(await verifyPassword({ hash: account?.password ?? '', password: PASSWORD })).toBe(true);

    const audit = await scratch.db.select().from(auditLog);
    expect(audit).toHaveLength(1);
    expect(audit[0]).toMatchObject({
      actorUserId: null,
      actorRole: 'system',
      action: 'user.seed_admin',
      targetType: 'user',
      targetId: result.userId,
      before: null,
      after: { email: EMAIL, name: 'First Admin', role: 'admin' },
    });
    expect(JSON.stringify(audit[0])).not.toContain('argon2');
    expect(JSON.stringify(audit[0])).not.toContain(PASSWORD);
  });

  it('is idempotent: a second run changes nothing, even with a new password', async () => {
    const [before] = await scratch.db.select().from(accounts);
    const result = await seedAdmin(scratch.db, {
      email: EMAIL.toUpperCase(),
      password: 'a completely different password',
      name: 'Someone Else',
    });
    expect(result.status).toBe('exists');
    expect(result).toMatchObject({ role: 'admin' });

    expect(await scratch.db.select().from(users)).toHaveLength(1);
    const after = await scratch.db.select().from(accounts);
    expect(after).toHaveLength(1);
    expect(after[0]?.password).toBe(before?.password);
    expect((await scratch.db.select().from(users))[0]?.name).toBe('First Admin');
    expect(await scratch.db.select().from(auditLog)).toHaveLength(1);
  });

  it('creates exactly one account when run concurrently', async () => {
    const input = { email: 'race@example.org', password: PASSWORD, name: 'Race' };
    const results = await Promise.all([
      seedAdmin(scratch.db, input),
      seedAdmin(scratch.db, input),
      seedAdmin(scratch.db, input),
    ]);
    expect(results.filter((result) => result.status === 'created')).toHaveLength(1);
    const rows = await scratch.db
      .select()
      .from(users)
      .where(sql`${users.email} = 'race@example.org'`);
    expect(rows).toHaveLength(1);
  });

  it('does not promote or alter an existing non-admin account', async () => {
    await scratch.db
      .insert(users)
      .values({ id: 'viewer-1', name: 'Viewer', email: 'viewer@example.org', role: 'viewer' });
    const result = await seedAdmin(scratch.db, {
      email: 'viewer@example.org',
      password: PASSWORD,
      name: 'Viewer',
    });
    expect(result).toEqual({ status: 'exists', userId: 'viewer-1', role: 'viewer' });
    const [row] = await scratch.db
      .select()
      .from(users)
      .where(sql`${users.id} = 'viewer-1'`);
    expect(row?.role).toBe('viewer');
  });

  it('the seeded admin can sign in through better-auth', async () => {
    const auth = betterAuth({
      baseURL: 'http://localhost:3000',
      secret: 'test-secret-test-secret-test-secret-1234',
      database: drizzleAdapter(scratch.db, { provider: 'pg', schema: authSchema }),
      emailAndPassword: {
        enabled: true,
        password: { hash: hashPassword, verify: verifyPassword },
      },
      plugins: [admin({ defaultRole: 'viewer', adminRoles: ['admin'] })],
    });

    const signedIn = await auth.api.signInEmail({ body: { email: EMAIL, password: PASSWORD } });
    expect(signedIn.user.email).toBe(EMAIL);
    expect(signedIn.token).toEqual(expect.any(String));

    const stored = await scratch.db.select().from(sessions);
    expect(stored).toHaveLength(1);
    expect(stored[0]?.token).toBe(signedIn.token);

    const [owner] = await scratch.db
      .select({ role: users.role })
      .from(users)
      .where(sql`${users.id} = ${stored[0]?.userId ?? ''}`);
    expect(owner?.role).toBe('admin');

    await expect(
      auth.api.signInEmail({ body: { email: EMAIL, password: 'wrong password!!' } }),
    ).rejects.toThrow();
  });
});
