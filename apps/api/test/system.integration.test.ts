import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { READY_REUSE_MS } from '../src/modules/health/routes';
import {
  FEATURE_IDS,
  apiErrorSchema,
  healthResponseSchema,
  providersStatusResponseSchema,
  readyResponseSchema,
} from '@pk3d/shared';
import {
  ADMIN,
  ORIGIN,
  createTestApp,
  get,
  hasServices,
  signIn,
  type TestApp,
} from './support/harness';

const GOOGLE_KEY = 'AIza-test-key-that-must-never-leak';
const TOMTOM_KEY = 'tomtom-test-key-that-must-never-leak';

describe.skipIf(!hasServices)('system routes and cross-cutting behaviour', () => {
  let t: TestApp;

  beforeAll(async () => {
    t = await createTestApp({
      valkeyDb: 6,
      env: {
        GOOGLE_MAPS_API_KEY: GOOGLE_KEY,
        TOMTOM_API_KEY: TOMTOM_KEY,
        TRUSTED_ORIGINS: 'https://staging.example.org',
      },
    });
  });

  afterAll(async () => {
    await t.close();
  });

  it('GET /api/health answers without touching any dependency', async () => {
    const response = await get(t.app, '/api/health');
    expect(response.statusCode).toBe(200);
    expect(healthResponseSchema.parse(response.json())).toMatchObject({
      status: 'ok',
      service: 'pk3d-api',
    });
  });

  it('GET /api/ready checks PostgreSQL and Valkey', async () => {
    const response = await get(t.app, '/api/ready');
    expect(response.statusCode).toBe(200);
    expect(readyResponseSchema.parse(response.json())).toMatchObject({
      status: 'ready',
      checks: { database: { ok: true }, valkey: { ok: true } },
    });
  });

  it('GET /api/providers/status lists every provider with a reason and never a key', async () => {
    expect((await get(t.app, '/api/providers/status')).statusCode).toBe(401);

    const response = await get(t.app, '/api/providers/status', await signIn(t.app, ADMIN));
    expect(response.statusCode).toBe(200);
    const { providers } = providersStatusResponseSchema.parse(response.json());
    expect(providers.map((provider) => provider.id)).toEqual([...FEATURE_IDS]);

    const byId = new Map(providers.map((provider) => [provider.id, provider]));
    expect(byId.get('google_maps')).toEqual({ id: 'google_maps', enabled: true, reason: null });
    expect(byId.get('tomtom_traffic')).toEqual({
      id: 'tomtom_traffic',
      enabled: true,
      reason: null,
    });
    expect(byId.get('mapillary')).toEqual({
      id: 'mapillary',
      enabled: false,
      reason: 'missing_key',
    });
    expect(byId.get('satellite_imagery')).toEqual({
      id: 'satellite_imagery',
      enabled: false,
      reason: 'not_configured',
    });
    expect(byId.get('error_monitoring')?.enabled).toBe(false);

    expect(response.body).not.toContain(GOOGLE_KEY);
    expect(response.body).not.toContain(TOMTOM_KEY);
    for (const provider of providers) {
      expect(Object.keys(provider).sort()).toEqual(['enabled', 'id', 'reason']);
    }
  });

  it('answers unknown routes and malformed bodies in the uniform error shape', async () => {
    const missing = await get(t.app, '/api/nope');
    expect(missing.statusCode).toBe(404);
    expect(apiErrorSchema.parse(missing.json())).toMatchObject({
      code: 'not_found',
      requestId: missing.headers['x-request-id'],
    });

    const malformed = await t.app.inject({
      method: 'POST',
      url: '/api/auth/sign-in/email',
      headers: { origin: ORIGIN, 'content-type': 'application/json' },
      payload: '{"email": ',
    });
    expect(malformed.statusCode).toBe(400);
    expect(apiErrorSchema.parse(malformed.json()).code).toBe('bad_request');

    const tooLarge = await t.app.inject({
      method: 'POST',
      url: '/api/auth/sign-in/email',
      headers: { origin: ORIGIN, 'content-type': 'application/json' },
      payload: JSON.stringify({ email: 'a@example.org', password: 'x'.repeat(1_100_000) }),
    });
    expect(tooLarge.statusCode).toBe(413);
    expect(apiErrorSchema.parse(tooLarge.json()).code).toBe('payload_too_large');
  });

  it('keeps a well-formed incoming request id and replaces anything else', async () => {
    const kept = await t.app.inject({
      method: 'GET',
      url: '/api/health',
      headers: { 'x-request-id': 'edge-proxy-12345678' },
    });
    expect(kept.headers['x-request-id']).toBe('edge-proxy-12345678');

    const replaced = await t.app.inject({
      method: 'GET',
      url: '/api/health',
      headers: { 'x-request-id': 'bad id\twith spaces <script>' },
    });
    expect(replaced.headers['x-request-id']).toMatch(/^[0-9a-f-]{36}$/);
  });

  it('sends security headers on every response', async () => {
    const response = await get(t.app, '/api/health');
    expect(response.headers['content-security-policy']).toContain("default-src 'none'");
    expect(response.headers['content-security-policy']).toContain("frame-ancestors 'none'");
    expect(response.headers['x-content-type-options']).toBe('nosniff');
    expect(response.headers['x-frame-options']).toBeDefined();
    expect(response.headers['referrer-policy']).toBe('no-referrer');
    expect(response.headers['x-powered-by']).toBeUndefined();
    // Not production: no HSTS.
    expect(response.headers['strict-transport-security']).toBeUndefined();
  });

  it('allows credentialed CORS only for the configured origins', async () => {
    const preflight = (origin: string) =>
      t.app.inject({
        method: 'OPTIONS',
        url: '/api/me',
        headers: {
          origin,
          'access-control-request-method': 'GET',
          'access-control-request-headers': 'content-type',
        },
      });

    for (const origin of [ORIGIN, 'https://staging.example.org']) {
      const allowed = await preflight(origin);
      expect(allowed.statusCode).toBe(204);
      expect(allowed.headers['access-control-allow-origin']).toBe(origin);
      expect(allowed.headers['access-control-allow-credentials']).toBe('true');
    }

    const refused = await preflight('https://evil.example');
    expect(refused.headers['access-control-allow-origin']).toBeUndefined();
    expect(refused.headers['access-control-allow-credentials']).toBeUndefined();

    const simple = await t.app.inject({
      method: 'GET',
      url: '/api/health',
      headers: { origin: 'https://evil.example' },
    });
    expect(simple.headers['access-control-allow-origin']).toBeUndefined();
  });

  it('serves OpenAPI 3.1 and the docs UI outside production, with every route', async () => {
    const json = await get(t.app, '/api/docs/json');
    expect(json.statusCode).toBe(200);
    const spec = json.json<{ openapi: string; paths: Record<string, Record<string, unknown>> }>();
    expect(spec.openapi).toBe('3.1.0');
    expect(Object.keys(spec.paths).sort()).toEqual(
      [
        '/api/admin/audit',
        '/api/admin/users',
        '/api/admin/users/{userId}/disable',
        '/api/admin/users/{userId}/enable',
        '/api/admin/users/{userId}/role',
        '/api/admin/users/{userId}/sessions/revoke',
        '/api/auth/change-password',
        '/api/auth/sign-in/email',
        '/api/auth/sign-out',
        '/api/auth/sign-up/email',
        '/api/boundaries',
        '/api/health',
        '/api/imagery/satellite/{z}/{x}/{y}',
        '/api/map/config',
        '/api/me',
        '/api/places/labels',
        '/api/providers/status',
        '/api/ready',
        '/api/search',
      ].sort(),
    );
    expect(spec.paths['/api/admin/users']).toHaveProperty('post.requestBody');

    const ui = await get(t.app, '/api/docs');
    expect([200, 302]).toContain(ui.statusCode);
    const page = ui.statusCode === 302 ? await get(t.app, '/api/docs/') : ui;
    expect(page.statusCode).toBe(200);
    expect(page.headers['content-type']).toContain('text/html');
    expect(page.headers['content-security-policy']).toContain("script-src 'self'");
  });

  it('GET /api/ready shares one check among requests that arrive together', async () => {
    await new Promise((resolve) => setTimeout(resolve, READY_REUSE_MS + 50));
    const ping = vi.spyOn(t.valkey, 'ping');
    const responses = await Promise.all(Array.from({ length: 20 }, () => get(t.app, '/api/ready')));
    expect(responses.every((response) => response.statusCode === 200)).toBe(true);
    expect(ping).toHaveBeenCalledTimes(1);
    ping.mockRestore();
  });

  it('reports not_ready (503) when Valkey stops answering', async () => {
    // Last test in this file: it takes the Valkey connection away for good.
    t.valkey.disconnect();
    // A check made in the last second would be reused.
    await new Promise((resolve) => setTimeout(resolve, READY_REUSE_MS + 50));
    const response = await get(t.app, '/api/ready');
    expect(response.statusCode).toBe(503);
    const body = readyResponseSchema.parse(response.json());
    expect(body.status).toBe('not_ready');
    expect(body.checks.valkey.ok).toBe(false);
    expect(body.checks.database.ok).toBe(true);
    // Liveness is unaffected.
    expect((await get(t.app, '/api/health')).statusCode).toBe(200);
  });
});
