import { describe, expect, it } from 'vitest';
import { EnvValidationError, SYSTEM_HEARTBEAT_INTERVAL_MS } from '@pk3d/shared';
import { loadWorkerConfig } from './config';

const VALID = {
  DATABASE_URL: 'postgres://pk3d:secret-password@localhost:5432/pk3d',
  VALKEY_URL: 'redis://localhost:6379',
};

describe('loadWorkerConfig', () => {
  it('applies defaults and falls back to VALKEY_URL for the queue', () => {
    const config = loadWorkerConfig(VALID);
    expect(config.env.NODE_ENV).toBe('development');
    expect(config.env.WORKER_CONCURRENCY).toBe(4);
    expect(config.queueUrl).toBe(VALID.VALKEY_URL);
    expect(config.pubSubUrl).toBe(VALID.VALKEY_URL);
    expect(config.heartbeatIntervalMs).toBe(SYSTEM_HEARTBEAT_INTERVAL_MS);
  });

  it('uses a separate queue instance when VALKEY_QUEUE_URL is set', () => {
    const config = loadWorkerConfig({ ...VALID, VALKEY_QUEUE_URL: 'redis://queue:6379' });
    expect(config.queueUrl).toBe('redis://queue:6379');
    expect(config.pubSubUrl).toBe(VALID.VALKEY_URL);
  });

  it('fails fast, naming every bad variable and no value', () => {
    let thrown: unknown;
    try {
      loadWorkerConfig({ DATABASE_URL: 'mysql://user:hunter2@db/x', WORKER_CONCURRENCY: '0' });
    } catch (error) {
      thrown = error;
    }
    expect(thrown).toBeInstanceOf(EnvValidationError);
    const error = thrown as EnvValidationError;
    expect(error.issues.map((issue) => issue.variable).sort()).toEqual([
      'DATABASE_URL',
      'VALKEY_URL',
      'WORKER_CONCURRENCY',
    ]);
    expect(error.message).not.toContain('hunter2');
  });

  it('refuses the placeholder database password from .env.example in production only', () => {
    const placeholder = {
      ...VALID,
      DATABASE_URL: 'postgres://pk3d_app:change-me-local-only@postgres:5432/pk3d',
    };
    expect(() => loadWorkerConfig(placeholder)).not.toThrow();
    let thrown: unknown;
    try {
      loadWorkerConfig({ ...placeholder, NODE_ENV: 'production' });
    } catch (error) {
      thrown = error;
    }
    expect(thrown).toBeInstanceOf(EnvValidationError);
    expect((thrown as EnvValidationError).issues.map((issue) => issue.variable)).toEqual([
      'DATABASE_URL',
    ]);
  });
});
