import { and, eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { accounts, auditLog, sessions, users } from '@pk3d/db';
import {
  apiErrorSchema,
  listAuditResponseSchema,
  listUsersResponseSchema,
  userResponseSchema,
} from '@pk3d/shared';
import {
  ADMIN,
  ORIGIN,
  createTestApp,
  get,
  hasServices,
  postJson,
  signIn,
  type TestApp,
} from './support/harness';

const EDITOR = { email: 'editor@example.org', password: 'editor password 123', name: 'Ed Itor' };
const VIEWER = { email: 'viewer@example.org', password: 'viewer password 123', name: 'Vi Ewer' };

/** The PostgreSQL error code of a failed query, looking through Drizzle's wrapper. */
async function failureCode(run: () => Promise<unknown>): Promise<string | undefined> {
  try {
    await run();
  } catch (error) {
    let current: unknown = error;
    for (let depth = 0; depth < 5 && current instanceof Error; depth += 1) {
      if ('code' in current && typeof current.code === 'string') return current.code;
      current = current.cause;
    }
    return 'unknown-error';
  }
  return undefined;
}

describe.skipIf(!hasServices)(
  'user administration and audit log (real PostgreSQL + Valkey)',
  () => {
    let t: TestApp;
    let adminCookie: string;
    let adminId: string;
    let editorId: string;
    let viewerId: string;

    beforeAll(async () => {
      t = await createTestApp({ valkeyDb: 4, env: { AUTH_RATE_LIMIT_PER_MINUTE: '200' } });
      adminCookie = await signIn(t.app, ADMIN);
      const [admin] = await t.db.select().from(users);
      adminId = admin?.id ?? '';
    });

    afterAll(async () => {
      await t.close();
    });

    function patchRole(userId: string, role: string, cookie: string) {
      return t.app.inject({
        method: 'PATCH',
        url: `/api/admin/users/${userId}/role`,
        headers: { origin: ORIGIN, cookie },
        payload: { role },
      });
    }

    function auditFor(action: string, targetId: string) {
      return t.db
        .select()
        .from(auditLog)
        .where(and(eq(auditLog.action, action), eq(auditLog.targetId, targetId)));
    }

    it('admin creates an editor: user, credential and audit row, and the editor can sign in', async () => {
      const response = await postJson(
        t.app,
        '/api/admin/users',
        { ...EDITOR, email: 'Editor@Example.org', role: 'editor' },
        adminCookie,
      );
      expect(response.statusCode).toBe(201);
      const { user } = userResponseSchema.parse(response.json());
      expect(user).toMatchObject({ email: EDITOR.email, role: 'editor', disabled: false });
      expect(response.body).not.toMatch(/argon2|password/i);
      editorId = user.id;

      const [account] = await t.db.select().from(accounts).where(eq(accounts.userId, editorId));
      expect(account?.providerId).toBe('credential');
      expect(account?.password).toMatch(/^\$argon2id\$/);

      const audit = await auditFor('user.create', editorId);
      expect(audit).toHaveLength(1);
      expect(audit[0]).toMatchObject({
        actorUserId: adminId,
        actorRole: 'admin',
        before: null,
        after: { email: EDITOR.email, name: EDITOR.name, role: 'editor' },
        ip: '127.0.0.1',
        requestId: response.headers['x-request-id'],
      });
      expect(JSON.stringify(audit[0])).not.toContain(EDITOR.password);

      const me = await get(t.app, '/api/me', await signIn(t.app, EDITOR));
      expect(me.json()).toMatchObject({ user: { role: 'editor' } });
    });

    it('rejects a duplicate email with 409 and writes no audit row for it', async () => {
      const before = await t.db.select().from(auditLog);
      const response = await postJson(
        t.app,
        '/api/admin/users',
        { ...EDITOR, role: 'viewer' },
        adminCookie,
      );
      expect(response.statusCode).toBe(409);
      expect(apiErrorSchema.parse(response.json()).code).toBe('conflict');
      expect(await t.db.select().from(auditLog)).toHaveLength(before.length);
    });

    it('rejects an invalid role and a short password with 422', async () => {
      const response = await postJson(
        t.app,
        '/api/admin/users',
        { email: 'x@example.org', name: 'X', password: 'short', role: 'superuser' },
        adminCookie,
      );
      expect(response.statusCode).toBe(422);
      const paths = apiErrorSchema.parse(response.json()).issues?.map((issue) => issue.path);
      expect(paths?.sort()).toEqual(['body.password', 'body.role']);
    });

    it('a viewer and an editor are forbidden on every admin route; signed-out callers get 401', async () => {
      const created = await postJson(
        t.app,
        '/api/admin/users',
        { ...VIEWER, role: 'viewer' },
        adminCookie,
      );
      viewerId = userResponseSchema.parse(created.json()).user.id;

      for (const account of [VIEWER, EDITOR]) {
        const cookie = await signIn(t.app, account);
        const attempts = [
          await get(t.app, '/api/admin/users', cookie),
          await get(t.app, '/api/admin/audit', cookie),
          await postJson(
            t.app,
            '/api/admin/users',
            { email: 'z@example.org', name: 'Z', password: 'long password 12345', role: 'admin' },
            cookie,
          ),
          await patchRole(viewerId, 'admin', cookie),
          await postJson(t.app, `/api/admin/users/${adminId}/disable`, {}, cookie),
          await postJson(t.app, `/api/admin/users/${adminId}/enable`, undefined, cookie),
          await postJson(t.app, `/api/admin/users/${adminId}/sessions/revoke`, undefined, cookie),
        ];
        for (const response of attempts) {
          expect(response.statusCode, `${account.email} ${response.body}`).toBe(403);
          expect(apiErrorSchema.parse(response.json()).code).toBe('forbidden');
        }
      }
      expect((await get(t.app, '/api/admin/users')).statusCode).toBe(401);
      expect((await get(t.app, '/api/admin/audit')).statusCode).toBe(401);
      expect((await patchRole(viewerId, 'admin', '')).statusCode).toBe(401);

      // Nothing was changed by any of it.
      const [viewer] = await t.db.select().from(users).where(eq(users.id, viewerId));
      expect(viewer?.role).toBe('viewer');
      expect(await t.db.select().from(users)).toHaveLength(3);
    });

    it('a role change takes effect immediately and writes before/after to the audit log', async () => {
      const viewerCookie = await signIn(t.app, VIEWER);
      expect((await get(t.app, '/api/admin/users', viewerCookie)).statusCode).toBe(403);

      const response = await patchRole(viewerId, 'admin', adminCookie);
      expect(response.statusCode).toBe(200);
      expect(response.json()).toMatchObject({ user: { id: viewerId, role: 'admin' } });

      const audit = await auditFor('user.set_role', viewerId);
      expect(audit).toHaveLength(1);
      expect(audit[0]).toMatchObject({
        actorUserId: adminId,
        actorRole: 'admin',
        targetType: 'user',
        before: { role: 'viewer' },
        after: { role: 'admin' },
        requestId: response.headers['x-request-id'],
      });

      // Same session, new role: no re-login needed, no stale cache.
      expect((await get(t.app, '/api/admin/users', viewerCookie)).statusCode).toBe(200);

      // Setting the same role again is a no-op and writes nothing.
      expect((await patchRole(viewerId, 'admin', adminCookie)).statusCode).toBe(200);
      expect(await auditFor('user.set_role', viewerId)).toHaveLength(1);

      expect((await patchRole(viewerId, 'viewer', adminCookie)).statusCode).toBe(200);
      expect(await auditFor('user.set_role', viewerId)).toHaveLength(2);
      expect((await get(t.app, '/api/admin/users', viewerCookie)).statusCode).toBe(403);
    });

    it('an admin cannot change their own role or disable themself; unknown ids are 404', async () => {
      const own = await patchRole(adminId, 'viewer', adminCookie);
      expect(own.statusCode).toBe(403);
      const disable = await postJson(t.app, `/api/admin/users/${adminId}/disable`, {}, adminCookie);
      expect(disable.statusCode).toBe(403);
      const [admin] = await t.db.select().from(users).where(eq(users.id, adminId));
      expect(admin).toMatchObject({ role: 'admin', banned: false });

      expect((await patchRole('no-such-user', 'editor', adminCookie)).statusCode).toBe(404);
    });

    it('rolls the change back when its audit row cannot be written', async () => {
      // Make audit inserts fail for the duration of this test.
      const restore = await t.breakAuditWrites();
      try {
        const response = await patchRole(editorId, 'admin', adminCookie);
        expect(response.statusCode).toBe(500);
        const body = apiErrorSchema.parse(response.json());
        expect(body.code).toBe('internal_error');
        expect(body.message).not.toContain('audit unavailable');
        expect(t.reported).toHaveLength(1);
      } finally {
        await restore();
      }
      const [editor] = await t.db.select().from(users).where(eq(users.id, editorId));
      expect(editor?.role).toBe('editor');
    });

    it('disabling ends every session and blocks sign-in; enabling restores it; both are audited', async () => {
      const editorCookie = await signIn(t.app, EDITOR);
      expect((await get(t.app, '/api/me', editorCookie)).statusCode).toBe(200);

      const disabled = await postJson(
        t.app,
        `/api/admin/users/${editorId}/disable`,
        { reason: 'left the project' },
        adminCookie,
      );
      expect(disabled.statusCode).toBe(200);
      expect(disabled.json()).toMatchObject({
        user: { disabled: true, disabledReason: 'left the project' },
      });
      expect(disabled.json<{ revokedSessions: number }>().revokedSessions).toBeGreaterThanOrEqual(
        1,
      );

      expect(await t.db.select().from(sessions).where(eq(sessions.userId, editorId))).toHaveLength(
        0,
      );
      expect((await get(t.app, '/api/me', editorCookie)).statusCode).toBe(401);
      const blocked = await postJson(t.app, '/api/auth/sign-in/email', EDITOR);
      expect(blocked.statusCode).toBe(403);
      expect(apiErrorSchema.parse(blocked.json()).code).toBe('forbidden');

      const [audit] = await auditFor('user.disable', editorId);
      expect(audit).toMatchObject({
        actorUserId: adminId,
        before: { disabled: false },
        after: { disabled: true, reason: 'left the project' },
      });
      const failed = await t.db
        .select()
        .from(auditLog)
        .where(and(eq(auditLog.action, 'auth.login_failed'), eq(auditLog.targetId, editorId)));
      expect(failed.at(-1)?.after).toMatchObject({ reason: 'BANNED_USER' });

      const enabled = await postJson(
        t.app,
        `/api/admin/users/${editorId}/enable`,
        undefined,
        adminCookie,
      );
      expect(enabled.statusCode).toBe(200);
      expect(enabled.json()).toMatchObject({ user: { disabled: false, disabledReason: null } });
      expect(await auditFor('user.enable', editorId)).toHaveLength(1);
      expect((await postJson(t.app, '/api/auth/sign-in/email', EDITOR)).statusCode).toBe(200);
    });

    it('revokes sessions: the account is signed out everywhere but can sign in again', async () => {
      const first = await signIn(t.app, VIEWER);
      const second = await signIn(t.app, VIEWER);
      const open = await t.db.select().from(sessions).where(eq(sessions.userId, viewerId));

      const response = await postJson(
        t.app,
        `/api/admin/users/${viewerId}/sessions/revoke`,
        undefined,
        adminCookie,
      );
      expect(response.statusCode).toBe(200);
      expect(response.json()).toEqual({ revokedSessions: open.length });
      expect((await get(t.app, '/api/me', first)).statusCode).toBe(401);
      expect((await get(t.app, '/api/me', second)).statusCode).toBe(401);

      const audit = await auditFor('user.revoke_sessions', viewerId);
      expect(audit.at(-1)).toMatchObject({
        actorUserId: adminId,
        after: { revokedSessions: open.length },
      });
      expect((await get(t.app, '/api/me', await signIn(t.app, VIEWER))).statusCode).toBe(200);
    });

    it('lists users with search, role filter and paging', async () => {
      const all = listUsersResponseSchema.parse(
        (await get(t.app, '/api/admin/users', adminCookie)).json(),
      );
      expect(all.total).toBe(3);
      expect(all.items.map((user) => user.email).sort()).toEqual(
        [ADMIN.email, EDITOR.email, VIEWER.email].sort(),
      );

      const editors = listUsersResponseSchema.parse(
        (await get(t.app, '/api/admin/users?role=editor', adminCookie)).json(),
      );
      expect(editors.items.map((user) => user.email)).toEqual([EDITOR.email]);

      const search = listUsersResponseSchema.parse(
        (await get(t.app, '/api/admin/users?search=VI%20EW', adminCookie)).json(),
      );
      expect(search.items.map((user) => user.email)).toEqual([VIEWER.email]);

      // "%" is matched literally, not as a wildcard.
      const literal = listUsersResponseSchema.parse(
        (await get(t.app, '/api/admin/users?search=%25', adminCookie)).json(),
      );
      expect(literal.total).toBe(0);

      const paged = listUsersResponseSchema.parse(
        (await get(t.app, '/api/admin/users?page=2&pageSize=2', adminCookie)).json(),
      );
      expect(paged).toMatchObject({ page: 2, pageSize: 2, total: 3 });
      expect(paged.items).toHaveLength(1);

      expect((await get(t.app, '/api/admin/users?pageSize=0', adminCookie)).statusCode).toBe(422);
    });

    it('serves the audit log newest first, with paging and filters by actor, action and date', async () => {
      const total = (await t.db.select().from(auditLog)).length;
      expect(total).toBeGreaterThan(10);

      // Walk every page with a small limit: no row is skipped or repeated.
      const seen: string[] = [];
      let cursor: string | null = null;
      let previous: string | undefined;
      do {
        const url: string =
          '/api/admin/audit?limit=4' +
          (cursor === null ? '' : `&cursor=${encodeURIComponent(cursor)}`);
        const response = await get(t.app, url, adminCookie);
        expect(response.statusCode).toBe(200);
        const page = listAuditResponseSchema.parse(response.json());
        expect(page.items.length).toBeLessThanOrEqual(4);
        for (const item of page.items) {
          if (previous !== undefined) expect(item.occurredAt <= previous).toBe(true);
          previous = item.occurredAt;
          seen.push(item.id);
        }
        cursor = page.nextCursor;
      } while (cursor !== null);
      expect(seen).toHaveLength(total);
      expect(new Set(seen).size).toBe(total);

      const byAction = listAuditResponseSchema.parse(
        (await get(t.app, '/api/admin/audit?action=user.set_role', adminCookie)).json(),
      );
      expect(byAction.items.length).toBeGreaterThanOrEqual(2);
      expect(byAction.items.every((item) => item.action === 'user.set_role')).toBe(true);
      // Role changes are made by a signed-in admin, whose email is joined in for display.
      expect(byAction.items.every((item) => item.actorEmail?.includes('@') === true)).toBe(true);

      const byActor = listAuditResponseSchema.parse(
        (await get(t.app, `/api/admin/audit?actor=${viewerId}&limit=200`, adminCookie)).json(),
      );
      expect(byActor.items.length).toBeGreaterThanOrEqual(1);
      expect(byActor.items.every((item) => item.actorUserId === viewerId)).toBe(true);

      const future = new Date(Date.now() + 3_600_000).toISOString();
      const past = new Date(Date.now() - 3_600_000).toISOString();
      const none = listAuditResponseSchema.parse(
        (await get(t.app, `/api/admin/audit?from=${future}`, adminCookie)).json(),
      );
      expect(none.items).toEqual([]);
      const window = listAuditResponseSchema.parse(
        (
          await get(t.app, `/api/admin/audit?from=${past}&to=${future}&limit=200`, adminCookie)
        ).json(),
      );
      expect(window.items).toHaveLength(total);
      const before = listAuditResponseSchema.parse(
        (await get(t.app, `/api/admin/audit?to=${past}`, adminCookie)).json(),
      );
      expect(before.items).toEqual([]);

      expect((await get(t.app, '/api/admin/audit?from=yesterday', adminCookie)).statusCode).toBe(
        422,
      );
      expect((await get(t.app, '/api/admin/audit?cursor=garbage', adminCookie)).statusCode).toBe(
        400,
      );
      expect(JSON.stringify(window.items)).not.toMatch(/argon2/);
    });

    it('the audit table rejects UPDATE, DELETE and TRUNCATE', async () => {
      const before = await t.db.select().from(auditLog);
      expect(before.length).toBeGreaterThan(0);

      // The API's own role has no such privilege at all...
      const INSUFFICIENT_PRIVILEGE = '42501';
      expect(await failureCode(() => t.db.update(auditLog).set({ action: 'tampered' }))).toBe(
        INSUFFICIENT_PRIVILEGE,
      );
      expect(await failureCode(() => t.db.delete(auditLog))).toBe(INSUFFICIENT_PRIVILEGE);
      expect(await failureCode(() => t.db.execute(sql`truncate audit_log`))).toBe(
        INSUFFICIENT_PRIVILEGE,
      );
      // ...and cannot switch the triggers off for a transaction (the bypass
      // that worked while the API connected as the owning superuser).
      expect(
        await failureCode(() =>
          t.db.transaction(async (tx) => {
            await tx.execute(sql`set local session_replication_role = replica`);
            await tx.execute(sql`delete from audit_log`);
          }),
        ),
      ).toBe(INSUFFICIENT_PRIVILEGE);

      // The owner is stopped by the triggers.
      const RESTRICT_VIOLATION = '23001';
      await t.asOwner(async (owner) => {
        expect(
          await failureCode(() => owner.query(`update audit_log set action = 'tampered'`)),
        ).toBe(RESTRICT_VIOLATION);
        expect(await failureCode(() => owner.query('delete from audit_log'))).toBe(
          RESTRICT_VIOLATION,
        );
        expect(await failureCode(() => owner.query('truncate audit_log'))).toBe(RESTRICT_VIOLATION);
      });
      const after = await t.db.select().from(auditLog);
      expect(after).toHaveLength(before.length);
      expect(after.some((row) => row.action === 'tampered')).toBe(false);
    });

    it('disables an account when the request has no body and no content-type', async () => {
      const account = { email: 'nobody@example.org', password: 'no body password 123' };
      const created = await postJson(
        t.app,
        '/api/admin/users',
        { ...account, name: 'No Body', role: 'viewer' },
        adminCookie,
      );
      expect(created.statusCode).toBe(201);
      const id = userResponseSchema.parse(created.json()).user.id;
      const cookie = await signIn(t.app, account);
      expect((await get(t.app, '/api/me', cookie)).statusCode).toBe(200);

      // What "curl -X POST" sends: no payload, no content-type header.
      const bare = await t.app.inject({
        method: 'POST',
        url: `/api/admin/users/${id}/disable`,
        headers: { origin: ORIGIN, cookie: adminCookie },
      });
      expect(bare.statusCode).toBe(200);
      expect(bare.json()).toMatchObject({ user: { disabled: true, disabledReason: null } });
      expect((await get(t.app, '/api/me', cookie)).statusCode).toBe(401);

      // The same with an explicit JSON null, and with an empty object.
      await postJson(t.app, `/api/admin/users/${id}/enable`, undefined, adminCookie);
      const jsonNull = await t.app.inject({
        method: 'POST',
        url: `/api/admin/users/${id}/disable`,
        headers: { origin: ORIGIN, cookie: adminCookie, 'content-type': 'application/json' },
        payload: 'null',
      });
      expect(jsonNull.statusCode).toBe(200);

      // A body that is present but wrong is still refused.
      await postJson(t.app, `/api/admin/users/${id}/enable`, undefined, adminCookie);
      const bad = await postJson(
        t.app,
        `/api/admin/users/${id}/disable`,
        { reason: 'x'.repeat(501) },
        adminCookie,
      );
      expect(bad.statusCode).toBe(422);
    });
  },
);
