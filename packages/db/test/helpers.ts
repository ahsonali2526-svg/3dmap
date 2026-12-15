import { randomBytes } from 'node:crypto';
import pg from 'pg';
import { createDatabase, type DatabaseHandle } from '../src/client';
import { runMigrations } from '../src/migrate';
import { testAppRoleUrl } from '../src/testing';

/**
 * Integration tests need a PostgreSQL server with PostGIS available and a role
 * that may create databases. Point TEST_DATABASE_URL at it, e.g.
 *   TEST_DATABASE_URL=postgres://pk3d:pk3d@localhost:5432/postgres pnpm test
 * Without it, test/global-setup.ts starts a throwaway Docker container and sets
 * the variable. Only with neither are these tests skipped (reported as skipped;
 * an error in CI).
 */
export const TEST_DATABASE_URL: string | undefined =
  process.env['TEST_DATABASE_URL']?.trim() === '' ? undefined : process.env['TEST_DATABASE_URL'];

export const hasTestDatabase = TEST_DATABASE_URL !== undefined;

export interface ScratchDatabase extends DatabaseHandle {
  url: string;
  /** The same database as the application role (`pk3d_app`) sees it. */
  appUrl: string;
  /** Close the pool and drop the scratch database. */
  destroy: () => Promise<void>;
}

async function withAdminClient<T>(run: (client: pg.Client) => Promise<T>): Promise<T> {
  if (TEST_DATABASE_URL === undefined) throw new Error('TEST_DATABASE_URL is not set');
  const client = new pg.Client({ connectionString: TEST_DATABASE_URL });
  await client.connect();
  try {
    return await run(client);
  } finally {
    await client.end();
  }
}

/** Create an empty, uniquely named database. With `migrate`, also apply every migration. */
export async function createScratchDatabase(options: {
  migrate: boolean;
}): Promise<ScratchDatabase> {
  if (TEST_DATABASE_URL === undefined) throw new Error('TEST_DATABASE_URL is not set');
  const name = `pk3d_test_${randomBytes(6).toString('hex')}`;
  await withAdminClient((client) => client.query(`CREATE DATABASE ${name}`));

  const scratchUrl = new URL(TEST_DATABASE_URL);
  scratchUrl.pathname = `/${name}`;
  const url = scratchUrl.toString();

  if (options.migrate) await runMigrations({ url });
  const handle = createDatabase({ url, max: 4, applicationName: 'pk3d-test' });

  return {
    ...handle,
    url,
    appUrl: testAppRoleUrl(url),
    destroy: async () => {
      await handle.close();
      await withAdminClient((client) =>
        client.query(`DROP DATABASE IF EXISTS ${name} WITH (FORCE)`),
      );
    },
  };
}

/** The PostgreSQL error code of a failed query, looking through Drizzle's wrapper. */
export function pgErrorCode(error: unknown): string | undefined {
  let current: unknown = error;
  for (let depth = 0; depth < 5 && current instanceof Error; depth += 1) {
    if ('code' in current && typeof current.code === 'string') return current.code;
    current = current.cause;
  }
  return undefined;
}

/** Run a statement that is expected to fail and return its PostgreSQL error code. */
export async function failureCode(run: () => Promise<unknown>): Promise<string | undefined> {
  try {
    await run();
  } catch (error) {
    return pgErrorCode(error) ?? 'unknown-error';
  }
  return undefined;
}
