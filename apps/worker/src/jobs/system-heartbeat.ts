import type { Redis } from 'ioredis';
import { encodeRealtimeEnvelope, realtimeChannel, type SystemEvent } from '@pk3d/shared';

export interface HeartbeatResult {
  /** API instances (Valkey subscribers) that received the event. */
  receivers: number;
  publishedAt: string;
}

/**
 * Publish one heartbeat on the realtime `system` topic. The API relays it to
 * every WebSocket client subscribed to `system`, which exercises the whole
 * worker -> Valkey pub/sub -> API -> browser path that Phase 4 feeds will use.
 */
export async function publishSystemHeartbeat(
  publisher: Pick<Redis, 'publish'>,
  jobId: string,
  now: Date = new Date(),
): Promise<HeartbeatResult> {
  const event: SystemEvent = {
    kind: 'heartbeat',
    source: 'worker',
    jobId,
    uptimeSeconds: Math.round(process.uptime()),
  };
  const receivers = await publisher.publish(
    realtimeChannel('system'),
    encodeRealtimeEnvelope('system', event, now),
  );
  return { receivers, publishedAt: now.toISOString() };
}
