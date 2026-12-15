import { Redis } from 'ioredis';
import { pino } from 'pino';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { decodeRealtimeEnvelope, realtimeChannel } from '@pk3d/shared';
import { loadWorkerConfig } from '../src/config';
import { HEARTBEAT_SCHEDULER_ID, QUEUE_PREFIX, SYSTEM_QUEUE } from '../src/queues';
import type { ErrorReporter } from '../src/sentry';
import { startWorker, type RunningWorker } from '../src/worker';

const valkeyUrl = inject('testValkeyUrl');

const HEARTBEAT_MS = 200;

describe.skipIf(valkeyUrl === null)('worker (real Valkey, real BullMQ)', () => {
  // Separate logical databases, as in production where queue and pub/sub may be separate instances.
  const pubSubUrl = `${valkeyUrl ?? ''}/1`;
  const queueUrl = `${valkeyUrl ?? ''}/2`;
  const reported: unknown[] = [];
  const reporter: ErrorReporter = {
    enabled: true,
    capture: (error) => {
      reported.push(error);
    },
    close: () => Promise.resolve(),
  };
  const received: string[] = [];
  let subscriber: Redis;
  let inspector: Redis;
  let worker: RunningWorker;

  function start(): Promise<RunningWorker> {
    const config = loadWorkerConfig(
      {
        NODE_ENV: 'test',
        LOG_LEVEL: 'silent',
        DATABASE_URL: 'postgres://unused:unused@127.0.0.1:5432/unused',
        VALKEY_URL: pubSubUrl,
        VALKEY_QUEUE_URL: queueUrl,
      },
      { heartbeatIntervalMs: HEARTBEAT_MS },
    );
    return startWorker({ config, logger: pino({ level: 'silent' }), reporter });
  }

  async function waitForMessages(count: number, timeoutMs = 10_000): Promise<void> {
    const deadline = Date.now() + timeoutMs;
    while (received.length < count) {
      if (Date.now() > deadline) {
        throw new Error(`expected ${count} messages, got ${received.length}`);
      }
      await new Promise((resolve) => setTimeout(resolve, 25));
    }
  }

  beforeAll(async () => {
    // Only this suite's two logical databases are emptied, never the instance.
    inspector = new Redis(queueUrl);
    await inspector.flushdb();
    subscriber = new Redis(pubSubUrl);
    await subscriber.flushdb();
    subscriber.on('message', (_channel, message) => {
      received.push(message);
    });
    await subscriber.subscribe(realtimeChannel('system'));
    worker = await start();
  });

  afterAll(async () => {
    await worker.close();
    subscriber.disconnect();
    inspector.disconnect();
  });

  it('runs the scheduled heartbeat job and publishes valid system events', async () => {
    await waitForMessages(2);
    const envelopes = received.map((raw) => decodeRealtimeEnvelope(raw));
    expect(envelopes.every((envelope) => envelope !== null)).toBe(true);
    const first = envelopes[0];
    if (first == null) throw new Error('no envelope was decoded');
    expect(first.topic).toBe('system');
    expect(first.payload).toMatchObject({ kind: 'heartbeat', source: 'worker' });
    expect(first.payload.jobId).not.toBe('');
    expect(Date.parse(first.publishedAt)).toBeGreaterThan(Date.now() - 60_000);
  });

  it('keeps its keys in the queue instance under the pk3d prefix, with one scheduler', async () => {
    const schedulers = await inspector.zrange(`${QUEUE_PREFIX}:${SYSTEM_QUEUE}:repeat`, 0, -1);
    expect(schedulers).toEqual([HEARTBEAT_SCHEDULER_ID]);
    const foreign = (await inspector.keys('*')).filter((key) => !key.startsWith(QUEUE_PREFIX));
    expect(foreign).toEqual([]);
  });

  it('reports queue health and no job failures', async () => {
    const health = await worker.health();
    expect(health.running).toBe(true);
    expect(health.system['failed']).toBe(0);
    expect(health.system['completed']).toBeGreaterThan(0);
    expect(reported).toEqual([]);
  });

  it('shuts down gracefully, stops publishing, and a restart keeps a single scheduler', async () => {
    await worker.close();
    await worker.close(); // idempotent
    expect((await worker.health().catch(() => ({ running: false }))).running).toBe(false);

    const afterClose = received.length;
    await new Promise((resolve) => setTimeout(resolve, HEARTBEAT_MS * 4));
    expect(received.length).toBe(afterClose);

    worker = await start();
    await waitForMessages(afterClose + 1);
    const schedulers = await inspector.zrange(`${QUEUE_PREFIX}:${SYSTEM_QUEUE}:repeat`, 0, -1);
    expect(schedulers).toEqual([HEARTBEAT_SCHEDULER_ID]);
  });
});
