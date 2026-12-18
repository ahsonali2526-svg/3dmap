import { randomUUID } from 'node:crypto';
import type { Server } from 'node:http';
import cookie from '@fastify/cookie';
import cors from '@fastify/cors';
import helmet from '@fastify/helmet';
import rateLimit from '@fastify/rate-limit';
import sensible from '@fastify/sensible';
import websocket from '@fastify/websocket';
import { and, gt, inArray } from 'drizzle-orm';
import Fastify, {
  LogController,
  type FastifyBaseLogger,
  type FastifyHttpOptions,
  type FastifyInstance,
} from 'fastify';
import { serializerCompiler, validatorCompiler } from 'fastify-type-provider-zod';
import { listGeodataLoads, sessions, type DatabaseHandle } from '@pk3d/db';
import { createAuth } from './auth/auth';
import { createSessionResolver } from './auth/session';
import type { AppConfig } from './config/env';
import { SERVICE_NAME, type AppContext } from './context';
import { AppError, forbidden } from './errors';
import { clientRateLimitKey } from './lib/client-key';
import { loggerOptions } from './logger';
import { auditRoutes } from './modules/audit/routes';
import { authRoutes } from './modules/auth/routes';
import { healthRoutes } from './modules/health/routes';
import { imageryRoutes } from './modules/imagery/routes';
import { mapRoutes } from './modules/map/routes';
import { searchRoutes } from './modules/search/routes';
import { createMapConfigService } from './modules/map/service';
import { providerRoutes } from './modules/providers/routes';
import { userRoutes } from './modules/users/routes';
import { authPlugin } from './plugins/auth';
import { registerErrorHandling } from './plugins/error-handler';
import { API_CSP, registerOpenApi } from './plugins/openapi';
import { createProviderRegistry } from './providers/registry';
import { createImageryBudget, resolveBudgetLimits } from './providers/satellite/budget';
import { createSatelliteService } from './providers/satellite/service';
import type { ErrorReporter } from './sentry';
import type { Valkey } from './valkey';
import { createRealtimeHub } from './ws/hub';
import { websocketRoutes } from './ws/routes';

export interface BuildAppOptions {
  config: AppConfig;
  /** PostgreSQL pool. The caller closes it after `app.close()`. */
  database: DatabaseHandle;
  /** Valkey connection for commands, rate limits and PUBLISH. The caller closes it. */
  valkey: Valkey;
  /** A second Valkey connection, dedicated to SUBSCRIBE. The caller closes it. */
  subscriber: Valkey;
  reporter: ErrorReporter;
  /** Use an existing logger (tests); otherwise one is built from the config. */
  logger?: FastifyBaseLogger;
  /** WebSocket ping interval. Default 30 s. */
  wsHeartbeatIntervalMs?: number;
  /** How often open WebSockets are re-checked against the sessions table. Default 60 s. */
  wsSessionCheckIntervalMs?: number;
  /** Replaces the satellite provider's host (tests point it at a local server). */
  satelliteEndpoint?: string;
  /** Time limit for one satellite tile from the provider. Default 10 s. */
  satelliteTimeoutMs?: number;
  /** How long one `/api/map/config` answer is reused. Default 15 s. */
  mapConfigTtlMs?: number;
}

const BODY_LIMIT_BYTES = 1_048_576;
/** WebSocket clients only send small control messages. */
const WS_MAX_PAYLOAD_BYTES = 4_096;
const SAFE_REQUEST_ID = /^[A-Za-z0-9._-]{8,64}$/;
const QUIET_PATHS = new Set(['/api/health', '/api/ready']);
const UNSAFE_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

/**
 * Assemble the API. Nothing here reads `process.env` or opens a connection:
 * everything arrives through `options`, so tests build the same app against
 * throwaway services.
 */
export async function buildApp(options: BuildAppOptions): Promise<FastifyInstance> {
  const { config, database, valkey, subscriber, reporter } = options;
  const { env } = config;

  const hops = env.TRUST_PROXY_HOPS;
  const serverOptions: FastifyHttpOptions<Server> = {
    ...(options.logger === undefined
      ? { logger: loggerOptions(env, SERVICE_NAME) }
      : { loggerInstance: options.logger }),
    // Behind N reverse proxies, trust exactly the N nearest hops of
    // X-Forwarded-For (hop 0 is the socket peer); with 0 the header is ignored.
    trustProxy: hops > 0 ? (_address, hop) => hop < hops : false,
    bodyLimit: BODY_LIMIT_BYTES,
    // A well-formed id from the proxy is kept so one id follows the request
    // through every log; anything else is replaced.
    requestIdHeader: false,
    genReqId: (request) => {
      const incoming = request.headers['x-request-id'];
      return typeof incoming === 'string' && SAFE_REQUEST_ID.test(incoming)
        ? incoming
        : randomUUID();
    },
    routerOptions: { ignoreTrailingSlash: true },
    // Probes arrive every few seconds; their request lines would drown the log.
    logController: new LogController({
      disableRequestLogging: (request) => QUIET_PATHS.has(request.url),
    }),
  };
  const app = Fastify(serverOptions);

  app.setValidatorCompiler(validatorCompiler);
  app.setSerializerCompiler(serializerCompiler);

  registerErrorHandling(app, {
    reportError: (error, request) => {
      reporter.capture(error, request);
    },
  });

  app.addHook('onRequest', async (request, reply) => {
    await Promise.resolve();
    reply.header('x-request-id', request.id);
  });

  // --- security headers, CORS, cookies ---------------------------------------
  await app.register(helmet, {
    // Set as a plain header below so the docs routes can replace it.
    contentSecurityPolicy: false,
    crossOriginResourcePolicy: { policy: 'same-site' },
    referrerPolicy: { policy: 'no-referrer' },
    // HSTS only makes sense over TLS, which production terminates at the proxy.
    strictTransportSecurity: config.isProduction
      ? { maxAge: 15_552_000, includeSubDomains: true }
      : false,
  });
  app.addHook('onRequest', async (_request, reply) => {
    await Promise.resolve();
    reply.header('content-security-policy', API_CSP);
  });

  const allowedOrigins = new Set(config.allowedOrigins);
  await app.register(cors, {
    origin: (origin, callback) => {
      // No Origin header: not a cross-origin browser request, nothing to allow.
      callback(null, origin !== undefined && allowedOrigins.has(origin));
    },
    credentials: true,
    methods: ['GET', 'POST', 'PATCH', 'PUT', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['content-type', 'x-request-id'],
    exposedHeaders: ['x-request-id', 'retry-after'],
    maxAge: 600,
  });

  // Defence in depth on top of SameSite=Lax cookies: a state-changing request
  // that names an origin must name one of ours.
  app.addHook('onRequest', async (request) => {
    await Promise.resolve();
    if (!UNSAFE_METHODS.has(request.method)) return;
    const origin = request.headers.origin;
    if (origin !== undefined && !allowedOrigins.has(origin)) {
      throw forbidden('Requests from this origin are not allowed.');
    }
  });

  await app.register(cookie);
  await app.register(sensible);

  // --- rate limiting (counters in Valkey, shared by every API instance) -------
  await app.register(rateLimit, {
    global: true,
    max: env.RATE_LIMIT_PER_MINUTE,
    timeWindow: 60_000,
    redis: valkey,
    nameSpace: 'pk3d:ratelimit:',
    // If Valkey cannot be reached the request fails (500) rather than slipping
    // through unlimited; /api/ready reports the outage.
    skipOnError: false,
    keyGenerator: (request) => clientRateLimitKey(request.ip),
    errorResponseBuilder: (_request, context) =>
      Object.assign(
        new AppError('rate_limited', `Too many requests. Try again in ${context.after}.`),
        { retryAfterSeconds: Math.ceil(context.ttl / 1000) },
      ),
  });

  // --- auth -------------------------------------------------------------------
  const auth = createAuth(config, database.db, app.log);
  await app.register(authPlugin, {
    resolveSession: createSessionResolver(auth, (userId, role) => {
      app.log.error({ userId, role }, 'account has a role that is not in ROLES; access denied');
    }),
  });

  // --- realtime ---------------------------------------------------------------
  const realtime = createRealtimeHub({
    subscriber,
    logger: app.log,
    ...(options.wsHeartbeatIntervalMs === undefined
      ? {}
      : { heartbeatIntervalMs: options.wsHeartbeatIntervalMs }),
    ...(options.wsSessionCheckIntervalMs === undefined
      ? {}
      : { sessionCheckIntervalMs: options.wsSessionCheckIntervalMs }),
    liveSessions: async (sessionIds) => {
      const rows = await database.db
        .select({ id: sessions.id })
        .from(sessions)
        .where(and(inArray(sessions.id, [...sessionIds]), gt(sessions.expiresAt, new Date())));
      return new Set(rows.map((row) => row.id));
    },
  });
  await app.register(websocket, {
    options: { maxPayload: WS_MAX_PAYLOAD_BYTES },
    // Fastify's own error handler answers failed upgrades; this covers socket-level errors.
    errorHandler: (error, socket, request) => {
      request.log.warn({ err: error }, 'websocket handler error');
      socket.terminate();
    },
  });
  app.addHook('onReady', async () => {
    await realtime.start();
  });
  app.addHook('preClose', async () => {
    await Promise.resolve();
    realtime.close();
  });

  const satellite = createSatelliteService(env, {
    ...(options.satelliteEndpoint === undefined ? {} : { endpoint: options.satelliteEndpoint }),
    ...(options.satelliteTimeoutMs === undefined ? {} : { timeoutMs: options.satelliteTimeoutMs }),
    // Only the provider's name and status are logged: the request URL holds the key.
    onUpstreamFailure: ({ provider, status, error }) => {
      app.log.warn(
        { provider, status, reason: error instanceof Error ? error.name : undefined },
        'satellite imagery provider request failed',
      );
    },
  });
  const imageryBudget =
    satellite.enabled && satellite.provider !== null && satellite.freeTilesPerMonth !== null
      ? createImageryBudget({
          store: valkey,
          namespace: `pk3d:imagery-budget:${satellite.provider}`,
          limits: resolveBudgetLimits(
            {
              perMonth: env.IMAGERY_TILES_PER_MONTH,
              perDay: env.IMAGERY_TILES_PER_DAY,
              perUserPerDay: env.IMAGERY_TILES_PER_USER_PER_DAY,
            },
            satellite.freeTilesPerMonth,
          ),
        })
      : null;
  if (imageryBudget !== null) {
    app.log.info(
      { provider: satellite.provider, ...imageryBudget.limits },
      'satellite imagery is on; tile budget in force',
    );
  }
  const reportedProblems = new Map<string, string>();
  const mapConfig = createMapConfigService({
    dataDir: config.mapDataDir,
    tilesUrl: config.tilesUrl,
    satellite,
    geodata: () => listGeodataLoads(database.pool),
    ...(options.mapConfigTtlMs === undefined ? {} : { ttlMs: options.mapConfigTtlMs }),
    // Logged when it changes, not on every refresh.
    onProblem: (what, detail) => {
      if (reportedProblems.get(what) === detail) return;
      reportedProblems.set(what, detail);
      app.log.warn({ what, detail }, 'map data reported as not built');
    },
  });

  const context: AppContext = {
    config,
    database,
    valkey,
    auth,
    providers: createProviderRegistry(env),
    realtime,
    satellite,
    imageryBudget,
    mapConfig,
  };

  // --- OpenAPI, then routes (the generator only sees routes added after it) ----
  await registerOpenApi(app, config);
  await app.register(healthRoutes, { context });
  await app.register(providerRoutes, { context });
  await app.register(mapRoutes, { context });
  await app.register(searchRoutes, { context });
  await app.register(imageryRoutes, { context });
  await app.register(authRoutes, { context });
  await app.register(userRoutes, { context });
  await app.register(auditRoutes, { context });
  await app.register(websocketRoutes, { context });

  return app;
}
