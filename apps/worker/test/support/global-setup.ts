import { execFile } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { promisify } from 'node:util';
import { Redis } from 'ioredis';
import type { TestProject } from 'vitest/node';

const run = promisify(execFile);

/** Pulled from Docker Hub. Same version as infra/compose and apps/api tests. */
const VALKEY_IMAGE = 'valkey/valkey:9.2-alpine';

declare module 'vitest' {
  interface ProvidedContext {
    /** Null when no Valkey could be provided; the integration test is then skipped. */
    testValkeyUrl: string | null;
  }
}

function fromEnv(name: string): string | undefined {
  const value = process.env[name]?.trim();
  return value === undefined || value === '' ? undefined : value;
}

async function docker(args: string[]): Promise<string> {
  const { stdout } = await run('docker', args, { timeout: 180_000 });
  return stdout.trim();
}

async function ping(url: string): Promise<void> {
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
}

/**
 * The integration test runs against a real Valkey, found in this order:
 *   1. TEST_WORKER_VALKEY_URL (CI service container);
 *   2. a throwaway Docker container started here and removed afterwards.
 * With neither, the test is skipped and reported as skipped; in CI (CI=true)
 * that is an error instead, so it can never be skipped silently.
 *
 * It deliberately does NOT use TEST_VALKEY_URL, the instance of the API's
 * tests: the suites of both packages run at the same time, and pub/sub
 * channels are shared by every logical database of one instance, so each
 * suite would receive the other's realtime events.
 */
export default async function setup(project: TestProject): Promise<() => Promise<void>> {
  const provided = fromEnv('TEST_WORKER_VALKEY_URL');
  if (provided !== undefined) {
    project.provide('testValkeyUrl', provided);
    return () => Promise.resolve();
  }

  try {
    await docker(['version', '--format', '{{.Server.Version}}']);
  } catch {
    const message =
      'The worker integration test needs its own Valkey: set TEST_WORKER_VALKEY_URL or make Docker available.';
    if (fromEnv('CI') !== undefined) throw new Error(message);
    console.warn(`\n[pk3d] ${message} It will be SKIPPED.\n`);
    project.provide('testValkeyUrl', null);
    return () => Promise.resolve();
  }

  const name = `pk3d-test-worker-valkey-${randomBytes(4).toString('hex')}`;
  const stop = async (): Promise<void> => {
    await docker(['rm', '--force', '--volumes', name]).catch(() => undefined);
  };
  try {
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
      // What BullMQ requires of a queue instance.
      '--maxmemory-policy',
      'noeviction',
    ]);
    const mapping = await docker(['port', name, '6379/tcp']);
    const port = Number(mapping.split('\n')[0]?.split(':').at(-1));
    if (!Number.isInteger(port)) throw new Error(`Cannot read the port of ${name}: ${mapping}`);
    const url = `redis://127.0.0.1:${port}`;
    const deadline = Date.now() + 30_000;
    for (;;) {
      try {
        await ping(url);
        break;
      } catch (error) {
        if (Date.now() > deadline)
          throw new Error('Valkey was not ready in time', { cause: error });
        await new Promise((resolve) => setTimeout(resolve, 250));
      }
    }
    project.provide('testValkeyUrl', url);
    return stop;
  } catch (error) {
    await stop();
    throw error;
  }
}
