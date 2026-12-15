import type { AddressInfo } from 'node:net';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { WebSocket } from 'ws';
import { sessions, users } from '@pk3d/db';
import {
  WS_CLOSE,
  apiErrorSchema,
  encodeRealtimeEnvelope,
  realtimeChannel,
  serverMessageSchema,
  systemEventSchema,
  type ClientMessage,
  type ServerMessage,
  type SystemEvent,
} from '@pk3d/shared';
import {
  ADMIN,
  ORIGIN,
  cookiesOf,
  createTestApp,
  hasServices,
  postJson,
  signIn,
  type TestApp,
} from './support/harness';

const HEARTBEAT_MS = 150;
const SESSION_CHECK_MS = 200;
const WAIT_MS = 5_000;

interface Client {
  socket: WebSocket;
  /** The next server message, validated against the shared schema. */
  next: () => Promise<ServerMessage>;
  /** Resolves with the close code. */
  closed: Promise<number>;
  pings: () => number;
  send: (message: ClientMessage) => void;
  /** True when nothing arrives within `ms`. */
  quietFor: (ms: number) => Promise<boolean>;
}

interface Refusal {
  status: number;
  body: unknown;
}

function heartbeatEvent(jobId: string): SystemEvent {
  return { kind: 'heartbeat', source: 'worker', jobId, uptimeSeconds: 1 };
}

describe.skipIf(!hasServices)('WebSocket /ws (real server, real Valkey pub/sub)', () => {
  let t: TestApp;
  let url: string;
  let adminCookie: string;
  const open: WebSocket[] = [];
  /**
   * Job ids of the events THIS file published. Pub/sub channels are not
   * scoped by Valkey database, so when another suite shares the server (a
   * worker publishing real heartbeats) its events arrive here too; the client
   * below drops every event this file did not publish.
   */
  const ownJobIds = new Set<string>();

  beforeAll(async () => {
    t = await createTestApp({
      valkeyDb: 7,
      env: { AUTH_RATE_LIMIT_PER_MINUTE: '100' },
      wsHeartbeatIntervalMs: HEARTBEAT_MS,
      wsSessionCheckIntervalMs: SESSION_CHECK_MS,
    });
    await t.app.listen({ host: '127.0.0.1', port: 0 });
    const { port } = t.app.server.address() as AddressInfo;
    url = `ws://127.0.0.1:${port}/ws`;
    adminCookie = await signIn(t.app, ADMIN);
  });

  afterAll(async () => {
    for (const socket of open) socket.terminate();
    await t.close();
  });

  /** Attempt a handshake that the server must refuse; resolves with the HTTP answer. */
  function refused(headers: Record<string, string>): Promise<Refusal> {
    return new Promise((resolve, reject) => {
      const socket = new WebSocket(url, { headers });
      socket.on('open', () => {
        socket.terminate();
        reject(new Error('the connection was accepted'));
      });
      socket.on('unexpected-response', (_request, response) => {
        const chunks: Buffer[] = [];
        response.on('data', (chunk: Buffer) => chunks.push(chunk));
        response.on('end', () => {
          const text = Buffer.concat(chunks).toString('utf8');
          let body: unknown = text;
          try {
            body = JSON.parse(text);
          } catch {
            // keep the text
          }
          resolve({ status: response.statusCode ?? 0, body });
        });
      });
      socket.on('error', reject);
    });
  }

  function connect(cookie: string): Promise<Client> {
    return new Promise((resolve, reject) => {
      const socket = new WebSocket(url, { headers: { origin: ORIGIN, cookie } });
      open.push(socket);
      const queue: ServerMessage[] = [];
      const waiters: ((message: ServerMessage) => void)[] = [];
      let pingCount = 0;

      socket.on('message', (data: Buffer) => {
        const message = serverMessageSchema.parse(JSON.parse(data.toString('utf8')));
        if (message.type === 'event') {
          const payload = systemEventSchema.safeParse(message.payload);
          if (payload.success && !ownJobIds.has(payload.data.jobId)) return;
        }
        const waiter = waiters.shift();
        if (waiter === undefined) queue.push(message);
        else waiter(message);
      });
      socket.on('ping', () => {
        pingCount += 1;
      });
      const closed = new Promise<number>((resolveClosed) => {
        socket.on('close', (code) => {
          resolveClosed(code);
        });
      });

      const next = (): Promise<ServerMessage> => {
        const ready = queue.shift();
        if (ready !== undefined) return Promise.resolve(ready);
        return new Promise((resolveNext, rejectNext) => {
          const timer = setTimeout(() => {
            rejectNext(new Error(`no websocket message within ${WAIT_MS} ms`));
          }, WAIT_MS);
          waiters.push((message) => {
            clearTimeout(timer);
            resolveNext(message);
          });
        });
      };

      socket.on('unexpected-response', (_request, response) => {
        reject(new Error(`handshake refused with ${response.statusCode ?? 0}`));
      });
      socket.on('error', reject);
      socket.on('open', () => {
        resolve({
          socket,
          next,
          closed,
          pings: () => pingCount,
          send: (message) => {
            socket.send(JSON.stringify(message));
          },
          quietFor: async (ms) => {
            await new Promise((resolveWait) => setTimeout(resolveWait, ms));
            return queue.length === 0;
          },
        });
      });
    });
  }

  async function publishHeartbeat(jobId: string, publishedAt = new Date()): Promise<void> {
    ownJobIds.add(jobId);
    await t.valkey.publish(
      realtimeChannel('system'),
      encodeRealtimeEnvelope('system', heartbeatEvent(jobId), publishedAt),
    );
  }

  /** A fresh viewer account, so a test can change its password or lose its sessions. */
  async function createAccount(email: string): Promise<{ email: string; password: string }> {
    const account = { email, password: 'first password 12345' };
    const created = await postJson(
      t.app,
      '/api/admin/users',
      { ...account, name: 'Socket Owner', role: 'viewer' },
      adminCookie,
    );
    expect(created.statusCode).toBe(201);
    return account;
  }

  async function subscribed(cookie: string): Promise<Client> {
    const client = await connect(cookie);
    expect((await client.next()).type).toBe('welcome');
    client.send({ type: 'subscribe', topics: ['system'] });
    expect(await client.next()).toEqual({ type: 'subscribed', topics: ['system'] });
    return client;
  }

  it('refuses a handshake without a session cookie (401, uniform error body, no socket)', async () => {
    const answer = await refused({ origin: ORIGIN });
    expect(answer.status).toBe(401);
    expect(apiErrorSchema.parse(answer.body).code).toBe('unauthenticated');
    expect(t.app.websocketServer.clients.size).toBe(0);
  });

  it('refuses a made-up session cookie', async () => {
    const answer = await refused({
      origin: ORIGIN,
      cookie: 'pk3d.session_token=not-a-real-token.signature',
    });
    expect(answer.status).toBe(401);
  });

  it('refuses a foreign or missing Origin even with a valid session (403)', async () => {
    const foreign = await refused({ origin: 'https://evil.example', cookie: adminCookie });
    expect(foreign.status).toBe(403);
    expect(apiErrorSchema.parse(foreign.body).code).toBe('forbidden');
    const missing = await refused({ cookie: adminCookie });
    expect(missing.status).toBe(403);
  });

  it('welcomes an authenticated client and delivers a message published to Valkey', async () => {
    const client = await connect(adminCookie);
    const welcome = await client.next();
    expect(welcome).toMatchObject({
      type: 'welcome',
      topics: ['system'],
      heartbeatIntervalMs: HEARTBEAT_MS,
    });

    client.send({ type: 'subscribe', topics: ['system'] });
    expect(await client.next()).toEqual({ type: 'subscribed', topics: ['system'] });
    expect(t.app.websocketServer.clients.size).toBe(1);

    const publishedAt = new Date('2026-12-15T10:00:00.000Z');
    await publishHeartbeat('job-42', publishedAt);
    expect(await client.next()).toEqual({
      type: 'event',
      topic: 'system',
      publishedAt: publishedAt.toISOString(),
      payload: heartbeatEvent('job-42'),
    });
    client.socket.close();
    await client.closed;
  });

  it('delivers nothing before subscribe or after unsubscribe', async () => {
    const client = await connect(adminCookie);
    expect((await client.next()).type).toBe('welcome');

    await publishHeartbeat('before-subscribe');
    expect(await client.quietFor(200)).toBe(true);

    client.send({ type: 'subscribe', topics: ['system'] });
    expect((await client.next()).type).toBe('subscribed');
    await publishHeartbeat('while-subscribed');
    expect(await client.next()).toMatchObject({
      type: 'event',
      payload: { jobId: 'while-subscribed' },
    });

    client.send({ type: 'unsubscribe', topics: ['system'] });
    expect(await client.next()).toEqual({ type: 'unsubscribed', topics: ['system'] });
    await publishHeartbeat('after-unsubscribe');
    expect(await client.quietFor(200)).toBe(true);
    client.socket.close();
    await client.closed;
  });

  it('never forwards a malformed or mis-addressed publication', async () => {
    const client = await subscribed(adminCookie);
    await t.valkey.publish(realtimeChannel('system'), 'not json');
    await t.valkey.publish(
      realtimeChannel('system'),
      JSON.stringify({
        topic: 'system',
        publishedAt: new Date().toISOString(),
        payload: { kind: 'heartbeat', html: '<script>alert(1)</script>' },
      }),
    );
    expect(await client.quietFor(200)).toBe(true);
    await publishHeartbeat('still-works');
    expect(await client.next()).toMatchObject({ type: 'event', payload: { jobId: 'still-works' } });
    client.socket.close();
    await client.closed;
  });

  it('answers ping, and reports unknown topics and invalid frames without closing', async () => {
    const client = await connect(adminCookie);
    expect((await client.next()).type).toBe('welcome');

    client.send({ type: 'ping' });
    expect(await client.next()).toEqual({ type: 'pong' });

    client.send({ type: 'subscribe', topics: ['no-such-topic'] });
    expect(await client.next()).toMatchObject({
      type: 'error',
      code: 'unknown_topic',
      topics: ['no-such-topic'],
    });

    client.socket.send('this is not json');
    expect(await client.next()).toMatchObject({ type: 'error', code: 'invalid_message' });
    client.socket.send(JSON.stringify({ type: 'publish', topic: 'system', payload: {} }));
    expect(await client.next()).toMatchObject({ type: 'error', code: 'invalid_message' });

    expect(client.socket.readyState).toBe(WebSocket.OPEN);
    client.socket.close();
    await client.closed;
  });

  it('pings on the heartbeat interval and keeps an answering client connected', async () => {
    const client = await connect(adminCookie);
    expect((await client.next()).type).toBe('welcome');
    await new Promise((resolve) => setTimeout(resolve, HEARTBEAT_MS * 4));
    expect(client.pings()).toBeGreaterThanOrEqual(2);
    expect(client.socket.readyState).toBe(WebSocket.OPEN);
    client.socket.close();
    await client.closed;
  });

  it('drops a client that stops answering pings', async () => {
    const client = await connect(adminCookie);
    expect((await client.next()).type).toBe('welcome');
    // Stop the automatic pong; the server must notice within two intervals.
    client.socket.pong = () => undefined;
    const code = await client.closed;
    expect(code).toBe(1006);
  });

  it('closes the socket with SESSION_ENDED when its session signs out', async () => {
    const cookie = await signIn(t.app, ADMIN);
    const client = await subscribed(cookie);
    const other = await subscribed(adminCookie);

    const signOut = await postJson(t.app, '/api/auth/sign-out', undefined, cookie);
    expect(signOut.statusCode).toBe(200);
    expect(await client.closed).toBe(WS_CLOSE.SESSION_ENDED);

    // The same account's other session is untouched, and the old cookie cannot reconnect.
    await publishHeartbeat('after-sign-out');
    expect(await other.next()).toMatchObject({ type: 'event' });
    expect((await refused({ origin: ORIGIN, cookie })).status).toBe(401);
    other.socket.close();
    await other.closed;
  });

  it('closes every socket of the account when it changes its password', async () => {
    const account = await createAccount('pw-socket@example.org');
    // Two devices: the one that changes the password, and one to be evicted
    // (for instance a session opened with a stolen cookie).
    const ownCookie = await signIn(t.app, account);
    const otherCookie = await signIn(t.app, account);
    const own = await subscribed(ownCookie);
    const other = await subscribed(otherCookie);
    const bystander = await subscribed(adminCookie);

    const changed = await postJson(
      t.app,
      '/api/auth/change-password',
      { currentPassword: account.password, newPassword: 'second password 12345' },
      ownCookie,
    );
    expect(changed.statusCode).toBe(200);

    // better-auth deleted both sessions and issued a new one: both sockets end.
    expect(await other.closed).toBe(WS_CLOSE.SESSION_ENDED);
    expect(await own.closed).toBe(WS_CLOSE.SESSION_ENDED);

    // Neither old cookie can come back; the cookie issued by the change can.
    expect((await refused({ origin: ORIGIN, cookie: otherCookie })).status).toBe(401);
    expect((await refused({ origin: ORIGIN, cookie: ownCookie })).status).toBe(401);
    const renewed = await subscribed(cookiesOf(changed));

    // Other accounts are untouched.
    await publishHeartbeat('after-password-change');
    expect(await bystander.next()).toMatchObject({ payload: { jobId: 'after-password-change' } });
    expect(await renewed.next()).toMatchObject({ payload: { jobId: 'after-password-change' } });
    for (const client of [renewed, bystander]) {
      client.socket.close();
      await client.closed;
    }
  });

  it('keeps the sockets of other sessions when the password changes without revoking them', async () => {
    const account = await createAccount('pw-keep@example.org');
    const ownCookie = await signIn(t.app, account);
    const other = await subscribed(await signIn(t.app, account));

    const changed = await postJson(
      t.app,
      '/api/auth/change-password',
      {
        currentPassword: account.password,
        newPassword: 'second password 12345',
        revokeOtherSessions: false,
      },
      ownCookie,
    );
    expect(changed.statusCode).toBe(200);
    await publishHeartbeat('kept');
    expect(await other.next()).toMatchObject({ payload: { jobId: 'kept' } });
    other.socket.close();
    await other.closed;
  });

  it('drops a socket whose session row has gone, even when no disconnect was published', async () => {
    const account = await createAccount('gone@example.org');
    const cookie = await signIn(t.app, account);
    const client = await subscribed(cookie);
    const survivor = await subscribed(adminCookie);

    // Remove the session behind the API's back (no control message at all).
    const [user] = await t.db.select().from(users).where(eq(users.email, account.email));
    if (user === undefined) throw new Error('account was not created');
    await t.db.delete(sessions).where(eq(sessions.userId, user.id));

    // The hub's periodic re-check notices within one interval.
    expect(await client.closed).toBe(WS_CLOSE.SESSION_ENDED);
    await new Promise((resolve) => setTimeout(resolve, SESSION_CHECK_MS * 2));
    expect(survivor.socket.readyState).toBe(WebSocket.OPEN);
    survivor.socket.close();
    await survivor.closed;
  });
});
