/**
 * Read side of the geodata tables (migration 0004): name search over the
 * gazetteer and the administrative units, and place labels for a view.
 *
 * Plain SQL against `places`, `admin_units` and `geodata_loads`, which are
 * written only by the loader (`./geodata`). Matching is case-insensitive on
 * the generated `search` column, which holds the mapped name and its English
 * and Urdu forms, so "lahore", "Lahore" and "لاہور" find the same city.
 *
 * Order: an exact name first, then a name that starts with the query (or has
 * a word that does), then everything else: names that contain the query inside
 * a word, and fuzzy matches (pg_trgm strict word similarity of at least 0.5,
 * which forgives a typo or two, so "Peshwar" finds Peshawar). Within each, the
 * more important feature (lower rank), then the better match, then the closer
 * one when the caller says where it is looking, then the bigger population.
 * Infix and fuzzy matches share a class so that a typo for a city is not
 * pushed below a hamlet whose name merely contains the typed letters.
 */
import type pg from 'pg';

export interface Queryable {
  query: <R extends pg.QueryResultRow>(
    text: string,
    values?: unknown[],
  ) => Promise<pg.QueryResult<R>>;
}

export interface SearchOptions {
  q: string;
  limit: number;
  /** Where the camera is; near results win ties. */
  near?: { lon: number; lat: number } | undefined;
}

export interface SearchRow {
  source: 'places' | 'admin';
  dataset: string;
  dataset_title: string;
  dataset_status: string;
  id: string;
  kind: string;
  name: string;
  name_en: string | null;
  name_ur: string | null;
  lon: number;
  lat: number;
  west: number | null;
  south: number | null;
  east: number | null;
  north: number | null;
  population: number | null;
  ele: number | null;
  rank: number;
}

/** Administrative level to result kind (geoBoundaries ADM0..ADM4). */
export const ADMIN_LEVEL_KINDS = ['country', 'province', 'district', 'tehsil', 'union'] as const;

/** Escape `%`, `_` and `\` so user text is matched literally by LIKE. */
export function escapeLike(text: string): string {
  return text.replace(/[\\%_]/g, (char) => `\\${char}`);
}

/** Lower-case and collapse whitespace, as the `search` column is built. */
export function normaliseQuery(q: string): string {
  return q.normalize('NFC').trim().replace(/\s+/g, ' ').toLowerCase();
}

/** True when at least one gazetteer or boundary dataset is loaded. */
export async function geodataAvailable(
  db: Queryable,
): Promise<{ places: boolean; boundaries: boolean }> {
  const { rows } = await db.query<{ kind: string }>('select distinct kind from geodata_loads');
  const kinds = new Set(rows.map((row) => row.kind));
  return { places: kinds.has('places'), boundaries: kinds.has('boundaries') };
}

export async function searchGeodata(db: Queryable, options: SearchOptions): Promise<SearchRow[]> {
  const q = normaliseQuery(options.q);
  if (q === '') return [];
  const pattern = escapeLike(q);
  const near = options.near;
  // $1 query, $2 escaped pattern, $3 limit, $4/$5 lon/lat or null.
  const { rows } = await db.query<SearchRow & { match_class: number; similarity: number }>(
    `
    with hits as (
      select 'places'::text as source, p.dataset, l.manifest ->> 'title' as dataset_title,
             'reference'::text as dataset_status,
             p.id, p.kind, p.name, p.name_en, p.name_ur,
             st_x(p.geom) as lon, st_y(p.geom) as lat,
             p.west, p.south, p.east, p.north, p.population, p.ele, p.rank::int as rank,
             p.search, p.geom
        from places p join geodata_loads l using (dataset)
       where p.search like '%' || $2 || '%' escape '\\' or $1 <<% p.search
      union all
      select 'admin', a.dataset, l.manifest ->> 'title',
             coalesce(l.manifest ->> 'status', 'provisional'),
             a.level || ':' || a.unit_id,
             (array['country','province','district','tehsil','union'])[a.level + 1],
             a.name, null, null,
             st_x(a.label_point), st_y(a.label_point),
             a.west, a.south, a.east, a.north, null, null, a.level + 1,
             a.search, a.label_point
        from admin_units a join geodata_loads l using (dataset)
       where a.search like '%' || $2 || '%' escape '\\' or $1 <<% a.search
    )
    select source, dataset, dataset_title, dataset_status, id, kind, name, name_en, name_ur,
           lon, lat, west, south, east, north, population, ele, rank,
           case
             when lower(name) = $1 or lower(coalesce(name_en, '')) = $1
                  or lower(coalesce(name_ur, '')) = $1 then 0
             when search like $2 || '%' escape '\\' or search like '% ' || $2 || '%' escape '\\' then 1
             else 2
           end as match_class,
           strict_word_similarity($1, search) as similarity
      from hits
     order by match_class, rank, similarity desc,
              case when $4::float8 is null then 0
                   else geom <-> st_setsrid(st_makepoint($4::float8, $5::float8), 4326) end,
              population desc nulls last, name, id
     limit $3
    `,
    [q, pattern, options.limit, near?.lon ?? null, near?.lat ?? null],
  );
  return rows.map(({ match_class: _class, similarity: _similarity, ...row }) => row);
}

export interface PlaceLabelRow {
  id: string;
  kind: string;
  name: string;
  name_en: string | null;
  name_ur: string | null;
  lon: number;
  lat: number;
  rank: number;
}

export interface PlaceLabelsResult {
  labels: PlaceLabelRow[];
  truncated: boolean;
  attribution: string | null;
}

/**
 * Places inside `[west, south, east, north]` up to `maxRank`, most important
 * first, at most `max`. Point features only: a river or lake label sits at
 * its representative point.
 */
export async function placeLabels(
  db: Queryable,
  bounds: readonly [number, number, number, number],
  maxRank: number,
  max: number,
): Promise<PlaceLabelsResult> {
  const [west, south, east, north] = bounds;
  const { rows } = await db.query<PlaceLabelRow>(
    `
    select p.id, p.kind, p.name, p.name_en, p.name_ur,
           st_x(p.geom) as lon, st_y(p.geom) as lat, p.rank::int as rank
      from places p
     where p.geom && st_makeenvelope($1, $2, $3, $4, 4326) and p.rank <= $5
     order by p.rank, p.population desc nulls last, p.name, p.id
     limit $6
    `,
    [west, south, east, north, maxRank, max + 1],
  );
  const { rows: credits } = await db.query<{ attribution: string | null }>(
    `select string_agg(distinct manifest ->> 'attribution', '; ') as attribution
       from geodata_loads where kind = 'places'`,
  );
  return {
    labels: rows.slice(0, max),
    truncated: rows.length > max,
    attribution: credits[0]?.attribution ?? null,
  };
}

export interface GeodataLoad {
  dataset: string;
  kind: 'places' | 'boundaries';
  title: string;
  /** `provisional` / `official` for boundaries; `reference` for the gazetteer. */
  status: 'provisional' | 'official' | 'reference';
  version: string;
  records: number;
  attribution: string | null;
  loadedAt: string;
}

/** What is loaded, one row per dataset. */
export async function listGeodataLoads(db: Queryable): Promise<GeodataLoad[]> {
  const { rows } = await db.query<{
    dataset: string;
    kind: string;
    title: string | null;
    status: string | null;
    version: string;
    records: number;
    attribution: string | null;
    loaded_at: Date;
  }>(
    `select dataset, kind, manifest ->> 'title' as title, manifest ->> 'status' as status, version,
            records, manifest ->> 'attribution' as attribution, loaded_at
       from geodata_loads order by kind, dataset`,
  );
  return rows.map((row) => ({
    dataset: row.dataset,
    kind: row.kind === 'boundaries' ? 'boundaries' : 'places',
    title: row.title ?? row.dataset,
    status:
      row.kind === 'places' ? 'reference' : row.status === 'official' ? 'official' : 'provisional',
    version: row.version,
    records: row.records,
    attribution: row.attribution,
    loadedAt: row.loaded_at.toISOString(),
  }));
}

// ------------------------------------------------------------- boundaries

/** Simplification tolerance (degrees) per level: coarser for the big units. */
export const BOUNDARY_TOLERANCE = [0.004, 0.003, 0.0015, 0.0008] as const;

export interface BoundaryOutlines {
  dataset: {
    id: string;
    title: string;
    status: 'provisional' | 'official';
    version: string;
  } | null;
  attribution: string | null;
  units: { id: string; name: string; lines: [number, number][][] }[];
}

/**
 * The outlines of every unit of one level (optionally only those touching
 * `bounds`), from the newest boundaries dataset, simplified for drawing.
 */
export async function boundaryOutlines(
  db: Queryable,
  options: { level: number; bounds?: readonly [number, number, number, number] | null },
): Promise<BoundaryOutlines> {
  const load = await db.query<{
    dataset: string;
    title: string | null;
    status: string | null;
    version: string;
    attribution: string | null;
  }>(
    `select dataset, manifest ->> 'title' as title, manifest ->> 'status' as status, version,
            manifest ->> 'attribution' as attribution
       from geodata_loads where kind = 'boundaries' order by loaded_at desc, dataset limit 1`,
  );
  const row = load.rows[0];
  if (row === undefined) return { dataset: null, attribution: null, units: [] };
  const tolerance = BOUNDARY_TOLERANCE[options.level] ?? BOUNDARY_TOLERANCE[0];
  const bounds = options.bounds ?? null;
  const { rows } = await db.query<{ unit_id: string; name: string; lines: string | null }>(
    `select unit_id, name,
            st_asgeojson(st_boundary(st_simplifypreservetopology(geom, $3)), 5) as lines
       from admin_units
      where dataset = $1 and level = $2
        and ($4::float8 is null
             or geom && st_makeenvelope($4::float8, $5::float8, $6::float8, $7::float8, 4326))
      order by unit_id`,
    [
      row.dataset,
      options.level,
      tolerance,
      bounds?.[0] ?? null,
      bounds?.[1] ?? null,
      bounds?.[2] ?? null,
      bounds?.[3] ?? null,
    ],
  );
  const units = rows.flatMap((unit) => {
    const lines = outlineLines(unit.lines);
    return lines.length === 0 ? [] : [{ id: unit.unit_id, name: unit.name, lines }];
  });
  return {
    dataset: {
      id: row.dataset,
      title: row.title ?? row.dataset,
      status: row.status === 'official' ? 'official' : 'provisional',
      version: row.version,
    },
    attribution: row.attribution,
    units,
  };
}

/** GeoJSON LineString / MultiLineString text to a list of lines (each at least two points). */
export function outlineLines(geojson: string | null): [number, number][][] {
  if (geojson === null) return [];
  const parsed = JSON.parse(geojson) as { type?: string; coordinates?: unknown };
  const raw =
    parsed.type === 'LineString'
      ? [parsed.coordinates]
      : parsed.type === 'MultiLineString'
        ? (parsed.coordinates as unknown[])
        : [];
  const lines: [number, number][][] = [];
  for (const line of raw) {
    if (!Array.isArray(line)) continue;
    const points: [number, number][] = [];
    for (const point of line) {
      if (Array.isArray(point) && typeof point[0] === 'number' && typeof point[1] === 'number') {
        points.push([point[0], point[1]]);
      }
    }
    if (points.length >= 2) lines.push(points);
  }
  return lines;
}
