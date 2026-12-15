import { execFile } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { promisify } from 'node:util';
import pg from 'pg';
import { provisionTestAppRole } from '../src/testing';

const run = promisify(execFile);

/** Pulled from Docker Hub. Same version as infra/compose. */
const POSTGIS_IMAGE = 'postgis/postgis:18-3.7';

async function docker(args: string[]): Promise<string> {
  const { stdout } = await run('docker', args, { timeout: 180_000 });
  return stdout.trim();
}

async function canConnect(url: string): Promise<boolean> {
  const client = new pg.Client({ connectionString: url, connectionTimeoutMillis: 2_000 });
  // A failed attempt emits 'error' as well as rejecting; swallow the event.
  client.on('error', () => undefined);
  try {
    await client.connect();
    await client.query('select 1');
    return true;
  } catch {
    return false;
  } finally {
    await client.end().catch(() => undefined);
  }
}

/**
 * The live-database tests run against a real PostgreSQL + PostGIS, found in
 * this order:
 *   1. TEST_DATABASE_URL (CI service container, or your own server);
 *   2. a throwaway Docker container started here and removed afterwards.
 * With neither they are skipped and reported as skipped; in CI (CI set) that
 * is an error instead, so they can never be skipped silently.
 *
 * The URL reaches the test files through process.env, which the test workers
 * inherit; test/helpers.ts reads it there.
 */
export default async function setup(): Promise<() => Promise<void>> {
  const noop = (): Promise<void> => Promise.resolve();
  const provided = (process.env['TEST_DATABASE_URL'] ?? '').trim();
  if (provided !== '') {
    // The tests also connect as the application role (pk3d_app).
    await provisionTestAppRole(provided);
    return noop;
  }

  const dockerOk = await docker(['version', '--format', '{{.Server.Version}}']).then(
    () => true,
    () => false,
  );
  if (!dockerOk) {
    const message =
      'The live-database tests need PostgreSQL + PostGIS: set TEST_DATABASE_URL, or make Docker available.';
    if ((process.env['CI'] ?? '').trim() !== '') throw new Error(message);
    console.warn(`\n[pk3d] ${message} They will be SKIPPED.\n`);
    return noop;
  }

  const name = `pk3d-test-db-${randomBytes(4).toString('hex')}`;
  const remove = async (): Promise<void> => {
    await docker(['rm', '--force', '--volumes', name]).catch(() => undefined);
  };
  await docker([
    'run',
    '--detach',
    '--name',
    name,
    '--label',
    'pk3d.test=1',
    '--env',
    'POSTGRES_USER=pk3d',
    '--env',
    'POSTGRES_PASSWORD=pk3d',
    '--tmpfs',
    '/var/lib/postgresql',
    '--publish',
    '127.0.0.1::5432',
    POSTGIS_IMAGE,
  ]);
  try {
    // e.g. "127.0.0.1:49153"
    const mapping = await docker(['port', name, '5432/tcp']);
    const port = Number(mapping.split('\n')[0]?.split(':').at(-1));
    if (!Number.isInteger(port)) throw new Error(`Cannot read the port of ${name}: ${mapping}`);
    const url = `postgres://pk3d:pk3d@127.0.0.1:${port}/postgres`;

    const deadline = Date.now() + 90_000;
    while (!(await canConnect(url))) {
      if (Date.now() > deadline) throw new Error('PostgreSQL was not ready within 90 s');
      await new Promise((resolve) => setTimeout(resolve, 250));
    }
    await provisionTestAppRole(url);
    process.env['TEST_DATABASE_URL'] = url;
  } catch (error) {
    await remove();
    throw error;
  }
  return remove;
}
