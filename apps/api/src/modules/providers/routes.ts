import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { apiErrorSchema, providersStatusResponseSchema } from '@pk3d/shared';
import { can } from '@pk3d/shared/permissions';
import type { AppContext } from '../../context';
import { authOf, requirePermission } from '../../plugins/auth';

export const providerRoutes: FastifyPluginAsyncZod<{ context: AppContext }> = async (
  app,
  { context },
) => {
  await Promise.resolve();

  app.get(
    '/api/providers/status',
    {
      preHandler: requirePermission('system:read-status'),
      schema: {
        tags: ['system'],
        summary:
          'Which key-gated providers are enabled. Never includes a key; a disabled one says why. The satellite entry also carries what is known about the chosen provider and, when it is on, the tile budget counters.',
        response: {
          200: providersStatusResponseSchema,
          401: apiErrorSchema,
          403: apiErrorSchema,
        },
      },
    },
    async (request) => {
      // Everyone may see which providers are on. What was verified about the
      // chosen provider and how much of the tile budget is used are operator
      // details: only an administrator gets them.
      if (!can(authOf(request).user.role, 'system:read-diagnostics')) {
        return { providers: context.providers.list() };
      }
      const usage = context.imageryBudget === null ? null : await context.imageryBudget.usage();
      return {
        providers: context.providers.list().map((status) =>
          status.id === 'satellite_imagery'
            ? {
                ...status,
                ...(context.satellite.note === null ? {} : { note: context.satellite.note }),
                ...(usage === null ? {} : { usage }),
              }
            : status,
        ),
      };
    },
  );
};
