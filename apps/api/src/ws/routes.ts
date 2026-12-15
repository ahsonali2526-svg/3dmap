import type { FastifyPluginAsync } from 'fastify';
import type { AppContext } from '../context';
import { forbidden } from '../errors';
import { authOf, requireSession } from '../plugins/auth';

/**
 * GET /ws (WebSocket upgrade).
 *
 * The checks run as ordinary hooks BEFORE the upgrade, so a refused connection
 * gets a normal HTTP error (403 wrong origin, 401 no session) and no socket is
 * ever opened for it:
 *   1. Origin must be one of ours. Browsers always send Origin on a WebSocket
 *      handshake and do not apply CORS to it, so this is what stops another
 *      site from opening a socket with the visitor's cookie.
 *   2. The session cookie must belong to a signed-in, enabled account.
 * The protocol itself is in @pk3d/shared (realtime.ts) and ./hub.ts.
 */
export const websocketRoutes: FastifyPluginAsync<{ context: AppContext }> = async (
  app,
  { context },
) => {
  await Promise.resolve();
  const allowed = new Set(context.config.allowedOrigins);

  app.get(
    '/ws',
    {
      websocket: true,
      schema: { hide: true },
      preValidation: [
        async (request) => {
          await Promise.resolve();
          const origin = request.headers.origin;
          if (origin === undefined || !allowed.has(origin)) {
            throw forbidden('WebSocket connections are only accepted from this application.');
          }
        },
        requireSession,
      ],
    },
    (socket, request) => {
      context.realtime.attach(socket, authOf(request));
    },
  );
};
