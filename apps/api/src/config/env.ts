import { z } from 'zod';
import {
  apiEnvSchema,
  integer,
  parseEnv,
  queueUrl,
  rejectPlaceholderSecrets,
  type EnvSource,
} from '@pk3d/shared/env';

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
}

/**
 * Validate the environment once, at start-up. Throws `EnvValidationError`
 * (listing every problem by variable name, never a value) when it is unusable.
 */
export function loadConfig(source: EnvSource): AppConfig {
  const env = parseEnv(apiServerEnvSchema, source);
  return {
    env,
    isProduction: env.NODE_ENV === 'production',
    allowedOrigins: [...new Set([env.PUBLIC_URL, ...env.TRUSTED_ORIGINS])],
    queueUrl: queueUrl(env),
  };
}
