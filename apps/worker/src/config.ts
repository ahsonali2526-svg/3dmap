import { z } from 'zod';
import {
  SYSTEM_HEARTBEAT_INTERVAL_MS,
  integer,
  parseEnv,
  queueUrl,
  rejectPlaceholderSecrets,
  workerEnvSchema,
  type EnvSource,
} from '@pk3d/shared';

/** Variables only the worker reads, on top of the shared `workerEnvSchema`. */
export const workerProcessEnvSchema = z
  .object({
    ...workerEnvSchema.shape,
    /** Jobs of one queue processed at the same time by this process. */
    WORKER_CONCURRENCY: integer({ min: 1, max: 64, fallback: 4 }),
  })
  .superRefine(rejectPlaceholderSecrets);

export type WorkerProcessEnv = z.infer<typeof workerProcessEnvSchema>;

export interface WorkerConfig {
  env: WorkerProcessEnv;
  /** Valkey instance BullMQ uses (may equal `env.VALKEY_URL`). */
  queueUrl: string;
  /** Valkey instance the API subscribes on; realtime events are published here. */
  pubSubUrl: string;
  /** How often the system heartbeat job runs. */
  heartbeatIntervalMs: number;
  /** How often queue health is written to the log. */
  healthLogIntervalMs: number;
}

/**
 * Validate the environment once, at start-up. Throws `EnvValidationError`
 * (listing every problem by variable name, never a value) when it is unusable.
 */
export function loadWorkerConfig(
  source: EnvSource,
  overrides: Partial<Pick<WorkerConfig, 'heartbeatIntervalMs' | 'healthLogIntervalMs'>> = {},
): WorkerConfig {
  const env = parseEnv(workerProcessEnvSchema, source);
  return {
    env,
    queueUrl: queueUrl(env),
    pubSubUrl: env.VALKEY_URL,
    heartbeatIntervalMs: overrides.heartbeatIntervalMs ?? SYSTEM_HEARTBEAT_INTERVAL_MS,
    healthLogIntervalMs: overrides.healthLogIntervalMs ?? 60_000,
  };
}
