import {
  SEARCH_PATH,
  searchResponseSchema,
  type SearchResponse,
  type SearchResult,
} from '@pk3d/shared/contracts/search';
import { keepPreviousData, useQuery, type UseQueryResult } from '@tanstack/react-query';
import type { FlyToTarget } from '@/engine';
import { apiRequest } from '@/lib/api-client';

/** Fewer characters than this are not sent: one letter matches half the country. */
export const SEARCH_MIN_LENGTH = 2;

/**
 * `GET /api/search` for the text typed so far. `near` is rounded to a tenth
 * of a degree so a slowly drifting camera does not refetch.
 */
export function useSearch(
  q: string,
  near: { lon: number; lat: number } | null,
): UseQueryResult<SearchResponse> {
  const query = q.trim();
  const lon = near === null ? undefined : Math.round(near.lon * 10) / 10;
  const lat = near === null ? undefined : Math.round(near.lat * 10) / 10;
  return useQuery({
    queryKey: ['map', 'search', query, lon, lat],
    queryFn: ({ signal }) =>
      apiRequest(SEARCH_PATH, {
        schema: searchResponseSchema,
        query: { q: query, lon, lat },
        signal,
      }),
    enabled: query.length >= SEARCH_MIN_LENGTH,
    staleTime: 60_000,
    placeholderData: keepPreviousData,
  });
}

/** How far away to look at a feature without an extent, by kind (metres). */
const RANGE_BY_KIND: Partial<Record<SearchResult['kind'], number>> = {
  city: 60_000,
  town: 20_000,
  suburb: 6_000,
  village: 5_000,
  quarter: 4_000,
  hamlet: 3_000,
  neighbourhood: 3_000,
  locality: 3_000,
  peak: 25_000,
  pass: 8_000,
  airport: 8_000,
  station: 3_000,
};

const DEFAULT_RANGE = 20_000;

/** A little room around an extent so its edges are not under the controls. */
function padded([west, south, east, north]: readonly [number, number, number, number]) {
  const dx = Math.max((east - west) * 0.15, 0.01);
  const dy = Math.max((north - south) * 0.15, 0.01);
  return [
    Math.max(-180, west - dx),
    Math.max(-90, south - dy),
    Math.min(180, east + dx),
    Math.min(90, north + dy),
  ] as const;
}

export function flightFor(result: SearchResult): FlyToTarget {
  if (result.bounds !== null && result.kind !== 'city' && result.kind !== 'town') {
    return { kind: 'bounds', bounds: padded(result.bounds) };
  }
  return {
    kind: 'point',
    lon: result.lon,
    lat: result.lat,
    range: RANGE_BY_KIND[result.kind] ?? DEFAULT_RANGE,
    height: result.ele ?? undefined,
  };
}

/** The name to show first: the one in the reader's language when the data has it. */
export function displayName(
  result: Pick<SearchResult, 'name' | 'nameEn' | 'nameUr'>,
  language: string,
): string {
  if (language.startsWith('ur')) return result.nameUr ?? result.name;
  return result.nameEn ?? result.name;
}

/** The other name, when it differs from the one shown. */
export function otherName(
  result: Pick<SearchResult, 'name' | 'nameEn' | 'nameUr'>,
  language: string,
): string | null {
  const shown = displayName(result, language);
  const candidates = language.startsWith('ur')
    ? [result.nameEn, result.name]
    : [result.nameUr, result.name];
  return candidates.find((name): name is string => name != null && name !== shown) ?? null;
}
