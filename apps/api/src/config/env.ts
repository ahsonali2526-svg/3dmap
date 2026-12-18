import { existsSync } from 'node:fs';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import { z } from 'zod';
import {
  apiEnvSchema,
  integer,
  optionalString,
  optionalUrlWithProtocol,
  parseEnv,
  queueUrl,
  rejectPlaceholderSecrets,
  type EnvSource,
} from '@pk3d/shared/env';

/** A whole number within bounds; blank means "not set". */
function optionalInteger(options: { min: number; max: number }) {
  return z.preprocess(
    (value) => (typeof value === 'string' && value.trim() === '' ? undefined : value),
    z.coerce
      .number({ error: 'must be a number' })
      .int({ error: 'must be a whole number' })
      .min(options.min, { error: `must be at least ${options.min}` })
      .max(options.max, { error: `must be at most ${options.max}` })
      .optional(),
  );
}

const TRUE_WORDS = ['true', '1', 'yes', 'on'] as const;
const FALSE_WORDS = ['false', '0', 'no', 'off'] as const;

/** `true` / `false` (also `1` / `0`, `yes` / `no`, `on` / `off`); blank falls back. */
function booleanFlag(fallback: boolean) {
  return z
    .preprocess(
      (value) => {
        if (typeof value !== 'string') return value;
        const word = value.trim().toLowerCase();
        return word === '' ? undefined : word;
      },
      z.enum([...TRUE_WORDS, ...FALSE_WORDS], { error: 'must be true or false' }).optional(),
    )
    .transform((word) =>
      word === undefined ? fallback : (TRUE_WORDS as readonly string[]).includes(word),
    );
}

function isOrigin(value: string): boolean {
  return URL.canParse(value) && new URL(value).origin === value;
}

/** Variables only the API reads, on top of the shared `apiEnvSchema`. */
export const apiServerEnvSchema = z
  .object({
    ...apiEnvSchema.shape,
    /**
     * Public self-registration. Off by default: accounts are created by an admin.
     * When on, anyone may register and always receives the `viewer` role.
     */
    ALLOW_SIGNUP: booleanFlag(false),
    /** Requests per minute per client IP, all routes. */
    RATE_LIMIT_PER_MINUTE: integer({ min: 1, max: 100_000, fallback: 300 }),
    /** Sign-in / sign-up / password-change attempts per minute per client IP. */
    AUTH_RATE_LIMIT_PER_MINUTE: integer({ min: 1, max: 1_000, fallback: 10 }),
    /**
     * Unsuccessful sign-in attempts allowed against ONE account per 15 minutes,
     * from any address; also the limit on wrong current passwords when
     * changing a password. A successful attempt resets the count.
     */
    AUTH_ATTEMPTS_PER_ACCOUNT: integer({ min: 1, max: 1_000, fallback: 10 }),
    AUDIT_UNKNOWN_SIGNIN_FAILURES_PER_MINUTE: integer({ min: 1, max: 100_000, fallback: 60 }),
    /**
     * Directory that holds the built map data (`terrain/`, `tiles/`). The API
     * only reads small description files there to report what is built; the
     * tiles themselves are served by Caddy. Relative paths are taken from the
     * repository root. Default: `data` in the repository.
     */
    MAP_DATA_DIR: optionalString(),
    /**
     * Base URL of the raster tile service (Streets and Dark), as the API
     * reaches it. Default: http://127.0.0.1:8090 outside production (the
     * development Compose file publishes it there); none in production, where
     * the Compose file sets it.
     */
    TILES_URL: optionalUrlWithProtocol(['http', 'https']),
    /** Satellite imagery tiles per minute per signed-in user. */
    IMAGERY_RATE_LIMIT_PER_MINUTE: integer({ min: 1, max: 100_000, fallback: 1_200 }),
    /**
     * The satellite proxy's spending limits, in tiles (every provider bills
     * per tile). Blank: derived from the chosen provider's free allowance
     * (month = 90 % of it, day = month / 15, one user = day / 4). 0 fetches
     * nothing. See `providers/satellite/budget.ts`.
     */
    IMAGERY_TILES_PER_MONTH: optionalInteger({ min: 0, max: 1_000_000_000 }),
    IMAGERY_TILES_PER_DAY: optionalInteger({ min: 0, max: 1_000_000_000 }),
    IMAGERY_TILES_PER_USER_PER_DAY: optionalInteger({ min: 0, max: 1_000_000_000 }),
  })
  .superRefine(rejectPlaceholderSecrets)
  .superRefine((env, ctx) => {
    const invalid = env.TRUSTED_ORIGINS.filter((origin) => !isOrigin(origin));
    if (invalid.length > 0) {
      ctx.addIssue({
        code: 'custom',
        path: ['TRUSTED_ORIGINS'],
        // Origins are not secrets, so naming the bad entries is safe.
        message: `each entry must be an origin such as https://example.org (invalid: ${invalid.join(', ')})`,
      });
    }
  });

export type ApiServerEnv = z.infer<typeof apiServerEnvSchema>;

export interface AppConfig {
  env: ApiServerEnv;
  isProduction: boolean;
  /** Origins allowed to call the API with credentials and to open /ws. */
  allowedOrigins: readonly string[];
  /** Valkey instance BullMQ uses (may equal `env.VALKEY_URL`). */
  queueUrl: string;
  /** Absolute path of the map data directory (it may not exist: nothing built yet). */
  mapDataDir: string;
  /** Base URL of the raster tile service, when there is one. */
  tilesUrl: string | undefined;
}

/** The nearest directory at or above `from` that holds `pnpm-workspace.yaml`; `from` itself when none does. */
function repositoryRoot(from: string): string {
  let directory = resolve(from);
  for (;;) {
    if (existsSync(join(directory, 'pnpm-workspace.yaml'))) return directory;
    const parent = dirname(directory);
    if (parent === directory) return resolve(from);
    directory = parent;
  }
}

/** Where the map data is: `MAP_DATA_DIR`, or `data/` in the repository. */
export function resolveMapDataDir(configured: string | undefined, cwd: string): string {
  if (configured !== undefined && isAbsolute(configured)) return resolve(configured);
  return resolve(repositoryRoot(cwd), configured ?? 'data');
}

const DEV_TILES_URL = 'http://127.0.0.1:8090';

/**
 * Validate the environment once, at start-up. Throws `EnvValidationError`
 * (listing every problem by variable name, never a value) when it is unusable.
 */
export function loadConfig(source: EnvSource, cwd: string = process.cwd()): AppConfig {
  const env = parseEnv(apiServerEnvSchema, source);
  return {
    env,
    isProduction: env.NODE_ENV === 'production',
    allowedOrigins: [...new Set([env.PUBLIC_URL, ...env.TRUSTED_ORIGINS])],
    queueUrl: queueUrl(env),
    mapDataDir: resolveMapDataDir(env.MAP_DATA_DIR, cwd),
    // Tests get no default either: they say which tile service to use, or none.
    tilesUrl: env.TILES_URL ?? (env.NODE_ENV === 'development' ? DEV_TILES_URL : undefined),
  };
}
