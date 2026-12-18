import { Readable, Transform } from 'node:stream';
import type { ReadableStream as WebReadableStream } from 'node:stream/web';
import {
  resolveFeatureStatus,
  type FeatureDisabledReason,
  type ProviderKeys,
  type SatelliteProvider,
} from '@pk3d/shared';
import type { AttributionLink } from '@pk3d/shared/contracts/map';
import { AppError, featureDisabled, notFound, upstreamError } from '../../errors';
import { SATELLITE_ADAPTERS, type AdapterOptions } from './adapters';
import { browserCacheControl } from './cache-control';
import type { FetchLike, SatelliteAdapter, TileCoordinates } from './types';

/** The deepest level any adapter serves; the route validates against the active adapter. */
export const SATELLITE_ABSOLUTE_MAX_ZOOM = 22;

const DEFAULT_TIMEOUT_MS = 10_000;
/** Imagery tiles are tens of kilobytes; anything near this is not a tile. */
const DEFAULT_MAX_TILE_BYTES = 8 * 1_048_576;

export interface SatelliteDescription {
  provider: SatelliteProvider;
  attribution: string;
  attributionLinks: readonly AttributionLink[];
  maxZoom: number;
  tileSize: 256 | 512;
}

export interface SatelliteTile {
  /** 304 when the browser's copy (If-None-Match) is still current. */
  status: 200 | 304;
  headers: Record<string, string>;
  /** `null` with 304. */
  body: Readable | null;
}

export interface SatelliteService {
  enabled: boolean;
  /** Why it is off; `null` when it is on. */
  reason: FeatureDisabledReason | null;
  /** The chosen provider, when one is chosen and has a key (on, or off for its terms). */
  provider: SatelliteProvider | null;
  /**
   * What the operator must know about the chosen provider: what was and was
   * not verified, and terms this build does not meet. `null` without a provider and key.
   */
  note: string | null;
  /** Free tiles per month on the chosen provider's plan; `null` when off. */
  freeTilesPerMonth: number | null;
  /** `null` when off. Safe to send to a browser. */
  describe: () => SatelliteDescription | null;
  /**
   * Fetch one tile from the provider and hand back a stream. Nothing is
   * stored. Throws `feature_disabled` (503) when off, `not_found` (404) when
   * the provider has no such tile, and `upstream_error` (502) for everything
   * else that goes wrong on the provider's side, including a timeout.
   */
  fetchTile: (
    tile: TileCoordinates,
    request?: { ifNoneMatch?: string | undefined; signal?: AbortSignal | undefined },
  ) => Promise<SatelliteTile>;
}

export interface SatelliteServiceOptions {
  fetch?: FetchLike;
  /** Replaces the provider's host (tests). */
  endpoint?: string;
  timeoutMs?: number;
  maxTileBytes?: number;
  /** Told about provider failures: `{ provider, status }` only, never a URL (it holds the key). */
  onUpstreamFailure?: (detail: {
    provider: SatelliteProvider;
    status: number | null;
    error?: unknown;
  }) => void;
}

function limitBytes(limit: number): Transform {
  let seen = 0;
  return new Transform({
    transform(chunk: Buffer, _encoding, callback) {
      seen += chunk.length;
      if (seen > limit) {
        callback(new Error('imagery tile exceeds the size limit'));
        return;
      }
      callback(null, chunk);
    },
  });
}

export function createSatelliteService(
  keys: ProviderKeys,
  options: SatelliteServiceOptions = {},
): SatelliteService {
  const status = resolveFeatureStatus('satellite_imagery', keys);
  const provider = keys.SATELLITE_PROVIDER;
  const key =
    provider === 'google' && (keys.SATELLITE_API_KEY ?? '').trim() === ''
      ? keys.GOOGLE_MAPS_API_KEY
      : keys.SATELLITE_API_KEY;

  const doFetch: FetchLike = options.fetch ?? ((input, init) => fetch(input, init));

  if (!status.enabled || provider === undefined || key === undefined) {
    // "No key" is the answer whenever no key is there, with or without a
    // provider chosen; "not configured" is left for a key without a provider.
    const reason =
      (key ?? keys.SATELLITE_API_KEY ?? '').trim() === ''
        ? 'missing_key'
        : (status.reason ?? 'missing_key');
    // A provider with a key that stays off for its terms: the adapter is
    // built only to read what it says about itself. It is never asked for a tile.
    const blocked =
      reason === 'terms_not_met' && provider !== undefined && key !== undefined
        ? SATELLITE_ADAPTERS[provider]({ key, fetch: doFetch })
        : null;
    return {
      enabled: false,
      reason,
      provider: blocked === null ? null : blocked.id,
      note:
        blocked === null
          ? null
          : `${blocked.verification} This provider stays off until SATELLITE_ALLOW_UNVERIFIED=true is set on the server.`,
      freeTilesPerMonth: null,
      describe: () => null,
      fetchTile: () => Promise.reject(featureDisabled('satellite_imagery', reason)),
    };
  }

  const adapterOptions: AdapterOptions = {
    key,
    fetch: doFetch,
    ...(options.endpoint === undefined ? {} : { endpoint: options.endpoint }),
  };
  const adapter: SatelliteAdapter = SATELLITE_ADAPTERS[provider](adapterOptions);
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const maxTileBytes = options.maxTileBytes ?? DEFAULT_MAX_TILE_BYTES;
  const failed = (statusCode: number | null, error?: unknown) => {
    options.onUpstreamFailure?.({
      provider,
      status: statusCode,
      ...(error === undefined ? {} : { error }),
    });
  };

  async function request(
    tile: TileCoordinates,
    ifNoneMatch: string | undefined,
    signal: AbortSignal,
  ): Promise<Response> {
    const upstream = await adapter.buildRequest(tile, signal);
    return doFetch(upstream.url, {
      method: 'GET',
      headers: {
        accept: 'image/*',
        ...upstream.headers,
        ...(ifNoneMatch === undefined ? {} : { 'if-none-match': ifNoneMatch }),
      },
      // A redirect could carry the key to another host.
      redirect: 'error',
      signal,
    });
  }

  return {
    enabled: true,
    reason: null,
    provider,
    note: adapter.verification,
    freeTilesPerMonth: adapter.freeTilesPerMonth,
    describe: () => ({
      provider,
      attribution: adapter.attribution,
      attributionLinks: adapter.attributionLinks,
      maxZoom: adapter.maxZoom,
      tileSize: adapter.tileSize,
    }),
    fetchTile: async (tile, incoming = {}) => {
      if (tile.z > adapter.maxZoom) throw notFound('No imagery at this zoom level.');
      const timeout = AbortSignal.timeout(timeoutMs);
      const signal =
        incoming.signal === undefined ? timeout : AbortSignal.any([timeout, incoming.signal]);

      let response: Response;
      try {
        response = await request(tile, incoming.ifNoneMatch, signal);
        if (
          !response.ok &&
          response.status !== 304 &&
          adapter.shouldRetry?.(response.status) === true
        ) {
          await response.body?.cancel();
          response = await request(tile, incoming.ifNoneMatch, signal);
        }
      } catch (error) {
        if (error instanceof AppError) throw error;
        failed(null, error);
        // The cause is kept out of the message: a fetch error can quote the URL, which holds the key.
        throw upstreamError(
          timeout.aborted
            ? 'The imagery provider did not answer in time.'
            : 'The imagery provider could not be reached.',
        );
      }

      const headers: Record<string, string> = {
        'cache-control': browserCacheControl(response.headers.get('cache-control'), adapter.cache),
      };
      const etag = response.headers.get('etag');
      if (etag !== null && etag.length <= 256) headers['etag'] = etag;

      if (response.status === 304) {
        await response.body?.cancel();
        return { status: 304, headers, body: null };
      }
      if (response.status === 404 || response.status === 204) {
        await response.body?.cancel();
        throw notFound('The imagery provider has no tile here.');
      }
      if (!response.ok || response.body === null) {
        await response.body?.cancel();
        failed(response.status);
        throw upstreamError(
          response.status === 401 || response.status === 403
            ? 'The imagery provider rejected the server key.'
            : response.status === 429
              ? 'The imagery provider is limiting requests for the server key.'
              : 'The imagery provider answered with an error.',
        );
      }
      const contentType = (response.headers.get('content-type') ?? '').split(';')[0]?.trim() ?? '';
      if (!/^image\/(jpeg|png|webp|avif)$/i.test(contentType)) {
        await response.body.cancel();
        failed(response.status);
        throw upstreamError('The imagery provider answered with something that is not an image.');
      }
      const declared = Number(response.headers.get('content-length'));
      if (Number.isFinite(declared) && declared > maxTileBytes) {
        await response.body.cancel();
        failed(response.status);
        throw upstreamError('The imagery provider answered with an oversized tile.');
      }

      headers['content-type'] = contentType.toLowerCase();
      const source = Readable.fromWeb(response.body as WebReadableStream<Uint8Array>);
      const limited = limitBytes(maxTileBytes);
      source.on('error', (error) => limited.destroy(error));
      return { status: 200, headers, body: source.pipe(limited) };
    },
  };
}
