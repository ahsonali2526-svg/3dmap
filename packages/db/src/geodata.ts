/**
 * Loads the files the geodata pipelines write into the tables of migration
 * 0004 (places, admin_units, geodata_loads).
 *
 *   <dir>/places/manifest.json + places.ndjson.gz       (pipeline/places)
 *   <dir>/boundaries/manifest.json + adm<N>.geojson     (pipeline/boundaries)
 *
 * A dataset is loaded only when its checksum differs from the one recorded in
 * geodata_loads, and then replaced as a whole in one transaction: readers see
 * the old set or the new one, never a mixture. A file whose checksum does not
 * match its manifest is refused, so a half-copied file is never loaded.
 * Runs as the schema owner (the application role may only read these tables).
 */
import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { access, readFile } from 'node:fs/promises';
import path from 'node:path';
import { createInterface } from 'node:readline';
import { createGunzip } from 'node:zlib';
import pg from 'pg';
import { z } from 'zod';

const sha256Schema = z.string().regex(/^[0-9a-f]{64}$/);
const boundsSchema = z.tuple([z.number(), z.number(), z.number(), z.number()]);

export const placesManifestSchema = z.object({
  dataset: z.string().regex(/^[a-z0-9][a-z0-9-]{0,63}$/),
  title: z.string().min(1),
  version: z.string().min(1),
  sha256: sha256Schema,
  file: z.string().regex(/^[\w.-]+$/),
  records: z.number().int().nonnegative(),
  licence: z.string().min(1),
  attribution: z.string().min(1),
});

export type PlacesManifest = z.infer<typeof placesManifestSchema>;

export const placeRecordSchema = z.object({
  id: z.string().min(1).max(64),
  kind: z.string().min(1).max(32),
  name: z.string().min(1).max(512),
  name_en: z.string().max(512).nullable(),
  name_ur: z.string().max(512).nullable(),
  lon: z.number().min(-180).max(180),
  lat: z.number().min(-90).max(90),
  bbox: boundsSchema.nullable(),
  population: z.number().int().nonnegative().max(2_000_000_000).nullable(),
  ele: z.number().int().min(-1000).max(10_000).nullable(),
  rank: z.number().int().min(1).max(9),
});

export type PlaceRecord = z.infer<typeof placeRecordSchema>;

export const boundaryLevelSchema = z.object({
  level: z.number().int().min(0).max(4),
  file: z.string().regex(/^[\w.-]+$/),
  sha256: sha256Schema,
  units: z.number().int().nonnegative(),
});

export const boundariesManifestSchema = z.object({
  dataset: z.string().regex(/^[a-z0-9][a-z0-9-]{0,63}$/),
  title: z.string().min(1),
  version: z.string().min(1),
  status: z.enum(['provisional', 'official']),
  /** Credit shown on the map while the layer is on (licences differ by level). */
  attribution: z.string().min(1),
  levels: z.array(boundaryLevelSchema).min(1),
});

export type BoundariesManifest = z.infer<typeof boundariesManifestSchema>;

const featureSchema = z.object({
  type: z.literal('Feature'),
  properties: z.object({ id: z.string().min(1).max(128), name: z.string().min(1).max(512) }),
  geometry: z.looseObject({ type: z.enum(['Polygon', 'MultiPolygon']) }),
});

const featureCollectionSchema = z.object({
  type: z.literal('FeatureCollection'),
  features: z.array(featureSchema),
});

export interface LoadResult {
  dataset: string;
  status: 'loaded' | 'unchanged' | 'absent';
  records: number;
}

const BATCH = 2000;

async function exists(file: string): Promise<boolean> {
  try {
    await access(file);
    return true;
  } catch {
    return false;
  }
}

async function sha256Of(file: string): Promise<string> {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(file)) hash.update(chunk as Buffer);
  return hash.digest('hex');
}

async function readJson(file: string): Promise<unknown> {
  return JSON.parse(await readFile(file, 'utf8')) as unknown;
}

async function loadedSha(client: pg.ClientBase, dataset: string): Promise<string | null> {
  const result = await client.query<{ sha256: string }>(
    'select sha256 from geodata_loads where dataset = $1',
    [dataset],
  );
  return result.rows[0]?.sha256 ?? null;
}

async function replaceLoadRow(
  client: pg.ClientBase,
  row: {
    dataset: string;
    kind: 'places' | 'boundaries';
    version: string;
    sha256: string;
    manifest: unknown;
  },
): Promise<void> {
  // Deleting the row removes the dataset's old rows (ON DELETE CASCADE).
  await client.query('delete from geodata_loads where dataset = $1', [row.dataset]);
  await client.query(
    `insert into geodata_loads (dataset, kind, version, sha256, records, manifest)
     values ($1, $2, $3, $4, 0, $5)`,
    [row.dataset, row.kind, row.version, row.sha256, JSON.stringify(row.manifest)],
  );
}

async function insertPlaces(
  client: pg.ClientBase,
  dataset: string,
  rows: PlaceRecord[],
): Promise<void> {
  if (rows.length === 0) return;
  const col = <T>(pick: (r: PlaceRecord) => T): T[] => rows.map(pick);
  await client.query(
    `insert into places (dataset, id, kind, name, name_en, name_ur, geom, west, south, east, north, population, ele, rank)
     select $1, t.id, t.kind, t.name, t.name_en, t.name_ur,
            st_setsrid(st_makepoint(t.lon, t.lat), 4326), t.w, t.s, t.e, t.n, t.population, t.ele, t.rank
     from unnest($2::text[], $3::text[], $4::text[], $5::text[], $6::text[], $7::float8[], $8::float8[],
                 $9::float8[], $10::float8[], $11::float8[], $12::float8[], $13::int[], $14::int[], $15::smallint[])
          as t(id, kind, name, name_en, name_ur, lon, lat, w, s, e, n, population, ele, rank)`,
    [
      dataset,
      col((r) => r.id),
      col((r) => r.kind),
      col((r) => r.name),
      col((r) => r.name_en),
      col((r) => r.name_ur),
      col((r) => r.lon),
      col((r) => r.lat),
      col((r) => r.bbox?.[0] ?? null),
      col((r) => r.bbox?.[1] ?? null),
      col((r) => r.bbox?.[2] ?? null),
      col((r) => r.bbox?.[3] ?? null),
      col((r) => r.population),
      col((r) => r.ele),
      col((r) => r.rank),
    ],
  );
}

/** Load `<dir>/places` when it changed. */
export async function loadPlaces(client: pg.ClientBase, dir: string): Promise<LoadResult> {
  const manifestFile = path.join(dir, 'places', 'manifest.json');
  if (!(await exists(manifestFile))) return { dataset: 'places', status: 'absent', records: 0 };
  const manifest = placesManifestSchema.parse(await readJson(manifestFile));
  const dataFile = path.join(dir, 'places', manifest.file);
  const actual = await sha256Of(dataFile);
  if (actual !== manifest.sha256) {
    throw new Error(
      `${dataFile}: sha256 ${actual} does not match the manifest (${manifest.sha256})`,
    );
  }
  if ((await loadedSha(client, manifest.dataset)) === actual) {
    return { dataset: manifest.dataset, status: 'unchanged', records: manifest.records };
  }

  await client.query('begin');
  try {
    await replaceLoadRow(client, {
      dataset: manifest.dataset,
      kind: 'places',
      version: manifest.version,
      sha256: actual,
      manifest,
    });
    const lines = createInterface({
      input: createReadStream(dataFile).pipe(createGunzip()),
      crlfDelay: Infinity,
    });
    let batch: PlaceRecord[] = [];
    let count = 0;
    let lineNo = 0;
    for await (const line of lines) {
      lineNo += 1;
      if (line.trim() === '') continue;
      const parsed = placeRecordSchema.safeParse(JSON.parse(line));
      if (!parsed.success) throw new Error(`${dataFile}:${lineNo}: ${parsed.error.message}`);
      batch.push(parsed.data);
      if (batch.length >= BATCH) {
        await insertPlaces(client, manifest.dataset, batch);
        count += batch.length;
        batch = [];
      }
    }
    await insertPlaces(client, manifest.dataset, batch);
    count += batch.length;
    if (count !== manifest.records) {
      throw new Error(`${dataFile}: ${count} records, the manifest says ${manifest.records}`);
    }
    await client.query('update geodata_loads set records = $2 where dataset = $1', [
      manifest.dataset,
      count,
    ]);
    await client.query('commit');
    return { dataset: manifest.dataset, status: 'loaded', records: count };
  } catch (error) {
    await client.query('rollback');
    throw error;
  }
}

/** A fingerprint of every level file, so any change reloads the set. */
function boundariesFingerprint(manifest: BoundariesManifest): string {
  const hash = createHash('sha256');
  for (const level of [...manifest.levels].sort((a, b) => a.level - b.level)) {
    hash.update(`${level.level}:${level.sha256}\n`);
  }
  return hash.digest('hex');
}

/** Load `<dir>/boundaries` when it changed. */
export async function loadBoundaries(client: pg.ClientBase, dir: string): Promise<LoadResult> {
  const manifestFile = path.join(dir, 'boundaries', 'manifest.json');
  if (!(await exists(manifestFile))) return { dataset: 'boundaries', status: 'absent', records: 0 };
  const manifest = boundariesManifestSchema.parse(await readJson(manifestFile));
  for (const level of manifest.levels) {
    const file = path.join(dir, 'boundaries', level.file);
    const actual = await sha256Of(file);
    if (actual !== level.sha256) {
      throw new Error(`${file}: sha256 ${actual} does not match the manifest (${level.sha256})`);
    }
  }
  const fingerprint = boundariesFingerprint(manifest);
  if ((await loadedSha(client, manifest.dataset)) === fingerprint) {
    const units = manifest.levels.reduce((sum, level) => sum + level.units, 0);
    return { dataset: manifest.dataset, status: 'unchanged', records: units };
  }

  await client.query('begin');
  try {
    await replaceLoadRow(client, {
      dataset: manifest.dataset,
      kind: 'boundaries',
      version: manifest.version,
      sha256: fingerprint,
      manifest,
    });
    let count = 0;
    for (const level of manifest.levels) {
      const file = path.join(dir, 'boundaries', level.file);
      const collection = featureCollectionSchema.parse(await readJson(file));
      if (collection.features.length !== level.units) {
        throw new Error(
          `${file}: ${collection.features.length} units, the manifest says ${level.units}`,
        );
      }
      for (let i = 0; i < collection.features.length; i += 200) {
        const slice = collection.features.slice(i, i + 200);
        await client.query(
          `with input as (
             select t.unit_id, t.name, st_multi(st_makevalid(st_setsrid(st_geomfromgeojson(t.geometry), 4326))) as geom
             from unnest($3::text[], $4::text[], $5::text[]) as t(unit_id, name, geometry)
           ), polygons as (
             select unit_id, name, st_multi(st_collectionextract(geom, 3)) as geom from input
           )
           insert into admin_units (dataset, level, unit_id, name, geom, label_point, west, south, east, north)
           select $1, $2, unit_id, name, geom, st_pointonsurface(geom),
                  st_xmin(geom), st_ymin(geom), st_xmax(geom), st_ymax(geom)
           from polygons`,
          [
            manifest.dataset,
            level.level,
            slice.map((f) => f.properties.id),
            slice.map((f) => f.properties.name),
            slice.map((f) => JSON.stringify(f.geometry)),
          ],
        );
      }
      count += collection.features.length;
    }
    await client.query('update geodata_loads set records = $2 where dataset = $1', [
      manifest.dataset,
      count,
    ]);
    await client.query('commit');
    return { dataset: manifest.dataset, status: 'loaded', records: count };
  } catch (error) {
    await client.query('rollback');
    throw error;
  }
}

/** Load every dataset found under `dir`. Datasets that are absent are reported, not an error. */
export async function loadGeodata(options: { url: string; dir: string }): Promise<LoadResult[]> {
  const client = new pg.Client({ connectionString: options.url, application_name: 'pk3d-geodata' });
  await client.connect();
  try {
    // One loader at a time (the migrate job may run in several containers at once).
    await client.query('select pg_advisory_lock($1)', [7_120_316_002]);
    try {
      return [await loadPlaces(client, options.dir), await loadBoundaries(client, options.dir)];
    } finally {
      await client.query('select pg_advisory_unlock($1)', [7_120_316_002]);
    }
  } finally {
    await client.end();
  }
}
