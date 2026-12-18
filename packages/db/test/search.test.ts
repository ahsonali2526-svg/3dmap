import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { loadGeodata, type PlaceRecord } from '../src/geodata';
import {
  boundaryOutlines,
  escapeLike,
  geodataAvailable,
  normaliseQuery,
  outlineLines,
  placeLabels,
  searchGeodata,
} from '../src/search';
import { createScratchDatabase, hasTestDatabase, type ScratchDatabase } from './helpers';
import { writeBoundaries, writePlaces } from './geodata-fixtures';

const place = (
  record: Partial<PlaceRecord> & Pick<PlaceRecord, 'id' | 'kind' | 'name' | 'lon' | 'lat' | 'rank'>,
): PlaceRecord => ({
  name_en: null,
  name_ur: null,
  bbox: null,
  population: null,
  ele: null,
  ...record,
});

const PLACES: PlaceRecord[] = [
  place({
    id: 'n1',
    kind: 'city',
    name: 'لاہور',
    name_en: 'Lahore',
    name_ur: 'لاہور',
    lon: 74.3436,
    lat: 31.5497,
    population: 13_004_135,
    rank: 1,
  }),
  place({ id: 'n2', kind: 'suburb', name: 'Lahore Cantonment', lon: 74.39, lat: 31.52, rank: 4 }),
  place({
    id: 'n3',
    kind: 'city',
    name: 'Islamabad',
    name_ur: 'اسلام آباد',
    lon: 73.0479,
    lat: 33.6844,
    population: 1_014_825,
    rank: 1,
  }),
  place({
    id: 'n4',
    kind: 'peak',
    name: 'K2',
    name_ur: 'کے ٹو',
    lon: 76.5133,
    lat: 35.8825,
    ele: 8611,
    rank: 1,
  }),
  place({
    id: 'r5',
    kind: 'river',
    name: 'Indus',
    name_en: 'Indus River',
    lon: 71.5,
    lat: 30,
    bbox: [66.9, 24, 81.5, 35.9],
    rank: 2,
  }),
  // Two villages of the same name: the one near the camera should come first.
  place({ id: 'n6', kind: 'village', name: 'Chak 5', lon: 72.0, lat: 30.0, rank: 5 }),
  place({ id: 'n7', kind: 'village', name: 'Chak 5', lon: 70.0, lat: 28.0, rank: 5 }),
  place({ id: 'n8', kind: 'village', name: 'New Lahore Town', lon: 73.0, lat: 31.0, rank: 5 }),
  place({ id: 'n9', kind: 'town', name: '100% Colony', lon: 72.5, lat: 31.5, rank: 2 }),
  // A typo for a city must not lose to a town whose name merely contains it.
  place({ id: 'n10', kind: 'city', name: 'Peshawar', lon: 71.58, lat: 34.01, rank: 1 }),
  place({ id: 'n11', kind: 'town', name: 'Gopeshwar', lon: 79.32, lat: 30.4, rank: 2 }),
];

describe('query helpers', () => {
  it('escapes LIKE wildcards so they match literally', () => {
    expect(escapeLike('100%_a\\b')).toBe('100\\%\\_a\\\\b');
  });
  it('normalises case and spacing', () => {
    expect(normaliseQuery('  LAHORE   Cantt ')).toBe('lahore cantt');
  });
});

describe.skipIf(!hasTestDatabase)('search and labels (live database)', () => {
  let scratch: ScratchDatabase;
  let dir: string;

  beforeAll(async () => {
    scratch = await createScratchDatabase({ migrate: true });
    dir = await mkdtemp(path.join(tmpdir(), 'pk3d-search-'));
  });

  afterAll(async () => {
    await scratch.destroy();
    await rm(dir, { recursive: true, force: true });
  });

  it('reports nothing loaded before a load', async () => {
    expect(await geodataAvailable(scratch.pool)).toEqual({ places: false, boundaries: false });
    expect(await searchGeodata(scratch.pool, { q: 'lahore', limit: 10 })).toEqual([]);
  });

  describe('with places and a provisional province loaded', () => {
    beforeAll(async () => {
      await writePlaces(dir, PLACES);
      await writeBoundaries(dir, 'Punjab');
      await loadGeodata({ url: scratch.url, dir });
    });

    const ids = async (q: string, near?: { lon: number; lat: number }) =>
      (await searchGeodata(scratch.pool, { q, limit: 10, near })).map((row) => row.id);

    it('says what is loaded', async () => {
      expect(await geodataAvailable(scratch.pool)).toEqual({ places: true, boundaries: true });
    });

    it('puts an exact name first, then names that start with it, then names that contain it', async () => {
      expect(await ids('lahore')).toEqual(['n1', 'n2', 'n8']);
    });

    it('finds the same city by its Urdu name', async () => {
      expect(await ids('لاہور')).toEqual(['n1']);
      expect((await ids('اسلام'))[0]).toBe('n3');
    });

    it('forgives a typo', async () => {
      expect((await ids('islamabd'))[0]).toBe('n3');
    });

    it('puts a city found by a typo above a smaller place that contains the typed letters', async () => {
      expect((await ids('peshwar')).slice(0, 2)).toEqual(['n10', 'n11']);
    });

    it('matches % literally, not as a wildcard', async () => {
      expect(await ids('100%')).toEqual(['n9']);
      expect(await ids('%')).toEqual(['n9']);
    });

    it('prefers the nearer of two equal names when told where the camera is', async () => {
      expect(await ids('chak 5', { lon: 70.1, lat: 28.1 })).toEqual(['n7', 'n6']);
      expect(await ids('chak 5', { lon: 72.1, lat: 30.1 })).toEqual(['n6', 'n7']);
    });

    it('returns full rows: extent for a river, elevation for a peak, dataset for each', async () => {
      const [indus] = await searchGeodata(scratch.pool, { q: 'indus', limit: 1 });
      expect(indus).toMatchObject({
        source: 'places',
        kind: 'river',
        name_en: 'Indus River',
        west: 66.9,
        north: 35.9,
        dataset: 'osm-places',
        dataset_title: 'OpenStreetMap places',
        dataset_status: 'reference',
      });
      const [k2] = await searchGeodata(scratch.pool, { q: 'k2', limit: 1 });
      expect(k2).toMatchObject({ kind: 'peak', ele: 8611, lon: 76.5133, lat: 35.8825 });
    });

    it('finds an administrative unit and says it is provisional', async () => {
      const [punjab] = await searchGeodata(scratch.pool, { q: 'punjab', limit: 5 });
      expect(punjab).toMatchObject({
        source: 'admin',
        kind: 'province',
        id: '1:P1',
        name: 'Punjab',
        rank: 2,
        dataset: 'geoboundaries-gbopen-pak',
        dataset_status: 'provisional',
        west: 70,
        south: 30,
        east: 71,
        north: 31,
      });
    });

    it('keeps to the limit', async () => {
      expect(await searchGeodata(scratch.pool, { q: 'a', limit: 2 })).toHaveLength(2);
    });

    it('labels: only inside the view, up to the rank asked, most important first', async () => {
      const result = await placeLabels(scratch.pool, [73, 31, 75, 34], 4, 400);
      expect(result.labels.map((label) => label.id)).toEqual(['n1', 'n3', 'n2']);
      expect(result.truncated).toBe(false);
      expect(result.attribution).toBe('© OpenStreetMap contributors');
    });

    it('labels: says when more matched than it returns', async () => {
      const result = await placeLabels(scratch.pool, [60, 20, 80, 40], 9, 3);
      expect(result.labels.map((label) => label.id)).toEqual(['n1', 'n3', 'n4']);
      expect(result.truncated).toBe(true);
    });

    it('boundaries: outlines of a level with the dataset named and marked provisional', async () => {
      const outlines = await boundaryOutlines(scratch.pool, { level: 1 });
      expect(outlines.dataset).toEqual({
        id: 'geoboundaries-gbopen-pak',
        title: 'geoBoundaries gbOpen Pakistan',
        status: 'provisional',
        version: 'test',
      });
      expect(outlines.attribution).toBe('geoBoundaries (Runfola et al. 2020): test');
      expect(outlines.units).toHaveLength(1);
      expect(outlines.units[0]?.name).toBe('Punjab');
      const ring = outlines.units[0]?.lines[0] ?? [];
      expect(ring[0]).toEqual(ring.at(-1));
      expect(ring).toContainEqual([71, 31]);
    });

    it('boundaries: only units touching the box, and nothing for an empty level', async () => {
      expect(
        (await boundaryOutlines(scratch.pool, { level: 1, bounds: [72, 32, 73, 33] })).units,
      ).toEqual([]);
      expect(
        (await boundaryOutlines(scratch.pool, { level: 1, bounds: [70.5, 30.5, 72, 32] })).units,
      ).toHaveLength(1);
      expect((await boundaryOutlines(scratch.pool, { level: 3 })).units).toEqual([]);
    });
  });
});

describe('outlineLines', () => {
  it('reads LineString and MultiLineString and drops short or broken lines', () => {
    expect(outlineLines(null)).toEqual([]);
    expect(
      outlineLines(
        JSON.stringify({
          type: 'LineString',
          coordinates: [
            [1, 2],
            [3, 4],
          ],
        }),
      ),
    ).toEqual([
      [
        [1, 2],
        [3, 4],
      ],
    ]);
    expect(
      outlineLines(
        JSON.stringify({
          type: 'MultiLineString',
          coordinates: [
            [[1, 2]],
            [
              [1, 2],
              [3, 'x'],
              [5, 6],
            ],
          ],
        }),
      ),
    ).toEqual([
      [
        [1, 2],
        [5, 6],
      ],
    ]);
    expect(outlineLines(JSON.stringify({ type: 'Point', coordinates: [1, 2] }))).toEqual([]);
  });
});
