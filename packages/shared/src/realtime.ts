import { z } from 'zod';
import type { Permission } from './permissions';

/**
 * Realtime contract shared by the worker (publisher), the API (WebSocket
 * fan-out) and the browser (subscriber).
 *
 *   worker --publish--> Valkey channel `pk3d:rt:<topic>` --> api --> /ws clients
 *
 * To add a topic (Phase 4 feeds): add a row to `REALTIME_TOPICS` with the
 * permission needed to subscribe and the schema of its payload. Nothing else in
 * the transport changes.
 */

// ---------------------------------------------------------------------------
// Topic payloads
// ---------------------------------------------------------------------------

/** Events on the `system` topic. */
export const systemEventSchema = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('heartbeat'),
    /** Which process produced it. */
    source: z.literal('worker'),
    /** Id of the BullMQ job that produced it. */
    jobId: z.string(),
    /** Seconds the producing process has been up. */
    uptimeSeconds: z.number().nonnegative(),
  }),
]);

export type SystemEvent = z.infer<typeof systemEventSchema>;

// ---------------------------------------------------------------------------
// Topic registry
// ---------------------------------------------------------------------------

export const REALTIME_TOPICS = {
  system: {
    /** Permission a signed-in user needs to subscribe. */
    permission: 'system:read-status',
    payload: systemEventSchema,
  },
} as const satisfies Record<string, { permission: Permission; payload: z.ZodType }>;

export type RealtimeTopic = keyof typeof REALTIME_TOPICS;

export const REALTIME_TOPIC_NAMES = Object.keys(REALTIME_TOPICS) as RealtimeTopic[];

export const realtimeTopicSchema = z.enum(
  REALTIME_TOPIC_NAMES as [RealtimeTopic, ...RealtimeTopic[]],
);

export type RealtimePayload<T extends RealtimeTopic> = z.infer<
  (typeof REALTIME_TOPICS)[T]['payload']
>;

export function isRealtimeTopic(value: unknown): value is RealtimeTopic {
  return typeof value === 'string' && Object.hasOwn(REALTIME_TOPICS, value);
}

// ---------------------------------------------------------------------------
// Valkey pub/sub
// ---------------------------------------------------------------------------

const CHANNEL_PREFIX = 'pk3d:rt:';

/** Valkey pub/sub channel carrying a topic. */
export function realtimeChannel(topic: RealtimeTopic): string {
  return `${CHANNEL_PREFIX}${topic}`;
}

/** The topic a Valkey channel carries, or null when it is not one of ours. */
export function topicOfChannel(channel: string): RealtimeTopic | null {
  if (!channel.startsWith(CHANNEL_PREFIX)) return null;
  const topic = channel.slice(CHANNEL_PREFIX.length);
  return isRealtimeTopic(topic) ? topic : null;
}

/**
 * Channel on which API instances tell each other to drop WebSocket
 * connections (an account was disabled, or its sessions were revoked).
 */
export const REALTIME_CONTROL_CHANNEL = 'pk3d:rt-control';

export const realtimeControlSchema = z.object({
  type: z.literal('disconnect'),
  userId: z.string().min(1),
  /** When set, only connections opened with this session are dropped. */
  sessionId: z.string().min(1).optional(),
});

export type RealtimeControl = z.infer<typeof realtimeControlSchema>;

/** What travels on a topic's Valkey channel (JSON). */
export interface RealtimeEnvelope<T extends RealtimeTopic = RealtimeTopic> {
  topic: T;
  /** ISO 8601 time at which the publisher produced the event. */
  publishedAt: string;
  payload: RealtimePayload<T>;
}

const envelopeShape = z.object({
  topic: realtimeTopicSchema,
  publishedAt: z.iso.datetime(),
  payload: z.unknown(),
});

/** Serialise an event for `PUBLISH`. Throws if the payload does not match the topic's schema. */
export function encodeRealtimeEnvelope<T extends RealtimeTopic>(
  topic: T,
  payload: RealtimePayload<T>,
  publishedAt: Date = new Date(),
): string {
  const checked: unknown = REALTIME_TOPICS[topic].payload.parse(payload);
  return JSON.stringify({ topic, publishedAt: publishedAt.toISOString(), payload: checked });
}

/**
 * Parse and validate a message received from Valkey. Returns null for anything
 * malformed, so one bad publisher cannot push arbitrary data to browsers.
 */
export function decodeRealtimeEnvelope(raw: string): RealtimeEnvelope | null {
  let json: unknown;
  try {
    json = JSON.parse(raw);
  } catch {
    return null;
  }
  const outer = envelopeShape.safeParse(json);
  if (!outer.success) return null;
  const payload = REALTIME_TOPICS[outer.data.topic].payload.safeParse(outer.data.payload);
  if (!payload.success) return null;
  return { topic: outer.data.topic, publishedAt: outer.data.publishedAt, payload: payload.data };
}

// ---------------------------------------------------------------------------
// WebSocket protocol (JSON text frames on /ws)
// ---------------------------------------------------------------------------

/** Most topics one subscribe / unsubscribe message may name. */
export const MAX_TOPICS_PER_MESSAGE = 32;

const topicList = z.array(z.string().min(1).max(64)).min(1).max(MAX_TOPICS_PER_MESSAGE);

/** Browser -> server. */
export const clientMessageSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('subscribe'), topics: topicList }),
  z.object({ type: z.literal('unsubscribe'), topics: topicList }),
  z.object({ type: z.literal('ping') }),
]);

export type ClientMessage = z.infer<typeof clientMessageSchema>;

export const REALTIME_ERROR_CODES = [
  /** The frame was not JSON or did not match `clientMessageSchema`. */
  'invalid_message',
  /** A named topic does not exist. */
  'unknown_topic',
  /** The account may not subscribe to a named topic. */
  'forbidden',
  /** Too many messages in a short time; the connection is closed. */
  'rate_limited',
] as const;

export type RealtimeErrorCode = (typeof REALTIME_ERROR_CODES)[number];

/** Server -> browser. */
export const serverMessageSchema = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('welcome'),
    connectionId: z.string(),
    /** Topics this account may subscribe to. */
    topics: z.array(realtimeTopicSchema),
    /** The server pings at this interval and drops connections that do not answer. */
    heartbeatIntervalMs: z.number().int().positive(),
  }),
  z.object({ type: z.literal('subscribed'), topics: z.array(realtimeTopicSchema) }),
  z.object({ type: z.literal('unsubscribed'), topics: z.array(realtimeTopicSchema) }),
  z.object({
    type: z.literal('event'),
    topic: realtimeTopicSchema,
    publishedAt: z.iso.datetime(),
    payload: z.unknown(),
  }),
  z.object({ type: z.literal('pong') }),
  z.object({
    type: z.literal('error'),
    code: z.enum(REALTIME_ERROR_CODES),
    message: z.string(),
    /** The topics the error is about, when it is about topics. */
    topics: z.array(z.string()).optional(),
  }),
]);

export type ServerMessage = z.infer<typeof serverMessageSchema>;

/**
 * WebSocket close codes the server uses (4000-4999 is the application range).
 * The browser decides from these whether to reconnect.
 */
export const WS_CLOSE = {
  /** Server is shutting down; reconnect with back-off. */
  GOING_AWAY: 1001,
  /** Protocol abuse (bad frames, flooding). Do not reconnect automatically. */
  POLICY_VIOLATION: 1008,
  /** The session ended (sign-out, revoked, expired, account disabled). Sign in again. */
  SESSION_ENDED: 4401,
  /** The client was too slow to keep up; reconnect. */
  SLOW_CONSUMER: 4408,
} as const;

/** How often the worker publishes the system heartbeat. */
export const SYSTEM_HEARTBEAT_INTERVAL_MS = 15_000;
