/**
 * @pk3d/worker entry point: validate the environment, start the BullMQ worker,
 * and shut down cleanly on SIGTERM / SIGINT (running jobs are allowed to finish).
 */
import { EnvValidationError } from '@pk3d/shared';
import { loadWorkerConfig, type WorkerConfig } from './config';
import { createLogger } from './logger';
import { initErrorReporting } from './sentry';
import { SERVICE_NAME, startWorker } from './worker';

const SHUTDOWN_TIMEOUT_MS = 30_000;

function readConfig(): WorkerConfig {
  try {
    return loadWorkerConfig(process.env);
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
  const logger = createLogger(config.env, SERVICE_NAME);
  const reporter = initErrorReporting(config.env, SERVICE_NAME);

  let running;
  try {
    running = await startWorker({ config, logger, reporter });
  } catch (error) {
    logger.fatal({ err: error }, 'failed to start');
    reporter.capture(error);
    await reporter.close(2_000);
    process.exit(1);
  }

  const started = running;
  let shuttingDown = false;
  const shutdown = (signal: NodeJS.Signals): void => {
    if (shuttingDown) return;
    shuttingDown = true;
    logger.info({ signal }, 'shutting down');
    const force = setTimeout(() => {
      logger.error('shutdown timed out; exiting');
      process.exit(1);
    }, SHUTDOWN_TIMEOUT_MS);
    force.unref();
    started
      .close()
      .then(() => reporter.close(2_000))
      .then(
        () => process.exit(0),
        (error: unknown) => {
          logger.error({ err: error }, 'error during shutdown');
          process.exit(1);
        },
      );
  };
  process.on('SIGTERM', shutdown);
  process.on('SIGINT', shutdown);
}

void main();
