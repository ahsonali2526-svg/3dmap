/**
 * @pk3d/api entry point: validate the environment, connect to PostgreSQL and
 * Valkey, start the Fastify server, and shut down cleanly on SIGTERM / SIGINT.
 */
import { sql } from 'drizzle-orm';
import { createDatabase } from '@pk3d/db';
import { EnvValidationError } from '@pk3d/shared';
import { buildApp } from './app';
import { loadConfig, type AppConfig } from './config/env';
import { SERVICE_NAME } from './context';
import { initErrorReporting } from './sentry';
import { createValkey, createValkeySubscriber, waitForValkey } from './valkey';

const STARTUP_TIMEOUT_MS = 15_000;
const SHUTDOWN_TIMEOUT_MS = 15_000;

function readConfig(): AppConfig {
  try {
    return loadConfig(process.env);
  } catch (error) {
    if (error instanceof EnvValidationError) {
      // The message names variables, never values. No logger exists yet.
      console.error(error.message);
      process.exit(1);
    }
    throw error;
  }
}

async function main(): Promise<void> {
  const config = readConfig();
  const { env } = config;
  const reporter = initErrorReporting(env, SERVICE_NAME);

  const database = createDatabase({
    url: env.DATABASE_URL,
    max: env.DATABASE_POOL_MAX,
    applicationName: SERVICE_NAME,
    onPoolError: (error) => {
      console.error(`[${SERVICE_NAME}] idle PostgreSQL connection failed: ${error.message}`);
    },
  });
  const onValkeyError = (error: Error) => {
    app?.log.warn({ err: error }, 'valkey connection error');
  };
  const valkey = createValkey({ url: env.VALKEY_URL, name: SERVICE_NAME, onError: onValkeyError });
  const subscriber = createValkeySubscriber({
    url: env.VALKEY_URL,
    name: `${SERVICE_NAME}:subscriber`,
    onError: onValkeyError,
  });

  let app: Awaited<ReturnType<typeof buildApp>> | undefined;

  const closeConnections = async (): Promise<void> => {
    await Promise.allSettled([valkey.quit(), subscriber.quit(), database.close()]);
    await reporter.close(2_000);
  };

  try {
    // Fail fast: without its database or Valkey the API cannot serve anything,
    // and exiting lets the orchestrator restart it once they are up.
    await Promise.all([
      database.db.execute(sql`select 1`),
      waitForValkey(valkey, STARTUP_TIMEOUT_MS),
      waitForValkey(subscriber, STARTUP_TIMEOUT_MS),
    ]);
    app = await buildApp({ config, database, valkey, subscriber, reporter });
    await app.listen({ host: env.API_HOST, port: env.API_PORT });
  } catch (error) {
    console.error(`[${SERVICE_NAME}] failed to start:`, error);
    reporter.capture(error);
    await app?.close().catch(() => undefined);
    await closeConnections();
    process.exit(1);
  }

  const running = app;
  let shuttingDown = false;
  const shutdown = (signal: NodeJS.Signals): void => {
    if (shuttingDown) return;
    shuttingDown = true;
    running.log.info({ signal }, 'shutting down');
    const force = setTimeout(() => {
      running.log.error('shutdown timed out; exiting');
      process.exit(1);
    }, SHUTDOWN_TIMEOUT_MS);
    force.unref();
    // Stop accepting, let in-flight requests finish, close sockets, then connections.
    running
      .close()
      .then(closeConnections)
      .then(
        () => process.exit(0),
        (error: unknown) => {
          running.log.error({ err: error }, 'error during shutdown');
          process.exit(1);
        },
      );
  };
  process.on('SIGTERM', shutdown);
  process.on('SIGINT', shutdown);
}

void main();
