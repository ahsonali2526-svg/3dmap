import { z } from 'zod';
import { MAX_PASSWORD_LENGTH, MIN_ADMIN_PASSWORD_LENGTH } from './env';
import { featureStatusListSchema } from './features';
import { permissionSchema } from './permissions';
import { roleSchema } from './roles';

/**
 * Request and response bodies of the Phase 0 HTTP API, shared by the API (which
 * validates and serialises with them) and the web app (which types its client
 * with them). Errors always use `apiErrorSchema` from `./errors`.
 */

/** Every account password must be at least this long. */
export const MIN_PASSWORD_LENGTH = MIN_ADMIN_PASSWORD_LENGTH;

const email = z
  .email({ error: 'Enter a valid email address.' })
  .max(254)
  .transform((value) => value.trim().toLowerCase());

const newPassword = z
  .string()
  .min(MIN_PASSWORD_LENGTH, { error: `Use at least ${MIN_PASSWORD_LENGTH} characters.` })
  .max(MAX_PASSWORD_LENGTH, { error: `Use at most ${MAX_PASSWORD_LENGTH} characters.` });

const displayName = z.string().trim().min(1, { error: 'Enter a name.' }).max(120);

// --- health -----------------------------------------------------------------

/** GET /api/health */
export const healthResponseSchema = z.object({
  status: z.literal('ok'),
  service: z.string(),
  uptimeSeconds: z.number().nonnegative(),
});
export type HealthResponse = z.infer<typeof healthResponseSchema>;

const dependencyCheckSchema = z.object({
  ok: z.boolean(),
  /** How long the check took. */
  latencyMs: z.number().nonnegative(),
});

/** GET /api/ready (200 when every check is ok, otherwise 503 with the same body) */
export const readyResponseSchema = z.object({
  status: z.enum(['ready', 'not_ready']),
  checks: z.object({ database: dependencyCheckSchema, valkey: dependencyCheckSchema }),
});
export type ReadyResponse = z.infer<typeof readyResponseSchema>;

/** GET /api/providers/status */
export const providersStatusResponseSchema = z.object({ providers: featureStatusListSchema });
export type ProvidersStatusResponse = z.infer<typeof providersStatusResponseSchema>;

// --- session ----------------------------------------------------------------

/** The signed-in account. */
export const sessionUserSchema = z.object({
  id: z.string(),
  email: z.string(),
  name: z.string(),
  role: roleSchema,
  emailVerified: z.boolean(),
  createdAt: z.iso.datetime(),
});
export type SessionUser = z.infer<typeof sessionUserSchema>;

/** GET /api/me */
export const meResponseSchema = z.object({
  user: sessionUserSchema,
  /** Everything this account may do (from the permission table). */
  permissions: z.array(permissionSchema),
  session: z.object({ expiresAt: z.iso.datetime() }),
});
export type MeResponse = z.infer<typeof meResponseSchema>;

/** POST /api/auth/sign-in/email */
export const signInRequestSchema = z.object({
  email,
  password: z.string().min(1, { error: 'Enter your password.' }).max(MAX_PASSWORD_LENGTH),
  /** False makes the cookie a browser-session cookie. Default true. */
  rememberMe: z.boolean().default(true),
});
export type SignInRequest = z.input<typeof signInRequestSchema>;

/** POST /api/auth/sign-up/email (only when the server allows self-registration) */
export const signUpRequestSchema = z.object({ email, password: newPassword, name: displayName });
export type SignUpRequest = z.input<typeof signUpRequestSchema>;

/** Response of sign-in and sign-up. The session itself travels in an httpOnly cookie. */
export const signedInResponseSchema = z.object({ user: sessionUserSchema });
export type SignedInResponse = z.infer<typeof signedInResponseSchema>;

/** POST /api/auth/change-password */
export const changePasswordRequestSchema = z.object({
  currentPassword: z.string().min(1).max(MAX_PASSWORD_LENGTH),
  newPassword,
  /** Sign out every other device. Default true. */
  revokeOtherSessions: z.boolean().default(true),
});
export type ChangePasswordRequest = z.input<typeof changePasswordRequestSchema>;

export const successResponseSchema = z.object({ success: z.literal(true) });
export type SuccessResponse = z.infer<typeof successResponseSchema>;

// --- admin: users -----------------------------------------------------------

export const userSummarySchema = z.object({
  id: z.string(),
  email: z.string(),
  name: z.string(),
  role: roleSchema,
  /** A disabled account cannot sign in and has no sessions. */
  disabled: z.boolean(),
  disabledReason: z.string().nullable(),
  emailVerified: z.boolean(),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
});
export type UserSummary = z.infer<typeof userSummarySchema>;

const queryBoolean = z.enum(['true', 'false']).transform((value) => value === 'true');

/** GET /api/admin/users */
export const listUsersQuerySchema = z.object({
  page: z.coerce.number().int().min(1).max(100_000).default(1),
  pageSize: z.coerce.number().int().min(1).max(200).default(50),
  /** Part of an email or name. */
  search: z.string().trim().max(120).optional(),
  role: roleSchema.optional(),
  disabled: queryBoolean.optional(),
});
export type ListUsersQuery = z.input<typeof listUsersQuerySchema>;

export const listUsersResponseSchema = z.object({
  items: z.array(userSummarySchema),
  page: z.number().int(),
  pageSize: z.number().int(),
  total: z.number().int(),
});
export type ListUsersResponse = z.infer<typeof listUsersResponseSchema>;

/** POST /api/admin/users */
export const createUserRequestSchema = z.object({
  email,
  name: displayName,
  password: newPassword,
  role: roleSchema,
});
export type CreateUserRequest = z.input<typeof createUserRequestSchema>;

export const userResponseSchema = z.object({ user: userSummarySchema });
export type UserResponse = z.infer<typeof userResponseSchema>;

/** PATCH /api/admin/users/:userId/role */
export const setRoleRequestSchema = z.object({ role: roleSchema });
export type SetRoleRequest = z.input<typeof setRoleRequestSchema>;

/** POST /api/admin/users/:userId/disable */
export const disableUserRequestSchema = z.object({
  /** Shown to other admins; not shown to the account's owner. */
  reason: z.string().trim().min(1).max(500).optional(),
});
export type DisableUserRequest = z.input<typeof disableUserRequestSchema>;

/**
 * The disable route's body validator: the body may be left out altogether (no
 * body and no content-type), which the server sees as `null` or `undefined`
 * and reads as "no reason given".
 */
export const disableUserBodySchema = z.preprocess((body) => body ?? {}, disableUserRequestSchema);

/** Response of disable and enable. */
export const userDisabledResponseSchema = z.object({
  user: userSummarySchema,
  /** Sessions ended by the call. */
  revokedSessions: z.number().int().nonnegative(),
});
export type UserDisabledResponse = z.infer<typeof userDisabledResponseSchema>;

/** POST /api/admin/users/:userId/sessions/revoke */
export const revokeSessionsResponseSchema = z.object({
  revokedSessions: z.number().int().nonnegative(),
});
export type RevokeSessionsResponse = z.infer<typeof revokeSessionsResponseSchema>;

export const userIdParamsSchema = z.object({ userId: z.string().min(1).max(64) });

// --- admin: audit log -------------------------------------------------------

export const auditItemSchema = z.object({
  id: z.string(),
  /** UTC, microsecond precision. */
  occurredAt: z.string(),
  /** Account id of the actor; null for `system` and `anonymous`. */
  actorUserId: z.string().nullable(),
  /** Email of the actor's account; null for `system`/`anonymous` and for deleted accounts. */
  actorEmail: z.string().nullable(),
  actorRole: z.enum([...roleSchema.options, 'system', 'anonymous']),
  /** Dotted verb, e.g. `user.set_role`. */
  action: z.string(),
  targetType: z.string().nullable(),
  targetId: z.string().nullable(),
  before: z.record(z.string(), z.unknown()).nullable(),
  after: z.record(z.string(), z.unknown()).nullable(),
  ip: z.string().nullable(),
  userAgent: z.string().nullable(),
  requestId: z.string().nullable(),
});
export type AuditItem = z.infer<typeof auditItemSchema>;

/** GET /api/admin/audit (newest first) */
export const listAuditQuerySchema = z.object({
  /** Only rows whose actor is this account id. */
  actor: z.string().min(1).max(64).optional(),
  /** Only rows with exactly this action. */
  action: z.string().min(1).max(100).optional(),
  /** Only rows at or after this time (ISO 8601). */
  from: z.iso.datetime({ offset: true }).optional(),
  /** Only rows at or before this time (ISO 8601). */
  to: z.iso.datetime({ offset: true }).optional(),
  limit: z.coerce.number().int().min(1).max(200).default(50),
  /** `nextCursor` of the previous page. */
  cursor: z.string().min(1).max(200).optional(),
});
export type ListAuditQuery = z.input<typeof listAuditQuerySchema>;

export const listAuditResponseSchema = z.object({
  items: z.array(auditItemSchema),
  /** Pass as `cursor` to get the next (older) page; null on the last page. */
  nextCursor: z.string().nullable(),
});
export type ListAuditResponse = z.infer<typeof listAuditResponseSchema>;
