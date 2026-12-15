import { execFile } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { promisify } from 'node:util';
import { Redis } from 'ioredis';
import pg from 'pg';

const run = promisify(execFile);

/** Images are pulled from Docker Hub. Same versions as infra/compose. */
export const POSTGIS_IMAGE = 'postgis/postgis:18-3.7';
export const VALKEY_IMAGE = 'valkey/valkey:9.2-alpine';

export interface StartedService {
  url: string;
  /** Stop and delete the container. A no-op for a service we did not start. */
  stop: () => Promise<void>;
}

async function docker(args: string[]): Promise<string> {
  const { stdout } = await run('docker', args, { timeout: 180_000 });
  return stdout.trim();
}

export async function dockerAvailable(): Promise<boolean> {
  try {
    await docker(['version', '--format', '{{.Server.Version}}']);
    return true;
  } catch {
    return false;
  }
}

async function hostPort(container: string, containerPort: number): Promise<number> {
  // e.g. "127.0.0.1:49153"
  const mapping = await docker(['port', container, `${containerPort}/tcp`]);
  const port = Number(mapping.split('\n')[0]?.split(':').at(-1));
  if (!Number.isInteger(port)) throw new Error(`Cannot read the port of ${container}: ${mapping}`);
  return port;
}

async function waitUntil(
  what: string,
  timeoutMs: number,
  probe: () => Promise<void>,
): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  let lastError: unknown;
  while (Date.now() < deadline) {
    try {
      await probe();
      return;
    } catch (error) {
      lastError = error;
      await new Promise((resolve) => setTimeout(resolve, 250));
    }
  }
  throw new Error(`${what} was not ready within ${timeoutMs} ms`, { cause: lastError });
}

function containerName(kind: string): string {
  return `pk3d-test-${kind}-${randomBytes(4).toString('hex')}`;
}

async function remove(name: string): Promise<void> {
  await docker(['rm', '--force', '--volumes', name]).catch(() => undefined);
}

/** A throwaway PostgreSQL + PostGIS on a random localhost port, data in memory. */
export async function startPostgis(): Promise<StartedService> {
  const name = containerName('db');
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
    const url = `postgres://pk3d:pk3d@127.0.0.1:${await hostPort(name, 5432)}/postgres`;
    await waitUntil('PostgreSQL', 90_000, async () => {
      const client = new pg.Client({ connectionString: url, connectionTimeoutMillis: 2_000 });
      // A failed attempt emits 'error' as well as rejecting; swallow the event.
      client.on('error', () => undefined);
      try {
        await client.connect();
        await client.query('select 1');
      } finally {
        await client.end().catch(() => undefined);
      }
    });
    return { url, stop: () => remove(name) };
  } catch (error) {
    await remove(name);
    throw error;
  }
}

/** A throwaway Valkey on a random localhost port, no persistence. */
export async function startValkey(): Promise<StartedService> {
  const name = containerName('valkey');
  await docker([
    'run',
    '--detach',
    '--name',
    name,
    '--label',
    'pk3d.test=1',
    '--publish',
    '127.0.0.1::6379',
    VALKEY_IMAGE,
    'valkey-server',
    '--save',
    '',
    '--appendonly',
    'no',
  ]);
  try {
    const url = `redis://127.0.0.1:${await hostPort(name, 6379)}`;
    await waitUntil('Valkey', 30_000, async () => {
      const client = new Redis(url, {
        lazyConnect: true,
        maxRetriesPerRequest: 0,
        retryStrategy: () => null,
        connectTimeout: 2_000,
      });
      client.on('error', () => undefined);
      try {
        await client.connect();
        await client.ping();
      } finally {
        client.disconnect();
      }
    });
    return { url, stop: () => remove(name) };
  } catch (error) {
    await remove(name);
    throw error;
  }
}
