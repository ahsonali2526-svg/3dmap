import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { apiErrorSchema } from '@pk3d/shared';
import { mapConfigResponseSchema } from '@pk3d/shared/contracts/map';
import { ADMIN, createTestApp, get, hasServices, signIn, type TestApp } from './support/harness';

/**
 * The map routes inside the real app (sessions in PostgreSQL, rate-limit
 * counters in Valkey). The imagery provider is a local HTTP server: no real
 * provider is called, and no key for one exists.
 */
const KEY = 'integration-test-key';
const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 9, 9, 9, 0xff, 0xd9]);
const TILE = '/api/imagery/satellite/5/22/13';

describe.skipIf(!hasServices)('map config and satellite imagery without a key', () => {
  let t: TestApp;
  let cookie: string;
  let emptyDir: string;

  beforeAll(async () => {
    emptyDir = await mkdtemp(join(tmpdir(), 'pk3d-nodata-'));
    t = await createTestApp({ valkeyDb: 9, env: { MAP_DATA_DIR: emptyDir } });
    cookie = await signIn(t.app, ADMIN);
  });
  afterAll(async () => {
    await t.close();
    await rm(emptyDir, { recursive: true, force: true });
  });

  it('GET /api/map/config needs a session', async () => {
    const response = await get(t.app, '/api/map/config');
    expect(response.statusCode).toBe(401);
    expect(apiErrorSchema.parse(response.json()).code).toBe('unauthenticated');
  });

  it('with nothing built and no key, every basemap is listed as off with the honest reason', async () => {
    const response = await get(t.app, '/api/map/config', cookie);
    expect(response.statusCode).toBe(200);
    expect(response.headers['cache-control']).toBe('private, no-cache');
    const config = mapConfigResponseSchema.parse(response.json());
    expect(config.terrain.available).toBe(false);
    expect(config.terrain.buildCommand).toBe('bash pipeline/terrain/run_all.sh');
    expect(
      Object.fromEntries(config.basemaps.map((basemap) => [basemap.id, basemap.reason])),
    ).toEqual({
      terrain: 'not_built',
      satellite: 'missing_key',
      streets: 'not_built',
      dark: 'not_built',
    });
  });

  it('the imagery route needs a session, even to learn that it is off', async () => {
    const response = await get(t.app, TILE);
    expect(response.statusCode).toBe(401);
  });

  it('answers 503 feature_disabled with the reason when no key is set', async () => {
    const response = await get(t.app, TILE, cookie);
    expect(response.statusCode).toBe(503);
    expect(apiErrorSchema.parse(response.json())).toMatchObject({
      code: 'feature_disabled',
      feature: 'satellite_imagery',
      reason: 'missing_key',
    });
  });
});

describe.skipIf(!hasServices)('provider chosen but key missing', () => {
  let t: TestApp;
  beforeAll(async () => {
    t = await createTestApp({ valkeyDb: 10, env: { SATELLITE_PROVIDER: 'esri' } });
  });
  afterAll(async () => {
    await t.close();
  });

  it('answers 503 { code: feature_disabled, reason: missing_key }', async () => {
    const response = await get(t.app, TILE, await signIn(t.app, ADMIN));
    expect(response.statusCode).toBe(503);
    expect(response.json()).toMatchObject({ code: 'feature_disabled', reason: 'missing_key' });
  });
});

describe.skipIf(!hasServices)(
  'satellite imagery with a key (mocked provider) and built data',
  () => {
    const USER_LIMIT = 6;
    let t: TestApp;
    let cookie: string;
    let provider: Server;
    let dataDir: string;
    const providerRequests: string[] = [];

    beforeAll(async () => {
      provider = createServer((request, response) => {
        providerRequests.push(request.url ?? '');
        if (request.url?.includes('/tile/9/') === true) {
          response.writeHead(403, { 'content-type': 'application/json' });
          response.end(JSON.stringify({ error: `Invalid token ${KEY}` }));
          return;
        }
        if (request.headers['if-none-match'] === '"v1"') {
          response.writeHead(304, { etag: '"v1"' });
          response.end();
          return;
        }
        response.writeHead(200, {
          'content-type': 'image/jpeg',
          'cache-control': 'public, max-age=3600',
          etag: '"v1"',
        });
        response.end(JPEG);
      });
      await new Promise<void>((done) => provider.listen(0, '127.0.0.1', done));
      const endpoint = `http://127.0.0.1:${(provider.address() as AddressInfo).port}`;

      dataDir = await mkdtemp(join(tmpdir(), 'pk3d-data-'));
      await mkdir(join(dataDir, 'terrain/tiles/mesh'), { recursive: true });
      await writeFile(
        join(dataDir, 'terrain/tiles/mesh/layer.json'),
        JSON.stringify({
          format: 'quantized-mesh-1.0',
          tiles: ['{z}/{x}/{y}.terrain'],
          maxzoom: 9,
          attribution: 'test terrain',
        }),
      );

      t = await createTestApp({
        valkeyDb: 11,
        env: {
          SATELLITE_PROVIDER: 'esri',
          SATELLITE_API_KEY: KEY,
          MAP_DATA_DIR: dataDir,
          IMAGERY_RATE_LIMIT_PER_MINUTE: String(USER_LIMIT),
        },
        satelliteEndpoint: endpoint,
      });
      cookie = await signIn(t.app, ADMIN);
    });

    afterAll(async () => {
      await t.close();
      provider.closeAllConnections();
      await new Promise((done) => provider.close(done));
      await rm(dataDir, { recursive: true, force: true });
    });

    it('the config lists satellite as available through our own path, and never contains the key', async () => {
      const response = await get(t.app, '/api/map/config', cookie);
      const config = mapConfigResponseSchema.parse(response.json());
      const satellite = config.basemaps.find((basemap) => basemap.id === 'satellite');
      expect(satellite).toMatchObject({
        available: true,
        urlTemplate: '/api/imagery/satellite/{z}/{x}/{y}',
      });
      expect(config.terrain).toMatchObject({
        available: true,
        maxZoom: 9,
        attribution: 'test terrain',
      });
      expect(response.body).not.toContain(KEY);
    });

    it.each([
      ['a level that is not a number', '/api/imagery/satellite/abc/1/1'],
      ['a negative column', '/api/imagery/satellite/3/-1/1'],
      ['a column outside the level', '/api/imagery/satellite/3/8/1'],
      ['a row outside the level', '/api/imagery/satellite/3/1/8'],
      ['a level beyond any provider', '/api/imagery/satellite/23/1/1'],
      ['exponent notation', '/api/imagery/satellite/1e1/1/1'],
      ['a path inside a number', '/api/imagery/satellite/3/1/1%2F..%2F..'],
    ])('rejects %s with 422 and does not call the provider', async (_label, url) => {
      providerRequests.length = 0;
      const response = await get(t.app, url, cookie);
      expect(response.statusCode).toBe(422);
      expect(apiErrorSchema.parse(response.json()).code).toBe('validation_failed');
      expect(providerRequests).toEqual([]);
    });

    it('streams the tile with the key added on the server and a private cache header', async () => {
      providerRequests.length = 0;
      const response = await get(t.app, TILE, cookie);
      expect(response.statusCode).toBe(200);
      expect(response.rawPayload.equals(JPEG)).toBe(true);
      expect(response.headers['content-type']).toBe('image/jpeg');
      expect(response.headers['cache-control']).toBe('private, max-age=3600');
      expect(response.headers.etag).toBe('"v1"');
      expect(response.headers['cross-origin-resource-policy']).toBe('same-origin');
      expect(providerRequests).toEqual([
        `/arcgis/rest/services/World_Imagery/MapServer/tile/5/13/22?token=${KEY}`,
      ]);
      expect(JSON.stringify(response.headers)).not.toContain(KEY);
    });

    it('answers 304 when the browser copy is current', async () => {
      const response = await t.app.inject({
        method: 'GET',
        url: TILE,
        headers: { cookie, 'if-none-match': '"v1"' },
      });
      expect(response.statusCode).toBe(304);
      expect(response.body).toBe('');
    });

    it('answers 502 when the provider rejects the key, without repeating the provider message', async () => {
      const response = await get(t.app, '/api/imagery/satellite/9/1/1', cookie);
      expect(response.statusCode).toBe(502);
      expect(apiErrorSchema.parse(response.json()).code).toBe('upstream_error');
      expect(response.body).not.toContain(KEY);
    });

    it('limits tiles per user: the next request after the allowance is 429, and another user is not affected', async () => {
      // Four requests were made above by this user (200, 304, 502 and the first 200 of this block).
      let last = await get(t.app, TILE, cookie);
      for (let attempt = 0; attempt < USER_LIMIT && last.statusCode !== 429; attempt += 1) {
        last = await get(t.app, TILE, cookie);
      }
      expect(last.statusCode).toBe(429);
      expect(apiErrorSchema.parse(last.json()).code).toBe('rate_limited');
      expect(Number(last.headers['retry-after'])).toBeGreaterThan(0);

      const created = await t.app.inject({
        method: 'POST',
        url: '/api/admin/users',
        headers: { cookie, origin: 'http://localhost:5173' },
        payload: {
          name: 'Second Person',
          email: 'second@example.org',
          password: 'second password 123',
          role: 'viewer',
        },
      });
      expect(created.statusCode).toBe(201);
      const other = await signIn(t.app, {
        email: 'second@example.org',
        password: 'second password 123',
      });
      expect((await get(t.app, TILE, other)).statusCode).toBe(200);
    });
  },
);

describe.skipIf(!hasServices)('satellite imagery: the tile budget', () => {
  let t: TestApp;
  let cookie: string;
  let provider: Server;
  let providerRequests = 0;

  beforeAll(async () => {
    provider = createServer((_request, response) => {
      providerRequests += 1;
      response.writeHead(200, { 'content-type': 'image/jpeg' });
      response.end(JPEG);
    });
    await new Promise<void>((done) => provider.listen(0, '127.0.0.1', done));
    t = await createTestApp({
      valkeyDb: 12,
      env: {
        SATELLITE_PROVIDER: 'esri',
        SATELLITE_API_KEY: KEY,
        // Far above what this test asks for: only the budget may stop it.
        IMAGERY_RATE_LIMIT_PER_MINUTE: '1000',
        IMAGERY_TILES_PER_USER_PER_DAY: '3',
        IMAGERY_TILES_PER_DAY: '5',
        IMAGERY_TILES_PER_MONTH: '100',
      },
      satelliteEndpoint: `http://127.0.0.1:${(provider.address() as AddressInfo).port}`,
    });
    cookie = await signIn(t.app, ADMIN);
  });
  afterAll(async () => {
    await t.close();
    provider.closeAllConnections();
    await new Promise((done) => provider.close(done));
  });

  const tile = (n: number): string => `/api/imagery/satellite/6/${n}/1`;

  async function addUser(email: string): Promise<string> {
    const created = await t.app.inject({
      method: 'POST',
      url: '/api/admin/users',
      headers: { cookie, origin: 'http://localhost:5173' },
      payload: { name: email, email, password: 'a long password 123', role: 'viewer' },
    });
    expect(created.statusCode).toBe(201);
    return signIn(t.app, { email, password: 'a long password 123' });
  }

  it("one user's daily share: the tile after it is 429 and the provider is not asked", async () => {
    for (let n = 0; n < 3; n += 1) expect((await get(t.app, tile(n), cookie)).statusCode).toBe(200);
    expect(providerRequests).toBe(3);

    const refused = await get(t.app, tile(3), cookie);
    expect(refused.statusCode).toBe(429);
    const body = apiErrorSchema.parse(refused.json());
    expect(body.code).toBe('rate_limited');
    expect(body.message).toContain('your share of satellite imagery for today');
    const retryAfter = Number(refused.headers['retry-after']);
    expect(retryAfter).toBeGreaterThan(0);
    expect(retryAfter).toBeLessThanOrEqual(86_400);
    expect(providerRequests).toBe(3);
  });

  it("the server's daily budget stops everyone, whoever they are", async () => {
    const second = await addUser('budget-second@example.org');
    expect((await get(t.app, tile(10), second)).statusCode).toBe(200);
    expect((await get(t.app, tile(11), second)).statusCode).toBe(200);
    // 3 + 2 = the daily budget of 5; this user still has one of their own 3 left.
    const refused = await get(t.app, tile(12), second);
    expect(refused.statusCode).toBe(429);
    expect(apiErrorSchema.parse(refused.json()).message).toContain('budget for today is spent');

    const third = await addUser('budget-third@example.org');
    expect((await get(t.app, tile(20), third)).statusCode).toBe(429);
    expect(providerRequests).toBe(5);
  });

  it('a refused request is not counted, and the counters are on the provider status', async () => {
    const response = await get(t.app, '/api/providers/status', cookie);
    expect(response.statusCode).toBe(200);
    const satellite = response
      .json<{ providers: { id: string; usage?: unknown; note?: string }[] }>()
      .providers.find((entry) => entry.id === 'satellite_imagery');
    expect(satellite?.usage).toEqual({
      day: { used: 5, limit: 5 },
      month: { used: 5, limit: 100 },
      perUserPerDay: 3,
    });
    // What is known about the provider is said on the same page.
    expect(satellite?.note).toContain('Not run against the live service');
  });

  it('a viewer sees which providers are on, but not the counters or the operator notes', async () => {
    const viewer = await addUser('status-viewer@example.org');
    const response = await get(t.app, '/api/providers/status', viewer);
    expect(response.statusCode).toBe(200);
    const satellite = response
      .json<{ providers: { id: string; enabled: boolean; usage?: unknown; note?: string }[] }>()
      .providers.find((entry) => entry.id === 'satellite_imagery');
    expect(satellite).toMatchObject({ enabled: true });
    expect(satellite).not.toHaveProperty('usage');
    expect(satellite).not.toHaveProperty('note');
  });

  it('the counters live in Valkey, not in the process, and expire by themselves', async () => {
    // The admin and the second user (the third was never counted), the day, the month.
    const keys = await t.valkey.keys('pk3d:imagery-budget:esri:*');
    expect(keys).toHaveLength(4);
    for (const key of keys) expect(await t.valkey.ttl(key)).toBeGreaterThan(0);
  });
});

describe.skipIf(!hasServices)('satellite imagery: budget 0 is the kill switch', () => {
  let t: TestApp;
  beforeAll(async () => {
    t = await createTestApp({
      valkeyDb: 13,
      env: {
        SATELLITE_PROVIDER: 'esri',
        SATELLITE_API_KEY: KEY,
        IMAGERY_TILES_PER_MONTH: '0',
      },
      // Nothing listens here: a request that got through would be a 502.
      satelliteEndpoint: 'http://127.0.0.1:9',
    });
  });
  afterAll(async () => {
    await t.close();
  });

  it('fetches nothing', async () => {
    const response = await get(t.app, TILE, await signIn(t.app, ADMIN));
    expect(response.statusCode).toBe(429);
    expect(apiErrorSchema.parse(response.json()).message).toContain('budget');
  });
});

describe.skipIf(!hasServices)(
  'a provider whose terms this build does not meet stays off, key or no key',
  () => {
    let t: TestApp;
    let cookie: string;
    let emptyDir: string;
    beforeAll(async () => {
      emptyDir = await mkdtemp(join(tmpdir(), 'pk3d-nodata-'));
      t = await createTestApp({
        valkeyDb: 14,
        // What an operator does who added a Google key for a later phase.
        env: { SATELLITE_PROVIDER: 'google', GOOGLE_MAPS_API_KEY: KEY, MAP_DATA_DIR: emptyDir },
        satelliteEndpoint: 'http://127.0.0.1:9',
      });
      cookie = await signIn(t.app, ADMIN);
    });
    afterAll(async () => {
      await t.close();
      await rm(emptyDir, { recursive: true, force: true });
    });

    it('the map config lists Satellite as off, for the provider terms and not for a missing key', async () => {
      const config = mapConfigResponseSchema.parse(
        (await get(t.app, '/api/map/config', cookie)).json(),
      );
      expect(config.basemaps.find((basemap) => basemap.id === 'satellite')).toMatchObject({
        available: false,
        reason: 'provider_terms',
      });
    });

    it('the tile route answers 503 feature_disabled, reason terms_not_met', async () => {
      const response = await get(t.app, TILE, cookie);
      expect(response.statusCode).toBe(503);
      expect(apiErrorSchema.parse(response.json())).toMatchObject({
        code: 'feature_disabled',
        feature: 'satellite_imagery',
        reason: 'terms_not_met',
      });
    });

    it('the provider status says what is not met and how the operator overrides it', async () => {
      const status = (await get(t.app, '/api/providers/status', cookie)).json<{
        providers: { id: string; enabled: boolean; reason: string | null; note?: string }[];
      }>();
      const satellite = status.providers.find((entry) => entry.id === 'satellite_imagery');
      expect(satellite).toMatchObject({ enabled: false, reason: 'terms_not_met' });
      expect(satellite?.note).toContain('logo');
      expect(satellite?.note).toContain('SATELLITE_ALLOW_UNVERIFIED=true');
      expect(JSON.stringify(status)).not.toContain(KEY);
      // The Google key itself is present, so the Google Maps feature is on.
      expect(status.providers.find((entry) => entry.id === 'google_maps')?.enabled).toBe(true);
    });
  },
);
