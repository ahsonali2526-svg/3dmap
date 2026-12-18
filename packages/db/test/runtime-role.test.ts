import { sql } from 'drizzle-orm';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { APP_DATABASE_ROLE, inspectRole, provisionAppRole, roleProblems } from '../src/app-role';
import { recordAudit } from '../src/audit';
import { createDatabase, type DatabaseHandle } from '../src/client';
import { users } from '../src/schema/index';
import { seedAdmin } from '../src/seed';
import { TEST_APP_ROLE_PASSWORD } from '../src/testing';
import {
  createScratchDatabase,
  failureCode,
  hasTestDatabase,
  TEST_DATABASE_URL,
  type ScratchDatabase,
} from './helpers';

const INSUFFICIENT_PRIVILEGE = '42501';
const RESTRICT_VIOLATION = '23001';
const INVALID_PASSWORD = '28P01';

/**
 * The application connects as `pk3d_app` (migration 0003), never as the role
 * that owns the schema. These tests connect exactly as the application does
 * and try every way of rewriting the audit log that worked before that
 * migration, when the apps ran as the owning superuser.
 */
describe.skipIf(!hasTestDatabase)('the application role (live database)', () => {
  let scratch: ScratchDatabase;
  let app: DatabaseHandle;
  let auditId: string;

  beforeAll(async () => {
    scratch = await createScratchDatabase({ migrate: true });
    app = createDatabase({ url: scratch.appUrl, max: 2, applicationName: 'pk3d-test-app-role' });
    auditId = await recordAudit(app.db, {
      actorUserId: null,
      actorRole: 'system',
      action: 'test.app_role',
      ip: '203.0.113.7',
    });
  });

  afterAll(async () => {
    await app.close();
    await scratch.destroy();
  });

  const run = (statement: string) => failureCode(() => app.pool.query(statement));

  it('is who the connection says, without superuser or any other special attribute', async () => {
    const result = await app.pool.query<{
      role: string;
      rolsuper: boolean;
      rolcreatedb: boolean;
      rolcreaterole: boolean;
      rolreplication: boolean;
      rolbypassrls: boolean;
    }>(`select current_user::text as role, rolsuper, rolcreatedb, rolcreaterole, rolreplication, rolbypassrls
        from pg_roles where rolname = current_user`);
    expect(result.rows[0]).toEqual({
      role: APP_DATABASE_ROLE,
      rolsuper: false,
      rolcreatedb: false,
      rolcreaterole: false,
      rolreplication: false,
      rolbypassrls: false,
    });
  });

  it('passes the start-up inspection, which the owning role fails', async () => {
    const facts = await inspectRole(app.pool);
    expect(facts).toEqual({
      role: APP_DATABASE_ROLE,
      superuser: false,
      ownsAuditLog: false,
      canRewriteAuditLog: false,
    });
    expect(roleProblems(facts)).toEqual([]);

    const ownerFacts = await inspectRole(scratch.pool);
    expect(ownerFacts.ownsAuditLog).toBe(true);
    expect(roleProblems(ownerFacts)).not.toEqual([]);
  });

  it('can do the ordinary work: read and write accounts, append and read audit rows', async () => {
    await app.db.insert(users).values({ id: 'r1', name: 'One', email: 'r1@example.org' });
    await app.db
      .update(users)
      .set({ name: 'Renamed' })
      .where(sql`${users.id} = 'r1'`);
    const rows = await app.db
      .select()
      .from(users)
      .where(sql`${users.id} = 'r1'`);
    expect(rows[0]?.name).toBe('Renamed');
    await app.db.delete(users).where(sql`${users.id} = 'r1'`);

    const audit = await app.pool.query('select action from audit_log where id = $1', [auditId]);
    expect(audit.rows).toEqual([{ action: 'test.app_role' }]);
  });

  it('can run the admin seed (what "pnpm db:seed" does with DATABASE_URL)', async () => {
    const result = await seedAdmin(app.db, {
      email: 'seeded@example.org',
      password: 'a long enough password',
      name: 'Seeded',
    });
    expect(result.status).toBe('created');
  });

  it('has row access to every application table, and to no more of audit_log than INSERT and SELECT', async () => {
    const grants = await scratch.pool.query<{ table_name: string; privileges: string[] }>(
      `select c.relname::text as table_name,
              array(select p from unnest(array['SELECT','INSERT','UPDATE','DELETE','TRUNCATE','REFERENCES','TRIGGER']) p
                    where has_table_privilege($1, c.oid, p)) as privileges
       from pg_class c join pg_namespace n on n.oid = c.relnamespace
       where n.nspname = 'public' and c.relkind = 'r' and c.relname <> 'spatial_ref_sys'
       order by c.relname`,
      [APP_DATABASE_ROLE],
    );
    const rowAccess = ['SELECT', 'INSERT', 'UPDATE', 'DELETE'];
    // Every table must be granted to the application role by the migration
    // that creates it (there are no default privileges, see 0003): a table
    // missing its GRANT fails here. One that must be append-only gets its own
    // entry, like audit_log.
    // The geodata tables (0004) are written by the loader as the owner; the
    // application only reads them.
    const expected: Record<string, string[]> = {
      audit_log: ['SELECT', 'INSERT'],
      geodata_loads: ['SELECT'],
      places: ['SELECT'],
      admin_units: ['SELECT'],
    };
    for (const row of grants.rows) {
      expect(row.privileges, row.table_name).toEqual(expected[row.table_name] ?? rowAccess);
    }
    expect(grants.rows.map((row) => row.table_name)).toContain('audit_log');

    // Nothing is granted by default to tables created later (which is also
    // what "pg_restore --clean" does to every table).
    const defaults = await scratch.pool.query('select 1 from pg_default_acl');
    expect(defaults.rows).toEqual([]);
  });

  it('cannot UPDATE, DELETE or TRUNCATE audit rows', async () => {
    expect(await run(`update audit_log set ip = '10.0.0.1'`)).toBe(INSUFFICIENT_PRIVILEGE);
    expect(await run(`delete from audit_log`)).toBe(INSUFFICIENT_PRIVILEGE);
    expect(await run(`truncate audit_log`)).toBe(INSUFFICIENT_PRIVILEGE);
  });

  it('cannot switch the triggers off with session_replication_role (the reported bypass)', async () => {
    expect(await run(`set session_replication_role = replica`)).toBe(INSUFFICIENT_PRIVILEGE);

    const client = await app.pool.connect();
    try {
      await client.query('begin');
      const code = await failureCode(() =>
        client.query('set local session_replication_role = replica'),
      );
      expect(code).toBe(INSUFFICIENT_PRIVILEGE);
      await client.query('rollback');
    } finally {
      client.release();
    }
  });

  it('cannot drop, disable or replace the triggers, nor take the table over', async () => {
    for (const statement of [
      'drop trigger audit_log_no_update_delete on audit_log',
      'alter table audit_log disable trigger all',
      'alter table audit_log disable trigger audit_log_no_update_delete',
      `create or replace function audit_log_reject_mutation() returns trigger language plpgsql as $$ begin return old; end; $$`,
      'drop function audit_log_reject_mutation() cascade',
      `alter table audit_log owner to ${APP_DATABASE_ROLE}`,
      'drop table audit_log',
      'alter table audit_log rename to audit_log_old',
    ]) {
      expect(await run(statement), statement).toBe(INSUFFICIENT_PRIVILEGE);
    }
    // GRANT by a role without the grant option is not an error in PostgreSQL
    // (only a warning), so check its effect: nothing was granted.
    await app.pool.query(`grant delete, update on audit_log to ${APP_DATABASE_ROLE}`);
    expect((await inspectRole(app.pool)).canRewriteAuditLog).toBe(false);
  });

  it('cannot create objects, become another role, or use superuser features', async () => {
    for (const statement of [
      'create table public.scratch_by_app (id int)',
      'create schema app_owned',
      `alter role ${APP_DATABASE_ROLE} superuser`,
      'create role app_made_role superuser',
      `copy (select 1) to program 'true'`,
      `select pg_read_file('/etc/passwd')`,
      'select * from drizzle.__drizzle_migrations',
    ]) {
      expect(await run(statement), statement).toBe(INSUFFICIENT_PRIVILEGE);
    }
    const owner = new URL(scratch.url).username;
    expect(await run(`set role "${owner}"`)).toBe(INSUFFICIENT_PRIVILEGE);
  });

  it('leaves both triggers in place and enabled, and the row untouched', async () => {
    const triggers = await scratch.pool.query<{ tgname: string; tgenabled: string }>(
      `select tgname::text, tgenabled::text from pg_trigger
       where tgrelid = 'public.audit_log'::regclass and not tgisinternal order by tgname`,
    );
    expect(triggers.rows).toEqual([
      { tgname: 'audit_log_no_truncate', tgenabled: 'O' },
      { tgname: 'audit_log_no_update_delete', tgenabled: 'O' },
    ]);
    const rows = await scratch.pool.query('select host(ip) as ip from audit_log where id = $1', [
      auditId,
    ]);
    expect(rows.rows).toEqual([{ ip: '203.0.113.7' }]);
  });

  it('even the owner is stopped by the triggers unless it goes out of its way', async () => {
    expect(await failureCode(() => scratch.pool.query('delete from audit_log'))).toBe(
      RESTRICT_VIOLATION,
    );
  });

  it('gets its password from provisionAppRole, which also rotates it', async () => {
    if (TEST_DATABASE_URL === undefined) throw new Error('TEST_DATABASE_URL is not set');
    const connect = async (password: string): Promise<string | undefined> => {
      const url = new URL(scratch.appUrl);
      url.password = password;
      const client = new pg.Client({ connectionString: url.toString() });
      client.on('error', () => undefined);
      return failureCode(async () => {
        try {
          await client.connect();
        } finally {
          await client.end().catch(() => undefined);
        }
      });
    };
    expect(await connect(TEST_APP_ROLE_PASSWORD)).toBeUndefined();
    expect(await connect('not the password')).toBe(INVALID_PASSWORD);
    // Idempotent, and safe to run from several places at once (roles are cluster-wide).
    await Promise.all(
      [1, 2, 3, 4].map(() =>
        provisionAppRole({ ownerUrl: scratch.url, password: TEST_APP_ROLE_PASSWORD }),
      ),
    );
    expect(await connect(TEST_APP_ROLE_PASSWORD)).toBeUndefined();
  });
});
