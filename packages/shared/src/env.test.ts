import { describe, expect, it } from 'vitest';
import {
  EnvValidationError,
  PLACEHOLDER_SECRET,
  apiEnvSchema,
  migrateEnvSchema,
  parseEnv,
  providerEnvSchema,
  queueUrl,
  seedEnvSchema,
  type EnvSource,
} from './env';
import { resolveFeatureStatuses } from './features';

const SECRET = 'x'.repeat(32);

const minimal: EnvSource = {
  PUBLIC_URL: 'http://localhost:5173',
  DATABASE_URL: 'postgres://u:p@localhost:5432/db',
  VALKEY_URL: 'redis://localhost:6379',
  BETTER_AUTH_SECRET: SECRET,
};

function issuesOf(run: () => unknown): string[] {
  try {
    run();
  } catch (error) {
    if (error instanceof EnvValidationError) return error.issues.map((issue) => issue.variable);
    throw error;
  }
  throw new Error('expected parseEnv to throw');
}

describe('apiEnvSchema', () => {
  it('accepts the minimal environment and fills defaults', () => {
    const env = parseEnv(apiEnvSchema, minimal);
    expect(env.NODE_ENV).toBe('development');
    expect(env.LOG_LEVEL).toBe('info');
    expect(env.API_PORT).toBe(3000);
    expect(env.API_HOST).toBe('0.0.0.0');
    expect(env.TRUST_PROXY_HOPS).toBe(0);
    expect(env.DATABASE_POOL_MAX).toBe(10);
    expect(env.TRUSTED_ORIGINS).toEqual([]);
    expect(env.VALKEY_QUEUE_URL).toBeUndefined();
    expect(queueUrl(env)).toBe('redis://localhost:6379');
  });

  it('treats blank optional variables as unset, as in a copied .env.example', () => {
    const env = parseEnv(apiEnvSchema, {
      ...minimal,
      GOOGLE_MAPS_API_KEY: '',
      CESIUM_ION_TOKEN: '   ',
      SATELLITE_PROVIDER: '',
      SENTRY_DSN: '',
      VALKEY_QUEUE_URL: '',
      TRUSTED_ORIGINS: '',
      API_PORT: '',
    });
    expect(env.GOOGLE_MAPS_API_KEY).toBeUndefined();
    expect(env.CESIUM_ION_TOKEN).toBeUndefined();
    expect(env.SATELLITE_PROVIDER).toBeUndefined();
    expect(env.SENTRY_DSN).toBeUndefined();
    expect(env.API_PORT).toBe(3000);
    expect(resolveFeatureStatuses(env).every((status) => !status.enabled)).toBe(true);
  });

  it('parses numbers, lists and provider settings', () => {
    const env = parseEnv(apiEnvSchema, {
      ...minimal,
      API_PORT: '8080',
      TRUSTED_ORIGINS: 'https://a.example, https://b.example ,',
      SATELLITE_PROVIDER: 'Esri',
      SATELLITE_API_KEY: 'key',
      VALKEY_QUEUE_URL: 'redis://queue:6379',
    });
    expect(env.API_PORT).toBe(8080);
    expect(env.TRUSTED_ORIGINS).toEqual(['https://a.example', 'https://b.example']);
    expect(env.SATELLITE_PROVIDER).toBe('esri');
    expect(queueUrl(env)).toBe('redis://queue:6379');
  });

  it('normalises PUBLIC_URL to an origin and rejects a path', () => {
    expect(
      parseEnv(apiEnvSchema, { ...minimal, PUBLIC_URL: 'https://map.example/' }).PUBLIC_URL,
    ).toBe('https://map.example');
    expect(
      issuesOf(() => parseEnv(apiEnvSchema, { ...minimal, PUBLIC_URL: 'https://map.example/app' })),
    ).toEqual(['PUBLIC_URL']);
  });

  it('reports every missing required variable at once', () => {
    expect(issuesOf(() => parseEnv(apiEnvSchema, {})).sort()).toEqual([
      'BETTER_AUTH_SECRET',
      'DATABASE_URL',
      'PUBLIC_URL',
      'VALKEY_URL',
    ]);
  });

  it('rejects a short secret, a wrong URL scheme, a bad port and an unknown provider', () => {
    expect(
      issuesOf(() =>
        parseEnv(apiEnvSchema, {
          ...minimal,
          BETTER_AUTH_SECRET: 'short',
          DATABASE_URL: 'mysql://localhost/db',
          API_PORT: '70000',
          SATELLITE_PROVIDER: 'bing',
        }),
      ).sort(),
    ).toEqual(['API_PORT', 'BETTER_AUTH_SECRET', 'DATABASE_URL', 'SATELLITE_PROVIDER']);
  });

  it('never puts a value in the error message', () => {
    const secret = 'super-secret-value';
    try {
      parseEnv(apiEnvSchema, { ...minimal, BETTER_AUTH_SECRET: secret, DATABASE_URL: secret });
      throw new Error('expected parseEnv to throw');
    } catch (error) {
      expect(error).toBeInstanceOf(EnvValidationError);
      expect((error as Error).message).not.toContain(secret);
      expect((error as Error).message).toContain('BETTER_AUTH_SECRET');
    }
  });
});

describe('providerEnvSchema', () => {
  it('accepts an empty environment: every provider key is optional', () => {
    // The one value that is not a key: the acceptance of unmet provider terms, off unless said.
    expect(parseEnv(providerEnvSchema, {})).toEqual({ SATELLITE_ALLOW_UNVERIFIED: false });
  });

  it('SATELLITE_ALLOW_UNVERIFIED is true only when it says so', () => {
    const read = (value: string) =>
      parseEnv(providerEnvSchema, { SATELLITE_ALLOW_UNVERIFIED: value }).SATELLITE_ALLOW_UNVERIFIED;
    expect(['true', 'TRUE', ' 1 ', 'yes', 'on'].map(read)).toEqual([true, true, true, true, true]);
    expect(['', 'false', '0', 'no', 'off'].map(read)).toEqual([false, false, false, false, false]);
    expect(() => read('maybe')).toThrow();
  });
});

describe('seedEnvSchema', () => {
  const base: EnvSource = { DATABASE_URL: 'postgres://u:p@localhost:5432/db' };

  it('lower-cases the email and defaults the name', () => {
    const env = parseEnv(seedEnvSchema, {
      ...base,
      ADMIN_EMAIL: ' Admin@Example.ORG ',
      ADMIN_PASSWORD: 'correct horse battery',
      ADMIN_NAME: '',
    });
    expect(env.ADMIN_EMAIL).toBe('admin@example.org');
    expect(env.ADMIN_NAME).toBe('Administrator');
  });

  it('keeps the password exactly as given', () => {
    const env = parseEnv(seedEnvSchema, {
      ...base,
      ADMIN_EMAIL: 'a@example.org',
      ADMIN_PASSWORD: '  spaces are kept  ',
    });
    expect(env.ADMIN_PASSWORD).toBe('  spaces are kept  ');
  });

  it('requires an email and a password of at least 12 characters', () => {
    expect(issuesOf(() => parseEnv(seedEnvSchema, base)).sort()).toEqual([
      'ADMIN_EMAIL',
      'ADMIN_PASSWORD',
    ]);
    expect(
      issuesOf(() =>
        parseEnv(seedEnvSchema, { ...base, ADMIN_EMAIL: 'nope', ADMIN_PASSWORD: 'short' }),
      ).sort(),
    ).toEqual(['ADMIN_EMAIL', 'ADMIN_PASSWORD']);
  });
});

describe('the placeholder password from .env.example', () => {
  const placeholderUrl = `postgres://pk3d_app:${PLACEHOLDER_SECRET}@localhost:5432/pk3d`;
  const seed = { ADMIN_EMAIL: 'a@example.org', ADMIN_PASSWORD: 'correct horse battery' };

  it('is accepted in development, where the local database uses it', () => {
    expect(() => parseEnv(migrateEnvSchema, { DATABASE_URL: placeholderUrl })).not.toThrow();
    expect(() => parseEnv(seedEnvSchema, { ...seed, DATABASE_URL: placeholderUrl })).not.toThrow();
  });

  it('stops the migrate and seed commands in production, naming the variable and not its value', () => {
    for (const run of [
      () => parseEnv(migrateEnvSchema, { NODE_ENV: 'production', DATABASE_URL: placeholderUrl }),
      () =>
        parseEnv(seedEnvSchema, { ...seed, NODE_ENV: 'production', DATABASE_URL: placeholderUrl }),
    ]) {
      expect(issuesOf(run)).toEqual(['DATABASE_URL']);
      expect(run).toThrow(/placeholder password/);
      expect(run).not.toThrow(/pk3d_app:/);
    }
  });

  it('is also refused in the owner URL of the migrate command', () => {
    expect(
      issuesOf(() =>
        parseEnv(migrateEnvSchema, {
          NODE_ENV: 'production',
          DATABASE_URL: 'postgres://pk3d_app:real-secret@db:5432/pk3d',
          DATABASE_MIGRATION_URL: `postgres://pk3d:${PLACEHOLDER_SECRET}@db:5432/pk3d`,
        }),
      ),
    ).toEqual(['DATABASE_MIGRATION_URL']);
  });

  it('refuses the published e2e test secrets in production unless the test stack says it is one', () => {
    const testUrl = 'postgres://pk3d_app:e2e-only-app-role-not-a-secret@db:5432/pk3d';
    expect(
      issuesOf(() => parseEnv(migrateEnvSchema, { NODE_ENV: 'production', DATABASE_URL: testUrl })),
    ).toEqual(['DATABASE_URL']);
    expect(() =>
      parseEnv(migrateEnvSchema, {
        NODE_ENV: 'production',
        PK3D_TEST_STACK: 'true',
        DATABASE_URL: testUrl,
      }),
    ).not.toThrow();
    // The development placeholder stays refused even on the test stack.
    expect(
      issuesOf(() =>
        parseEnv(migrateEnvSchema, {
          NODE_ENV: 'production',
          PK3D_TEST_STACK: 'true',
          DATABASE_URL: placeholderUrl,
        }),
      ),
    ).toEqual(['DATABASE_URL']);
  });

  it('lets a production environment with real secrets through', () => {
    const env = parseEnv(migrateEnvSchema, {
      NODE_ENV: 'production',
      DATABASE_URL: 'postgres://pk3d_app:real-secret@db:5432/pk3d',
      DATABASE_MIGRATION_URL: 'postgres://pk3d:other-secret@db:5432/pk3d',
    });
    expect(env.DATABASE_MIGRATION_URL).toBe('postgres://pk3d:other-secret@db:5432/pk3d');
  });
});
