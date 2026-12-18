import { fromNodeHeaders } from 'better-auth/node';
import { eq } from 'drizzle-orm';
import type { FastifyReply, FastifyRequest } from 'fastify';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { sessions, users } from '@pk3d/db';
import {
  apiErrorSchema,
  changePasswordRequestSchema,
  meResponseSchema,
  permissionsFor,
  signInRequestSchema,
  signUpRequestSchema,
  signedInResponseSchema,
  successResponseSchema,
  type ApiErrorCode,
  type SessionUser,
} from '@pk3d/shared';
import type { AuthUser } from '../../auth/session';
import type { AppContext } from '../../context';
import { AppError, codeForStatus, forbidden } from '../../errors';
import { clientRateLimitKey } from '../../lib/client-key';
import { authOf, requireSession } from '../../plugins/auth';
import { publishRealtimeControl } from '../../ws/hub';
import { auditContextOf, writeAudit } from '../audit/service';
import { createAttemptThrottle, type AttemptVerdict } from './attempt-throttle';
import { findUser, findUserIdByEmail } from '../users/service';

type AuthPath = '/sign-in/email' | '/sign-up/email' | '/sign-out' | '/change-password';

/** better-auth's error body. */
const authErrorSchema = z.object({ code: z.string().optional(), message: z.string().optional() });

/** The part of better-auth's sign-in / sign-up answer we rely on. */
const authUserSchema = z.object({
  user: z.object({ id: z.string() }),
  /** Token of the session it just created. */
  token: z.string().nullish(),
});

/** better-auth error codes that deserve a more specific code than their HTTP status gives. */
const CODE_OVERRIDES: Readonly<Record<string, ApiErrorCode>> = {
  USER_ALREADY_EXISTS: 'conflict',
  USER_ALREADY_EXISTS_USE_ANOTHER_EMAIL: 'conflict',
  BANNED_USER: 'forbidden',
};

interface AuthFailure {
  status: number;
  /** better-auth's code, e.g. `INVALID_EMAIL_OR_PASSWORD`. */
  reason: string;
  error: AppError;
}

async function readJson(response: Response): Promise<unknown> {
  try {
    const body: unknown = await response.json();
    return body;
  } catch {
    return null;
  }
}

function toSessionUser(user: AuthUser): SessionUser {
  return { ...user, createdAt: user.createdAt.toISOString() };
}

/**
 * The authentication endpoints. better-auth does the work (credential check,
 * session row, signed cookie); this module decides which of its endpoints
 * exist, validates input, answers in the API's own shapes and writes the audit
 * log. better-auth's other endpoints (including its admin plugin's) are not
 * reachable over HTTP: account administration goes through modules/users,
 * where each change is audited in its own transaction.
 *
 * Audit rows here are NOT in one transaction with the change: better-auth
 * commits its own work first and the row is written straight after. What
 * happens when that write fails is decided per endpoint:
 *   - sign-in: the session just created is deleted, so no unaudited session
 *     is ever usable, and the client gets a 500 without a cookie;
 *   - sign-up: the account just created is deleted again (same outcome);
 *   - change-password, sign-out: the change stands (it cannot be undone
 *     safely) and the client gets a 500; the failure is logged and reported.
 */
export const authRoutes: FastifyPluginAsyncZod<{ context: AppContext }> = async (
  app,
  { context },
) => {
  await Promise.resolve();
  const { config, auth, valkey } = context;
  const { db } = context.database;

  /**
   * Sign-in, sign-up and password change share ONE strict per-IP budget (a
   * guess is a guess, whichever endpoint it goes through). It replaces the
   * general limit on these routes and runs before the body is validated, so
   * malformed attempts count too.
   */
  const credentialLimit = app.rateLimit({
    max: config.env.AUTH_RATE_LIMIT_PER_MINUTE,
    timeWindow: 60_000,
    keyGenerator: (request) => `credentials:${clientRateLimitKey(request.ip)}`,
  });
  const credentialRoute = { config: { rateLimit: false as const }, preValidation: credentialLimit };

  /**
   * Second budget, per ACCOUNT rather than per address: what slows a guesser
   * who spreads attempts over many addresses. Sign-in is keyed on the email
   * tried (whether or not an account has it), password change on the account.
   */
  const signInThrottle = createAttemptThrottle({
    valkey,
    scope: 'signin',
    max: config.env.AUTH_ATTEMPTS_PER_ACCOUNT,
  });
  /**
   * Failed sign-ins at addresses with no account are not limited per account
   * in any way that bounds them (every new address is a new account to
   * guess), so a client spread over many addresses could fill the audit log.
   * They share one budget of rows per minute; the first one over it writes a
   * single row saying the rest of that minute was left out.
   */
  const unknownFailureAudit = createAttemptThrottle({
    valkey,
    scope: 'audit-unknown-signin',
    max: config.env.AUDIT_UNKNOWN_SIGNIN_FAILURES_PER_MINUTE,
    windowMs: 60_000,
  });
  const passwordThrottle = createAttemptThrottle({
    valkey,
    scope: 'password',
    max: config.env.AUTH_ATTEMPTS_PER_ACCOUNT,
  });

  /** The 429 of the per-account budget. Says nothing about the account. */
  function tooManyAttempts(reply: FastifyReply, verdict: AttemptVerdict): AppError {
    reply.header('retry-after', verdict.retryAfterSeconds);
    return new AppError('rate_limited', 'Too many attempts. Try again later.');
  }

  /** Run one better-auth endpoint with this request's cookies and client address. */
  async function callAuth(
    request: FastifyRequest,
    path: AuthPath,
    body: Record<string, unknown>,
  ): Promise<Response> {
    const headers = fromNodeHeaders(request.headers);
    // The address Fastify resolved (honouring TRUST_PROXY_HOPS) replaces whatever
    // the client sent, so the address stored with the session cannot be forged.
    headers.set('x-forwarded-for', request.ip);
    headers.set('content-type', 'application/json');
    headers.delete('content-length');
    return auth.handler(
      new Request(`${config.env.PUBLIC_URL}/api/auth${path}`, {
        method: 'POST',
        headers,
        body: JSON.stringify(body),
      }),
    );
  }

  /** Replace any cookies set so far with the ones better-auth just issued. */
  function relayCookies(reply: FastifyReply, response: Response): void {
    const cookies = response.headers.getSetCookie();
    if (cookies.length === 0) return;
    reply.removeHeader('set-cookie');
    reply.header('set-cookie', cookies);
  }

  async function failureOf(response: Response): Promise<AuthFailure> {
    const parsed = authErrorSchema.safeParse(await readJson(response));
    const reason = parsed.success ? (parsed.data.code ?? `HTTP_${response.status}`) : 'UNKNOWN';
    if (response.status >= 500) {
      throw new Error(`better-auth answered ${response.status} (${reason})`);
    }
    const code = CODE_OVERRIDES[reason] ?? codeForStatus(response.status);
    const message = parsed.success ? (parsed.data.message ?? 'Request failed.') : 'Request failed.';
    return { status: response.status, reason, error: new AppError(code, message) };
  }

  /** What better-auth says it created: the account id and the new session's token. */
  async function createdBy(response: Response): Promise<{ userId: string; token: string | null }> {
    const parsed = authUserSchema.safeParse(await readJson(response));
    if (!parsed.success) throw new Error('better-auth answered 200 without a user');
    return { userId: parsed.data.user.id, token: parsed.data.token ?? null };
  }

  async function signedInUser(userId: string): Promise<AuthUser> {
    const user = await findUser(db, userId);
    if (user === null) throw new Error('signed-in user not found');
    return {
      id: user.id,
      email: user.email,
      name: user.name,
      role: user.role,
      emailVerified: user.emailVerified,
      createdAt: new Date(user.createdAt),
    };
  }

  /**
   * Run `finish` (load the account, write the audit row). If it fails, `undo`
   * what better-auth already committed and re-throw, so the caller answers 500
   * without ever handing out the cookie. A failing `undo` is logged; the
   * original error is the one reported.
   */
  async function orUndo<T>(
    request: FastifyRequest,
    finish: () => Promise<T>,
    undo: () => Promise<unknown>,
  ): Promise<T> {
    try {
      return await finish();
    } catch (error) {
      try {
        await undo();
      } catch (undoError) {
        request.log.error({ err: undoError }, 'could not undo an unaudited authentication change');
      }
      throw error;
    }
  }

  app.post(
    '/api/auth/sign-in/email',
    {
      ...credentialRoute,
      schema: {
        tags: ['auth'],
        summary: 'Sign in with email and password. Sets the httpOnly session cookie.',
        body: signInRequestSchema,
        response: {
          200: signedInResponseSchema,
          401: apiErrorSchema,
          403: apiErrorSchema,
          422: apiErrorSchema,
          429: apiErrorSchema,
        },
      },
    },
    async (request, reply) => {
      const { email, password, rememberMe } = request.body;
      const verdict = await signInThrottle.attempt(email);
      if (!verdict.allowed) {
        if (verdict.firstBlocked) {
          // One row per window, written by the attempt that used the budget up.
          await writeAudit(db, auditContextOf(request, null), {
            action: 'auth.login_throttled',
            targetType: 'user',
            targetId: await findUserIdByEmail(db, email),
            after: { email, retryAfterSeconds: verdict.retryAfterSeconds },
          });
        }
        throw tooManyAttempts(reply, verdict);
      }
      const response = await callAuth(request, '/sign-in/email', { email, password, rememberMe });

      if (!response.ok) {
        const failure = await failureOf(response);
        // Null when no account has this email. Never revealed to the caller.
        const targetId = await findUserIdByEmail(db, email);
        const budget = targetId === null ? await unknownFailureAudit.attempt('all') : null;
        if (budget === null || budget.allowed) {
          await writeAudit(db, auditContextOf(request, null), {
            action: 'auth.login_failed',
            targetType: 'user',
            targetId,
            after: { email, reason: failure.reason },
          });
        } else if (budget.firstBlocked) {
          await writeAudit(db, auditContextOf(request, null), {
            action: 'auth.login_failed_suppressed',
            targetType: 'user',
            targetId: null,
            after: {
              perMinute: config.env.AUDIT_UNKNOWN_SIGNIN_FAILURES_PER_MINUTE,
              resumesInSeconds: budget.retryAfterSeconds,
            },
          });
        }
        throw failure.error;
      }

      const created = await createdBy(response);
      // Written before the cookie is handed out. If the row cannot be stored
      // the session better-auth just created is deleted and the sign-in fails:
      // the client never receives a session that is not in the audit log.
      const user = await orUndo(
        request,
        async () => {
          const account = await signedInUser(created.userId);
          await writeAudit(
            db,
            { ...auditContextOf(request, null), actorUserId: account.id, actorRole: account.role },
            { action: 'auth.login', targetType: 'user', targetId: account.id },
          );
          return account;
        },
        async () => {
          if (created.token !== null) {
            await db.delete(sessions).where(eq(sessions.token, created.token));
          }
        },
      );
      await signInThrottle.clear(email);
      relayCookies(reply, response);
      return { user: toSessionUser(user) };
    },
  );

  app.post(
    '/api/auth/sign-up/email',
    {
      ...credentialRoute,
      schema: {
        tags: ['auth'],
        summary:
          'Self-registration as a viewer. Answers 403 unless the server has ALLOW_SIGNUP=true.',
        body: signUpRequestSchema,
        response: {
          200: signedInResponseSchema,
          403: apiErrorSchema,
          409: apiErrorSchema,
          422: apiErrorSchema,
          429: apiErrorSchema,
        },
      },
    },
    async (request, reply) => {
      if (!config.env.ALLOW_SIGNUP) {
        throw forbidden('Self-registration is disabled. Ask an administrator for an account.');
      }
      // Only these three fields are forwarded: a role can never be chosen here.
      const { email, password, name } = request.body;
      const response = await callAuth(request, '/sign-up/email', { email, password, name });
      if (!response.ok) throw (await failureOf(response)).error;

      const created = await createdBy(response);
      // If the audit row cannot be stored, the account this very request
      // created is removed again (its session and credential go with it).
      const user = await orUndo(
        request,
        async () => {
          const account = await signedInUser(created.userId);
          await writeAudit(
            db,
            { ...auditContextOf(request, null), actorUserId: account.id, actorRole: account.role },
            {
              action: 'user.signup',
              targetType: 'user',
              targetId: account.id,
              after: { email: account.email, name: account.name, role: account.role },
            },
          );
          return account;
        },
        () => db.delete(users).where(eq(users.id, created.userId)),
      );
      relayCookies(reply, response);
      return { user: toSessionUser(user) };
    },
  );

  app.post(
    '/api/auth/sign-out',
    {
      schema: {
        tags: ['auth'],
        summary: 'End the current session and clear its cookie. Succeeds even when signed out.',
        response: { 200: successResponseSchema },
      },
    },
    async (request, reply) => {
      const current = await app.authenticate(request, reply);
      const response = await callAuth(request, '/sign-out', {});
      if (response.status >= 500)
        throw new Error(`better-auth sign-out answered ${response.status}`);
      relayCookies(reply, response);
      if (current !== null) {
        await writeAudit(db, auditContextOf(request, current), {
          action: 'auth.logout',
          targetType: 'user',
          targetId: current.user.id,
        });
        try {
          await publishRealtimeControl(valkey, {
            type: 'disconnect',
            userId: current.user.id,
            sessionId: current.session.id,
          });
        } catch (error) {
          request.log.warn({ err: error }, 'could not publish websocket disconnect');
        }
      }
      return { success: true as const };
    },
  );

  app.post(
    '/api/auth/change-password',
    {
      ...credentialRoute,
      preHandler: requireSession,
      schema: {
        tags: ['auth'],
        summary: 'Change your own password.',
        body: changePasswordRequestSchema,
        response: {
          200: successResponseSchema,
          400: apiErrorSchema,
          401: apiErrorSchema,
          422: apiErrorSchema,
          429: apiErrorSchema,
        },
      },
    },
    async (request, reply) => {
      const current = authOf(request);
      const { currentPassword, newPassword, revokeOtherSessions } = request.body;
      const verdict = await passwordThrottle.attempt(current.user.id);
      if (!verdict.allowed) throw tooManyAttempts(reply, verdict);
      const response = await callAuth(request, '/change-password', {
        currentPassword,
        newPassword,
        revokeOtherSessions,
      });
      const auditContext = auditContextOf(request, current);
      if (!response.ok) {
        const failure = await failureOf(response);
        await writeAudit(db, auditContext, {
          action: 'auth.password_change_failed',
          targetType: 'user',
          targetId: current.user.id,
          after: { reason: failure.reason },
        });
        throw failure.error;
      }
      if (revokeOtherSessions) {
        // better-auth deleted EVERY session of the account (this one included)
        // and issued a new one. WebSockets opened under the old sessions must
        // not outlive them: drop them all, on every API instance. This
        // browser reconnects with the cookie relayed below. Done before the
        // audit write so that a failing write cannot leave them open.
        try {
          await publishRealtimeControl(valkey, { type: 'disconnect', userId: current.user.id });
        } catch (error) {
          // The hub's periodic session re-check (ws/hub.ts) is the backstop.
          request.log.warn({ err: error }, 'could not publish websocket disconnect');
        }
      }
      await passwordThrottle.clear(current.user.id);
      await writeAudit(db, auditContext, {
        action: 'auth.password_change',
        targetType: 'user',
        targetId: current.user.id,
        after: { revokeOtherSessions },
      });
      relayCookies(reply, response);
      return { success: true as const };
    },
  );

  app.get(
    '/api/me',
    {
      preHandler: requireSession,
      schema: {
        tags: ['auth'],
        summary: 'The signed-in account and everything it may do.',
        response: { 200: meResponseSchema, 401: apiErrorSchema },
      },
    },
    (request) => {
      const { user, session } = authOf(request);
      return {
        user: toSessionUser(user),
        permissions: [...permissionsFor(user.role)],
        session: { expiresAt: session.expiresAt.toISOString() },
      };
    },
  );
};
