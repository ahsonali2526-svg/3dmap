import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { apiErrorSchema, providersStatusResponseSchema } from '@pk3d/shared';
import type { AppContext } from '../../context';
import { requirePermission } from '../../plugins/auth';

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
          'Which key-gated providers are enabled. Never includes a key; a disabled one says why.',
        response: {
          200: providersStatusResponseSchema,
          401: apiErrorSchema,
          403: apiErrorSchema,
        },
      },
    },
    () => ({ providers: context.providers.list() }),
  );
};
