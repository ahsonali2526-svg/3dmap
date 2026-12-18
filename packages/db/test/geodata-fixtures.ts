import { createHash } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { gzipSync } from 'node:zlib';
import type { PlaceRecord } from '../src/geodata';

/** Writers for the files `pipeline/places` and `pipeline/boundaries` produce. */
export const sha256 = (data: Buffer | string): string =>
  createHash('sha256').update(data).digest('hex');

export async function writePlaces(
  dir: string,
  records: PlaceRecord[],
  tamper = false,
): Promise<void> {
  const body = gzipSync(records.map((r) => JSON.stringify(r)).join('\n') + '\n');
  await mkdir(path.join(dir, 'places'), { recursive: true });
  await writeFile(path.join(dir, 'places', 'places.ndjson.gz'), body);
  const digest = sha256(body);
  await writeFile(
    path.join(dir, 'places', 'manifest.json'),
    JSON.stringify({
      dataset: 'osm-places',
      title: 'OpenStreetMap places',
      version: digest.slice(0, 12),
      sha256: tamper ? sha256('something else') : digest,
      file: 'places.ndjson.gz',
      records: records.length,
      licence: 'ODbL 1.0',
      attribution: '© OpenStreetMap contributors',
    }),
  );
}

export const SQUARE = {
  type: 'Polygon',
  coordinates: [
    [
      [70, 30],
      [71, 30],
      [71, 31],
      [70, 31],
      [70, 30],
    ],
  ],
};

export async function writeBoundaries(dir: string, name = 'Test Province'): Promise<void> {
  const collection = JSON.stringify({
    type: 'FeatureCollection',
    features: [{ type: 'Feature', properties: { id: 'P1', name }, geometry: SQUARE }],
  });
  await mkdir(path.join(dir, 'boundaries'), { recursive: true });
  await writeFile(path.join(dir, 'boundaries', 'adm1.geojson'), collection);
  await writeFile(
    path.join(dir, 'boundaries', 'manifest.json'),
    JSON.stringify({
      dataset: 'geoboundaries-gbopen-pak',
      title: 'geoBoundaries gbOpen Pakistan',
      version: 'test',
      status: 'provisional',
      attribution: 'geoBoundaries (Runfola et al. 2020): test',
      levels: [{ level: 1, file: 'adm1.geojson', sha256: sha256(collection), units: 1 }],
    }),
  );
}
