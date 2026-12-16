import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { apiErrorSchema } from '@pk3d/shared';
import { MAP_CONFIG_PATH, mapConfigResponseSchema } from '@pk3d/shared/contracts/map';
import type { AppContext } from '../../context';
import { requireSession } from '../../plugins/auth';

export const mapRoutes: FastifyPluginAsyncZod<{ context: AppContext }> = async (
  app,
  { context },
) => {
  await Promise.resolve();

  app.get(
    MAP_CONFIG_PATH,
    {
      preHandler: requireSession,
      schema: {
        tags: ['map'],
        summary:
          'Terrain and basemaps of this deployment. Availability is checked against what is really built and reachable (recomputed every few seconds); a basemap that is off says why.',
        response: { 200: mapConfigResponseSchema, 401: apiErrorSchema },
      },
    },
    async (_request, reply) => {
      void reply.header('cache-control', 'private, no-cache');
      return context.mapConfig.get();
    },
  );
};
