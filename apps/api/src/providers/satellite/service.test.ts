import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { Readable } from 'node:stream';
import { text } from 'node:stream/consumers';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { AppError } from '../../errors';
import { GOOGLE_SESSION_BACKOFF_MS, googleAdapter } from './adapters';
import { createSatelliteService, type SatelliteService } from './service';

/**
 * A local HTTP server plays the provider. Nothing here talks to a real
 * imagery service: no key for one exists in this project.
 */
type Handler = (request: IncomingMessage, response: ServerResponse) => void;

const KEY = 'test-key-SECRET-123';
const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4, 0xff, 0xd9]);

let server: Server;
let endpoint: string;
let handler: Handler;
const seen: { method: string; url: string; headers: IncomingMessage['headers'] }[] = [];

beforeAll(async () => {
  server = createServer((request, response) => {
    seen.push({ method: request.method ?? '', url: request.url ?? '', headers: request.headers });
    handler(request, response);
  });
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  endpoint = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterAll(async () => {
  server.closeAllConnections();
  await new Promise((done) => server.close(done));
});

beforeEach(() => {
  seen.length = 0;
  handler = (_request, response) => {
    response.writeHead(200, {
      'content-type': 'image/jpeg',
      'cache-control': 'public, max-age=600',
    });
    response.end(JPEG);
  };
});

function bodyOf(tile: { body: Readable | null }): Readable {
  if (tile.body === null) throw new Error('expected a body');
  return tile.body;
}

async function failure(run: () => Promise<unknown>): Promise<AppError> {
  try {
    await run();
  } catch (error) {
    if (error instanceof AppError) return error;
    throw error;
  }
  throw new Error('expected the call to fail');
}

function service(
  provider: 'esri' | 'mapbox' | 'maptiler' | 'google',
  extra: Parameters<typeof createSatelliteService>[1] = {},
): SatelliteService {
  return createSatelliteService(
    // google and mapbox need the operator's explicit acceptance (see the terms tests).
    { SATELLITE_PROVIDER: provider, SATELLITE_API_KEY: KEY, SATELLITE_ALLOW_UNVERIFIED: true },
    { endpoint, ...extra },
  );
}

describe('satellite service without a key', () => {
  it('is off with reason missing_key when nothing is set', async () => {
    const off = createSatelliteService({});
    expect(off.enabled).toBe(false);
    expect(off.reason).toBe('missing_key');
    expect(off.describe()).toBeNull();
    const error = await failure(() => off.fetchTile({ z: 1, x: 0, y: 0 }));
    expect(error.statusCode).toBe(503);
    expect(error.toBody('r')).toMatchObject({
      code: 'feature_disabled',
      feature: 'satellite_imagery',
      reason: 'missing_key',
    });
  });

  it('is off with reason not_configured when there is a key but no provider is chosen', () => {
    const off = createSatelliteService({ SATELLITE_API_KEY: 'k' });
    expect(off.enabled).toBe(false);
    expect(off.reason).toBe('not_configured');
  });

  it('is off with reason missing_key when a provider is chosen but has no key', async () => {
    const off = createSatelliteService({ SATELLITE_PROVIDER: 'esri' });
    expect(off.reason).toBe('missing_key');
    const error = await failure(() => off.fetchTile({ z: 1, x: 0, y: 0 }));
    expect(error.toBody('r')).toMatchObject({ code: 'feature_disabled', reason: 'missing_key' });
    expect(seen).toHaveLength(0);
  });

  it('lets Google imagery use the Google Maps key', () => {
    const on = createSatelliteService(
      { SATELLITE_PROVIDER: 'google', GOOGLE_MAPS_API_KEY: KEY, SATELLITE_ALLOW_UNVERIFIED: true },
      { endpoint },
    );
    expect(on.enabled).toBe(true);
    expect(on.describe()?.provider).toBe('google');
  });
});

describe('request shape per provider', () => {
  it('esri: level / row / column, key as token', async () => {
    const tile = await service('esri').fetchTile({ z: 7, x: 88, y: 53 });
    await text(bodyOf(tile));
    expect(seen[0]?.url).toBe(
      `/arcgis/rest/services/World_Imagery/MapServer/tile/7/53/88?token=${KEY}`,
    );
  });

  it('mapbox: raster tiles API, key as access_token', async () => {
    const tile = await service('mapbox').fetchTile({ z: 7, x: 88, y: 53 });
    await text(bodyOf(tile));
    expect(seen[0]?.url).toBe(`/v4/mapbox.satellite/7/88/53.jpg90?access_token=${KEY}`);
  });

  it('maptiler: satellite-v2, key as key', async () => {
    const tile = await service('maptiler').fetchTile({ z: 7, x: 88, y: 53 });
    await text(bodyOf(tile));
    expect(seen[0]?.url).toBe(`/tiles/satellite-v2/7/88/53.jpg?key=${KEY}`);
  });

  it('google: one createSession for many tiles, then tiles with the session token', async () => {
    let sessions = 0;
    handler = (request, response) => {
      if (request.url?.startsWith('/v1/createSession') === true) {
        sessions += 1;
        response.writeHead(200, { 'content-type': 'application/json' });
        response.end(
          JSON.stringify({
            session: `tok${sessions}`,
            expiry: String(Math.floor(Date.now() / 1000) + 3600),
          }),
        );
        return;
      }
      response.writeHead(200, { 'content-type': 'image/jpeg' });
      response.end(JPEG);
    };
    const google = service('google');
    const tiles = await Promise.all([0, 1, 2, 3].map((x) => google.fetchTile({ z: 2, x, y: 1 })));
    await Promise.all(tiles.map((tile) => text(bodyOf(tile))));
    expect(sessions).toBe(1);
    const create = seen.find((entry) => entry.url.startsWith('/v1/createSession'));
    expect(create?.method).toBe('POST');
    expect(create?.url).toBe(`/v1/createSession?key=${KEY}`);
    const tileUrls = seen.filter((entry) => entry.url.startsWith('/v1/2dtiles')).map((e) => e.url);
    expect(tileUrls.sort()).toEqual(
      [0, 1, 2, 3].map((x) => `/v1/2dtiles/2/${x}/1?session=tok1&key=${KEY}`),
    );
  });

  it('google: a rejected session is replaced and the tile retried once', async () => {
    let sessions = 0;
    handler = (request, response) => {
      if (request.url?.startsWith('/v1/createSession') === true) {
        sessions += 1;
        response.writeHead(200, { 'content-type': 'application/json' });
        response.end(JSON.stringify({ session: `tok${sessions}`, expiry: 'not-a-number' }));
        return;
      }
      if (request.url?.includes('session=tok1') === true) {
        response.writeHead(400, { 'content-type': 'application/json' });
        response.end('{"error":"invalid session"}');
        return;
      }
      response.writeHead(200, { 'content-type': 'image/png' });
      response.end(JPEG);
    };
    const tile = await service('google').fetchTile({ z: 3, x: 1, y: 1 });
    await text(bodyOf(tile));
    expect(tile.status).toBe(200);
    expect(sessions).toBe(2);
  });

  it('google: the session is renewed before it expires', async () => {
    let clock = 1_000_000_000_000;
    let sessions = 0;
    const adapter = googleAdapter({
      key: KEY,
      endpoint: 'http://provider.invalid',
      now: () => clock,
      fetch: () => {
        sessions += 1;
        return Promise.resolve(
          Response.json({ session: `tok${sessions}`, expiry: String(clock / 1000 + 3600) }),
        );
      },
    });
    const signal = new AbortController().signal;
    const first = await adapter.buildRequest({ z: 1, x: 0, y: 0 }, signal);
    clock += 50 * 60_000;
    const stillValid = await adapter.buildRequest({ z: 1, x: 0, y: 0 }, signal);
    clock += 6 * 60_000; // inside the five-minute margin
    const renewed = await adapter.buildRequest({ z: 1, x: 0, y: 0 }, signal);
    expect(first.url).toContain('session=tok1');
    expect(stillValid.url).toContain('session=tok1');
    expect(renewed.url).toContain('session=tok2');
  });
});

describe('google: the shared session does not depend on one visitor', () => {
  const sessionHandler =
    (count: { sessions: number }, delayMs = 0): Handler =>
    (request, response) => {
      if (request.url?.startsWith('/v1/createSession') === true) {
        count.sessions += 1;
        setTimeout(() => {
          response.writeHead(200, { 'content-type': 'application/json' });
          response.end(JSON.stringify({ session: 'tok', expiry: '0' }));
        }, delayMs);
        return;
      }
      response.writeHead(200, { 'content-type': 'image/jpeg' });
      response.end(JPEG);
    };

  it('the visitor whose request started the session goes away: everyone else still gets their tile', async () => {
    const count = { sessions: 0 };
    handler = sessionHandler(count, 150);
    const google = service('google');
    const first = new AbortController();
    const started = google.fetchTile({ z: 2, x: 0, y: 1 }, { signal: first.signal });
    const others = [1, 2, 3].map((x) => google.fetchTile({ z: 2, x, y: 1 }));
    setTimeout(() => {
      first.abort(); // pans away while the session is being created
    }, 40);

    expect((await failure(() => started)).statusCode).toBe(502);
    const tiles = await Promise.all(others);
    await Promise.all(tiles.map((tile) => text(bodyOf(tile))));
    expect(tiles.map((tile) => tile.status)).toEqual([200, 200, 200]);
    expect(count.sessions).toBe(1);
  });

  it('a rejected key is asked about once, not once per tile, until the back-off has passed', async () => {
    let clock = 1_000_000_000_000;
    let calls = 0;
    const adapter = googleAdapter({
      key: KEY,
      endpoint: 'http://provider.invalid',
      now: () => clock,
      fetch: () => {
        calls += 1;
        return Promise.resolve(new Response('{"error":"API key not valid"}', { status: 403 }));
      },
    });
    const signal = new AbortController().signal;
    const attempt = (): Promise<unknown> => adapter.buildRequest({ z: 1, x: 0, y: 0 }, signal);

    await expect(attempt()).rejects.toThrow('createSession answered 403');
    for (let n = 0; n < 20; n += 1) await expect(attempt()).rejects.toThrow('failed recently');
    expect(calls).toBe(1);

    clock += GOOGLE_SESSION_BACKOFF_MS + 1;
    await expect(attempt()).rejects.toThrow('createSession answered 403');
    expect(calls).toBe(2);
  });

  it('createSession does not follow a redirect and has its own time limit', async () => {
    const inits: RequestInit[] = [];
    const adapter = googleAdapter({
      key: KEY,
      endpoint: 'http://provider.invalid',
      fetch: (_input, init) => {
        inits.push(init ?? {});
        return Promise.resolve(Response.json({ session: 'tok', expiry: '0' }));
      },
    });
    const caller = new AbortController();
    await adapter.buildRequest({ z: 1, x: 0, y: 0 }, caller.signal);
    expect(inits).toHaveLength(1);
    expect(inits[0]?.redirect).toBe('error');
    // A signal of its own: not the caller's, so the caller cannot abort it.
    expect(inits[0]?.signal).toBeInstanceOf(AbortSignal);
    expect(inits[0]?.signal).not.toBe(caller.signal);
    caller.abort();
    expect(inits[0]?.signal?.aborted).toBe(false);
  });
});

describe('providers whose terms this build does not meet', () => {
  it.each(['google', 'mapbox'] as const)(
    '%s stays off with a key until the operator sets SATELLITE_ALLOW_UNVERIFIED',
    async (provider) => {
      const off = createSatelliteService(
        { SATELLITE_PROVIDER: provider, SATELLITE_API_KEY: KEY, GOOGLE_MAPS_API_KEY: KEY },
        { endpoint },
      );
      expect(off.enabled).toBe(false);
      expect(off.reason).toBe('terms_not_met');
      expect(off.describe()).toBeNull();
      expect(off.provider).toBe(provider);
      expect(off.note).toContain('SATELLITE_ALLOW_UNVERIFIED=true');
      expect(off.note).not.toContain(KEY);
      const error = await failure(() => off.fetchTile({ z: 1, x: 0, y: 0 }));
      expect(error.toBody('r')).toMatchObject({
        code: 'feature_disabled',
        reason: 'terms_not_met',
      });
      expect(seen).toHaveLength(0); // the provider was never asked

      const on = createSatelliteService(
        { SATELLITE_PROVIDER: provider, SATELLITE_API_KEY: KEY, SATELLITE_ALLOW_UNVERIFIED: true },
        { endpoint },
      );
      expect(on.enabled).toBe(true);
      expect(on.note).toContain('Not run against the live service');
    },
  );

  it.each(['esri', 'maptiler'] as const)('%s needs only its key', (provider) => {
    const on = createSatelliteService(
      { SATELLITE_PROVIDER: provider, SATELLITE_API_KEY: KEY },
      { endpoint },
    );
    expect(on.enabled).toBe(true);
    expect(on.freeTilesPerMonth).toBeGreaterThan(0);
  });
});

describe('proxy behaviour', () => {
  it('streams the image with a private cache header, the content type and the ETag', async () => {
    handler = (_request, response) => {
      response.writeHead(200, {
        'content-type': 'image/jpeg',
        'cache-control': 'public, max-age=604800',
        etag: '"abc"',
        'set-cookie': 'tracking=1',
        'x-provider-internal': 'secret',
      });
      response.end(JPEG);
    };
    const tile = await service('esri').fetchTile({ z: 3, x: 5, y: 2 });
    expect(tile.status).toBe(200);
    // Capped at one day for Esri; only these three headers are passed on.
    expect(tile.headers).toEqual({
      'cache-control': 'private, max-age=86400',
      'content-type': 'image/jpeg',
      etag: '"abc"',
    });
    const chunks: Buffer[] = [];
    for await (const chunk of bodyOf(tile)) chunks.push(chunk as Buffer);
    expect(Buffer.concat(chunks).equals(JPEG)).toBe(true);
  });

  it('revalidates: If-None-Match is forwarded and 304 comes back without a body', async () => {
    handler = (request, response) => {
      if (request.headers['if-none-match'] === '"abc"') {
        response.writeHead(304, { etag: '"abc"', 'cache-control': 'max-age=60' });
        response.end();
        return;
      }
      response.writeHead(200, { 'content-type': 'image/jpeg' });
      response.end(JPEG);
    };
    const tile = await service('maptiler').fetchTile(
      { z: 3, x: 5, y: 2 },
      { ifNoneMatch: '"abc"' },
    );
    expect(tile).toEqual({
      status: 304,
      headers: { 'cache-control': 'private, max-age=60', etag: '"abc"' },
      body: null,
    });
  });

  it('answers 404 when the provider has no tile, and refuses levels beyond the provider without asking', async () => {
    handler = (_request, response) => {
      response.writeHead(404);
      response.end();
    };
    const esri = service('esri');
    expect((await failure(() => esri.fetchTile({ z: 3, x: 5, y: 2 }))).code).toBe('not_found');
    seen.length = 0;
    expect((await failure(() => esri.fetchTile({ z: 21, x: 5, y: 2 }))).code).toBe('not_found');
    expect(seen).toHaveLength(0);
  });

  it.each([
    [401, 'rejected the server key'],
    [403, 'rejected the server key'],
    [429, 'limiting requests'],
    [500, 'answered with an error'],
  ])('turns a provider %i into 502 without leaking the key', async (status, phrase) => {
    const failures: unknown[] = [];
    handler = (_request, response) => {
      response.writeHead(status, { 'content-type': 'application/json' });
      response.end(JSON.stringify({ error: `bad token ${KEY}` }));
    };
    const error = await failure(() =>
      service('mapbox', { onUpstreamFailure: (detail) => failures.push(detail) }).fetchTile({
        z: 3,
        x: 5,
        y: 2,
      }),
    );
    expect(error.statusCode).toBe(502);
    expect(error.code).toBe('upstream_error');
    expect(error.message).toContain(phrase);
    expect(JSON.stringify(error.toBody('r'))).not.toContain(KEY);
    expect(failures).toEqual([{ provider: 'mapbox', status }]);
    expect(JSON.stringify(failures)).not.toContain(KEY);
  });

  it('refuses a 200 that is not an image (an HTML error page, say)', async () => {
    handler = (_request, response) => {
      response.writeHead(200, { 'content-type': 'text/html' });
      response.end('<html>quota exceeded</html>');
    };
    const error = await failure(() => service('esri').fetchTile({ z: 3, x: 5, y: 2 }));
    expect(error.code).toBe('upstream_error');
    expect(error.message).toContain('not an image');
  });

  it('gives up after the time limit', async () => {
    handler = () => {
      // Never answers.
    };
    const started = Date.now();
    const error = await failure(() =>
      service('esri', { timeoutMs: 150 }).fetchTile({ z: 3, x: 5, y: 2 }),
    );
    expect(error.code).toBe('upstream_error');
    expect(error.message).toContain('did not answer in time');
    expect(Date.now() - started).toBeLessThan(3_000);
  });

  it('reports an unreachable provider as 502, and the message does not quote the URL', async () => {
    const error = await failure(() =>
      service('esri', { endpoint: 'http://127.0.0.1:1' }).fetchTile({ z: 3, x: 5, y: 2 }),
    );
    expect(error.code).toBe('upstream_error');
    expect(error.message).toBe('The imagery provider could not be reached.');
    expect(error.cause).toBeUndefined();
  });

  it('does not follow a redirect (it could carry the key to another host)', async () => {
    handler = (_request, response) => {
      response.writeHead(302, { location: 'http://127.0.0.1:1/elsewhere' });
      response.end();
    };
    const error = await failure(() => service('maptiler').fetchTile({ z: 3, x: 5, y: 2 }));
    expect(error.code).toBe('upstream_error');
    expect(seen).toHaveLength(1);
  });

  it('refuses a tile that declares, or turns out to have, more bytes than the limit', async () => {
    handler = (_request, response) => {
      response.writeHead(200, { 'content-type': 'image/jpeg', 'content-length': '5000' });
      response.end(Buffer.alloc(5000));
    };
    const declared = await failure(() =>
      service('esri', { maxTileBytes: 1000 }).fetchTile({ z: 3, x: 5, y: 2 }),
    );
    expect(declared.message).toContain('oversized');

    handler = (_request, response) => {
      response.writeHead(200, { 'content-type': 'image/jpeg' }); // chunked: no length
      response.write(Buffer.alloc(800));
      response.end(Buffer.alloc(800));
    };
    const tile = await service('esri', { maxTileBytes: 1000 }).fetchTile({ z: 3, x: 5, y: 2 });
    await expect(text(bodyOf(tile))).rejects.toThrow('size limit');
  });

  it('stops the provider request when the caller goes away', async () => {
    handler = () => {
      // Never answers.
    };
    const abort = new AbortController();
    const pending = failure(() =>
      service('esri').fetchTile({ z: 3, x: 5, y: 2 }, { signal: abort.signal }),
    );
    setTimeout(() => {
      abort.abort();
    }, 50);
    expect((await pending).code).toBe('upstream_error');
  });
});
