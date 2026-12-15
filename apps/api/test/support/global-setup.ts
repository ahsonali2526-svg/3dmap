import type { TestProject } from 'vitest/node';
import { provisionTestAppRole } from '@pk3d/db/testing';
import { dockerAvailable, startPostgis, startValkey, type StartedService } from './containers';

export interface TestServices {
  /** Admin URL of a PostgreSQL server with PostGIS; tests create scratch databases on it. */
  databaseUrl: string;
  valkeyUrl: string;
}

declare module 'vitest' {
  interface ProvidedContext {
    /** Null when no PostgreSQL / Valkey could be provided; integration tests are then skipped. */
    testServices: TestServices | null;
  }
}

function fromEnv(name: string): string | undefined {
  const value = process.env[name]?.trim();
  return value === undefined || value === '' ? undefined : value;
}

/**
 * Integration tests run against real services, found in this order:
 *   1. TEST_DATABASE_URL / TEST_VALKEY_URL (CI service containers);
 *   2. throwaway Docker containers started here and removed afterwards.
 * With neither, the integration tests are skipped and reported as skipped;
 * in CI (CI=true) that is an error instead, so they can never be skipped silently.
 */
export default async function setup(project: TestProject): Promise<() => Promise<void>> {
  const started: StartedService[] = [];
  const stopAll = async (): Promise<void> => {
    await Promise.all(started.map((service) => service.stop()));
  };

  let databaseUrl = fromEnv('TEST_DATABASE_URL');
  let valkeyUrl = fromEnv('TEST_VALKEY_URL');

  if (databaseUrl === undefined || valkeyUrl === undefined) {
    if (!(await dockerAvailable())) {
      const message =
        'Integration tests need PostgreSQL + PostGIS and Valkey: set TEST_DATABASE_URL and ' +
        'TEST_VALKEY_URL, or make Docker available.';
      if (fromEnv('CI') !== undefined) throw new Error(message);
      console.warn(`\n[pk3d] ${message} Integration tests will be SKIPPED.\n`);
      project.provide('testServices', null);
      return stopAll;
    }
    // allSettled, so that when one fails the other is still stopped.
    const results = await Promise.allSettled([
      databaseUrl === undefined ? startPostgis() : undefined,
      valkeyUrl === undefined ? startValkey() : undefined,
    ]);
    for (const result of results) {
      if (result.status === 'fulfilled' && result.value !== undefined) started.push(result.value);
    }
    const failure = results.find((result) => result.status === 'rejected');
    if (failure !== undefined) {
      await stopAll();
      throw new Error('Could not start the test containers', { cause: failure.reason });
    }
    const [database, valkey] = results;
    if (database.status === 'fulfilled') databaseUrl ??= database.value?.url;
    if (valkey.status === 'fulfilled') valkeyUrl ??= valkey.value?.url;
  }

  if (databaseUrl === undefined || valkeyUrl === undefined) {
    throw new Error('test services were not resolved');
  }
  // The app under test connects as the application role (pk3d_app), as in production.
  try {
    await provisionTestAppRole(databaseUrl);
  } catch (error) {
    await stopAll();
    throw error;
  }
  project.provide('testServices', { databaseUrl, valkeyUrl });
  return stopAll;
}
