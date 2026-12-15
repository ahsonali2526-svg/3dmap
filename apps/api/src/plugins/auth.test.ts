import Fastify, { type FastifyInstance } from 'fastify';
import { afterEach, describe, expect, it } from 'vitest';
import { PERMISSIONS, ROLES, apiErrorSchema, can, type Role } from '@pk3d/shared';
import type { AuthContext, ResolvedSession } from '../auth/session';
import { AppError } from '../errors';
import { assertPermission, authOf, authPlugin, requirePermission, requireSession } from './auth';
import { registerErrorHandling } from './error-handler';

function authAs(role: Role): AuthContext {
  return {
    user: {
      id: `user-${role}`,
      email: `${role}@example.org`,
      name: role,
      role,
      emailVerified: true,
      createdAt: new Date('2026-01-01T00:00:00Z'),
    },
    session: { id: `session-${role}`, expiresAt: new Date(Date.now() + 60_000) },
  };
}

function thrownBy(run: () => void): unknown {
  try {
    run();
  } catch (error) {
    return error;
  }
  return undefined;
}

describe('assertPermission', () => {
  it('throws 401 unauthenticated when nobody is signed in', () => {
    const error = thrownBy(() => {
      assertPermission(null, 'user:list');
    });
    expect(error).toBeInstanceOf(AppError);
    expect(error).toMatchObject({ code: 'unauthenticated', statusCode: 401 });
  });

  it('agrees with the shared permission table for every role and permission', () => {
    for (const role of ROLES) {
      for (const permission of PERMISSIONS) {
        const error = thrownBy(() => {
          assertPermission(authAs(role), permission);
        });
        if (can(role, permission)) expect(error).toBeUndefined();
        else expect(error).toMatchObject({ code: 'forbidden', statusCode: 403 });
      }
    }
  });

  it('lets only an admin manage users', () => {
    expect(
      thrownBy(() => {
        assertPermission(authAs('admin'), 'user:set-role');
      }),
    ).toBeUndefined();
    for (const role of ['editor', 'viewer'] as const) {
      expect(
        thrownBy(() => {
          assertPermission(authAs(role), 'user:set-role');
        }),
      ).toMatchObject({
        code: 'forbidden',
      });
    }
  });
});

describe('requirePermission / requireSession (preHandlers)', () => {
  let app: FastifyInstance | undefined;
  let lookups = 0;

  /** A Fastify app whose "session" is the role named in the x-test-role header. */
  async function build(setCookies: readonly string[] = []): Promise<FastifyInstance> {
    lookups = 0;
    const instance = Fastify();
    registerErrorHandling(instance, { reportError: () => undefined });
    await instance.register(authPlugin, {
      resolveSession: (headers): Promise<ResolvedSession> => {
        lookups += 1;
        const role = ROLES.find((candidate) => candidate === headers['x-test-role']);
        return Promise.resolve({
          auth: role === undefined ? null : authAs(role),
          setCookies,
        });
      },
    });
    instance.get('/admin', { preHandler: requirePermission('user:list') }, (request) => ({
      id: authOf(request).user.id,
    }));
    instance.get(
      '/twice',
      { preHandler: [requireSession, requirePermission('system:read-status')] },
      (request) => ({ id: authOf(request).user.id }),
    );
    instance.get('/open', (request) => ({ auth: request.auth }));
    instance.get('/unguarded', (request) => ({ id: authOf(request).user.id }));
    await instance.ready();
    app = instance;
    return instance;
  }

  afterEach(async () => {
    await app?.close();
    app = undefined;
  });

  it('answers 401 without a session, in the uniform error shape', async () => {
    const response = await (await build()).inject({ url: '/admin' });
    expect(response.statusCode).toBe(401);
    expect(apiErrorSchema.parse(response.json()).code).toBe('unauthenticated');
  });

  it('answers 403 for a role without the permission and 200 for one with it', async () => {
    const instance = await build();
    for (const role of ['viewer', 'editor'] as const) {
      const denied = await instance.inject({ url: '/admin', headers: { 'x-test-role': role } });
      expect(denied.statusCode).toBe(403);
      expect(apiErrorSchema.parse(denied.json()).code).toBe('forbidden');
    }
    const allowed = await instance.inject({ url: '/admin', headers: { 'x-test-role': 'admin' } });
    expect(allowed.statusCode).toBe(200);
    expect(allowed.json()).toEqual({ id: 'user-admin' });
  });

  it('resolves the session once per request however many guards run', async () => {
    const instance = await build();
    const response = await instance.inject({ url: '/twice', headers: { 'x-test-role': 'viewer' } });
    expect(response.statusCode).toBe(200);
    expect(lookups).toBe(1);
  });

  it('does not look up a session on routes without a guard', async () => {
    const instance = await build();
    const response = await instance.inject({ url: '/open', headers: { 'x-test-role': 'admin' } });
    expect(response.json()).toEqual({ auth: null });
    expect(lookups).toBe(0);
  });

  it('relays the session-renewal cookie from the resolver', async () => {
    const instance = await build(['pk3d.session_token=renewed; Path=/; HttpOnly']);
    const response = await instance.inject({ url: '/admin', headers: { 'x-test-role': 'admin' } });
    expect(response.headers['set-cookie']).toEqual([
      'pk3d.session_token=renewed; Path=/; HttpOnly',
    ]);
  });

  it('authOf() on an unguarded route is a server bug (500), never a silent pass', async () => {
    const response = await (
      await build()
    ).inject({
      url: '/unguarded',
      headers: { 'x-test-role': 'admin' },
    });
    expect(response.statusCode).toBe(500);
    expect(apiErrorSchema.parse(response.json()).code).toBe('internal_error');
  });
});
