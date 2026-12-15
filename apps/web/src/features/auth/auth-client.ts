import { createAuthClient } from 'better-auth/react';

/**
 * better-auth's React client. The API mounts better-auth at `/api/auth/*` on
 * our own origin (proxied by Vite in development), which is this client's
 * default base path, so no URL is configured here.
 *
 * It is used for the sign-in and sign-out calls. The signed-in user and role
 * come from `GET /api/me` (see `./session.ts`), which is validated against the
 * shared schema.
 */
export const authClient = createAuthClient();
