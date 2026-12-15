import { randomUUID } from 'node:crypto';
import type { WebSocket } from 'ws';
import {
  REALTIME_CONTROL_CHANNEL,
  REALTIME_TOPICS,
  REALTIME_TOPIC_NAMES,
  WS_CLOSE,
  can,
  clientMessageSchema,
  decodeRealtimeEnvelope,
  isRealtimeTopic,
  realtimeChannel,
  realtimeControlSchema,
  type RealtimeControl,
  type RealtimeTopic,
  type ServerMessage,
} from '@pk3d/shared';
import type { AuthContext } from '../auth/session';
import type { Valkey } from '../valkey';

export interface HubLogger {
  debug: (object: Record<string, unknown>, message: string) => void;
  info: (object: Record<string, unknown>, message: string) => void;
  warn: (object: Record<string, unknown>, message: string) => void;
}

export interface RealtimeHubOptions {
  /** A dedicated Valkey connection; it is put into subscriber mode. */
  subscriber: Valkey;
  logger: HubLogger;
  /** Ping interval; a connection that misses one whole interval is dropped. Default 30 s. */
  heartbeatIntervalMs?: number;
  /** A client holding more than this many unsent bytes is dropped. Default 1 MiB. */
  maxBufferedBytes?: number;
  /** Open connections allowed per account. Default 20. */
  maxConnectionsPerUser?: number;
  /** Client messages allowed per 10 s before the connection is closed. Default 60. */
  maxMessagesPerWindow?: number;
  /**
   * Given the session ids of the open connections, answer the ones that still
   * exist and have not expired. The hub asks every `sessionCheckIntervalMs`
   * and drops the connections of every other session. This is the backstop
   * for a revocation whose control message was lost (Valkey briefly down, or
   * a session row removed by something other than the API).
   */
  liveSessions?: (sessionIds: readonly string[]) => Promise<ReadonlySet<string>>;
  /** How often `liveSessions` is asked. Default 60 s. */
  sessionCheckIntervalMs?: number;
}

/** The part of a `ws` socket the hub uses. */
export type RealtimeSocket = Pick<
  WebSocket,
  'on' | 'send' | 'close' | 'terminate' | 'ping' | 'readyState' | 'bufferedAmount'
>;

export interface RealtimeHub {
  /** Subscribe to the Valkey channels. Resolves once Valkey has confirmed. */
  start: () => Promise<void>;
  /** Take ownership of an accepted, authenticated socket. */
  attach: (socket: RealtimeSocket, auth: AuthContext) => void;
  /** Drop this instance's connections of a user (optionally only one session). Returns how many. */
  disconnect: (control: DisconnectTarget) => number;
  /** Ask `liveSessions` now and drop the connections of sessions that are gone. Returns how many. */
  checkSessions: () => Promise<number>;
  stats: () => { connections: number; subscriptions: Record<RealtimeTopic, number> };
  /** Close every connection (1001) and stop the heartbeat. */
  close: () => void;
}

interface Connection {
  id: string;
  socket: RealtimeSocket;
  auth: AuthContext;
  topics: Set<RealtimeTopic>;
  /** Set by each pong; cleared by each ping. */
  alive: boolean;
  windowStartedAt: number;
  messagesInWindow: number;
}

export type DisconnectTarget = Pick<RealtimeControl, 'userId' | 'sessionId'>;

const MESSAGE_WINDOW_MS = 10_000;
const OPEN = 1;

/** Tell every API instance (this one included) to drop a user's connections. */
export async function publishRealtimeControl(
  publisher: Valkey,
  control: RealtimeControl,
): Promise<void> {
  await publisher.publish(REALTIME_CONTROL_CHANNEL, JSON.stringify(control));
}

/**
 * Fans Valkey pub/sub messages out to WebSocket clients.
 *
 * One hub per API process, one Valkey subscriber connection per hub. Because
 * every instance subscribes to the same channels, a message published once
 * (by a worker) reaches the clients of all instances.
 */
export function createRealtimeHub(options: RealtimeHubOptions): RealtimeHub {
  const { subscriber, logger } = options;
  const heartbeatIntervalMs = options.heartbeatIntervalMs ?? 30_000;
  const maxBufferedBytes = options.maxBufferedBytes ?? 1_048_576;
  const maxConnectionsPerUser = options.maxConnectionsPerUser ?? 20;
  const maxMessagesPerWindow = options.maxMessagesPerWindow ?? 60;
  const sessionCheckIntervalMs = options.sessionCheckIntervalMs ?? 60_000;

  const connections = new Map<string, Connection>();
  const byTopic = new Map<RealtimeTopic, Set<Connection>>(
    REALTIME_TOPIC_NAMES.map((topic) => [topic, new Set<Connection>()]),
  );
  let heartbeat: NodeJS.Timeout | undefined;
  let sessionCheck: NodeJS.Timeout | undefined;
  let checkingSessions = false;
  let closed = false;

  function send(connection: Connection, message: ServerMessage): void {
    sendRaw(connection, JSON.stringify(message));
  }

  function sendRaw(connection: Connection, data: string): void {
    const { socket } = connection;
    if (socket.readyState !== OPEN) return;
    if (socket.bufferedAmount > maxBufferedBytes) {
      logger.warn({ connectionId: connection.id }, 'dropping slow websocket client');
      socket.close(WS_CLOSE.SLOW_CONSUMER, 'slow consumer');
      return;
    }
    socket.send(data);
  }

  function remove(connection: Connection): void {
    connections.delete(connection.id);
    for (const topic of connection.topics) byTopic.get(topic)?.delete(connection);
    connection.topics.clear();
  }

  function allowedTopics(auth: AuthContext): RealtimeTopic[] {
    return REALTIME_TOPIC_NAMES.filter((topic) =>
      can(auth.user.role, REALTIME_TOPICS[topic].permission),
    );
  }

  function subscribe(connection: Connection, requested: readonly string[]): void {
    const accepted: RealtimeTopic[] = [];
    const unknown: string[] = [];
    const denied: string[] = [];
    for (const name of new Set(requested)) {
      if (!isRealtimeTopic(name)) unknown.push(name);
      else if (!can(connection.auth.user.role, REALTIME_TOPICS[name].permission)) denied.push(name);
      else {
        connection.topics.add(name);
        byTopic.get(name)?.add(connection);
        accepted.push(name);
      }
    }
    if (accepted.length > 0) send(connection, { type: 'subscribed', topics: accepted });
    if (unknown.length > 0) {
      send(connection, {
        type: 'error',
        code: 'unknown_topic',
        message: 'No such topic.',
        topics: unknown,
      });
    }
    if (denied.length > 0) {
      send(connection, {
        type: 'error',
        code: 'forbidden',
        message: 'Your account may not subscribe to this topic.',
        topics: denied,
      });
    }
  }

  function unsubscribe(connection: Connection, requested: readonly string[]): void {
    const removed: RealtimeTopic[] = [];
    for (const name of new Set(requested)) {
      if (isRealtimeTopic(name) && connection.topics.delete(name)) {
        byTopic.get(name)?.delete(connection);
        removed.push(name);
      }
    }
    send(connection, { type: 'unsubscribed', topics: removed });
  }

  function overMessageBudget(connection: Connection): boolean {
    const now = Date.now();
    if (now - connection.windowStartedAt >= MESSAGE_WINDOW_MS) {
      connection.windowStartedAt = now;
      connection.messagesInWindow = 0;
    }
    connection.messagesInWindow += 1;
    return connection.messagesInWindow > maxMessagesPerWindow;
  }

  function onClientMessage(connection: Connection, data: Buffer, isBinary: boolean): void {
    if (overMessageBudget(connection)) {
      send(connection, { type: 'error', code: 'rate_limited', message: 'Too many messages.' });
      connection.socket.close(WS_CLOSE.POLICY_VIOLATION, 'rate limited');
      return;
    }
    let json: unknown;
    try {
      json = isBinary ? undefined : JSON.parse(data.toString('utf8'));
    } catch {
      json = undefined;
    }
    const parsed = clientMessageSchema.safeParse(json);
    if (!parsed.success) {
      send(connection, {
        type: 'error',
        code: 'invalid_message',
        message: 'Expected a JSON subscribe, unsubscribe or ping message.',
      });
      return;
    }
    switch (parsed.data.type) {
      case 'subscribe':
        subscribe(connection, parsed.data.topics);
        return;
      case 'unsubscribe':
        unsubscribe(connection, parsed.data.topics);
        return;
      case 'ping':
        send(connection, { type: 'pong' });
        return;
    }
  }

  function onValkeyMessage(channel: string, raw: string): void {
    if (channel === REALTIME_CONTROL_CHANNEL) {
      let json: unknown;
      try {
        json = JSON.parse(raw);
      } catch {
        json = undefined;
      }
      const control = realtimeControlSchema.safeParse(json);
      if (control.success) disconnect(control.data);
      else logger.warn({ channel }, 'ignored malformed realtime control message');
      return;
    }
    const envelope = decodeRealtimeEnvelope(raw);
    if (envelope === null || realtimeChannel(envelope.topic) !== channel) {
      logger.warn({ channel }, 'ignored malformed realtime message');
      return;
    }
    const subscribers = byTopic.get(envelope.topic);
    if (subscribers === undefined || subscribers.size === 0) return;
    const frame = JSON.stringify({
      type: 'event',
      topic: envelope.topic,
      publishedAt: envelope.publishedAt,
      payload: envelope.payload,
    } satisfies ServerMessage);
    for (const connection of subscribers) sendRaw(connection, frame);
  }

  function beat(): void {
    const now = Date.now();
    for (const connection of connections.values()) {
      if (connection.auth.session.expiresAt.getTime() <= now) {
        connection.socket.close(WS_CLOSE.SESSION_ENDED, 'session expired');
        continue;
      }
      if (!connection.alive) {
        // No pong since the previous ping: the peer is gone.
        connection.socket.terminate();
        continue;
      }
      connection.alive = false;
      connection.socket.ping();
    }
  }

  function disconnect(control: DisconnectTarget): number {
    let dropped = 0;
    for (const connection of connections.values()) {
      if (connection.auth.user.id !== control.userId) continue;
      if (control.sessionId !== undefined && connection.auth.session.id !== control.sessionId) {
        continue;
      }
      connection.socket.close(WS_CLOSE.SESSION_ENDED, 'session ended');
      dropped += 1;
    }
    return dropped;
  }

  async function checkSessions(): Promise<number> {
    const { liveSessions } = options;
    if (liveSessions === undefined || checkingSessions || connections.size === 0) return 0;
    checkingSessions = true;
    try {
      // Only connections open before the question was asked are judged by the answer.
      const asked = [...connections.values()];
      const live = await liveSessions([...new Set(asked.map((c) => c.auth.session.id))]);
      let dropped = 0;
      for (const connection of asked) {
        if (live.has(connection.auth.session.id) || !connections.has(connection.id)) continue;
        connection.socket.close(WS_CLOSE.SESSION_ENDED, 'session ended');
        dropped += 1;
      }
      if (dropped > 0) logger.info({ dropped }, 'dropped websocket connections of ended sessions');
      return dropped;
    } finally {
      checkingSessions = false;
    }
  }

  return {
    start: async () => {
      subscriber.on('message', onValkeyMessage);
      await subscriber.subscribe(
        REALTIME_CONTROL_CHANNEL,
        ...REALTIME_TOPIC_NAMES.map((topic) => realtimeChannel(topic)),
      );
      heartbeat = setInterval(beat, heartbeatIntervalMs);
      heartbeat.unref();
      if (options.liveSessions !== undefined) {
        sessionCheck = setInterval(() => {
          // A failed lookup (database briefly down) drops nobody; the next one retries.
          checkSessions().catch((error: unknown) => {
            logger.warn({ err: error }, 'could not re-check websocket sessions');
          });
        }, sessionCheckIntervalMs);
        sessionCheck.unref();
      }
    },

    attach: (socket, auth) => {
      if (closed) {
        socket.close(WS_CLOSE.GOING_AWAY, 'server shutting down');
        return;
      }
      let openForUser = 0;
      for (const existing of connections.values()) {
        if (existing.auth.user.id === auth.user.id) openForUser += 1;
      }
      if (openForUser >= maxConnectionsPerUser) {
        socket.close(WS_CLOSE.POLICY_VIOLATION, 'too many connections');
        return;
      }
      const connection: Connection = {
        id: randomUUID(),
        socket,
        auth,
        topics: new Set(),
        alive: true,
        windowStartedAt: Date.now(),
        messagesInWindow: 0,
      };
      connections.set(connection.id, connection);

      socket.on('pong', () => {
        connection.alive = true;
      });
      socket.on('message', (data: Buffer | ArrayBuffer | Buffer[], isBinary: boolean) => {
        const buffer = Array.isArray(data)
          ? Buffer.concat(data)
          : data instanceof ArrayBuffer
            ? Buffer.from(data)
            : data;
        onClientMessage(connection, buffer, isBinary);
      });
      socket.on('close', () => {
        remove(connection);
      });
      socket.on('error', (error: Error) => {
        logger.debug({ connectionId: connection.id, err: error }, 'websocket error');
        socket.terminate();
      });

      send(connection, {
        type: 'welcome',
        connectionId: connection.id,
        topics: allowedTopics(auth),
        heartbeatIntervalMs,
      });
    },

    disconnect,
    checkSessions,

    stats: () => ({
      connections: connections.size,
      subscriptions: Object.fromEntries(
        REALTIME_TOPIC_NAMES.map((topic) => [topic, byTopic.get(topic)?.size ?? 0]),
      ) as Record<RealtimeTopic, number>,
    }),

    close: () => {
      closed = true;
      if (heartbeat !== undefined) clearInterval(heartbeat);
      if (sessionCheck !== undefined) clearInterval(sessionCheck);
      subscriber.off('message', onValkeyMessage);
      for (const connection of connections.values()) {
        connection.socket.close(WS_CLOSE.GOING_AWAY, 'server shutting down');
      }
    },
  };
}
