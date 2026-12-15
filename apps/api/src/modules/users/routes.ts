import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import {
  apiErrorSchema,
  createUserRequestSchema,
  disableUserRequestSchema,
  listUsersQuerySchema,
  listUsersResponseSchema,
  revokeSessionsResponseSchema,
  setRoleRequestSchema,
  userDisabledResponseSchema,
  userIdParamsSchema,
  userResponseSchema,
} from '@pk3d/shared';
import type { AppContext } from '../../context';
import { authOf, requirePermission } from '../../plugins/auth';
import { publishRealtimeControl } from '../../ws/hub';
import { auditContextOf } from '../audit/service';
import {
  createUser,
  listUsers,
  revokeUserSessions,
  setUserDisabled,
  setUserRole,
} from './service';

const errors = {
  401: apiErrorSchema,
  403: apiErrorSchema,
  404: apiErrorSchema,
  422: apiErrorSchema,
};

/**
 * Account administration. Every route is guarded by a permission from the
 * shared table, and every change writes its audit row in the same transaction
 * (see ./service.ts).
 */
export const userRoutes: FastifyPluginAsyncZod<{ context: AppContext }> = async (
  app,
  { context },
) => {
  await Promise.resolve();
  const { db } = context.database;

  /**
   * Open WebSocket connections were authorised with the old role or session,
   * so they are dropped (on every API instance); browsers reconnect and are
   * re-checked. Best effort: the change itself is already committed.
   */
  async function dropRealtimeConnections(userId: string, log: typeof app.log): Promise<void> {
    try {
      await publishRealtimeControl(context.valkey, { type: 'disconnect', userId });
    } catch (error) {
      log.warn({ err: error, userId }, 'could not publish websocket disconnect');
    }
  }

  app.get(
    '/api/admin/users',
    {
      preHandler: requirePermission('user:list'),
      schema: {
        tags: ['admin'],
        summary: 'List accounts.',
        querystring: listUsersQuerySchema,
        response: { 200: listUsersResponseSchema, ...errors },
      },
    },
    (request) => listUsers(db, request.query),
  );

  app.post(
    '/api/admin/users',
    {
      preHandler: requirePermission('user:create'),
      schema: {
        tags: ['admin'],
        summary: 'Create an account with a role. The password is set by the admin.',
        body: createUserRequestSchema,
        response: { 201: userResponseSchema, 409: apiErrorSchema, ...errors },
      },
    },
    async (request, reply) => {
      const user = await createUser(db, auditContextOf(request, authOf(request)), request.body);
      return reply.status(201).send({ user });
    },
  );

  app.patch(
    '/api/admin/users/:userId/role',
    {
      preHandler: requirePermission('user:set-role'),
      schema: {
        tags: ['admin'],
        summary: 'Change an account’s role. Admins cannot change their own.',
        params: userIdParamsSchema,
        body: setRoleRequestSchema,
        response: { 200: userResponseSchema, ...errors },
      },
    },
    async (request) => {
      const { userId } = request.params;
      const user = await setUserRole(
        db,
        auditContextOf(request, authOf(request)),
        userId,
        request.body.role,
      );
      await dropRealtimeConnections(userId, request.log);
      return { user };
    },
  );

  app.post(
    '/api/admin/users/:userId/disable',
    {
      preHandler: requirePermission('user:ban'),
      schema: {
        tags: ['admin'],
        summary: 'Disable an account: sign-in is blocked and every session ends.',
        params: userIdParamsSchema,
        // The body may be omitted entirely.
        body: disableUserRequestSchema.optional(),
        response: { 200: userDisabledResponseSchema, ...errors },
      },
    },
    async (request) => {
      const { userId } = request.params;
      const result = await setUserDisabled(db, auditContextOf(request, authOf(request)), userId, {
        disabled: true,
        reason: request.body?.reason,
      });
      await dropRealtimeConnections(userId, request.log);
      return { user: result.user, revokedSessions: result.revokedSessions };
    },
  );

  app.post(
    '/api/admin/users/:userId/enable',
    {
      preHandler: requirePermission('user:ban'),
      schema: {
        tags: ['admin'],
        summary: 'Re-enable a disabled account.',
        params: userIdParamsSchema,
        response: { 200: userDisabledResponseSchema, ...errors },
      },
    },
    async (request) => {
      const result = await setUserDisabled(
        db,
        auditContextOf(request, authOf(request)),
        request.params.userId,
        { disabled: false },
      );
      return { user: result.user, revokedSessions: 0 };
    },
  );

  app.post(
    '/api/admin/users/:userId/sessions/revoke',
    {
      preHandler: requirePermission('session:revoke'),
      schema: {
        tags: ['admin'],
        summary: 'Sign an account out everywhere. It stays enabled.',
        params: userIdParamsSchema,
        response: { 200: revokeSessionsResponseSchema, ...errors },
      },
    },
    async (request) => {
      const { userId } = request.params;
      const result = await revokeUserSessions(db, auditContextOf(request, authOf(request)), userId);
      await dropRealtimeConnections(userId, request.log);
      return result;
    },
  );
};
