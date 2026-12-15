import { betterAuth } from 'better-auth';
import { drizzleAdapter } from 'better-auth/adapters/drizzle';
import { admin } from 'better-auth/plugins';
import { createAccessControl } from 'better-auth/plugins/access';
import { authSchema, hashPassword, verifyPassword, type Database } from '@pk3d/db';
import {
  DEFAULT_ROLE,
  MAX_PASSWORD_LENGTH,
  MIN_PASSWORD_LENGTH,
  ROLES,
  allStatements,
  rolesFor,
  statementsForRole,
} from '@pk3d/shared';
import type { AppConfig } from '../config/env';

/** Sessions last a week and are extended once a day while in use. */
export const SESSION_TTL_SECONDS = 7 * 24 * 60 * 60;
const SESSION_REFRESH_SECONDS = 24 * 60 * 60;

/**
 * better-auth's access control, generated from THE permission table in
 * @pk3d/shared so that anything better-auth checks internally agrees with
 * `can()`. Our own routes call `can()` directly (see plugins/auth.ts).
 */
function accessControl() {
  const ac = createAccessControl(allStatements());
  const roles = Object.fromEntries(
    ROLES.map((role) => [role, ac.newRole(statementsForRole(role))]),
  );
  return { ac, roles };
}

export interface AuthLogger {
  warn: (object: Record<string, unknown>, message: string) => void;
  error: (object: Record<string, unknown>, message: string) => void;
}

/**
 * The better-auth instance: email + password, database-backed cookie sessions.
 *
 * - Passwords are argon2id (functions shared with the seed in @pk3d/db).
 * - Sessions live in PostgreSQL only and there is no cookie cache, so deleting
 *   a session row (sign-out, "revoke sessions", "disable account") takes effect
 *   on the very next request.
 * - Its HTTP surface is NOT mounted wholesale: modules/auth/routes.ts exposes
 *   the few endpoints this product uses, each with an audit-log entry.
 * - Rate limiting is done by @fastify/rate-limit (Valkey-backed, shared by all
 *   API instances), so better-auth's in-memory limiter is off.
 */
export function createAuth(config: AppConfig, db: Database, logger: AuthLogger) {
  const { ac, roles } = accessControl();
  return betterAuth({
    appName: 'pk3d',
    baseURL: config.env.PUBLIC_URL,
    basePath: '/api/auth',
    secret: config.env.BETTER_AUTH_SECRET,
    trustedOrigins: [...config.allowedOrigins],
    database: drizzleAdapter(db, { provider: 'pg', schema: authSchema }),
    emailAndPassword: {
      enabled: true,
      disableSignUp: !config.env.ALLOW_SIGNUP,
      minPasswordLength: MIN_PASSWORD_LENGTH,
      maxPasswordLength: MAX_PASSWORD_LENGTH,
      autoSignIn: true,
      password: { hash: hashPassword, verify: verifyPassword },
    },
    session: {
      expiresIn: SESSION_TTL_SECONDS,
      updateAge: SESSION_REFRESH_SECONDS,
    },
    rateLimit: { enabled: false },
    advanced: {
      cookiePrefix: 'pk3d',
      useSecureCookies: config.isProduction,
      defaultCookieAttributes: { httpOnly: true, sameSite: 'lax', path: '/' },
      // modules/auth/routes.ts overwrites this header with the address Fastify
      // resolved (honouring TRUST_PROXY_HOPS), so a client cannot forge it.
      ipAddress: { ipAddressHeaders: ['x-forwarded-for'] },
    },
    plugins: [
      admin({
        ac,
        roles,
        defaultRole: DEFAULT_ROLE,
        adminRoles: [...rolesFor('user:set-role')],
      }),
    ],
    telemetry: { enabled: false },
    logger: {
      disabled: false,
      level: 'warn',
      log: (level, message, ...details) => {
        const payload = { source: 'better-auth', details };
        if (level === 'error') logger.error(payload, message);
        else logger.warn(payload, message);
      },
    },
  });
}

export type Auth = ReturnType<typeof createAuth>;
