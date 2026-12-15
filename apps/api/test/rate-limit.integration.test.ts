import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { auditLog } from '@pk3d/db';
import { apiErrorSchema } from '@pk3d/shared';
import { ADMIN, createTestApp, get, hasServices, postJson, type TestApp } from './support/harness';

const AUTH_LIMIT = 5;
const GLOBAL_LIMIT = 40;

describe.skipIf(!hasServices)('rate limiting (counters in real Valkey)', () => {
  let t: TestApp;

  beforeAll(async () => {
    t = await createTestApp({
      valkeyDb: 5,
      env: {
        AUTH_RATE_LIMIT_PER_MINUTE: String(AUTH_LIMIT),
        RATE_LIMIT_PER_MINUTE: String(GLOBAL_LIMIT),
      },
    });
  });

  afterAll(async () => {
    await t.close();
  });

  it('blocks sign-in attempts beyond the limit with 429, even with the right password', async () => {
    const wrong = { email: ADMIN.email, password: 'definitely not the password' };
    for (let attempt = 1; attempt <= AUTH_LIMIT; attempt += 1) {
      const response = await postJson(t.app, '/api/auth/sign-in/email', wrong);
      expect(response.statusCode, `attempt ${attempt}`).toBe(401);
      expect(response.headers['x-ratelimit-limit']).toBe(String(AUTH_LIMIT));
      expect(response.headers['x-ratelimit-remaining']).toBe(String(AUTH_LIMIT - attempt));
    }

    const blocked = await postJson(t.app, '/api/auth/sign-in/email', wrong);
    expect(blocked.statusCode).toBe(429);
    const body = apiErrorSchema.parse(blocked.json());
    expect(body.code).toBe('rate_limited');
    expect(body.requestId).toBe(blocked.headers['x-request-id']);
    expect(Number(blocked.headers['retry-after'])).toBeGreaterThan(0);

    // The correct password does not get through either: the guess budget is spent.
    const correct = await postJson(t.app, '/api/auth/sign-in/email', ADMIN);
    expect(correct.statusCode).toBe(429);
    expect(correct.cookies).toEqual([]);

    // Blocked attempts never reached the credential check, so they are not in the audit log.
    const failures = await t.db
      .select()
      .from(auditLog)
      .where(eq(auditLog.action, 'auth.login_failed'));
    expect(failures).toHaveLength(AUTH_LIMIT);
  });

  it('shares the credential budget across sign-in and sign-up', async () => {
    const response = await postJson(t.app, '/api/auth/sign-up/email', {
      email: 'someone@example.org',
      password: 'a long enough password',
      name: 'Someone',
    });
    expect(response.statusCode).toBe(429);
  });

  it('keeps the counters in Valkey, so every API instance shares them', async () => {
    const keys = await t.valkey.keys('pk3d:ratelimit:*');
    expect(keys.length).toBeGreaterThan(0);
  });

  it('does not throttle other routes with the auth limit, and never throttles health checks', async () => {
    // More requests than the auth limit allows; still well inside the general limit.
    for (let i = 0; i < AUTH_LIMIT + 3; i += 1) {
      expect((await get(t.app, '/api/me')).statusCode).toBe(401);
    }
    for (let i = 0; i < GLOBAL_LIMIT + 10; i += 1) {
      expect((await get(t.app, '/api/health')).statusCode).toBe(200);
    }
  });

  it('applies the general per-IP limit to ordinary routes', async () => {
    let limited = 0;
    for (let i = 0; i < GLOBAL_LIMIT + 5; i += 1) {
      const response = await get(t.app, '/api/me');
      if (response.statusCode === 429) limited += 1;
      else expect(response.statusCode).toBe(401);
    }
    expect(limited).toBeGreaterThanOrEqual(5);
  });
});
