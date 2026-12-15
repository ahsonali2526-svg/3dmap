import type { FastifyReply, FastifyRequest, preHandlerAsyncHookHandler } from 'fastify';
import fp from 'fastify-plugin';
import { can, type Permission } from '@pk3d/shared';
import type { AuthContext, SessionResolver } from '../auth/session';
import { forbidden, unauthenticated } from '../errors';

declare module 'fastify' {
  interface FastifyRequest {
    /**
     * The signed-in account. Null until `authenticate()` (or a guard) has run
     * for this request, and null afterwards when nobody is signed in.
     */
    auth: AuthContext | null;
  }
  interface FastifyInstance {
    /** Resolve the session once per request; returns null when signed out. */
    authenticate: (request: FastifyRequest, reply: FastifyReply) => Promise<AuthContext | null>;
  }
}

export interface AuthPluginOptions {
  resolveSession: SessionResolver;
}

const RESOLVED = Symbol('pk3d.auth.resolved');

interface ResolutionState {
  [RESOLVED]?: Promise<AuthContext | null>;
}

/**
 * Throws the right `AppError` unless `auth` holds `permission`:
 * 401 when nobody is signed in, 403 when the role does not allow it.
 * The decision comes from `can()`, i.e. THE permission table in @pk3d/shared.
 */
export function assertPermission(
  auth: AuthContext | null,
  permission: Permission,
): asserts auth is AuthContext {
  if (auth === null) throw unauthenticated();
  if (!can(auth.user.role, permission)) throw forbidden();
}

/** preHandler: the request must come from a signed-in, enabled account. */
export const requireSession: preHandlerAsyncHookHandler = async (request, reply) => {
  const auth = await request.server.authenticate(request, reply);
  if (auth === null) throw unauthenticated();
};

/**
 * preHandler factory: the signed-in account must hold `permission`.
 *
 *   app.get('/api/admin/users', { preHandler: requirePermission('user:list') }, ...)
 */
export function requirePermission(permission: Permission): preHandlerAsyncHookHandler {
  return async (request, reply) => {
    const auth = await request.server.authenticate(request, reply);
    assertPermission(auth, permission);
  };
}

/** The signed-in account of a request that already passed a guard. */
export function authOf(request: FastifyRequest): AuthContext {
  if (request.auth === null) {
    throw new Error('authOf() called on a route without requireSession / requirePermission');
  }
  return request.auth;
}

export const authPlugin = fp<AuthPluginOptions>(
  (app, options) => {
    app.decorateRequest('auth', null);

    app.decorate('authenticate', (request: FastifyRequest, reply: FastifyReply) => {
      const state = request as FastifyRequest & ResolutionState;
      state[RESOLVED] ??= options.resolveSession(request.headers).then((resolved) => {
        request.auth = resolved.auth;
        if (resolved.setCookies.length > 0 && !reply.sent) {
          reply.header('set-cookie', [...resolved.setCookies]);
        }
        return resolved.auth;
      });
      return state[RESOLVED];
    });
  },
  { name: 'pk3d-auth', fastify: '5.x' },
);
