// Container health check for the worker image (see worker.Dockerfile).
//
// The worker serves no HTTP. What proves it is doing its job is the system
// heartbeat it runs every 15 s through BullMQ, so this script asks BullMQ for
// the most recently completed job on the "system" queue and passes when it
// finished recently. It therefore also fails when Valkey is unreachable or the
// job loop has stalled, which "the process exists" would not catch.
//
// Queue name and key prefix mirror apps/worker/src/queues.ts
// (SYSTEM_QUEUE, QUEUE_PREFIX); change them together.
import process from 'node:process';
import { Queue } from 'bullmq';

const QUEUE = 'system';
const PREFIX = 'pk3d:queue';
/** Four missed 15 s heartbeats. */
const MAX_AGE_MS = 60_000;
const DEADLINE_MS = 8_000;

function fail(message) {
  console.error(`unhealthy: ${message}`);
  process.exit(1);
}

const url = [process.env.VALKEY_QUEUE_URL, process.env.VALKEY_URL]
  .map((value) => value?.trim())
  .find((value) => value !== undefined && value !== '');
if (url === undefined) fail('VALKEY_URL is not set');

setTimeout(() => {
  fail(`no answer from Valkey within ${DEADLINE_MS} ms`);
}, DEADLINE_MS).unref();

const queue = new Queue(QUEUE, {
  prefix: PREFIX,
  connection: {
    url,
    connectionName: 'pk3d-worker:healthcheck',
    maxRetriesPerRequest: 1,
    connectTimeout: 3_000,
    retryStrategy: () => null,
  },
});
queue.on('error', () => {
  // Reported through the rejected command below.
});

try {
  const [latest] = await queue.getJobs(['completed'], 0, 0, false);
  const finishedOn = latest?.finishedOn;
  if (finishedOn === undefined) fail('no completed heartbeat job yet');
  const ageMs = Date.now() - finishedOn;
  if (ageMs > MAX_AGE_MS) fail(`last heartbeat finished ${Math.round(ageMs / 1000)} s ago`);
  console.log(`healthy: last heartbeat ${Math.round(ageMs / 1000)} s ago`);
  await queue.close().catch(() => undefined);
  process.exit(0);
} catch (error) {
  fail(error instanceof Error ? error.message : String(error));
}
