import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mapConfigResponseSchema, type BasemapConfig } from '@pk3d/shared/contracts/map';
import { createSatelliteService } from '../../providers/satellite/service';
import type { FetchLike } from '../../providers/satellite/types';
import { BUILD_COMMANDS, createMapConfigService, type MapConfigServiceOptions } from './service';

const LAYER = {
  tilejson: '2.1.0',
  format: 'quantized-mesh-1.0',
  attribution: 'terrain credit',
  description: 'Detailed inside the box, coarse outside.',
  tiles: ['{z}/{x}/{y}.terrain?v={version}'],
  maxzoom: 13,
};
const RELIEF = {
  format: 'webp',
  tileSize: 256,
  minzoom: 0,
  maxzoom: 11,
  worldMaxzoom: 6,
  regionBounds: [60, 23, 79, 39],
  attribution: 'relief credit',
};
const MANIFEST = {
  version: '0123456789ab',
  styles: ['streets', 'dark'],
  tileSize: 256,
  minzoom: 0,
  maxzoom: 18,
  world: { maxzoom: 8 },
  detail: { bbox: [59.5, 22.5, 79.5, 38.5] },
  attribution: {
    text: '© OMT © OSM',
    lowZoomNote: 'Low zooms: Natural Earth',
    links: [
      { text: '© OSM', url: 'https://www.openstreetmap.org/copyright' },
      { text: 'Natural Earth', url: 'https://www.naturalearthdata.com/' },
      // Not in the text, not https, not a link at all: all three are dropped.
      { text: 'Somebody else', url: 'https://example.org/' },
      { text: '© OMT', url: 'javascript:alert(1)' },
      'nonsense',
    ],
  },
};
const TILES = 'http://tiles.test';

let dataDir: string;

beforeEach(async () => {
  dataDir = await mkdtemp(join(tmpdir(), 'pk3d-map-'));
});
afterEach(async () => {
  await rm(dataDir, { recursive: true, force: true });
});

async function put(relative: string, value: unknown): Promise<void> {
  const path = join(dataDir, relative);
  await mkdir(join(path, '..'), { recursive: true });
  await writeFile(path, typeof value === 'string' ? value : JSON.stringify(value));
}

/** A tile service: the manifest, and a PNG for the styles in `drawable`. */
function tileService(drawable: readonly string[], manifest: unknown = MANIFEST) {
  const calls: string[] = [];
  const fetchTiles: FetchLike = (input) => {
    calls.push(input);
    if (input === `${TILES}/tiles/basemap/manifest.json`) {
      return Promise.resolve(
        manifest === null ? new Response('', { status: 404 }) : Response.json(manifest),
      );
    }
    const style = /\/tiles\/basemap\/[^/]+\/([a-z]+)\/0\/0\/0\.png$/.exec(input)?.[1] ?? '';
    return Promise.resolve(
      drawable.includes(style)
        ? new Response('png', { headers: { 'content-type': 'image/png' } })
        : new Response('', { status: 502 }),
    );
  };
  return { fetchTiles, calls };
}

function service(extra: Partial<MapConfigServiceOptions> = {}) {
  return createMapConfigService({
    dataDir,
    tilesUrl: TILES,
    satellite: createSatelliteService({}),
    fetch: tileService(['streets', 'dark']).fetchTiles,
    ...extra,
  });
}

const byId = (list: BasemapConfig[], id: string) => {
  const found = list.find((basemap) => basemap.id === id);
  if (found === undefined) throw new Error(`no basemap ${id}`);
  return found;
};

describe('map config: nothing built', () => {
  it('lists everything as unavailable, with the command that builds it, and still matches the contract', async () => {
    const problems: string[] = [];
    const config = await service({
      tilesUrl: undefined,
      onProblem: (what) => problems.push(what),
    }).get();
    expect(() => mapConfigResponseSchema.parse(config)).not.toThrow();
    expect(config.terrain).toMatchObject({
      available: false,
      buildCommand: BUILD_COMMANDS.terrain,
    });
    expect(
      config.basemaps.map((basemap) => [basemap.id, basemap.available, basemap.reason]),
    ).toEqual([
      ['terrain', false, 'not_built'],
      ['satellite', false, 'missing_key'],
      ['streets', false, 'not_built'],
      ['dark', false, 'not_built'],
    ]);
    expect(byId(config.basemaps, 'terrain').buildCommand).toBe(BUILD_COMMANDS.terrain);
    expect(byId(config.basemaps, 'streets').buildCommand).toBe(BUILD_COMMANDS.osm);
    expect(byId(config.basemaps, 'satellite').buildCommand).toBeUndefined();
    expect(problems.sort()).toEqual(['basemap', 'relief', 'terrain']);
  });
});

describe('map config: everything built', () => {
  beforeEach(async () => {
    await put('terrain/tiles/mesh/layer.json', LAYER);
    await put('terrain/tiles/mesh/geoid.json', { grid: [] });
    await put('terrain/tiles/relief/tilejson.json', RELIEF);
  });

  it('describes terrain, relief, streets and dark from what is on disk and what the tile service says', async () => {
    const config = await service().get();
    expect(() => mapConfigResponseSchema.parse(config)).not.toThrow();

    expect(config.terrain.available).toBe(true);
    expect(config.terrain.url).toMatch(/^\/terrain\/v-[0-9a-f]{12}$/);
    expect(config.terrain.geoidUrl).toBe(`${config.terrain.url}/geoid.json`);
    expect(config.terrain).toMatchObject({
      attribution: 'terrain credit',
      maxZoom: 13,
      coverageNote: 'Detailed inside the box, coarse outside.',
    });
    expect(config.terrain.buildCommand).toBeUndefined();

    const relief = byId(config.basemaps, 'terrain');
    expect(relief.urlTemplate).toMatch(
      /^\/tiles\/relief\/v-[0-9a-f]{12}\/\{z\}\/\{x\}\/\{y\}\.webp$/,
    );
    expect(relief).toMatchObject({
      available: true,
      maxZoom: 11,
      worldMaxZoom: 6,
      detailBounds: [60, 23, 79, 39],
      attribution: 'relief credit',
    });

    expect(byId(config.basemaps, 'streets')).toEqual({
      id: 'streets',
      available: true,
      urlTemplate: '/tiles/basemap/0123456789ab/streets/{z}/{x}/{y}.webp',
      retinaUrlTemplate: '/tiles/basemap/0123456789ab/streets/{z}/{x}/{y}@2x.webp',
      minZoom: 0,
      maxZoom: 18,
      attribution: '© OMT © OSM. Low zooms: Natural Earth',
      attributionLinks: [
        { text: '© OSM', url: 'https://www.openstreetmap.org/copyright' },
        { text: 'Natural Earth', url: 'https://www.naturalearthdata.com/' },
      ],
      tileSize: 256,
      worldMaxZoom: 8,
      detailBounds: [59.5, 22.5, 79.5, 38.5],
    });
    expect(byId(config.basemaps, 'dark').available).toBe(true);
  });

  it('gives the terrain a new address when layer.json changes, so old cached tiles are not reused', async () => {
    const before = (await service().get()).terrain.url;
    await put('terrain/tiles/mesh/layer.json', { ...LAYER, maxzoom: 12 });
    const after = (await service().get()).terrain.url;
    expect(after).not.toBe(before);
  });

  it('gives the terrain and relief new addresses when the tiles are rebuilt with the same coverage', async () => {
    const before = await service().get();
    // The pipeline writes a new "build" fingerprint after every (re)build.
    await put('terrain/tiles/mesh/layer.json', { ...LAYER, build: 'a1b2c3d4e5f60718' });
    await put('terrain/tiles/relief/tilejson.json', { ...RELIEF, build: 'a1b2c3d4e5f60718' });
    const after = await service().get();
    expect(after.terrain.url).not.toBe(before.terrain.url);
    expect(byId(after.basemaps, 'terrain').urlTemplate).not.toBe(
      byId(before.basemaps, 'terrain').urlTemplate,
    );
  });

  it('gives the terrain a new address when only geoid.json changes, since it is served under it', async () => {
    const before = (await service().get()).terrain.url;
    await put('terrain/tiles/mesh/geoid.json', { grid: [1] });
    const after = (await service().get()).terrain;
    expect(after.url).not.toBe(before);
    expect(after.geoidUrl).toBe(`${after.url}/geoid.json`);
  });

  it('leaves the geoid out when the file is not there', async () => {
    await rm(join(dataDir, 'terrain/tiles/mesh/geoid.json'));
    expect((await service().get()).terrain.geoidUrl).toBeUndefined();
  });

  it.each([
    ['is not JSON', 'not json'],
    ['is another kind of tileset', { ...LAYER, format: 'heightmap-1.0' }],
    ['lacks maxzoom', { format: 'quantized-mesh-1.0', tiles: ['x'] }],
  ])('reports terrain as not built when layer.json %s', async (_label, content) => {
    await put('terrain/tiles/mesh/layer.json', content);
    const config = await service().get();
    expect(config.terrain.available).toBe(false);
    // The relief does not depend on the mesh.
    expect(byId(config.basemaps, 'terrain').available).toBe(true);
  });

  it('a manifest alone is not enough: a style the renderer cannot draw is not built', async () => {
    const { fetchTiles } = tileService(['streets']);
    const config = await service({ fetch: fetchTiles }).get();
    expect(byId(config.basemaps, 'streets').available).toBe(true);
    expect(byId(config.basemaps, 'dark')).toMatchObject({ available: false, reason: 'not_built' });
  });

  it('a renderer that does not hold the manifest version (404) is not built, and the operator is told why', async () => {
    // The renderer answers only for the fingerprint of the files it has loaded:
    // after a style edit without a new manifest, or while it restarts, that is a 404.
    const problems: string[] = [];
    const fetchTiles: FetchLike = (input) =>
      Promise.resolve(
        input.endsWith('/manifest.json')
          ? Response.json(MANIFEST)
          : new Response('Not found', { status: 404 }),
      );
    const config = await service({
      fetch: fetchTiles,
      onProblem: (_what, detail) => problems.push(detail),
    }).get();
    expect(byId(config.basemaps, 'streets')).toMatchObject({
      available: false,
      reason: 'not_built',
    });
    expect(byId(config.basemaps, 'dark')).toMatchObject({ available: false, reason: 'not_built' });
    expect(problems.join('\n')).toContain('does not hold version 0123456789ab');
    expect(problems.join('\n')).toContain('06-manifest.sh');
  });

  it.each([
    ['is missing (404)', null],
    ['is malformed', { version: '../../etc', styles: [] }],
    // Only a fingerprint is a version: the tile service refuses anything else.
    ['has a free-text version', { ...MANIFEST, version: 'region261207-b76acf23' }],
  ])('reports streets and dark as not built when the manifest %s', async (_label, manifest) => {
    const { fetchTiles } = tileService(['streets', 'dark'], manifest);
    const config = await service({ fetch: fetchTiles }).get();
    expect(byId(config.basemaps, 'streets').reason).toBe('not_built');
    expect(byId(config.basemaps, 'dark').reason).toBe('not_built');
    expect(() => mapConfigResponseSchema.parse(config)).not.toThrow();
  });

  it('reports streets and dark as not built when the tile service is unreachable', async () => {
    const config = await service({ fetch: () => Promise.reject(new Error('ECONNREFUSED')) }).get();
    expect(byId(config.basemaps, 'streets').available).toBe(false);
    expect(config.terrain.available).toBe(true);
  });

  it('lists satellite as available, through our own proxy path, when a key is set', async () => {
    const satellite = createSatelliteService({
      SATELLITE_PROVIDER: 'esri',
      SATELLITE_API_KEY: 'k',
    });
    const entry = byId((await service({ satellite }).get()).basemaps, 'satellite');
    expect(entry).toMatchObject({
      available: true,
      urlTemplate: '/api/imagery/satellite/{z}/{x}/{y}',
      maxZoom: 19,
    });
    expect(entry.attribution).toContain('Esri');
    expect(JSON.stringify(entry)).not.toContain('"k"');
  });

  it('links the parts of each satellite credit that the provider asks to be linked', async () => {
    for (const [provider, expected] of [
      ['esri', [['Esri', 'https://www.esri.com/']]],
      [
        'maptiler',
        [
          ['© MapTiler', 'https://www.maptiler.com/copyright/'],
          ['© OpenStreetMap contributors', 'https://www.openstreetmap.org/copyright'],
        ],
      ],
      // (Mapbox stays off in this build for its terms, so it has no entry to check.)
    ] as const) {
      const satellite = createSatelliteService({
        SATELLITE_PROVIDER: provider,
        SATELLITE_API_KEY: 'k',
      });
      const entry = byId((await service({ satellite }).get()).basemaps, 'satellite');
      const links = entry.attributionLinks ?? [];
      expect(links.map((link) => [link.text, link.url])).toEqual(expected);
      for (const link of links) expect(entry.attribution).toContain(link.text);
    }
  });

  it('reuses one answer for the cache time, computes once for simultaneous callers, then looks again', async () => {
    let clock = 0;
    const { fetchTiles, calls } = tileService(['streets', 'dark']);
    const cached = service({ fetch: fetchTiles, ttlMs: 15_000, now: () => clock });
    const [first, second] = await Promise.all([cached.get(), cached.get()]);
    expect(second).toBe(first);
    expect(calls).toHaveLength(3);

    clock = 14_999;
    await rm(join(dataDir, 'terrain/tiles/mesh/layer.json'));
    expect((await cached.get()).terrain.available).toBe(true);
    expect(calls).toHaveLength(3);

    clock = 15_000;
    expect((await cached.get()).terrain.available).toBe(false);
    expect(calls).toHaveLength(6);
  });
});
