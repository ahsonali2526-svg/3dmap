import type { SatelliteProvider } from '@pk3d/shared';
import type { FetchLike, SatelliteAdapter, TileCoordinates } from './types';

const HOUR = 3_600;
const DAY = 86_400;

/**
 * Caching position shared by Esri, Mapbox and MapTiler. Their terms on
 * proxying and caching could not be read when this was written
 * (docs/research/06, section 6), so the proxy is a pass-through: nothing is
 * stored on the server, and a browser keeps a tile for as long as the
 * provider's own header allows, at most one day.
 */
const CONSERVATIVE_CACHE = { defaultMaxAgeSeconds: 0, maxAgeCapSeconds: DAY } as const;

export interface AdapterOptions {
  key: string;
  /** Replaces the provider's host (tests point this at a local server). No trailing slash. */
  endpoint?: string;
  fetch?: FetchLike;
  now?: () => number;
}

/**
 * Esri World Imagery through ArcGIS Location Platform ("basemap tiles",
 * billed per tile). Classic ArcGIS tile path: level / ROW / COLUMN, so y
 * comes before x.
 */
export function esriAdapter(options: AdapterOptions): SatelliteAdapter {
  const endpoint = options.endpoint ?? 'https://ibasemaps-api.arcgis.com';
  return {
    id: 'esri',
    freeTilesPerMonth: 2_000_000,
    attribution:
      'Powered by Esri. Imagery: Esri, Maxar, Earthstar Geographics, and the GIS User Community',
    // developers.arcgis.com, "Esri and data attribution" (read 2026-12-18):
    // "Powered by Esri" with the word Esri linked to esri.com.
    attributionLinks: [{ text: 'Esri', url: 'https://www.esri.com/' }],
    maxZoom: 19,
    tileSize: 256,
    cache: CONSERVATIVE_CACHE,
    verification:
      "Request shape from docs/research/06 (host ibasemaps-api.arcgis.com marked unverified there). Not run against the live service. The imagery credit here may be out of date: Esri asks that it be taken from the service's own copyright text (its current example names Vantor rather than Maxar). Check it when the key is added.",
    buildRequest: ({ z, x, y }: TileCoordinates) =>
      Promise.resolve({
        url: `${endpoint}/arcgis/rest/services/World_Imagery/MapServer/tile/${z}/${y}/${x}?token=${encodeURIComponent(options.key)}`,
      }),
  };
}

/** Mapbox Satellite through the Raster Tiles API (always JPEG). */
export function mapboxAdapter(options: AdapterOptions): SatelliteAdapter {
  const endpoint = options.endpoint ?? 'https://api.mapbox.com';
  return {
    id: 'mapbox',
    freeTilesPerMonth: 750_000,
    attribution: '© Mapbox © Maxar',
    // docs.mapbox.com, "Attribution" (read 2026-12-18).
    attributionLinks: [
      { text: '© Mapbox', url: 'https://www.mapbox.com/about/maps' },
      { text: '© Maxar', url: 'https://www.maxar.com/' },
    ],
    maxZoom: 19,
    tileSize: 256,
    // Research found Mapbox's default of 12 hours in the browser.
    cache: { defaultMaxAgeSeconds: 0, maxAgeCapSeconds: 12 * HOUR },
    verification:
      'Request shape from docs/research/06 (tileset id mapbox.satellite marked unverified there). Not run against the live service. An older Mapbox licence text forbids redistributing tiles "by proxying": confirm the current terms before enabling.',
    buildRequest: ({ z, x, y }: TileCoordinates) =>
      Promise.resolve({
        url: `${endpoint}/v4/mapbox.satellite/${z}/${x}/${y}.jpg90?access_token=${encodeURIComponent(options.key)}`,
      }),
  };
}

/** MapTiler Satellite (tileset `satellite-v2`, JPEG). */
export function maptilerAdapter(options: AdapterOptions): SatelliteAdapter {
  const endpoint = options.endpoint ?? 'https://api.maptiler.com';
  return {
    id: 'maptiler',
    freeTilesPerMonth: 100_000,
    attribution: '© MapTiler © OpenStreetMap contributors',
    // docs.maptiler.com, "Map attribution and how to add it" (read 2026-12-18).
    attributionLinks: [
      { text: '© MapTiler', url: 'https://www.maptiler.com/copyright/' },
      { text: '© OpenStreetMap contributors', url: 'https://www.openstreetmap.org/copyright' },
    ],
    maxZoom: 20,
    tileSize: 256,
    cache: CONSERVATIVE_CACHE,
    verification:
      'Request shape from docs/research/06. Not run against the live service. The free MapTiler plan is for non-commercial use only.',
    buildRequest: ({ z, x, y }: TileCoordinates) =>
      Promise.resolve({
        url: `${endpoint}/tiles/satellite-v2/${z}/${x}/${y}.jpg?key=${encodeURIComponent(options.key)}`,
      }),
  };
}

/** A session token is refreshed this long before Google says it expires. */
const GOOGLE_SESSION_MARGIN_MS = 5 * 60_000;
/** Used when the response does not carry a usable expiry. */
const GOOGLE_SESSION_FALLBACK_MS = 60 * 60_000;
/** Time limit of one createSession call. */
const GOOGLE_SESSION_TIMEOUT_MS = 10_000;
/** After a failed createSession, tile requests fail at once for this long instead of each asking Google again. */
export const GOOGLE_SESSION_BACKOFF_MS = 30_000;

function abortReason(signal: AbortSignal): Error {
  const reason: unknown = signal.reason;
  return reason instanceof Error ? reason : new Error('aborted');
}

interface GoogleSession {
  token: string;
  /** Epoch milliseconds after which a new token is requested. */
  refreshAt: number;
}

/**
 * Google Map Tiles API, 2D satellite tiles. Every tile request needs a
 * session token from `createSession`; one token is shared by all visitors,
 * kept in memory only, and renewed shortly before it expires. Token requests
 * are not billed; tiles are. Creating the session does not depend on any one
 * visitor's request (own time limit), and a failure is remembered for
 * `GOOGLE_SESSION_BACKOFF_MS` so a rejected key is not retried per tile.
 *
 * Google's policies forbid storing tiles and require its `Cache-Control`
 * headers to be honoured, so there is no cap and no default here: the browser
 * gets exactly what Google's header grants (always marked `private`).
 */
export function googleAdapter(options: AdapterOptions): SatelliteAdapter {
  const endpoint = options.endpoint ?? 'https://tile.googleapis.com';
  const doFetch: FetchLike = options.fetch ?? ((input, init) => fetch(input, init));
  const now = options.now ?? Date.now;
  let session: GoogleSession | null = null;
  let pending: Promise<GoogleSession> | null = null;
  /** After a failed createSession: no new attempt before this time. */
  let failedUntil = 0;

  async function createSession(): Promise<GoogleSession> {
    const response = await doFetch(
      `${endpoint}/v1/createSession?key=${encodeURIComponent(options.key)}`,
      {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ mapType: 'satellite', language: 'en-US', region: 'PK' }),
        // The key is in the URL: a redirect could carry it to another host.
        redirect: 'error',
        // Its own time limit, not a caller's signal: the session is shared by
        // every waiting tile request, so one visitor panning away (which
        // aborts that visitor's request) must not fail it for all the others.
        signal: AbortSignal.timeout(GOOGLE_SESSION_TIMEOUT_MS),
      },
    );
    if (!response.ok) {
      await response.body?.cancel();
      throw new Error(`Google createSession answered ${response.status}`);
    }
    const body: unknown = await response.json();
    const record =
      typeof body === 'object' && body !== null ? (body as Record<string, unknown>) : {};
    const token = record['session'];
    if (typeof token !== 'string' || token === '') {
      throw new Error('Google createSession returned no session token');
    }
    // "expiry" is seconds since the epoch, sent as a string.
    const expirySeconds = Number(record['expiry']);
    const expiresAt =
      Number.isFinite(expirySeconds) && expirySeconds * 1000 > now()
        ? expirySeconds * 1000
        : now() + GOOGLE_SESSION_FALLBACK_MS;
    return { token, refreshAt: Math.max(now(), expiresAt - GOOGLE_SESSION_MARGIN_MS) };
  }

  function currentSession(): Promise<GoogleSession> {
    if (session !== null && now() < session.refreshAt) return Promise.resolve(session);
    // A rejected key or an outage: every tile request would otherwise send
    // its own createSession to Google (up to the rate limit, per user).
    if (pending === null && now() < failedUntil) {
      return Promise.reject(new Error('Google createSession failed recently; not retried yet'));
    }
    // One createSession call at a time, however many tiles are waiting.
    pending ??= createSession()
      .then((created) => {
        session = created;
        failedUntil = 0;
        return created;
      })
      .catch((error: unknown) => {
        failedUntil = now() + GOOGLE_SESSION_BACKOFF_MS;
        throw error;
      })
      .finally(() => {
        pending = null;
      });
    return pending;
  }

  /** The shared session, or a rejection as soon as this caller's own signal aborts. */
  function sessionFor(signal: AbortSignal): Promise<GoogleSession> {
    if (signal.aborted) return Promise.reject(abortReason(signal));
    const shared = currentSession();
    return new Promise<GoogleSession>((resolve, reject) => {
      const onAbort = (): void => {
        reject(abortReason(signal));
      };
      signal.addEventListener('abort', onAbort, { once: true });
      shared.then(resolve, reject).finally(() => {
        signal.removeEventListener('abort', onAbort);
      });
    });
  }

  return {
    id: 'google',
    freeTilesPerMonth: 100_000,
    attribution: 'Imagery © Google',
    attributionLinks: [],
    maxZoom: 20,
    tileSize: 256,
    cache: { defaultMaxAgeSeconds: 0, maxAgeCapSeconds: 365 * DAY },
    verification:
      'Request shape from docs/research/03 section A7 (createSession body fields marked unverified there). Not run against the live service. Google also requires its logo and the per-view data credits from its viewport endpoint, which are NOT implemented: only the fixed text "Imagery © Google" is shown.',
    buildRequest: async ({ z, x, y }: TileCoordinates, signal: AbortSignal) => {
      const { token } = await sessionFor(signal);
      return {
        url: `${endpoint}/v1/2dtiles/${z}/${x}/${y}?session=${encodeURIComponent(token)}&key=${encodeURIComponent(options.key)}`,
      };
    },
    // An expired or unknown session: forget it and ask for a new one, once.
    shouldRetry: (status) => {
      if (status !== 400 && status !== 401) return false;
      session = null;
      return true;
    },
  };
}

export const SATELLITE_ADAPTERS = {
  esri: esriAdapter,
  mapbox: mapboxAdapter,
  maptiler: maptilerAdapter,
  google: googleAdapter,
} as const satisfies Record<SatelliteProvider, (options: AdapterOptions) => SatelliteAdapter>;
