import type { SatelliteProvider } from '@pk3d/shared';
import type { AttributionLink } from '@pk3d/shared/contracts/map';

/** One XYZ tile (Web Mercator, y counted from the top). */
export interface TileCoordinates {
  z: number;
  x: number;
  y: number;
}

/** How long a browser may keep a tile, decided per provider (see `cache-control.ts`). */
export interface BrowserCachePolicy {
  /** Used when the provider's response says nothing about caching. 0 = revalidate every time. */
  defaultMaxAgeSeconds: number;
  /** Upper bound on what the provider's own `max-age` is allowed to grant. */
  maxAgeCapSeconds: number;
}

export interface UpstreamRequest {
  /** Full URL, key included. Never logged and never sent to a browser. */
  url: string;
  headers?: Record<string, string>;
}

/**
 * One satellite imagery provider. An adapter only knows how to build the
 * request for a tile; fetching, time limits, streaming and headers are the
 * proxy's job (`service.ts`).
 *
 * `verification` is deliberately part of the type: no adapter has been run
 * against its real service (this project has had no provider key), and the
 * documentation and the keys page say so.
 */
export interface SatelliteAdapter {
  id: SatelliteProvider;
  /** Legal credit, shown verbatim next to the map. */
  attribution: string;
  /** Parts of the credit the provider's terms want linked (each `text` appears in `attribution`). */
  attributionLinks: readonly AttributionLink[];
  /** Deepest level the proxy will ask this provider for. */
  maxZoom: number;
  tileSize: 256 | 512;
  cache: BrowserCachePolicy;
  /** Where the request shape comes from, and that it is untested against the live service. */
  verification: string;
  /**
   * Free tiles per month on the provider's plan as researched
   * (docs/ARCHITECTURE.md section 8). The default monthly budget is 90 % of
   * it, so that an unattended server stays inside the free allowance.
   */
  freeTilesPerMonth: number;
  buildRequest: (tile: TileCoordinates, signal: AbortSignal) => Promise<UpstreamRequest>;
  /**
   * Called when the provider answered with an error status. Returning `true`
   * asks the proxy to build the request again and retry once (used by Google,
   * whose session token can expire early).
   */
  shouldRetry?: (status: number) => boolean;
}

export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;
