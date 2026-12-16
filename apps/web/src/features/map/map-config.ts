import {
  BASEMAP_IDS,
  MAP_CONFIG_PATH,
  mapConfigResponseSchema,
  type BasemapConfig,
  type BasemapId,
  type MapConfigResponse,
} from '@pk3d/shared/contracts/map';
import { useQuery, type UseQueryResult } from '@tanstack/react-query';
import type { BasemapSource } from '@/engine';
import { apiRequest } from '@/lib/api-client';

export const MAP_CONFIG_QUERY_KEY = ['map', 'config'] as const;

/** `GET /api/map/config`. Changes only when the server is reconfigured, so it is fetched once per visit. */
export function useMapConfig(): UseQueryResult<MapConfigResponse> {
  return useQuery({
    queryKey: MAP_CONFIG_QUERY_KEY,
    queryFn: ({ signal }) =>
      apiRequest(MAP_CONFIG_PATH, { schema: mapConfigResponseSchema, signal }),
    staleTime: Number.POSITIVE_INFINITY,
  });
}

/** One row per basemap the product has, in the product's order, whether or not the server listed it. */
export interface BasemapOption {
  id: BasemapId;
  /** The server's entry; `null` when the server did not mention this basemap at all. */
  config: BasemapConfig | null;
  available: boolean;
  /** Why it cannot be chosen; `null` when it can. */
  reason: 'missing_key' | 'not_built' | null;
}

export function basemapOptions(config: MapConfigResponse): BasemapOption[] {
  return BASEMAP_IDS.map((id) => {
    const entry = config.basemaps.find((basemap) => basemap.id === id) ?? null;
    if (entry === null) return { id, config: null, available: false, reason: 'not_built' };
    return {
      id,
      config: entry,
      available: entry.available,
      reason: entry.available ? null : (entry.reason ?? 'not_built'),
    };
  });
}

export interface ResolvedBasemap {
  /** The basemap to draw; `null` when none is available at all. */
  active: BasemapConfig | null;
  /** The one that was asked for, when it could not be shown and another was drawn instead. */
  unavailableRequest: BasemapId | null;
}

/**
 * The basemap to draw for a requested id. An unavailable request (a shared
 * link to Satellite on a server without the key, say) falls back to the first
 * available basemap in product order, and the caller is told so it can say so.
 */
export function resolveBasemap(config: MapConfigResponse, requested: BasemapId): ResolvedBasemap {
  const options = basemapOptions(config);
  const wanted = options.find((option) => option.id === requested);
  if (wanted?.available === true && wanted.config !== null) {
    return { active: wanted.config, unavailableRequest: null };
  }
  const fallback = options.find((option) => option.available && option.config !== null);
  return { active: fallback?.config ?? null, unavailableRequest: requested };
}

export function toBasemapSource(basemap: BasemapConfig): BasemapSource {
  return {
    id: basemap.id,
    urlTemplate: basemap.urlTemplate,
    retinaUrlTemplate: basemap.retinaUrlTemplate,
    minZoom: basemap.minZoom,
    maxZoom: basemap.maxZoom,
    tileSize: basemap.tileSize,
    worldMaxZoom: basemap.worldMaxZoom,
    detailBounds: basemap.detailBounds,
    // Our relief tiles have hillshade painted in; the others are flat colour.
    shadedRelief: basemap.id === 'terrain',
  };
}

/** Fill a `{z}/{x}/{y}` template. */
export function tileUrl(template: string, z: number, x: number, y: number): string {
  return template
    .replaceAll('{z}', String(z))
    .replaceAll('{x}', String(x))
    .replaceAll('{y}', String(y));
}

/**
 * The tile used as a basemap's thumbnail: zoom 5, column 22, row 12 covers
 * northern Pakistan (67.5-78.75 E, 32-41 N). It is a real tile from the
 * basemap itself, so the thumbnail can never show something the map does not.
 */
export const THUMBNAIL_TILE = { z: 5, x: 22, y: 12 } as const;

export function thumbnailUrl(basemap: BasemapConfig): string | null {
  if (!basemap.available) return null;
  if (basemap.minZoom > THUMBNAIL_TILE.z || basemap.maxZoom < THUMBNAIL_TILE.z) return null;
  return tileUrl(basemap.urlTemplate, THUMBNAIL_TILE.z, THUMBNAIL_TILE.x, THUMBNAIL_TILE.y);
}

/**
 * Credit lines to show, most specific first, without repeats. A line that is
 * wholly contained in another (the terrain mesh credit inside the relief
 * basemap credit) is dropped.
 */
export function attributionLines(parts: readonly (string | null | undefined)[]): string[] {
  const cleaned = parts
    .map((part) => (part ?? '').trim())
    .filter((part, index, all) => part !== '' && all.indexOf(part) === index);
  return cleaned.filter((line) => !cleaned.some((other) => other !== line && other.includes(line)));
}
