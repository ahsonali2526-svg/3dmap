import { z } from 'zod';
import { SATELLITE_PROVIDERS } from './features';

/**
 * Helpers and schemas for reading environment variables.
 *
 * Each program composes the pieces it needs (`apiEnvSchema`, `workerEnvSchema`,
 * `migrateEnvSchema`, `seedEnvSchema`) and calls `parseEnv(schema, process.env)`
 * once at start-up. Nothing else in the codebase reads `process.env`.
 */

/** Environment as provided by the platform: every value is a string or absent. */
export type EnvSource = Readonly<Record<string, string | undefined>>;

/** Treat `KEY=` (empty or whitespace) the same as the variable being absent. */
function blankToUndefined(value: unknown): unknown {
  return typeof value === 'string' && value.trim() === '' ? undefined : value;
}

/** An optional string; blank means "not set". */
export function optionalString() {
  return z.preprocess(blankToUndefined, z.string().trim().optional());
}

/** A required, non-blank string. */
export function requiredString() {
  return z.preprocess(
    blankToUndefined,
    z.string({ error: 'is required' }).trim().min(1, { error: 'is required' }),
  );
}

/** An integer with bounds; blank falls back to `fallback`. */
export function integer(options: { min: number; max: number; fallback: number }) {
  return z.preprocess(
    blankToUndefined,
    z.coerce
      .number({ error: 'must be a number' })
      .int({ error: 'must be a whole number' })
      .min(options.min, { error: `must be at least ${options.min}` })
      .max(options.max, { error: `must be at most ${options.max}` })
      .default(options.fallback),
  );
}

/** A TCP port; blank falls back to `fallback`. */
export function port(fallback: number) {
  return integer({ min: 1, max: 65535, fallback });
}

/** A required URL whose scheme is one of `protocols` (written without the colon). */
export function urlWithProtocol(protocols: readonly string[]) {
  return requiredString().pipe(
    z.string().refine(
      (value) => {
        if (!URL.canParse(value)) return false;
        return protocols.includes(new URL(value).protocol.replace(/:$/, ''));
      },
      { error: `must be a URL starting with ${protocols.map((p) => `${p}://`).join(' or ')}` },
    ),
  );
}

/** Like `urlWithProtocol`, but blank means "not set". */
export function optionalUrlWithProtocol(protocols: readonly string[]) {
  return z.preprocess(blankToUndefined, urlWithProtocol(protocols).optional());
}

/** A comma-separated list; blank is an empty list. */
export function commaSeparated() {
  return z.preprocess(
    (value) => (typeof value === 'string' ? value : ''),
    z.string().transform((value) =>
      value
        .split(',')
        .map((item) => item.trim())
        .filter((item) => item !== ''),
    ),
  );
}

/**
 * The password that .env.example and the development Compose file use for
 * the local database. It is published in the repository, so it must never
 * reach production.
 */
export const PLACEHOLDER_SECRET = 'change-me-local-only';

/**
 * Marker in the published secrets of the end-to-end test stack
 * (`e2e/stack.env`). That stack runs with NODE_ENV=production to test the
 * real images, so it says so with PK3D_TEST_STACK=true; anywhere else in
 * production these secrets are refused like the placeholder.
 */
export const TEST_STACK_SECRET_MARKER = 'e2e-only';

/**
 * `superRefine` step for a program's environment schema: with
 * NODE_ENV=production, no variable may still contain the placeholder password
 * from .env.example (on its own or inside a connection URL). The issue names
 * the variable, never its value.
 */
export function rejectPlaceholderSecrets(env: Record<string, unknown>, ctx: z.RefinementCtx): void {
  if (env['NODE_ENV'] !== 'production') return;
  const testStack = env['PK3D_TEST_STACK'] === 'true';
  for (const [name, value] of Object.entries(env)) {
    if (typeof value !== 'string') continue;
    if (value.includes(PLACEHOLDER_SECRET)) {
      ctx.addIssue({
        code: 'custom',
        path: [name],
        message: `still contains the placeholder password "${PLACEHOLDER_SECRET}" from .env.example; set a real secret before running in production`,
      });
    } else if (!testStack && value.includes(TEST_STACK_SECRET_MARKER)) {
      ctx.addIssue({
        code: 'custom',
        path: [name],
        message: `contains a published test secret ("${TEST_STACK_SECRET_MARKER}", from e2e/stack.env); set a real secret before running in production`,
      });
    }
  }
}

// ---------------------------------------------------------------------------
// Schema pieces
// ---------------------------------------------------------------------------

export const runtimeEnvSchema = z.object({
  NODE_ENV: z.preprocess(
    blankToUndefined,
    z.enum(['development', 'test', 'production']).default('development'),
  ),
  LOG_LEVEL: z.preprocess(
    blankToUndefined,
    z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),
  ),
  /** Set to `true` only by the end-to-end test stack (see TEST_STACK_SECRET_MARKER). */
  PK3D_TEST_STACK: z.preprocess(blankToUndefined, z.enum(['true', 'false']).default('false')),
});

export const databaseEnvSchema = z.object({
  DATABASE_URL: urlWithProtocol(['postgres', 'postgresql']),
  DATABASE_POOL_MAX: integer({ min: 1, max: 200, fallback: 10 }),
});

export const valkeyEnvSchema = z.object({
  /** Cache, sessions and pub/sub. */
  VALKEY_URL: urlWithProtocol(['redis', 'rediss', 'valkey', 'valkeys']),
  /** BullMQ. Falls back to `VALKEY_URL` (see `queueUrl`). */
  VALKEY_QUEUE_URL: optionalUrlWithProtocol(['redis', 'rediss', 'valkey', 'valkeys']),
});

/** The Valkey instance BullMQ should use. */
export function queueUrl(env: { VALKEY_URL: string; VALKEY_QUEUE_URL?: string | undefined }) {
  return env.VALKEY_QUEUE_URL ?? env.VALKEY_URL;
}

export const publicUrlEnvSchema = z.object({
  /** The one origin browsers use. No path, query or trailing slash. */
  PUBLIC_URL: urlWithProtocol(['http', 'https'])
    .refine((value) => new URL(value).origin === value.replace(/\/$/, ''), {
      error: 'must be an origin only (scheme, host and optional port; no path)',
    })
    .transform((value) => new URL(value).origin),
  TRUSTED_ORIGINS: commaSeparated(),
});

export const MIN_AUTH_SECRET_LENGTH = 32;

export const authEnvSchema = z.object({
  BETTER_AUTH_SECRET: requiredString().pipe(
    z.string().min(MIN_AUTH_SECRET_LENGTH, {
      error: `must be at least ${MIN_AUTH_SECRET_LENGTH} characters (generate with: openssl rand -base64 32)`,
    }),
  ),
});

export const httpEnvSchema = z.object({
  API_HOST: z.preprocess(blankToUndefined, z.string().trim().default('0.0.0.0')),
  API_PORT: port(3000),
  TRUST_PROXY_HOPS: integer({ min: 0, max: 16, fallback: 0 }),
});

/** Every key here is optional: a blank key disables its feature (see `./features.ts`). */
export const providerEnvSchema = z.object({
  GOOGLE_MAPS_API_KEY: optionalString(),
  CESIUM_ION_TOKEN: optionalString(),
  SATELLITE_PROVIDER: z.preprocess(
    (value) => (typeof value === 'string' ? blankToUndefined(value.trim().toLowerCase()) : value),
    z
      .enum(SATELLITE_PROVIDERS, {
        error: `must be one of: ${SATELLITE_PROVIDERS.join(', ')} (or empty)`,
      })
      .optional(),
  ),
  SATELLITE_API_KEY: optionalString(),
  /**
   * `true` switches on a satellite provider whose terms this build is known
   * not to meet (google, mapbox). Anything else, or blank, leaves it off.
   */
  SATELLITE_ALLOW_UNVERIFIED: z.preprocess(
    (value) => (typeof value === 'string' ? value.trim().toLowerCase() : value),
    z
      .enum(['', 'true', 'false', '1', '0', 'yes', 'no', 'on', 'off'], {
        error: 'must be true or false',
      })
      .optional()
      .transform((word) => word === 'true' || word === '1' || word === 'yes' || word === 'on'),
  ),
  TOMTOM_API_KEY: optionalString(),
  MAPILLARY_ACCESS_TOKEN: optionalString(),
  ANTHROPIC_API_KEY: optionalString(),
  SENTRY_DSN: optionalUrlWithProtocol(['http', 'https']),
  SENTRY_ENVIRONMENT: optionalString(),
});

export const MIN_ADMIN_PASSWORD_LENGTH = 12;
/** better-auth's own upper bound for passwords. */
export const MAX_PASSWORD_LENGTH = 128;

export const adminSeedEnvSchema = z.object({
  ADMIN_EMAIL: requiredString().pipe(
    z.email({ error: 'must be an email address' }).transform((value) => value.toLowerCase()),
  ),
  ADMIN_PASSWORD: z
    .string({ error: 'is required' })
    .min(MIN_ADMIN_PASSWORD_LENGTH, {
      error: `must be at least ${MIN_ADMIN_PASSWORD_LENGTH} characters`,
    })
    .max(MAX_PASSWORD_LENGTH, { error: `must be at most ${MAX_PASSWORD_LENGTH} characters` }),
  ADMIN_NAME: z.preprocess(blankToUndefined, z.string().trim().max(120).default('Administrator')),
});

// ---------------------------------------------------------------------------
// Per-program schemas
// ---------------------------------------------------------------------------

export const apiEnvSchema = z.object({
  ...runtimeEnvSchema.shape,
  ...httpEnvSchema.shape,
  ...publicUrlEnvSchema.shape,
  ...databaseEnvSchema.shape,
  ...valkeyEnvSchema.shape,
  ...authEnvSchema.shape,
  ...providerEnvSchema.shape,
});
export type ApiEnv = z.infer<typeof apiEnvSchema>;

export const workerEnvSchema = z.object({
  ...runtimeEnvSchema.shape,
  ...databaseEnvSchema.shape,
  ...valkeyEnvSchema.shape,
  ...providerEnvSchema.shape,
});
export type WorkerEnv = z.infer<typeof workerEnvSchema>;

export const migrateEnvSchema = z
  .object({
    ...runtimeEnvSchema.pick({ NODE_ENV: true, PK3D_TEST_STACK: true }).shape,
    /**
     * What the running apps connect with. When `DATABASE_MIGRATION_URL` is
     * set, this must name the application role (`pk3d_app`); the migrate
     * command then makes its password the working one.
     */
    DATABASE_URL: urlWithProtocol(['postgres', 'postgresql']),
    /**
     * The role that owns the schema and runs migrations. Only the migrate
     * command reads it. Without it, migrations run as `DATABASE_URL` and the
     * application role is left without a password (single-role development
     * set-ups; the apps refuse to start that way in production).
     */
    DATABASE_MIGRATION_URL: optionalUrlWithProtocol(['postgres', 'postgresql']),
    /**
     * The map data directory. When set, the migrate command also loads the
     * gazetteer and boundary files the pipelines wrote there
     * (`places/`, `boundaries/`) into the database, when they changed.
     */
    GEODATA_DIR: optionalString(),
  })
  .superRefine(rejectPlaceholderSecrets);
export type MigrateEnv = z.infer<typeof migrateEnvSchema>;

export const seedEnvSchema = z
  .object({
    ...runtimeEnvSchema.pick({ NODE_ENV: true, PK3D_TEST_STACK: true }).shape,
    ...databaseEnvSchema.pick({ DATABASE_URL: true }).shape,
    ...adminSeedEnvSchema.shape,
  })
  .superRefine(rejectPlaceholderSecrets);
export type SeedEnv = z.infer<typeof seedEnvSchema>;

// ---------------------------------------------------------------------------
// Parsing
// ---------------------------------------------------------------------------

export interface EnvIssue {
  /** Name of the environment variable. */
  variable: string;
  message: string;
}

/**
 * Thrown by `parseEnv`. The message lists every problem by variable name and
 * never includes a value, so it is safe to print and to send to error tracking.
 */
export class EnvValidationError extends Error {
  readonly issues: readonly EnvIssue[];

  constructor(issues: readonly EnvIssue[]) {
    const lines = issues.map((issue) => `  - ${issue.variable}: ${issue.message}`);
    super(`Invalid environment configuration:\n${lines.join('\n')}\nSee .env.example.`);
    this.name = 'EnvValidationError';
    this.issues = issues;
  }
}

/** Validate `source` against `schema`, or throw one `EnvValidationError` listing every problem. */
export function parseEnv<Schema extends z.ZodType>(
  schema: Schema,
  source: EnvSource,
): z.output<Schema> {
  const result = schema.safeParse(source);
  if (result.success) return result.data;
  const issues = result.error.issues.map((issue) => ({
    variable: issue.path.length > 0 ? issue.path.map(String).join('.') : '(environment)',
    message: issue.message,
  }));
  throw new EnvValidationError(issues);
}
