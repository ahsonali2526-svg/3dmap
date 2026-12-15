import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { apiErrorSchema, listAuditQuerySchema, listAuditResponseSchema } from '@pk3d/shared';
import type { AppContext } from '../../context';
import { requirePermission } from '../../plugins/auth';
import { listAudit } from './service';

export const auditRoutes: FastifyPluginAsyncZod<{ context: AppContext }> = async (
  app,
  { context },
) => {
  await Promise.resolve();

  app.get(
    '/api/admin/audit',
    {
      preHandler: requirePermission('audit:read'),
      schema: {
        tags: ['admin'],
        summary: 'The audit log, newest first. Filter by actor, action and time range.',
        querystring: listAuditQuerySchema,
        response: {
          200: listAuditResponseSchema,
          400: apiErrorSchema,
          401: apiErrorSchema,
          403: apiErrorSchema,
          422: apiErrorSchema,
        },
      },
    },
    (request) => {
      const { actor, action, from, to, limit, cursor } = request.query;
      return listAudit(context.database.db, {
        actorUserId: actor,
        action,
        from: from === undefined ? undefined : new Date(from),
        to: to === undefined ? undefined : new Date(to),
        limit,
        cursor,
      });
    },
  );
};
