import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { recordAudit } from '../src/audit';
import { runMigrations } from '../src/migrate';
import { auditLog, users } from '../src/schema/index';
import {
  createScratchDatabase,
  failureCode,
  hasTestDatabase,
  type ScratchDatabase,
} from './helpers';

const RESTRICT_VIOLATION = '23001';
const UNIQUE_VIOLATION = '23505';
const CHECK_VIOLATION = '23514';

describe.skipIf(!hasTestDatabase)('migrations (live database)', () => {
  let scratch: ScratchDatabase;

  beforeAll(async () => {
    scratch = await createScratchDatabase({ migrate: false });
  });

  afterAll(async () => {
    await scratch.destroy();
  });

  it('apply from an empty database, then report nothing to do', async () => {
    const first = await runMigrations({ url: scratch.url });
    expect(first.applied).toBe(5);
    expect(first.total).toBe(5);

    const second = await runMigrations({ url: scratch.url });
    expect(second).toEqual({ applied: 0, total: 5 });
  });

  it('are safe to run concurrently', async () => {
    const results = await Promise.all([
      runMigrations({ url: scratch.url }),
      runMigrations({ url: scratch.url }),
      runMigrations({ url: scratch.url }),
    ]);
    for (const result of results) expect(result).toEqual({ applied: 0, total: 5 });
  });

  it('enable PostGIS', async () => {
    const version = await scratch.db.execute<{ version: string }>(
      sql`select postgis_lib_version() as version`,
    );
    expect(version.rows[0]?.version).toMatch(/^\d+\.\d+/);

    const distance = await scratch.db.execute<{ km: number }>(sql`
      select round(st_distance(
        st_setsrid(st_makepoint(73.0479, 33.6844), 4326)::geography,
        st_setsrid(st_makepoint(67.0011, 24.8607), 4326)::geography
      ) / 1000)::int as km`);
    // Islamabad to Karachi, great-circle: about 1,140 km.
    expect(distance.rows[0]?.km).toBeGreaterThan(1100);
    expect(distance.rows[0]?.km).toBeLessThan(1180);
  });

  it('create the auth tables, audit_log and the geodata tables', async () => {
    const tables = await scratch.db.execute<{ table_name: string }>(sql`
      select table_name from information_schema.tables
      where table_schema = 'public' and table_type = 'BASE TABLE'
        and table_name <> 'spatial_ref_sys'
      order by table_name`);
    expect(tables.rows.map((row) => row.table_name)).toEqual([
      'accounts',
      'admin_units',
      'audit_log',
      'geodata_loads',
      'places',
      'sessions',
      'users',
      'verifications',
    ]);
  });

  it('enforce one account per email, case-insensitively, and a valid role', async () => {
    await scratch.db.insert(users).values({ id: 'u1', name: 'One', email: 'one@example.org' });
    const [row] = await scratch.db
      .select()
      .from(users)
      .where(sql`${users.id} = 'u1'`);
    expect(row?.role).toBe('viewer');
    expect(row?.banned).toBe(false);

    expect(
      await failureCode(() =>
        scratch.db.insert(users).values({ id: 'u2', name: 'Dup', email: 'ONE@example.org' }),
      ),
    ).toBe(UNIQUE_VIOLATION);
    expect(
      await failureCode(() =>
        scratch.db
          .insert(users)
          .values({ id: 'u3', name: 'Bad', email: 'bad@example.org', role: 'superuser' }),
      ),
    ).toBe(CHECK_VIOLATION);
  });

  describe('audit_log', () => {
    let id: string;

    beforeAll(async () => {
      id = await recordAudit(scratch.db, {
        actorUserId: 'u1',
        actorRole: 'admin',
        action: 'user.set_role',
        targetType: 'user',
        targetId: 'u9',
        before: { role: 'viewer' },
        after: { role: 'editor' },
        ip: '203.0.113.7',
        userAgent: 'vitest',
        requestId: 'req-123',
      });
    });

    it('stores every column', async () => {
      const [row] = await scratch.db
        .select()
        .from(auditLog)
        .where(sql`${auditLog.id} = ${id}`);
      expect(row).toMatchObject({
        actorUserId: 'u1',
        actorRole: 'admin',
        action: 'user.set_role',
        targetType: 'user',
        targetId: 'u9',
        before: { role: 'viewer' },
        after: { role: 'editor' },
        ip: '203.0.113.7',
        userAgent: 'vitest',
        requestId: 'req-123',
      });
      expect(row?.occurredAt).toBeInstanceOf(Date);
    });

    it('rejects UPDATE', async () => {
      expect(
        await failureCode(() =>
          scratch.db.execute(sql`update audit_log set action = 'tampered' where id = ${id}`),
        ),
      ).toBe(RESTRICT_VIOLATION);
    });

    it('rejects DELETE', async () => {
      expect(
        await failureCode(() => scratch.db.execute(sql`delete from audit_log where id = ${id}`)),
      ).toBe(RESTRICT_VIOLATION);
    });

    it('rejects TRUNCATE', async () => {
      expect(await failureCode(() => scratch.db.execute(sql`truncate audit_log`))).toBe(
        RESTRICT_VIOLATION,
      );
    });

    it('still holds the original row afterwards', async () => {
      const rows = await scratch.db
        .select()
        .from(auditLog)
        .where(sql`${auditLog.id} = ${id}`);
      expect(rows).toHaveLength(1);
      expect(rows[0]?.action).toBe('user.set_role');
    });

    it('rejects an unknown actor role and a blank action', async () => {
      expect(
        await failureCode(() =>
          scratch.db.execute(
            sql`insert into audit_log (actor_role, action) values ('root', 'x.y')`,
          ),
        ),
      ).toBe(CHECK_VIOLATION);
      expect(
        await failureCode(() =>
          scratch.db.execute(
            sql`insert into audit_log (actor_role, action) values ('system', ' ')`,
          ),
        ),
      ).toBe(CHECK_VIOLATION);
    });

    it('survives deletion of the acting user (no foreign key)', async () => {
      await scratch.db.execute(sql`delete from users where id = 'u1'`);
      const rows = await scratch.db
        .select()
        .from(auditLog)
        .where(sql`${auditLog.id} = ${id}`);
      expect(rows[0]?.actorUserId).toBe('u1');
    });

    it('rolls back with the transaction that wrote it', async () => {
      await expect(
        scratch.db.transaction(async (tx) => {
          await recordAudit(tx, {
            actorUserId: null,
            actorRole: 'system',
            action: 'test.rollback',
          });
          throw new Error('abort');
        }),
      ).rejects.toThrow('abort');
      const rows = await scratch.db
        .select()
        .from(auditLog)
        .where(sql`${auditLog.action} = 'test.rollback'`);
      expect(rows).toHaveLength(0);
    });
  });
});
