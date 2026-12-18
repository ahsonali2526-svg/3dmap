import type { preHandlerAsyncHookHandler } from 'fastify';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { apiErrorSchema } from '@pk3d/shared';
import type { AppContext } from '../../context';
import { AppError } from '../../errors';
import { clientRateLimitKey } from '../../lib/client-key';
import { authOf, requireSession } from '../../plugins/auth';
import type { BudgetScope } from '../../providers/satellite/budget';
import { SATELLITE_ABSOLUTE_MAX_ZOOM } from '../../providers/satellite/service';

/** Digits only: "1e3", "+5", " 7" and "0x10" are not tile numbers. */
const digits = (max: number) =>
  z
    .string()
    .regex(/^(0|[1-9]\d{0,7})$/, { error: 'must be a whole number' })
    .transform(Number)
    .pipe(z.number().int().min(0).max(max));

const tileParamsSchema = z
  .object({
    z: digits(SATELLITE_ABSOLUTE_MAX_ZOOM),
    x: digits(2 ** SATELLITE_ABSOLUTE_MAX_ZOOM - 1),
    y: digits(2 ** SATELLITE_ABSOLUTE_MAX_ZOOM - 1),
  })
  .refine(({ z: level, x, y }) => x < 2 ** level && y < 2 ** level, {
    error: 'x and y must be below 2^z',
    path: ['x'],
  });

const BUDGET_MESSAGES: Record<BudgetScope, string> = {
  user_day:
    'You have used your share of satellite imagery for today. Other basemaps are not affected.',
  day: "This server's satellite imagery budget for today is spent. Other basemaps are not affected.",
  month:
    "This server's satellite imagery budget for this month is spent. Other basemaps are not affected.",
};

/** Unauthenticated callers share this multiple of the per-user allowance per address. */
const ADDRESS_LIMIT_FACTOR = 4;

/**
 * `GET /api/imagery/satellite/{z}/{x}/{y}`: the satellite basemap.
 *
 * A pass-through to the configured provider (SATELLITE_PROVIDER). The key is
 * added here and never leaves the server; tiles are streamed, not stored.
 * Order of checks: address rate limit, session (401), per-user rate limit
 * (429), the server's tile budget (429: per user per day, all users per day
 * and per month), provider key (503 `feature_disabled`), then the provider.
 */
export const imageryRoutes: FastifyPluginAsyncZod<{ context: AppContext }> = async (
  app,
  { context },
) => {
  await Promise.resolve();
  const perUser = context.config.env.IMAGERY_RATE_LIMIT_PER_MINUTE;

  const rateLimited = (after: string, ttl: number) =>
    Object.assign(
      new AppError('rate_limited', `Too many imagery requests. Try again in ${after}.`),
      {
        retryAfterSeconds: Math.ceil(ttl / 1000),
      },
    );

  // The route's own limiter (below, per address) runs before the session is
  // known, and the plugin runs one limiter per request, so the per-user count
  // is kept with a second, explicitly called limiter.
  const countForUser = app.createRateLimit({
    max: perUser,
    timeWindow: 60_000,
    keyGenerator: (request) => `imagery-user:${authOf(request).user.id}`,
  });
  const perUserLimit: preHandlerAsyncHookHandler = async (request, reply) => {
    const result = await countForUser(request);
    if (result.isAllowed) return;
    void reply.header('x-ratelimit-limit', result.max);
    void reply.header('x-ratelimit-remaining', result.remaining);
    void reply.header('x-ratelimit-reset', result.ttlInSeconds);
    if (result.isExceeded) {
      void reply.header('retry-after', result.ttlInSeconds);
      throw rateLimited(`${result.ttlInSeconds} seconds`, result.ttl);
    }
  };

  // The spending limit, after the per-minute limit: counted only for requests
  // that are about to cost a tile.
  const budgetLimit: preHandlerAsyncHookHandler = async (request, reply) => {
    const budget = context.imageryBudget;
    if (budget === null) return;
    const decision = await budget.take(authOf(request).user.id);
    if (decision.allowed) return;
    // A day at most: a browser tab does not need to know about next month.
    const retryAfter = Math.min(decision.retryAfterSeconds, 86_400);
    void reply.header('retry-after', retryAfter);
    throw Object.assign(new AppError('rate_limited', BUDGET_MESSAGES[decision.scope]), {
      retryAfterSeconds: retryAfter,
    });
  };

  app.get(
    '/api/imagery/satellite/:z/:x/:y',
    {
      config: {
        // Replaces the general per-address limit for this route: a map view
        // asks for far more tiles than a person makes API calls.
        rateLimit: {
          max: perUser * ADDRESS_LIMIT_FACTOR,
          timeWindow: 60_000,
          keyGenerator: (request) => `imagery-address:${clientRateLimitKey(request.ip)}`,
          errorResponseBuilder: (_request, limit) => rateLimited(limit.after, limit.ttl),
        },
      },
      preHandler: [requireSession, perUserLimit, budgetLimit],
      schema: {
        tags: ['map'],
        summary:
          'One satellite imagery tile (XYZ, Web Mercator), fetched from the configured provider with the server key. 503 feature_disabled when no key is set.',
        params: tileParamsSchema,
        response: {
          // Binary: the image exactly as the provider sent it (streams are not serialised).
          200: z.any().describe('The tile image (JPEG, PNG or WebP).'),
          304: z.any().describe('The copy named by If-None-Match is still current.'),
          401: apiErrorSchema,
          404: apiErrorSchema,
          422: apiErrorSchema,
          429: apiErrorSchema,
          502: apiErrorSchema,
          503: apiErrorSchema,
        },
      },
    },
    async (request, reply) => {
      const abort = new AbortController();
      // Stop paying for a tile nobody is waiting for any more.
      reply.raw.once('close', () => {
        if (!reply.raw.writableFinished) abort.abort();
      });
      const ifNoneMatch = request.headers['if-none-match'];
      const tile = await context.satellite.fetchTile(request.params, {
        signal: abort.signal,
        ifNoneMatch: typeof ifNoneMatch === 'string' ? ifNoneMatch : undefined,
      });
      void reply.status(tile.status).headers(tile.headers);
      // Images are fetched by the page itself only.
      void reply.header('cross-origin-resource-policy', 'same-origin');
      void reply.header('x-content-type-options', 'nosniff');
      return reply.send(tile.body ?? '');
    },
  );
};
