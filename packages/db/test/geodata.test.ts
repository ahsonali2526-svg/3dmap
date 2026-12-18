import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import pg from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { loadGeodata, type PlaceRecord } from '../src/geodata';
import { createScratchDatabase, hasTestDatabase, type ScratchDatabase } from './helpers';
import { writeBoundaries, writePlaces } from './geodata-fixtures';

const PLACES: PlaceRecord[] = [
  {
    id: 'n1',
    kind: 'city',
    name: 'لاہور',
    name_en: 'Lahore',
    name_ur: 'لاہور',
    lon: 74.3436,
    lat: 31.5497,
    bbox: null,
    population: 13004135,
    ele: null,
    rank: 1,
  },
  {
    id: 'r2',
    kind: 'river',
    name: 'Indus',
    name_en: null,
    name_ur: null,
    lon: 71.5,
    lat: 30.0,
    bbox: [66.9, 24.0, 81.5, 35.9],
    population: null,
    ele: null,
    rank: 2,
  },
];

describe.skipIf(!hasTestDatabase)('geodata loader (live database)', () => {
  let scratch: ScratchDatabase;
  let dir: string;

  beforeAll(async () => {
    scratch = await createScratchDatabase({ migrate: true });
  });

  afterAll(async () => {
    await scratch.destroy();
  });

  beforeEach(async () => {
    dir = await mkdtemp(path.join(tmpdir(), 'pk3d-geodata-'));
    await scratch.pool.query('delete from geodata_loads');
    return () => rm(dir, { recursive: true, force: true });
  });

  it('reports absent datasets without failing', async () => {
    const results = await loadGeodata({ url: scratch.url, dir });
    expect(results.map((r) => r.status)).toEqual(['absent', 'absent']);
  });

  it('loads places once, and again only when the file changes', async () => {
    await writePlaces(dir, PLACES);
    expect((await loadGeodata({ url: scratch.url, dir }))[0]).toEqual({
      dataset: 'osm-places',
      status: 'loaded',
      records: 2,
    });
    expect((await loadGeodata({ url: scratch.url, dir }))[0]?.status).toBe('unchanged');

    const rows = await scratch.pool.query<{
      id: string;
      search: string;
      west: number | null;
      x: number;
    }>('select id, search, west, st_x(geom) as x from places order by id');
    expect(rows.rows).toEqual([
      { id: 'n1', search: 'لاہور lahore لاہور', west: null, x: 74.3436 },
      { id: 'r2', search: 'indus  ', west: 66.9, x: 71.5 },
    ]);

    await writePlaces(dir, PLACES.slice(0, 1));
    expect((await loadGeodata({ url: scratch.url, dir }))[0]?.status).toBe('loaded');
    const count = await scratch.pool.query<{ n: number }>('select count(*)::int as n from places');
    expect(count.rows[0]?.n).toBe(1);
  });

  it('refuses a file that does not match its manifest, and keeps what was loaded', async () => {
    await writePlaces(dir, PLACES);
    await loadGeodata({ url: scratch.url, dir });
    await writePlaces(dir, PLACES.slice(0, 1), true);
    await expect(loadGeodata({ url: scratch.url, dir })).rejects.toThrow(
      /does not match the manifest/,
    );
    const count = await scratch.pool.query<{ n: number }>('select count(*)::int as n from places');
    expect(count.rows[0]?.n).toBe(2);
  });

  it('rolls back a load that fails half way', async () => {
    await writePlaces(dir, PLACES);
    await loadGeodata({ url: scratch.url, dir });
    const bad = [...PLACES, { ...PLACES[0], id: 'n9', rank: 42 } as unknown as PlaceRecord];
    await writePlaces(dir, bad);
    await expect(loadGeodata({ url: scratch.url, dir })).rejects.toThrow(/:3:/);
    const ids = await scratch.pool.query<{ id: string }>('select id from places order by id');
    expect(ids.rows.map((r) => r.id)).toEqual(['n1', 'r2']);
  });

  it('loads boundaries with a label point and extent, and swaps the set when a file changes', async () => {
    await writeBoundaries(dir);
    expect((await loadGeodata({ url: scratch.url, dir }))[1]).toEqual({
      dataset: 'geoboundaries-gbopen-pak',
      status: 'loaded',
      records: 1,
    });
    const unit = await scratch.pool.query(
      `select level, unit_id, name, west, south, east, north,
              st_within(label_point, geom) as inside, geometrytype(geom) as type
       from admin_units`,
    );
    expect(unit.rows).toEqual([
      {
        level: 1,
        unit_id: 'P1',
        name: 'Test Province',
        west: 70,
        south: 30,
        east: 71,
        north: 31,
        inside: true,
        type: 'MULTIPOLYGON',
      },
    ]);
    expect((await loadGeodata({ url: scratch.url, dir }))[1]?.status).toBe('unchanged');
    await writeBoundaries(dir, 'Renamed');
    expect((await loadGeodata({ url: scratch.url, dir }))[1]?.status).toBe('loaded');
    const names = await scratch.pool.query<{ name: string }>('select name from admin_units');
    expect(names.rows).toEqual([{ name: 'Renamed' }]);
  });

  it('is readable, and only readable, by the application role', async () => {
    await writePlaces(dir, PLACES);
    await loadGeodata({ url: scratch.url, dir });
    const app = new pg.Client({ connectionString: scratch.appUrl });
    await app.connect();
    try {
      const rows = await app.query('select id from places');
      expect(rows.rowCount).toBe(2);
      await expect(app.query('delete from places')).rejects.toMatchObject({ code: '42501' });
    } finally {
      await app.end();
    }
  });
});
