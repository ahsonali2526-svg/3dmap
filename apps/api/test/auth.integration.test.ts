import { desc, eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { auditLog, sessions, users } from '@pk3d/db';
import { apiErrorSchema, meResponseSchema, permissionsFor } from '@pk3d/shared';
import {
  ADMIN,
  cookiesOf,
  createTestApp,
  get,
  hasServices,
  postJson,
  signIn,
  type TestApp,
} from './support/harness';

describe.skipIf(!hasServices)('authentication (real PostgreSQL + Valkey)', () => {
  let t: TestApp;

  beforeAll(async () => {
    // createTestApp migrates a scratch database and seeds the admin.
    t = await createTestApp({ valkeyDb: 1, env: { AUTH_RATE_LIMIT_PER_MINUTE: '100' } });
  });

  afterAll(async () => {
    await t.close();
  });

  async function auditRows(action: string) {
    return t.db
      .select()
      .from(auditLog)
      .where(eq(auditLog.action, action))
      .orderBy(desc(auditLog.occurredAt));
  }

  it('migrated the schema and seeded exactly one admin', async () => {
    const rows = await t.db.select().from(users);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ email: ADMIN.email, role: 'admin' });
    expect(await auditRows('user.seed_admin')).toHaveLength(1);
  });

  it('rejects /api/me without a session, in the uniform error shape', async () => {
    const response = await get(t.app, '/api/me');
    expect(response.statusCode).toBe(401);
    const body = apiErrorSchema.parse(response.json());
    expect(body.code).toBe('unauthenticated');
    expect(body.requestId).toBe(response.headers['x-request-id']);
  });

  it('signs the seeded admin in with an httpOnly, SameSite=Lax cookie and writes an audit row', async () => {
    const response = await postJson(t.app, '/api/auth/sign-in/email', {
      email: ADMIN.email.toUpperCase(),
      password: ADMIN.password,
    });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({ user: { email: ADMIN.email, role: 'admin' } });
    expect(JSON.stringify(response.json())).not.toMatch(/token|password/i);

    const sessionCookie = response.cookies.find((cookie) => cookie.name.includes('session_token'));
    expect(sessionCookie).toBeDefined();
    expect(sessionCookie).toMatchObject({ httpOnly: true, sameSite: 'Lax', path: '/' });
    // NODE_ENV=test: not Secure. The production case is covered below.
    expect(sessionCookie?.secure).toBeUndefined();

    const [audit] = await auditRows('auth.login');
    expect(audit).toMatchObject({
      actorRole: 'admin',
      targetType: 'user',
      ip: '127.0.0.1',
      requestId: response.headers['x-request-id'],
    });
    expect(audit?.actorUserId).toEqual(expect.any(String));
  });

  it('returns the account and its permissions from /api/me', async () => {
    const cookie = await signIn(t.app, ADMIN);
    const response = await get(t.app, '/api/me', cookie);
    expect(response.statusCode).toBe(200);
    const body = meResponseSchema.parse(response.json());
    expect(body.user).toMatchObject({ email: ADMIN.email, name: ADMIN.name, role: 'admin' });
    expect(body.permissions).toEqual([...permissionsFor('admin')]);
    expect(new Date(body.session.expiresAt).getTime()).toBeGreaterThan(Date.now());
  });

  it('rejects a wrong password with 401 and audits the failure without the password', async () => {
    const response = await postJson(t.app, '/api/auth/sign-in/email', {
      email: ADMIN.email,
      password: 'not the right password',
    });
    expect(response.statusCode).toBe(401);
    expect(apiErrorSchema.parse(response.json()).code).toBe('unauthenticated');
    expect(
      response.cookies.find((cookie) => cookie.name.includes('session_token')),
    ).toBeUndefined();

    const [audit] = await auditRows('auth.login_failed');
    expect(audit).toMatchObject({
      actorUserId: null,
      actorRole: 'anonymous',
      after: { email: ADMIN.email, reason: 'INVALID_EMAIL_OR_PASSWORD' },
    });
    const [admin] = await t.db.select().from(users);
    expect(audit?.targetId).toBe(admin?.id);
    expect(JSON.stringify(audit)).not.toContain('not the right password');
  });

  it('answers an unknown email exactly like a wrong password', async () => {
    const response = await postJson(t.app, '/api/auth/sign-in/email', {
      email: 'nobody@example.org',
      password: 'whatever password 123',
    });
    expect(response.statusCode).toBe(401);
    expect(apiErrorSchema.parse(response.json()).code).toBe('unauthenticated');
    const [audit] = await auditRows('auth.login_failed');
    expect(audit).toMatchObject({ targetId: null, after: { email: 'nobody@example.org' } });
  });

  it('validates the sign-in body (422 with field issues)', async () => {
    const response = await postJson(t.app, '/api/auth/sign-in/email', { email: 'not-an-email' });
    expect(response.statusCode).toBe(422);
    const body = apiErrorSchema.parse(response.json());
    expect(body.code).toBe('validation_failed');
    expect(body.issues?.map((issue) => issue.path).sort()).toEqual(['body.email', 'body.password']);
  });

  it('signs out: the session row is gone, the cookie no longer works, and it is audited', async () => {
    const cookie = await signIn(t.app, ADMIN);
    const before = await t.db.select().from(sessions);

    const response = await postJson(t.app, '/api/auth/sign-out', undefined, cookie);
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ success: true });

    expect(await t.db.select().from(sessions)).toHaveLength(before.length - 1);
    expect((await get(t.app, '/api/me', cookie)).statusCode).toBe(401);
    const [audit] = await auditRows('auth.logout');
    expect(audit).toMatchObject({ actorRole: 'admin', targetType: 'user' });

    // Signing out again (no session) still succeeds and writes nothing more.
    const again = await postJson(t.app, '/api/auth/sign-out', undefined, cookie);
    expect(again.statusCode).toBe(200);
    expect(await auditRows('auth.logout')).toHaveLength(1);
  });

  it('refuses self-registration by default (ALLOW_SIGNUP unset)', async () => {
    const response = await postJson(t.app, '/api/auth/sign-up/email', {
      email: 'newcomer@example.org',
      password: 'a long enough password',
      name: 'Newcomer',
    });
    expect(response.statusCode).toBe(403);
    expect(apiErrorSchema.parse(response.json()).code).toBe('forbidden');
    expect(await t.db.select().from(users)).toHaveLength(1);
  });

  it('does not expose better-auth endpoints that were not mounted', async () => {
    const cookie = await signIn(t.app, ADMIN);
    for (const path of ['/api/auth/admin/list-users', '/api/auth/get-session', '/api/auth/ok']) {
      expect((await get(t.app, path, cookie)).statusCode, path).toBe(404);
    }
    const setRole = await postJson(
      t.app,
      '/api/auth/admin/set-role',
      { userId: 'x', role: 'admin' },
      cookie,
    );
    expect(setRole.statusCode).toBe(404);
    expect(apiErrorSchema.parse(setRole.json()).code).toBe('not_found');
  });

  it('rejects a state-changing request from a foreign origin', async () => {
    const response = await postJson(
      t.app,
      '/api/auth/sign-in/email',
      { email: ADMIN.email, password: ADMIN.password },
      undefined,
      { origin: 'https://evil.example' },
    );
    expect(response.statusCode).toBe(403);
    expect(apiErrorSchema.parse(response.json()).code).toBe('forbidden');
  });

  it('changes the password, audits it, and the old password stops working', async () => {
    // A dedicated account so the shared admin password stays valid for other tests.
    const adminCookie = await signIn(t.app, ADMIN);
    const account = { email: 'pw@example.org', password: 'first password 12345' };
    const created = await postJson(
      t.app,
      '/api/admin/users',
      { ...account, name: 'Pw', role: 'viewer' },
      adminCookie,
    );
    expect(created.statusCode).toBe(201);
    const cookie = await signIn(t.app, account);

    const wrong = await postJson(
      t.app,
      '/api/auth/change-password',
      { currentPassword: 'wrong wrong wrong', newPassword: 'second password 12345' },
      cookie,
    );
    expect(wrong.statusCode).toBe(400);
    expect(await auditRows('auth.password_change_failed')).toHaveLength(1);

    const changed = await postJson(
      t.app,
      '/api/auth/change-password',
      { currentPassword: account.password, newPassword: 'second password 12345' },
      cookie,
    );
    expect(changed.statusCode).toBe(200);
    const [audit] = await auditRows('auth.password_change');
    expect(audit).toMatchObject({ actorRole: 'viewer', after: { revokeOtherSessions: true } });
    expect(JSON.stringify(await t.db.select().from(auditLog))).not.toContain('second password');

    // The session cookie issued by the change keeps working.
    const fresh = cookiesOf(changed);
    expect((await get(t.app, '/api/me', fresh === '' ? cookie : fresh)).statusCode).toBe(200);

    expect((await postJson(t.app, '/api/auth/sign-in/email', account)).statusCode).toBe(401);
    expect(
      (
        await postJson(t.app, '/api/auth/sign-in/email', {
          email: account.email,
          password: 'second password 12345',
        })
      ).statusCode,
    ).toBe(200);
  });
});

describe.skipIf(!hasServices)('self-registration with ALLOW_SIGNUP=true', () => {
  let t: TestApp;

  beforeAll(async () => {
    t = await createTestApp({ valkeyDb: 2, env: { ALLOW_SIGNUP: 'true' } });
  });

  afterAll(async () => {
    await t.close();
  });

  it('creates a VIEWER, signs it in, and ignores a role in the body', async () => {
    const response = await postJson(t.app, '/api/auth/sign-up/email', {
      email: 'Visitor@Example.org',
      password: 'a long enough password',
      name: 'Visitor',
      role: 'admin',
    });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({
      user: { email: 'visitor@example.org', role: 'viewer' },
    });

    const [row] = await t.db.select().from(users).where(eq(users.email, 'visitor@example.org'));
    expect(row?.role).toBe('viewer');

    const me = await get(t.app, '/api/me', cookiesOf(response));
    expect(me.statusCode).toBe(200);
    expect(meResponseSchema.parse(me.json()).permissions).toEqual([...permissionsFor('viewer')]);

    const audit = await t.db.select().from(auditLog).where(eq(auditLog.action, 'user.signup'));
    expect(audit).toHaveLength(1);
    expect(audit[0]).toMatchObject({ actorUserId: row?.id, actorRole: 'viewer' });
  });

  it('answers 409 for an email that is already registered', async () => {
    const response = await postJson(t.app, '/api/auth/sign-up/email', {
      email: 'visitor@example.org',
      password: 'another long password',
      name: 'Visitor Again',
    });
    expect(response.statusCode).toBe(409);
    expect(apiErrorSchema.parse(response.json()).code).toBe('conflict');
  });

  it('rejects a password shorter than the minimum', async () => {
    const response = await postJson(t.app, '/api/auth/sign-up/email', {
      email: 'short@example.org',
      password: 'short',
      name: 'Short',
    });
    expect(response.statusCode).toBe(422);
  });

  describe('when the audit row cannot be written', () => {
    let restore: () => Promise<void>;

    beforeAll(async () => {
      restore = await t.breakAuditWrites();
    });

    afterAll(async () => {
      await restore();
    });

    it('sign-in fails with 500, hands out no cookie and leaves no session behind', async () => {
      const before = await t.db.select().from(sessions);
      const response = await postJson(t.app, '/api/auth/sign-in/email', ADMIN);
      expect(response.statusCode).toBe(500);
      expect(apiErrorSchema.parse(response.json()).code).toBe('internal_error');
      expect(response.body).not.toContain('audit unavailable');
      expect(response.cookies).toEqual([]);
      expect(await t.db.select().from(sessions)).toHaveLength(before.length);
    });

    it('sign-up fails with 500 and the account it created is removed again', async () => {
      const response = await postJson(t.app, '/api/auth/sign-up/email', {
        email: 'unaudited@example.org',
        password: 'a long enough password',
        name: 'Unaudited',
      });
      expect(response.statusCode).toBe(500);
      expect(response.cookies).toEqual([]);
      expect(
        await t.db.select().from(users).where(eq(users.email, 'unaudited@example.org')),
      ).toEqual([]);
    });
  });

  it('works again once audit rows can be written, including for the address that failed', async () => {
    expect((await postJson(t.app, '/api/auth/sign-in/email', ADMIN)).statusCode).toBe(200);
    const response = await postJson(t.app, '/api/auth/sign-up/email', {
      email: 'unaudited@example.org',
      password: 'a long enough password',
      name: 'Audited After All',
    });
    expect(response.statusCode).toBe(200);
  });
});

describe.skipIf(!hasServices)('cookies in production', () => {
  let t: TestApp;

  beforeAll(async () => {
    t = await createTestApp({
      valkeyDb: 3,
      env: { NODE_ENV: 'production', PUBLIC_URL: 'https://map.example.org' },
    });
  });

  afterAll(async () => {
    await t.close();
  });

  it('marks the session cookie Secure and sends HSTS', async () => {
    const response = await t.app.inject({
      method: 'POST',
      url: '/api/auth/sign-in/email',
      headers: { origin: 'https://map.example.org' },
      payload: { email: ADMIN.email, password: ADMIN.password },
    });
    expect(response.statusCode).toBe(200);
    const sessionCookie = response.cookies.find((cookie) => cookie.name.includes('session_token'));
    expect(sessionCookie).toMatchObject({ httpOnly: true, secure: true, sameSite: 'Lax' });
    expect(sessionCookie?.name.startsWith('__Secure-')).toBe(true);
    expect(response.headers['strict-transport-security']).toContain('max-age=');

    const me = await t.app.inject({
      method: 'GET',
      url: '/api/me',
      headers: { cookie: cookiesOf(response) },
    });
    expect(me.statusCode).toBe(200);
  });

  it('requires an administrator for the API docs', async () => {
    expect((await get(t.app, '/api/docs/json')).statusCode).toBe(401);
    const cookie = cookiesOf(
      await t.app.inject({
        method: 'POST',
        url: '/api/auth/sign-in/email',
        headers: { origin: 'https://map.example.org' },
        payload: { email: ADMIN.email, password: ADMIN.password },
      }),
    );
    expect((await get(t.app, '/api/docs/json', cookie)).statusCode).toBe(200);
  });
});
