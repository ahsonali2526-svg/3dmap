import { fileURLToPath } from 'node:url';
import { sql } from 'drizzle-orm';
import { drizzle, type NodePgDatabase } from 'drizzle-orm/node-postgres';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import pg from 'pg';

/** Folder holding the SQL migrations and drizzle's journal. */
export const MIGRATIONS_FOLDER = fileURLToPath(new URL('../migrations', import.meta.url));

/** Arbitrary constant: the advisory-lock key that serialises migration runs. */
const MIGRATION_LOCK_KEY = 7_120_316_001;

export interface RunMigrationsOptions {
  url: string;
  /** Override for tests or bundled deployments. Default: this package's `migrations/`. */
  migrationsFolder?: string;
}

export interface RunMigrationsResult {
  /** Migrations applied by this run (0 when the database was already current). */
  applied: number;
  /** Total migrations recorded in the database after the run. */
  total: number;
}

async function countApplied(db: NodePgDatabase): Promise<number> {
  const exists = await db.execute<{ present: boolean }>(
    sql`select to_regclass('drizzle.__drizzle_migrations') is not null as present`,
  );
  if (exists.rows[0]?.present !== true) return 0;
  const count = await db.execute<{ n: number }>(
    sql`select count(*)::int as n from drizzle.__drizzle_migrations`,
  );
  return count.rows[0]?.n ?? 0;
}

/**
 * Apply every pending migration.
 *
 * Safe to run from several containers at once: a session-level advisory lock
 * makes the others wait, after which they find nothing left to do. All pending
 * migrations run in one transaction, so a failure leaves the database as it was.
 */
export async function runMigrations(options: RunMigrationsOptions): Promise<RunMigrationsResult> {
  const client = new pg.Client({
    connectionString: options.url,
    application_name: 'pk3d-migrate',
  });
  await client.connect();
  try {
    const db = drizzle(client);
    await db.execute(sql`select pg_advisory_lock(${MIGRATION_LOCK_KEY})`);
    try {
      const before = await countApplied(db);
      await migrate(db, { migrationsFolder: options.migrationsFolder ?? MIGRATIONS_FOLDER });
      const total = await countApplied(db);
      return { applied: total - before, total };
    } finally {
      await db.execute(sql`select pg_advisory_unlock(${MIGRATION_LOCK_KEY})`);
    }
  } finally {
    await client.end();
  }
}
