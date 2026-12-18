import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { apiErrorSchema } from '@pk3d/shared';
import {
  BOUNDARIES_PATH,
  PLACE_KINDS,
  PLACE_LABELS_MAX,
  PLACE_LABELS_PATH,
  SEARCH_PATH,
  boundariesQuerySchema,
  boundariesResponseSchema,
  placeLabelsQuerySchema,
  placeLabelsResponseSchema,
  searchQuerySchema,
  searchResponseSchema,
  searchResultKindSchema,
  type PlaceLabel,
  type SearchResult,
} from '@pk3d/shared/contracts/search';
import {
  boundaryOutlines,
  geodataAvailable,
  placeLabels,
  searchGeodata,
  type SearchRow,
} from '@pk3d/db';
import type { AppContext } from '../../context';
import { requireSession } from '../../plugins/auth';

const placeKinds = new Set<string>(PLACE_KINDS);

/** A row the contract can carry, or null for a kind this build does not serve. */
function toResult(row: SearchRow): SearchResult | null {
  const kind = searchResultKindSchema.safeParse(row.kind);
  if (!kind.success) return null;
  const { west, south, east, north } = row;
  const bounds =
    west !== null &&
    south !== null &&
    east !== null &&
    north !== null &&
    west < east &&
    south < north
      ? ([west, south, east, north] as [number, number, number, number])
      : null;
  return {
    id: `${row.dataset}:${row.id}`,
    source: row.source,
    kind: kind.data,
    name: row.name,
    nameEn: row.name_en,
    nameUr: row.name_ur,
    lon: row.lon,
    lat: row.lat,
    bounds,
    population: row.population,
    ele: row.ele,
    rank: row.rank,
    dataset: row.dataset,
    datasetTitle: row.dataset_title,
    datasetStatus:
      row.dataset_status === 'official'
        ? 'official'
        : row.dataset_status === 'reference'
          ? 'reference'
          : 'provisional',
  };
}

export const searchRoutes: FastifyPluginAsyncZod<{ context: AppContext }> = async (
  app,
  { context },
) => {
  await Promise.resolve();
  const pool = context.database.pool;

  app.get(
    SEARCH_PATH,
    {
      preHandler: requireSession,
      schema: {
        tags: ['map'],
        summary:
          "Find a place by name (English or Urdu) in this deployment's own gazetteer and boundary dataset. available is false when neither is loaded.",
        querystring: searchQuerySchema,
        response: { 200: searchResponseSchema, 400: apiErrorSchema, 401: apiErrorSchema },
      },
    },
    async (request, reply) => {
      void reply.header('cache-control', 'private, no-cache');
      const loaded = await geodataAvailable(pool);
      if (!loaded.places && !loaded.boundaries) return { available: false, results: [] };
      const { q, limit, lon, lat } = request.query;
      const rows = await searchGeodata(pool, {
        q,
        limit,
        near: lon !== undefined && lat !== undefined ? { lon, lat } : undefined,
      });
      return {
        available: true,
        results: rows.map(toResult).filter((result): result is SearchResult => result !== null),
      };
    },
  );

  app.get(
    PLACE_LABELS_PATH,
    {
      preHandler: requireSession,
      schema: {
        tags: ['map'],
        summary: `Place names inside a view, most important first (at most ${PLACE_LABELS_MAX}).`,
        querystring: placeLabelsQuerySchema,
        response: { 200: placeLabelsResponseSchema, 400: apiErrorSchema, 401: apiErrorSchema },
      },
    },
    async (request, reply) => {
      void reply.header('cache-control', 'private, no-cache');
      const loaded = await geodataAvailable(pool);
      if (!loaded.places)
        return { available: false, attribution: null, truncated: false, labels: [] };
      const { bbox, maxRank } = request.query;
      const result = await placeLabels(pool, bbox, maxRank, PLACE_LABELS_MAX);
      const labels: PlaceLabel[] = [];
      for (const row of result.labels) {
        if (!placeKinds.has(row.kind)) continue;
        labels.push({
          id: row.id,
          kind: row.kind as PlaceLabel['kind'],
          name: row.name,
          nameEn: row.name_en,
          nameUr: row.name_ur,
          lon: row.lon,
          lat: row.lat,
          rank: row.rank,
        });
      }
      return {
        available: true,
        attribution: result.attribution,
        truncated: result.truncated,
        labels,
      };
    },
  );

  app.get(
    BOUNDARIES_PATH,
    {
      preHandler: requireSession,
      schema: {
        tags: ['map'],
        summary:
          'Outlines of the administrative units of one level (0 country to 3 tehsil), simplified for drawing, with the dataset they come from. available is false when no boundary dataset is loaded.',
        querystring: boundariesQuerySchema,
        response: { 200: boundariesResponseSchema, 400: apiErrorSchema, 401: apiErrorSchema },
      },
    },
    async (request, reply) => {
      const { level, bbox } = request.query;
      const outlines = await boundaryOutlines(pool, { level, bounds: bbox ?? null });
      // The outlines change only when a new dataset is loaded; the version is in the body.
      void reply.header('cache-control', 'private, max-age=300');
      return {
        available: outlines.dataset !== null,
        dataset: outlines.dataset,
        attribution: outlines.attribution,
        level,
        units: outlines.units,
      };
    },
  );
};
