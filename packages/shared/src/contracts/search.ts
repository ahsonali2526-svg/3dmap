import { z } from 'zod';
import { boundsSchema } from './map';

/**
 * `GET /api/search`: find a place by name, in English or Urdu.
 *
 * The answer comes from this deployment's own gazetteer (places extracted
 * from the OpenStreetMap snapshot by `pipeline/places`, loaded into
 * PostgreSQL) and, once a boundary dataset is loaded, its administrative
 * units. No search provider is called. When nothing is loaded,
 * `available` is false and `results` is empty: the UI says search is not
 * built, rather than pretending nothing matched.
 *
 * Every result carries the dataset it came from and that dataset's status,
 * so a boundary hit can be labelled "provisional" as the project rules ask.
 */
export const SEARCH_PATH = '/api/search';
export const PLACE_LABELS_PATH = '/api/places/labels';

export const SEARCH_MAX_QUERY_LENGTH = 100;
export const SEARCH_DEFAULT_LIMIT = 10;
export const SEARCH_MAX_LIMIT = 25;
export const PLACE_LABELS_MAX = 400;

/** What `pipeline/places` emits; a row of any other kind is not served. */
export const PLACE_KINDS = [
  'city',
  'town',
  'suburb',
  'village',
  'quarter',
  'hamlet',
  'neighbourhood',
  'locality',
  'peak',
  'pass',
  'glacier',
  'lake',
  'airport',
  'station',
  'river',
  'park',
] as const;

/** Kinds of an administrative unit hit, by geoBoundaries level. */
export const ADMIN_KINDS = ['country', 'province', 'district', 'tehsil', 'union'] as const;

export const searchResultKindSchema = z.enum([...PLACE_KINDS, ...ADMIN_KINDS]);
export type SearchResultKind = z.infer<typeof searchResultKindSchema>;

export const datasetStatusSchema = z.enum(['provisional', 'official', 'reference']);

const lonSchema = z.number().min(-180).max(180);
const latSchema = z.number().min(-90).max(90);

export const searchQuerySchema = z.object({
  q: z.string().trim().min(1).max(SEARCH_MAX_QUERY_LENGTH),
  limit: z.coerce.number().int().min(1).max(SEARCH_MAX_LIMIT).default(SEARCH_DEFAULT_LIMIT),
  /** Where the camera is looking; near results win ties. */
  lon: z.coerce.number().min(-180).max(180).optional(),
  lat: z.coerce.number().min(-90).max(90).optional(),
});

export type SearchQuery = z.infer<typeof searchQuerySchema>;

export const searchResultSchema = z.object({
  /** Stable within its dataset: `osm-places:n123`, `geoboundaries-pak:2:PAK-ADM2-...`. */
  id: z.string(),
  source: z.enum(['places', 'admin']),
  kind: searchResultKindSchema,
  /** The name as mapped (often Urdu or English, as local mappers wrote it). */
  name: z.string(),
  nameEn: z.string().nullable(),
  nameUr: z.string().nullable(),
  lon: lonSchema,
  lat: latSchema,
  /** Extent to fly to, when the feature has one (lakes, districts). */
  bounds: boundsSchema.nullable(),
  population: z.number().int().nonnegative().nullable(),
  /** Elevation in metres, for peaks and passes. */
  ele: z.number().int().nullable(),
  /** 1 (most important) to 9. */
  rank: z.number().int().min(1).max(9),
  dataset: z.string(),
  datasetTitle: z.string(),
  datasetStatus: datasetStatusSchema,
});

export type SearchResult = z.infer<typeof searchResultSchema>;

export const searchResponseSchema = z.object({
  /** False when no gazetteer is loaded on this deployment. */
  available: z.boolean(),
  results: z.array(searchResultSchema),
});

export type SearchResponse = z.infer<typeof searchResponseSchema>;

/** `GET /api/places/labels?bbox=w,s,e,n&maxRank=n`: place names to draw on the globe. */
const bboxParamSchema = z.string().transform((value, context) => {
  const parts = value.split(',').map(Number);
  const parsed = boundsSchema.safeParse(parts);
  if (!parsed.success) {
    context.addIssue({
      code: 'custom',
      message: 'bbox must be west,south,east,north in degrees',
    });
    return z.NEVER;
  }
  return parsed.data;
});

export const placeLabelsQuerySchema = z.object({
  bbox: bboxParamSchema,
  maxRank: z.coerce.number().int().min(1).max(9).default(5),
});

export type PlaceLabelsQuery = z.infer<typeof placeLabelsQuerySchema>;

export const placeLabelSchema = z.object({
  id: z.string(),
  kind: z.enum(PLACE_KINDS),
  name: z.string(),
  nameEn: z.string().nullable(),
  nameUr: z.string().nullable(),
  lon: lonSchema,
  lat: latSchema,
  rank: z.number().int().min(1).max(9),
});

export type PlaceLabel = z.infer<typeof placeLabelSchema>;

export const placeLabelsResponseSchema = z.object({
  available: z.boolean(),
  /** Dataset credit to show while labels are on screen. */
  attribution: z.string().nullable(),
  /** True when more labels matched than `PLACE_LABELS_MAX`; the most important are kept. */
  truncated: z.boolean(),
  labels: z.array(placeLabelSchema),
});

export type PlaceLabelsResponse = z.infer<typeof placeLabelsResponseSchema>;

// ------------------------------------------------------------- boundaries

export const BOUNDARIES_PATH = '/api/boundaries';
/** 0 country, 1 province, 2 district, 3 tehsil. */
export const BOUNDARY_LEVEL_MAX = 3;

export const boundariesQuerySchema = z.object({
  level: z.coerce.number().int().min(0).max(BOUNDARY_LEVEL_MAX),
  /** Only units that touch this box; leave out for the whole country. */
  bbox: bboxParamSchema.optional(),
});

const positionSchema = z.tuple([lonSchema, latSchema]);

export const boundaryUnitSchema = z.object({
  id: z.string(),
  name: z.string(),
  /** The unit's outline as lines (simplified for drawing), lon/lat in degrees. */
  lines: z.array(z.array(positionSchema).min(2)),
});

export type BoundaryUnit = z.infer<typeof boundaryUnitSchema>;

export const boundariesResponseSchema = z.object({
  available: z.boolean(),
  /** The dataset drawn, so the map can always name it (and say "provisional"). */
  dataset: z
    .object({
      id: z.string(),
      title: z.string(),
      status: z.enum(['provisional', 'official']),
      version: z.string(),
    })
    .nullable(),
  attribution: z.string().nullable(),
  level: z.number().int().min(0).max(BOUNDARY_LEVEL_MAX),
  units: z.array(boundaryUnitSchema),
});

export type BoundariesResponse = z.infer<typeof boundariesResponseSchema>;
