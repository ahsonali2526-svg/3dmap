/**
 * Queue and job names. One BullMQ queue per kind of work; Phase 4 adds a
 * `feeds` queue with one Job Scheduler per feed next to `system`.
 */
export const SYSTEM_QUEUE = 'system';

/** Jobs on the `system` queue. */
export const SYSTEM_JOBS = {
  heartbeat: 'heartbeat',
} as const;

export type SystemJobName = (typeof SYSTEM_JOBS)[keyof typeof SYSTEM_JOBS];

/** Id of the Job Scheduler that produces the heartbeat job (upserted at start-up). */
export const HEARTBEAT_SCHEDULER_ID = 'system-heartbeat';

/** Prefix of every BullMQ key in Valkey. */
export const QUEUE_PREFIX = 'pk3d:queue';
