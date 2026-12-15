import { Queue, Worker, type ConnectionOptions, type Job } from 'bullmq';
import { Redis } from 'ioredis';
import type { WorkerConfig } from './config';
import { publishSystemHeartbeat, type HeartbeatResult } from './jobs/system-heartbeat';
import type { WorkerLogger } from './logger';
import { HEARTBEAT_SCHEDULER_ID, QUEUE_PREFIX, SYSTEM_JOBS, SYSTEM_QUEUE } from './queues';
import type { ErrorReporter } from './sentry';

export const SERVICE_NAME = 'pk3d-worker';

export interface StartWorkerOptions {
  config: WorkerConfig;
  logger: WorkerLogger;
  reporter: ErrorReporter;
}

export interface WorkerHealth {
  running: boolean;
  /** Jobs of the system queue by state. */
  system: Record<string, number>;
}

export interface RunningWorker {
  health: () => Promise<WorkerHealth>;
  /**
   * Stop taking jobs, wait for the running ones to finish, then close every
   * connection. Safe to call more than once.
   */
  close: () => Promise<void>;
}

type SystemJob = Job<Record<string, never>, HeartbeatResult>;

/** BullMQ opens its own connections from these options (workers also need a blocking one). */
function queueConnection(url: string, name: string, blocking: boolean): ConnectionOptions {
  return {
    url,
    connectionName: name,
    // Required by BullMQ for workers: a blocking command must wait through an
    // outage instead of failing. Producers fail fast instead.
    maxRetriesPerRequest: blocking ? null : 1,
    retryStrategy: (attempt: number) => Math.min(attempt * 200, 5_000),
  };
}

/**
 * Start the worker process: the `system` queue, its heartbeat Job Scheduler
 * and the BullMQ worker that runs it. Nothing here reads `process.env`.
 */
export async function startWorker(options: StartWorkerOptions): Promise<RunningWorker> {
  const { config, logger, reporter } = options;

  // PUBLISH goes to the instance the API subscribes on, which may differ from the queue instance.
  const publisher = new Redis(config.pubSubUrl, {
    connectionName: `${SERVICE_NAME}:publisher`,
    maxRetriesPerRequest: 1,
    connectTimeout: 5_000,
    retryStrategy: (attempt) => Math.min(attempt * 200, 5_000),
  });
  publisher.on('error', (error) => {
    logger.warn({ err: error }, 'valkey publisher connection error');
  });

  const queue = new Queue<Record<string, never>, HeartbeatResult>(SYSTEM_QUEUE, {
    connection: queueConnection(config.queueUrl, `${SERVICE_NAME}:queue`, false),
    prefix: QUEUE_PREFIX,
  });
  queue.on('error', (error) => {
    logger.warn({ err: error, queue: SYSTEM_QUEUE }, 'queue connection error');
  });

  const worker = new Worker<Record<string, never>, HeartbeatResult>(
    SYSTEM_QUEUE,
    async (job: SystemJob) => {
      switch (job.name) {
        case SYSTEM_JOBS.heartbeat:
          return publishSystemHeartbeat(publisher, job.id ?? 'unknown');
        default:
          // Fails the job (and reports it) instead of silently dropping work.
          throw new Error(`No handler for job "${job.name}" on queue "${SYSTEM_QUEUE}"`);
      }
    },
    {
      connection: queueConnection(config.queueUrl, `${SERVICE_NAME}:worker`, true),
      prefix: QUEUE_PREFIX,
      concurrency: config.env.WORKER_CONCURRENCY,
      autorun: false,
    },
  );
  worker.on('completed', (job, result) => {
    logger.debug({ queue: SYSTEM_QUEUE, job: job.name, jobId: job.id, result }, 'job completed');
  });
  worker.on('failed', (job, error) => {
    logger.error({ err: error, queue: SYSTEM_QUEUE, job: job?.name, jobId: job?.id }, 'job failed');
    reporter.capture(error, { queue: SYSTEM_QUEUE, job: job?.name ?? 'unknown' });
  });
  worker.on('stalled', (jobId) => {
    logger.warn({ queue: SYSTEM_QUEUE, jobId }, 'job stalled');
  });
  worker.on('error', (error) => {
    logger.warn({ err: error, queue: SYSTEM_QUEUE }, 'worker connection error');
  });

  let closed = false;

  const health = async (): Promise<WorkerHealth> => ({
    running: !closed && worker.isRunning(),
    system: await queue.getJobCounts(),
  });

  // Health goes to the log on a timer so an operator can see queue depth over time.
  const healthTimer = setInterval(() => {
    health().then(
      (state) => {
        const memoryMb = Math.round(process.memoryUsage.rss() / 1_048_576);
        logger.info({ ...state, memoryMb, uptimeSeconds: Math.round(process.uptime()) }, 'health');
      },
      (error: unknown) => {
        logger.warn({ err: error }, 'health check failed');
      },
    );
  }, config.healthLogIntervalMs);
  healthTimer.unref();

  const close = async (): Promise<void> => {
    if (closed) return;
    closed = true;
    clearInterval(healthTimer);
    // Waits for jobs in progress; new ones stay queued for the next process.
    await worker.close();
    await queue.close();
    await publisher.quit().catch(() => {
      publisher.disconnect();
    });
  };

  try {
    await Promise.all([queue.waitUntilReady(), worker.waitUntilReady()]);
    // Upsert: restarting (or running several workers) keeps exactly one scheduler.
    await queue.upsertJobScheduler(
      HEARTBEAT_SCHEDULER_ID,
      { every: config.heartbeatIntervalMs },
      {
        name: SYSTEM_JOBS.heartbeat,
        data: {},
        opts: { removeOnComplete: { count: 20 }, removeOnFail: { count: 100 } },
      },
    );
  } catch (error) {
    await close().catch(() => undefined);
    throw error;
  }

  void worker.run().catch((error: unknown) => {
    logger.error({ err: error }, 'worker loop stopped unexpectedly');
    reporter.capture(error, { queue: SYSTEM_QUEUE });
  });

  logger.info(
    { queue: SYSTEM_QUEUE, heartbeatIntervalMs: config.heartbeatIntervalMs },
    'worker started',
  );
  return { health, close };
}
