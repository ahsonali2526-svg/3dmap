import { describe, expect, it } from 'vitest';
import { EnvValidationError } from '@pk3d/shared';
import { createProviderRegistry } from '../providers/registry';
import { loadConfig } from './env';

const SECRET = 'an-example-secret-of-at-least-32-chars';
const VALID = {
  PUBLIC_URL: 'https://map.example.org',
  DATABASE_URL: 'postgres://pk3d:db-password@localhost:5432/pk3d',
  VALKEY_URL: 'redis://localhost:6379',
  BETTER_AUTH_SECRET: SECRET,
};

function failure(source: Record<string, string | undefined>): EnvValidationError {
  try {
    loadConfig(source);
  } catch (error) {
    if (error instanceof EnvValidationError) return error;
    throw error;
  }
  throw new Error('loadConfig accepted an invalid environment');
}

describe('loadConfig', () => {
  it('accepts the required variables and applies safe defaults', () => {
    const config = loadConfig(VALID);
    expect(config.isProduction).toBe(false);
    expect(config.env.ALLOW_SIGNUP).toBe(false);
    expect(config.env.RATE_LIMIT_PER_MINUTE).toBe(300);
    expect(config.env.AUTH_RATE_LIMIT_PER_MINUTE).toBe(10);
    expect(config.env.AUTH_RATE_LIMIT_PER_MINUTE).toBeLessThan(config.env.RATE_LIMIT_PER_MINUTE);
    expect(config.allowedOrigins).toEqual(['https://map.example.org']);
    expect(config.queueUrl).toBe(VALID.VALKEY_URL);
  });

  it('fails fast listing every missing required variable at once', () => {
    const error = failure({});
    expect(error.issues.map((issue) => issue.variable).sort()).toEqual([
      'BETTER_AUTH_SECRET',
      'DATABASE_URL',
      'PUBLIC_URL',
      'VALKEY_URL',
    ]);
  });

  it('treats blank values as missing', () => {
    const error = failure({ ...VALID, BETTER_AUTH_SECRET: '   ' });
    expect(error.issues.map((issue) => issue.variable)).toEqual(['BETTER_AUTH_SECRET']);
  });

  it('never prints a value in the error message', () => {
    const error = failure({
      ...VALID,
      BETTER_AUTH_SECRET: 'too-short-secret',
      DATABASE_URL: 'mysql://root:hunter2@db/x',
    });
    expect(error.message).toContain('BETTER_AUTH_SECRET');
    expect(error.message).toContain('DATABASE_URL');
    expect(error.message).not.toContain('too-short-secret');
    expect(error.message).not.toContain('hunter2');
  });

  it.each([
    ['true', true],
    ['TRUE', true],
    ['1', true],
    ['yes', true],
    ['on', true],
    ['false', false],
    ['0', false],
    ['no', false],
    ['off', false],
    ['', false],
  ])('reads ALLOW_SIGNUP=%j as %j', (raw, expected) => {
    expect(loadConfig({ ...VALID, ALLOW_SIGNUP: raw }).env.ALLOW_SIGNUP).toBe(expected);
  });

  it('rejects an ALLOW_SIGNUP that is not a boolean word instead of guessing', () => {
    const error = failure({ ...VALID, ALLOW_SIGNUP: 'maybe' });
    expect(error.issues).toEqual([{ variable: 'ALLOW_SIGNUP', message: 'must be true or false' }]);
  });

  it('merges and de-duplicates PUBLIC_URL and TRUSTED_ORIGINS', () => {
    const config = loadConfig({
      ...VALID,
      TRUSTED_ORIGINS: 'https://staging.example.org, https://map.example.org',
    });
    expect(config.allowedOrigins).toEqual([
      'https://map.example.org',
      'https://staging.example.org',
    ]);
  });

  it('rejects trusted origins that are not bare origins', () => {
    const error = failure({
      ...VALID,
      TRUSTED_ORIGINS: 'https://ok.example.org,https://bad.example.org/path',
    });
    expect(error.issues.map((issue) => issue.variable)).toEqual(['TRUSTED_ORIGINS']);
  });

  it('rejects out-of-range numbers', () => {
    const error = failure({ ...VALID, AUTH_RATE_LIMIT_PER_MINUTE: '0', API_PORT: '70000' });
    expect(error.issues.map((issue) => issue.variable).sort()).toEqual([
      'API_PORT',
      'AUTH_RATE_LIMIT_PER_MINUTE',
    ]);
  });

  it('marks production and uses a separate queue instance when given', () => {
    const config = loadConfig({
      ...VALID,
      NODE_ENV: 'production',
      VALKEY_QUEUE_URL: 'redis://queue:6379',
    });
    expect(config.isProduction).toBe(true);
    expect(config.queueUrl).toBe('redis://queue:6379');
  });
});

describe('provider registry (optional keys)', () => {
  it('starts with every provider off and a reason when no key is set', () => {
    const registry = createProviderRegistry(loadConfig(VALID).env);
    const list = registry.list();
    expect(list.length).toBeGreaterThan(0);
    for (const status of list) {
      expect(status.enabled).toBe(false);
      expect(status.reason).not.toBeNull();
      expect(Object.keys(status).sort()).toEqual(['enabled', 'id', 'reason']);
    }
    expect(registry.status('tomtom_traffic')).toEqual({
      id: 'tomtom_traffic',
      enabled: false,
      reason: 'missing_key',
    });
  });

  it('enables a provider when its key is set and never exposes the key', () => {
    const key = 'tomtom-key-that-must-not-leak';
    const registry = createProviderRegistry(loadConfig({ ...VALID, TOMTOM_API_KEY: key }).env);
    expect(registry.status('tomtom_traffic')).toEqual({
      id: 'tomtom_traffic',
      enabled: true,
      reason: null,
    });
    expect(registry.isEnabled('mapillary')).toBe(false);
    expect(JSON.stringify(registry.list())).not.toContain(key);
  });

  it('requireEnabled throws 503 feature_disabled naming the feature', () => {
    const registry = createProviderRegistry(loadConfig({ ...VALID, TOMTOM_API_KEY: 'k' }).env);
    expect(() => {
      registry.requireEnabled('tomtom_traffic');
    }).not.toThrow();
    let thrown: unknown;
    try {
      registry.requireEnabled('mapillary');
    } catch (error) {
      thrown = error;
    }
    expect(thrown).toMatchObject({
      code: 'feature_disabled',
      statusCode: 503,
      feature: 'mapillary',
    });
  });

  it('refuses to start in production with the placeholder database password from .env.example', () => {
    const placeholder = {
      ...VALID,
      DATABASE_URL: 'postgres://pk3d_app:change-me-local-only@postgres:5432/pk3d',
    };
    expect(() => loadConfig(placeholder)).not.toThrow();
    expect(() => loadConfig({ ...placeholder, NODE_ENV: 'development' })).not.toThrow();

    const error = failure({ ...placeholder, NODE_ENV: 'production' });
    expect(error.issues.map((issue) => issue.variable)).toEqual(['DATABASE_URL']);
    expect(error.message).toContain('placeholder password');
    expect(error.message).not.toContain('pk3d_app:');
  });

  it('allows ten unsuccessful attempts per account by default and validates the setting', () => {
    expect(loadConfig(VALID).env.AUTH_ATTEMPTS_PER_ACCOUNT).toBe(10);
    expect(
      loadConfig({ ...VALID, AUTH_ATTEMPTS_PER_ACCOUNT: '25' }).env.AUTH_ATTEMPTS_PER_ACCOUNT,
    ).toBe(25);
    expect(
      failure({ ...VALID, AUTH_ATTEMPTS_PER_ACCOUNT: '0' }).issues.map((issue) => issue.variable),
    ).toEqual(['AUTH_ATTEMPTS_PER_ACCOUNT']);
  });
});
