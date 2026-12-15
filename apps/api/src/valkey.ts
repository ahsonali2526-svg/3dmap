import { Redis } from 'ioredis';

export type Valkey = Redis;

export interface ValkeyOptions {
  url: string;
  /** Shown by `CLIENT LIST` on the server. */
  name: string;
  onError: (error: Error) => void;
}

/**
 * Open a Valkey connection. Commands fail fast while the server is unreachable
 * (no unbounded offline queue), so a request never hangs on a dead cache; the
 * client keeps reconnecting in the background.
 */
export function createValkey(options: ValkeyOptions): Valkey {
  const client = new Redis(options.url, {
    connectionName: options.name,
    maxRetriesPerRequest: 1,
    enableOfflineQueue: false,
    connectTimeout: 5_000,
    retryStrategy: (attempt) => Math.min(attempt * 200, 5_000),
  });
  // Without a listener ioredis prints "Unhandled error event" for each failure.
  client.on('error', options.onError);
  return client;
}

/**
 * A connection for SUBSCRIBE. It keeps the offline queue so subscriptions made
 * before the socket is up are not lost, and ioredis re-subscribes on reconnect.
 */
export function createValkeySubscriber(options: ValkeyOptions): Valkey {
  const client = new Redis(options.url, {
    connectionName: options.name,
    maxRetriesPerRequest: null,
    connectTimeout: 5_000,
    retryStrategy: (attempt) => Math.min(attempt * 200, 5_000),
  });
  client.on('error', options.onError);
  return client;
}

/** Resolve once the connection is ready, or reject after `timeoutMs`. */
export async function waitForValkey(client: Valkey, timeoutMs: number): Promise<void> {
  if (client.status === 'ready') return;
  await new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => {
      client.off('ready', onReady);
      reject(new Error(`Valkey was not reachable within ${timeoutMs} ms`));
    }, timeoutMs);
    const onReady = () => {
      clearTimeout(timer);
      resolve();
    };
    client.once('ready', onReady);
  });
}
