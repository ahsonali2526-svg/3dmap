import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { auditLog } from '@pk3d/db';
import { apiErrorSchema } from '@pk3d/shared';
import {
  ADMIN,
  cookiesOf,
  createTestApp,
  get,
  hasServices,
  postJson,
  type TestApp,
} from './support/harness';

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

const ACCOUNT_LIMIT = 3;

describe.skipIf(!hasServices)('per-account attempt limit (counters in real Valkey)', () => {
  let t: TestApp;

  beforeAll(async () => {
    t = await createTestApp({
      valkeyDb: 8,
      env: {
        // The per-address limits are out of the way: only the account limit can answer 429.
        AUTH_RATE_LIMIT_PER_MINUTE: '500',
        RATE_LIMIT_PER_MINUTE: '5000',
        AUTH_ATTEMPTS_PER_ACCOUNT: String(ACCOUNT_LIMIT),
      },
    });
  });

  afterAll(async () => {
    await t.close();
  });

  /** A sign-in attempt from a given client address. */
  function attempt(credentials: { email: string; password: string }, remoteAddress: string) {
    return t.app.inject({
      method: 'POST',
      url: '/api/auth/sign-in/email',
      headers: { origin: 'http://localhost:5173' },
      remoteAddress,
      payload: credentials,
    });
  }

  async function createAccount(email: string): Promise<{ email: string; password: string }> {
    const adminCookie = cookiesOf(await attempt(ADMIN, '198.51.100.250'));
    const account = { email, password: 'correct password 12345' };
    const created = await postJson(
      t.app,
      '/api/admin/users',
      { ...account, name: 'Target', role: 'viewer' },
      adminCookie,
    );
    expect(created.statusCode).toBe(201);
    return account;
  }

  it('blocks guesses against one account even when every guess comes from a new address', async () => {
    const account = await createAccount('target@example.org');
    const wrong = { email: account.email, password: 'definitely not the password' };

    for (let n = 1; n <= ACCOUNT_LIMIT; n += 1) {
      const response = await attempt(wrong, `203.0.113.${n}`);
      expect(response.statusCode, `attempt ${n}`).toBe(401);
    }

    const blocked = await attempt(wrong, '203.0.113.100');
    expect(blocked.statusCode).toBe(429);
    const body = apiErrorSchema.parse(blocked.json());
    expect(body.code).toBe('rate_limited');
    const retryAfter = Number(blocked.headers['retry-after']);
    expect(retryAfter).toBeGreaterThan(0);
    expect(retryAfter).toBeLessThanOrEqual(15 * 60);

    // The right password, from yet another address, does not get through either.
    const correct = await attempt(account, '203.0.113.101');
    expect(correct.statusCode).toBe(429);
    expect(correct.cookies).toEqual([]);

    // Only the allowed guesses reached the credential check; the block itself is audited once.
    const rows = await t.db.select().from(auditLog);
    const about = rows.filter(
      (row) => (row.after as { email?: string } | null)?.email === account.email,
    );
    expect(about.filter((row) => row.action === 'auth.login_failed')).toHaveLength(ACCOUNT_LIMIT);
    expect(about.filter((row) => row.action === 'auth.login_throttled')).toHaveLength(1);
  });

  it('answers an address with no account exactly like a real one', async () => {
    const ghost = { email: 'nobody-here@example.org', password: 'whatever password' };
    const answers: { status: number; body: unknown }[] = [];
    for (let n = 1; n <= ACCOUNT_LIMIT + 1; n += 1) {
      const response = await attempt(ghost, `198.51.100.${n}`);
      const { requestId: _requestId, ...body } = apiErrorSchema.parse(response.json());
      answers.push({ status: response.statusCode, body });
    }
    expect(answers.map((answer) => answer.status)).toEqual([401, 401, 401, 429]);

    // Same statuses and same bodies as for the existing account above.
    const real = await attempt(
      { email: 'target@example.org', password: 'still wrong' },
      '198.51.100.99',
    );
    const { requestId: _requestId, ...realBody } = apiErrorSchema.parse(real.json());
    expect(real.statusCode).toBe(429);
    expect(realBody).toEqual(answers[ACCOUNT_LIMIT]?.body);
  });

  it('does not let one account’s block affect another, and a successful sign-in resets the count', async () => {
    const account = await createAccount('reset@example.org');
    const wrong = { email: account.email, password: 'wrong wrong wrong' };

    for (let round = 1; round <= 2; round += 1) {
      for (let n = 1; n < ACCOUNT_LIMIT; n += 1) {
        expect((await attempt(wrong, '192.0.2.1')).statusCode).toBe(401);
      }
      // One guess left; signing in with the right password uses it and clears the count.
      expect((await attempt(account, '192.0.2.1')).statusCode, `round ${round}`).toBe(200);
    }
  });

  it('keeps the counters in Valkey with a 15-minute expiry and no email address in the key', async () => {
    const keys = await t.valkey.keys('pk3d:attempts:signin:*');
    expect(keys.length).toBeGreaterThan(0);
    for (const key of keys) {
      expect(key).not.toContain('@');
      const ttl = await t.valkey.pttl(key);
      expect(ttl).toBeGreaterThan(0);
      expect(ttl).toBeLessThanOrEqual(15 * 60_000);
    }
  });

  it('limits wrong current passwords when changing a password', async () => {
    const account = await createAccount('changer@example.org');
    const cookie = cookiesOf(await attempt(account, '192.0.2.7'));
    const change = (currentPassword: string) =>
      postJson(
        t.app,
        '/api/auth/change-password',
        { currentPassword, newPassword: 'a brand new password 1' },
        cookie,
      );
    for (let n = 1; n <= ACCOUNT_LIMIT; n += 1) {
      expect((await change('not my password')).statusCode, `attempt ${n}`).toBe(400);
    }
    const blocked = await change(account.password);
    expect(blocked.statusCode).toBe(429);
    expect(Number(blocked.headers['retry-after'])).toBeGreaterThan(0);
    // The password was not changed by the blocked request.
    expect((await attempt(account, '192.0.2.8')).statusCode).toBe(200);
  });
});

describe.skipIf(!hasServices)('audit rows for sign-ins at addresses with no account', () => {
  let t: TestApp;
  const PER_MINUTE = 2;

  beforeAll(async () => {
    t = await createTestApp({
      valkeyDb: 15,
      env: {
        AUTH_RATE_LIMIT_PER_MINUTE: '500',
        RATE_LIMIT_PER_MINUTE: '5000',
        AUDIT_UNKNOWN_SIGNIN_FAILURES_PER_MINUTE: String(PER_MINUTE),
      },
    });
  });

  afterAll(async () => {
    await t.close();
  });

  it('writes a limited number per minute, then one row saying the rest were left out', async () => {
    for (let n = 1; n <= PER_MINUTE + 5; n += 1) {
      const response = await t.app.inject({
        method: 'POST',
        url: '/api/auth/sign-in/email',
        headers: { origin: 'http://localhost:5173' },
        remoteAddress: `203.0.113.${n}`,
        payload: { email: `ghost-${n}@flood.example.org`, password: 'some password' },
      });
      // The caller sees the same answer whether or not a row was written.
      expect(response.statusCode, `attempt ${n}`).toBe(401);
    }
    const rows = await t.db.select().from(auditLog);
    const failed = rows.filter(
      (row) =>
        row.action === 'auth.login_failed' &&
        ((row.after as { email?: string } | null)?.email ?? '').endsWith('@flood.example.org'),
    );
    expect(failed).toHaveLength(PER_MINUTE);
    const suppressed = rows.filter((row) => row.action === 'auth.login_failed_suppressed');
    expect(suppressed).toHaveLength(1);
    expect(suppressed[0]?.after).toMatchObject({ perMinute: PER_MINUTE });
  });
});
