import swagger from '@fastify/swagger';
import swaggerUi from '@fastify/swagger-ui';
import type { FastifyInstance } from 'fastify';
import { jsonSchemaTransform } from 'fastify-type-provider-zod';
import type { AppConfig } from '../config/env';
import { requirePermission } from './auth';

export const DOCS_PATH = '/api/docs';

/** The API serves JSON only, so by default nothing may be loaded or framed. */
export const API_CSP =
  "default-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'";

/** Swagger UI needs its own same-origin scripts, styles and images. */
const DOCS_CSP =
  "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; " +
  "img-src 'self' data:; font-src 'self'; connect-src 'self'; " +
  "frame-ancestors 'none'; base-uri 'none'; form-action 'none'";

/**
 * OpenAPI 3.1 generated from the routes' zod schemas, with Swagger UI at
 * /api/docs. Open in development and test; in production it requires an
 * administrator (`system:read-diagnostics`).
 */
export async function registerOpenApi(app: FastifyInstance, config: AppConfig): Promise<void> {
  await app.register(swagger, {
    openapi: {
      openapi: '3.1.0',
      info: {
        title: 'Pakistan 3D Map API',
        version: '0.1.0',
        description:
          'Errors always have the shape { code, message, requestId, issues?, feature? }. ' +
          'Authentication is an httpOnly session cookie set by POST /api/auth/sign-in/email.',
      },
      servers: [{ url: config.env.PUBLIC_URL }],
      tags: [
        { name: 'system', description: 'Health and provider status' },
        { name: 'auth', description: 'Sign-in, sign-out and the current account' },
        { name: 'admin', description: 'Accounts and the audit log (administrators)' },
      ],
    },
    transform: jsonSchemaTransform,
  });

  const guard = config.isProduction ? requirePermission('system:read-diagnostics') : undefined;

  await app.register(swaggerUi, {
    routePrefix: DOCS_PATH,
    // The CSP is set below, for every docs route, instead of per static file.
    staticCSP: false,
    uiConfig: { docExpansion: 'list', deepLinking: true },
    uiHooks: {
      onRequest: (_request, reply, done) => {
        reply.header('content-security-policy', DOCS_CSP);
        done();
      },
      ...(guard === undefined
        ? {}
        : {
            preHandler: function docsGuard(request, reply, done) {
              guard.call(this, request, reply).then(() => {
                done();
              }, done);
            },
          }),
    },
  });
}
