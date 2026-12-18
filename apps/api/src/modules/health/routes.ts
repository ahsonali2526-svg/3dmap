import { sql } from 'drizzle-orm';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { healthResponseSchema, readyResponseSchema } from '@pk3d/shared';
import { SERVICE_NAME, type AppContext } from '../../context';

const CHECK_TIMEOUT_MS = 2_000;
/**
 * /api/ready is public and needs no rate limit (health checks call it often),
 * so its answer is shared: requests within this time of a finished check, and
 * requests during a check, get that check's result. A flood of requests then
 * costs one database query and one Valkey ping per second, not one each.
 */
export const READY_REUSE_MS = 1_000;

interface CheckResult {
  ok: boolean;
  latencyMs: number;
  error?: unknown;
}

async function timed(run: () => Promise<unknown>): Promise<CheckResult> {
  const startedAt = performance.now();
  let timer: NodeJS.Timeout | undefined;
  try {
    await Promise.race([
      run(),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => {
          reject(new Error(`timed out after ${CHECK_TIMEOUT_MS} ms`));
        }, CHECK_TIMEOUT_MS);
      }),
    ]);
    return { ok: true, latencyMs: Math.round(performance.now() - startedAt) };
  } catch (error) {
    return { ok: false, latencyMs: Math.round(performance.now() - startedAt), error };
  } finally {
    clearTimeout(timer);
  }
}

function describe(check: CheckResult): string {
  if (check.ok) return 'ok';
  return check.error instanceof Error ? check.error.message : String(check.error);
}

export const healthRoutes: FastifyPluginAsyncZod<{ context: AppContext }> = async (
  app,
  { context },
) => {
  await Promise.resolve();

  interface Readiness {
    database: CheckResult;
    valkey: CheckResult;
  }
  let inFlight: Promise<Readiness> | null = null;
  let last: { at: number; result: Readiness } | null = null;
  const checkReadiness = (): Promise<Readiness> => {
    if (last !== null && performance.now() - last.at < READY_REUSE_MS) {
      return Promise.resolve(last.result);
    }
    inFlight ??= Promise.all([
      timed(() => context.database.db.execute(sql`select 1`)),
      timed(async () => {
        await context.valkey.ping();
      }),
    ])
      .then(([database, valkey]) => {
        const result = { database, valkey };
        last = { at: performance.now(), result };
        return result;
      })
      .finally(() => {
        inFlight = null;
      });
    return inFlight;
  };

  app.get(
    '/api/health',
    {
      // Probes must never be throttled.
      config: { rateLimit: false },
      schema: {
        tags: ['system'],
        summary: 'Liveness: the process is up. Checks no dependency.',
        response: { 200: healthResponseSchema },
      },
    },
    () => ({
      status: 'ok' as const,
      service: SERVICE_NAME,
      uptimeSeconds: Math.round(process.uptime()),
    }),
  );

  app.get(
    '/api/ready',
    {
      config: { rateLimit: false },
      schema: {
        tags: ['system'],
        summary: 'Readiness: PostgreSQL and Valkey answer. 503 when either does not.',
        response: { 200: readyResponseSchema, 503: readyResponseSchema },
      },
    },
    async (request, reply) => {
      const { database, valkey } = await checkReadiness();
      const ready = database.ok && valkey.ok;
      if (!ready) {
        // Details stay in the log; the public body only says which check failed.
        request.log.warn(
          { database: describe(database), valkey: describe(valkey) },
          'readiness check failed',
        );
      }
      return reply.status(ready ? 200 : 503).send({
        status: ready ? ('ready' as const) : ('not_ready' as const),
        checks: {
          database: { ok: database.ok, latencyMs: database.latencyMs },
          valkey: { ok: valkey.ok, latencyMs: valkey.latencyMs },
        },
      });
    },
  );
};
