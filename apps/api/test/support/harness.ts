import { randomBytes } from 'node:crypto';
import type { FastifyInstance, LightMyRequestResponse } from 'fastify';
import pg from 'pg';
import { pino } from 'pino';
import { inject } from 'vitest';
import { createDatabase, runMigrations, seedAdmin, type Database } from '@pk3d/db';
import { testAppRoleUrl } from '@pk3d/db/testing';
import { buildApp } from '../../src/app';
import { loadConfig, type AppConfig } from '../../src/config/env';
import type { ErrorReporter } from '../../src/sentry';
import { createValkey, createValkeySubscriber, waitForValkey, type Valkey } from '../../src/valkey';

export const services = inject('testServices');
/** False when no PostgreSQL / Valkey is available: `describe.skipIf(!hasServices)`. */
export const hasServices = services !== null;

export const ORIGIN = 'http://localhost:5173';
export const ADMIN = {
  email: 'admin@example.org',
  password: 'correct horse battery staple',
  name: 'Test Admin',
};

export interface TestApp {
  app: FastifyInstance;
  config: AppConfig;
  /** Connected as the application role (pk3d_app), like the app itself. */
  db: Database;
  databaseUrl: string;
  /** Run statements as the role that owns the schema (DDL the application role may not do). */
  asOwner: <T>(run: (client: pg.Client) => Promise<T>) => Promise<T>;
  /**
   * Make every INSERT into audit_log fail until the returned function is
   * called: what a broken audit write looks like to the API.
   */
  breakAuditWrites: () => Promise<() => Promise<void>>;
  valkey: Valkey;
  valkeyUrl: string;
  /** Errors the app reported (what Sentry would have received). */
  reported: unknown[];
  close: () => Promise<void>;
}

export interface TestAppOptions {
  /**
   * Valkey logical database (1-15). Each test file uses its own so rate-limit
   * counters never mix between files running in parallel.
   */
  valkeyDb: number;
  env?: Record<string, string>;
  /** Create the admin from `ADMIN`. Default true. */
  seed?: boolean;
  wsHeartbeatIntervalMs?: number;
  wsSessionCheckIntervalMs?: number;
  /** Stand-in for the satellite provider's host. */
  satelliteEndpoint?: string;
  satelliteTimeoutMs?: number;
  mapConfigTtlMs?: number;
}

async function withAdminClient<T>(url: string, run: (client: pg.Client) => Promise<T>): Promise<T> {
  const client = new pg.Client({ connectionString: url });
  await client.connect();
  try {
    return await run(client);
  } finally {
    await client.end();
  }
}

/**
 * The real app, wired to a freshly created and migrated scratch database and a
 * flushed Valkey database. Nothing is mocked.
 */
export async function createTestApp(options: TestAppOptions): Promise<TestApp> {
  if (services === null) throw new Error('test services are not available');
  const adminUrl = services.databaseUrl;

  const name = `pk3d_api_test_${randomBytes(6).toString('hex')}`;
  await withAdminClient(adminUrl, (client) => client.query(`CREATE DATABASE ${name}`));
  const scratch = new URL(adminUrl);
  scratch.pathname = `/${name}`;
  const ownerUrl = scratch.toString();
  await runMigrations({ url: ownerUrl });
  // Everything below (the app, the seed, the tests' own queries) connects as
  // the restricted application role, exactly like the deployed API.
  const databaseUrl = testAppRoleUrl(ownerUrl);

  const valkeyUrl = `${services.valkeyUrl}/${options.valkeyDb}`;
  const config = loadConfig({
    NODE_ENV: 'test',
    LOG_LEVEL: 'silent',
    PUBLIC_URL: ORIGIN,
    DATABASE_URL: databaseUrl,
    VALKEY_URL: valkeyUrl,
    BETTER_AUTH_SECRET: 'test-secret-test-secret-test-secret-1234',
    ...options.env,
  });

  const database = createDatabase({ url: databaseUrl, max: 5, applicationName: 'pk3d-api-test' });
  const ignore = () => undefined;
  const valkey = createValkey({ url: valkeyUrl, name: 'pk3d-api-test', onError: ignore });
  const subscriber = createValkeySubscriber({
    url: valkeyUrl,
    name: 'pk3d-api-test:subscriber',
    onError: ignore,
  });
  await Promise.all([waitForValkey(valkey, 10_000), waitForValkey(subscriber, 10_000)]);
  await valkey.flushdb();

  if (options.seed !== false) await seedAdmin(database.db, ADMIN);

  const reported: unknown[] = [];
  const reporter: ErrorReporter = {
    enabled: true,
    capture: (error) => {
      reported.push(error);
    },
    close: () => Promise.resolve(),
  };

  const app = await buildApp({
    config,
    database,
    valkey,
    subscriber,
    reporter,
    logger: pino({ level: 'silent' }),
    ...(options.satelliteEndpoint === undefined
      ? {}
      : { satelliteEndpoint: options.satelliteEndpoint }),
    ...(options.satelliteTimeoutMs === undefined
      ? {}
      : { satelliteTimeoutMs: options.satelliteTimeoutMs }),
    ...(options.mapConfigTtlMs === undefined ? {} : { mapConfigTtlMs: options.mapConfigTtlMs }),
    ...(options.wsHeartbeatIntervalMs === undefined
      ? {}
      : { wsHeartbeatIntervalMs: options.wsHeartbeatIntervalMs }),
    ...(options.wsSessionCheckIntervalMs === undefined
      ? {}
      : { wsSessionCheckIntervalMs: options.wsSessionCheckIntervalMs }),
  });
  await app.ready();

  const asOwner: TestApp['asOwner'] = (run) => withAdminClient(ownerUrl, run);

  return {
    app,
    config,
    db: database.db,
    databaseUrl,
    asOwner,
    breakAuditWrites: async () => {
      await asOwner(async (client) => {
        await client.query(`
          create function pk3d_test_fail() returns trigger language plpgsql as
          $$ begin raise exception 'audit unavailable'; end; $$`);
        await client.query(`
          create trigger pk3d_test_fail before insert on audit_log
          for each row execute function pk3d_test_fail()`);
      });
      return () =>
        asOwner(async (client) => {
          await client.query('drop trigger pk3d_test_fail on audit_log');
          await client.query('drop function pk3d_test_fail()');
        });
    },
    valkey,
    valkeyUrl,
    reported,
    close: async () => {
      await app.close();
      valkey.disconnect();
      subscriber.disconnect();
      await database.close();
      await withAdminClient(adminUrl, (client) =>
        client.query(`DROP DATABASE IF EXISTS ${name} WITH (FORCE)`),
      );
    },
  };
}

/** `name=value` pairs of a response's Set-Cookie headers, ready for a Cookie header. */
export function cookiesOf(response: LightMyRequestResponse): string {
  return response.cookies
    .filter((cookie) => cookie.value !== '')
    .map((cookie) => `${cookie.name}=${cookie.value}`)
    .join('; ');
}

export function postJson(
  app: FastifyInstance,
  url: string,
  payload: Record<string, unknown> | undefined,
  cookie?: string,
  extraHeaders: Record<string, string> = {},
) {
  return app.inject({
    method: 'POST',
    url,
    headers: {
      origin: ORIGIN,
      ...(cookie === undefined ? {} : { cookie }),
      ...extraHeaders,
    },
    ...(payload === undefined ? {} : { payload }),
  });
}

export function get(app: FastifyInstance, url: string, cookie?: string) {
  return app.inject({
    method: 'GET',
    url,
    headers: cookie === undefined ? {} : { cookie },
  });
}

/** Sign in and return the Cookie header value. Fails the test when sign-in fails. */
export async function signIn(
  app: FastifyInstance,
  credentials: { email: string; password: string },
): Promise<string> {
  const response = await postJson(app, '/api/auth/sign-in/email', credentials);
  if (response.statusCode !== 200) {
    throw new Error(`sign-in failed: ${response.statusCode} ${response.body}`);
  }
  return cookiesOf(response);
}
