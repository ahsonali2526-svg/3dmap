import { createHash } from 'node:crypto';
import { readFile, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { z } from 'zod';
import type { GeodataLoad } from '@pk3d/db';
import {
  attributionLinkSchema,
  MAP_LAYER_IDS,
  type BasemapConfig,
  type Bounds,
  type MapConfigResponse,
  type MapLayerConfig,
  type MapLayerId,
  type TerrainConfig,
} from '@pk3d/shared/contracts/map';
import type { SatelliteService } from '../../providers/satellite/service';
import type { FetchLike } from '../../providers/satellite/types';

/**
 * A box that frames Pakistan for the "home" view. It is a camera target, not
 * a boundary, and makes no statement about borders.
 */
export const PAKISTAN_VIEW: Bounds = [60.5, 23.4, 77.9, 37.2];

/** Commands shown to the operator when something has not been built (run from the repository root). */
export const BUILD_COMMANDS = {
  terrain: 'bash pipeline/terrain/run_all.sh',
  osm: 'bash pipeline/osm/build.sh',
} as const;

/** Layer data is built by a pipeline and loaded into the database by the migrate job. */
export const LAYER_BUILD_COMMANDS: Record<MapLayerId, string> = {
  places: 'bash pipeline/places/build.sh',
  boundaries: 'bash pipeline/boundaries/build.sh',
};

/** Where things are, relative to the data directory (see docs/DEPLOYMENT.md). */
const MESH_DIR = 'terrain/tiles/mesh';
const RELIEF_DIR = 'terrain/tiles/relief';

const PROBE_TIMEOUT_MS = 3_000;
const MAX_JSON_BYTES = 8 * 1_048_576;

const layerJsonSchema = z.object({
  format: z.string(),
  tiles: z.array(z.string()).min(1),
  attribution: z.string().max(2000).default(''),
  description: z.string().max(2000).default(''),
  maxzoom: z.number().int().min(0).max(24),
});

const boundsTuple = z.tuple([z.number(), z.number(), z.number(), z.number()]);

const reliefJsonSchema = z.object({
  attribution: z.string().max(2000).default(''),
  minzoom: z.number().int().min(0).max(24),
  maxzoom: z.number().int().min(0).max(24),
  tileSize: z.union([z.literal(256), z.literal(512)]).default(256),
  format: z
    .string()
    .regex(/^[a-z0-9]{2,5}$/)
    .default('webp'),
  worldMaxzoom: z.number().int().min(0).max(24).optional(),
  regionBounds: boundsTuple.optional(),
});

const manifestSchema = z.object({
  // The fingerprint of the styles and data (infra/tiles/fingerprint.mjs): the
  // only form of version the tile service accepts in an address.
  version: z.string().regex(/^[0-9a-f]{12}$/),
  styles: z.array(z.string()),
  minzoom: z.number().int().min(0).max(24),
  maxzoom: z.number().int().min(0).max(24),
  tileSize: z.union([z.literal(256), z.literal(512)]).default(256),
  world: z.object({ maxzoom: z.number().int().min(0).max(24) }).optional(),
  detail: z.object({ bbox: boundsTuple }).optional(),
  attribution: z.object({
    text: z.string().max(1000),
    lowZoomNote: z.string().max(500).optional(),
    // A link that does not pass the contract's check is dropped, not fatal.
    links: z
      .array(z.unknown())
      .max(32)
      .optional()
      .transform((links) =>
        (links ?? []).flatMap((link) => {
          const parsed = attributionLinkSchema.safeParse(link);
          return parsed.success ? [parsed.data] : [];
        }),
      ),
  }),
});

export interface MapConfigServiceOptions {
  /** Directory that holds `terrain/` and `tiles/` (the repository's `data/`). */
  dataDir: string;
  /** Base URL of the raster tile service, e.g. `http://tiles:8080`. `undefined`: there is none. */
  tilesUrl: string | undefined;
  satellite: SatelliteService;
  /** How long one answer is reused. */
  ttlMs?: number;
  fetch?: FetchLike;
  now?: () => number;
  /** What geodata is loaded in the database (search gazetteer, boundaries). Default: none. */
  geodata?: () => Promise<GeodataLoad[]>;
  /** Told why something is reported as not built (once per refresh). */
  onProblem?: (what: 'terrain' | 'relief' | 'basemap' | 'layers', detail: string) => void;
}

export interface MapConfigService {
  /** Current config; computed at most once per `ttlMs`, however many requests arrive. */
  get: () => Promise<MapConfigResponse>;
}

interface JsonFile {
  value: unknown;
  /** Changes whenever the file's bytes change: used as a cache-busting path segment. */
  version: string;
}

async function readJsonFile(path: string): Promise<JsonFile | null> {
  try {
    const info = await stat(path);
    if (!info.isFile() || info.size > MAX_JSON_BYTES) return null;
    const bytes = await readFile(path);
    const hash = createHash('sha256').update(bytes).digest('hex').slice(0, 12);
    return { value: JSON.parse(bytes.toString('utf8')) as unknown, version: `v-${hash}` };
  } catch {
    return null;
  }
}

/** The file's bytes, or null when it is missing, not a file or larger than the JSON limit. */
async function readSmallFile(path: string): Promise<Buffer | null> {
  try {
    const info = await stat(path);
    if (!info.isFile() || info.size > MAX_JSON_BYTES) return null;
    return await readFile(path);
  } catch {
    return null;
  }
}

function describe(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export function createMapConfigService(options: MapConfigServiceOptions): MapConfigService {
  const { dataDir, satellite } = options;
  const tilesUrl = options.tilesUrl?.replace(/\/+$/, '');
  const ttlMs = options.ttlMs ?? 15_000;
  const now = options.now ?? Date.now;
  const doFetch: FetchLike = options.fetch ?? ((input, init) => fetch(input, init));
  const problem = options.onProblem ?? (() => undefined);

  async function terrain(): Promise<TerrainConfig> {
    const off: TerrainConfig = {
      url: '/terrain',
      attribution: '',
      maxZoom: 0,
      available: false,
      coverageNote: '',
      buildCommand: BUILD_COMMANDS.terrain,
    };
    const file = await readJsonFile(join(dataDir, MESH_DIR, 'layer.json'));
    if (file === null) {
      problem('terrain', `no readable ${MESH_DIR}/layer.json in the data directory`);
      return off;
    }
    const layer = layerJsonSchema.safeParse(file.value);
    if (!layer.success || !layer.data.format.startsWith('quantized-mesh')) {
      problem('terrain', `${MESH_DIR}/layer.json is not a quantized-mesh layer description`);
      return off;
    }
    // geoid.json is served under the same address, so its bytes are part of the
    // version too: a new geoid grid must not be hidden behind a year-long cache.
    const geoidBytes = await readSmallFile(join(dataDir, MESH_DIR, 'geoid.json'));
    const hasGeoid = geoidBytes !== null;
    const version =
      geoidBytes === null
        ? file.version
        : `v-${createHash('sha256').update(file.version).update(geoidBytes).digest('hex').slice(0, 12)}`;
    const base = `/terrain/${version}`;
    return {
      url: base,
      attribution: layer.data.attribution,
      maxZoom: layer.data.maxzoom,
      available: true,
      coverageNote: layer.data.description,
      ...(hasGeoid ? { geoidUrl: `${base}/geoid.json` } : {}),
    };
  }

  async function relief(): Promise<BasemapConfig> {
    const off = (): BasemapConfig => ({
      id: 'terrain',
      available: false,
      reason: 'not_built',
      urlTemplate: '/tiles/relief/{z}/{x}/{y}.webp',
      minZoom: 0,
      maxZoom: 0,
      attribution: '',
      tileSize: 256,
      buildCommand: BUILD_COMMANDS.terrain,
    });
    const file = await readJsonFile(join(dataDir, RELIEF_DIR, 'tilejson.json'));
    if (file === null) {
      problem('relief', `no readable ${RELIEF_DIR}/tilejson.json in the data directory`);
      return off();
    }
    const parsed = reliefJsonSchema.safeParse(file.value);
    if (!parsed.success || parsed.data.minzoom > parsed.data.maxzoom) {
      problem('relief', `${RELIEF_DIR}/tilejson.json is not usable`);
      return off();
    }
    const info = parsed.data;
    const [west, south, east, north] = info.regionBounds ?? [0, 0, 0, 0];
    const regional =
      info.worldMaxzoom !== undefined &&
      info.regionBounds !== undefined &&
      info.worldMaxzoom < info.maxzoom &&
      west < east &&
      south < north;
    return {
      id: 'terrain',
      available: true,
      urlTemplate: `/tiles/relief/${file.version}/{z}/{x}/{y}.${info.format}`,
      minZoom: info.minzoom,
      maxZoom: info.maxzoom,
      attribution: info.attribution,
      tileSize: info.tileSize,
      ...(regional && info.worldMaxzoom !== undefined && info.regionBounds !== undefined
        ? { worldMaxZoom: info.worldMaxzoom, detailBounds: info.regionBounds }
        : {}),
    };
  }

  /**
   * Streets and Dark are available only when the tile service answers its
   * manifest AND actually draws a tile of that style: a manifest on disk with
   * a renderer that is down would otherwise be reported as working.
   */
  async function osm(): Promise<BasemapConfig[]> {
    const styles = ['streets', 'dark'] as const;
    const off = (id: (typeof styles)[number]): BasemapConfig => ({
      id,
      available: false,
      reason: 'not_built',
      urlTemplate: `/tiles/basemap/unbuilt/${id}/{z}/{x}/{y}.png`,
      minZoom: 0,
      maxZoom: 0,
      attribution: '',
      tileSize: 256,
      buildCommand: BUILD_COMMANDS.osm,
    });
    if (tilesUrl === undefined) {
      problem('basemap', 'no tile service is configured (TILES_URL)');
      return styles.map(off);
    }
    let manifest: z.infer<typeof manifestSchema>;
    try {
      const response = await doFetch(`${tilesUrl}/tiles/basemap/manifest.json`, {
        signal: AbortSignal.timeout(PROBE_TIMEOUT_MS),
      });
      if (!response.ok) {
        await response.body?.cancel();
        throw new Error(`manifest answered ${response.status}`);
      }
      manifest = manifestSchema.parse(await response.json());
    } catch (error) {
      problem('basemap', `tile service manifest unavailable: ${describe(error)}`);
      return styles.map(off);
    }

    return Promise.all(
      styles.map(async (id): Promise<BasemapConfig> => {
        if (!manifest.styles.includes(id)) return off(id);
        const base = `/tiles/basemap/${manifest.version}/${id}`;
        try {
          const probe = await doFetch(`${tilesUrl}${base}/0/0/0.png`, {
            signal: AbortSignal.timeout(PROBE_TIMEOUT_MS),
          });
          await drain(probe);
          if (probe.status === 404) {
            // The renderer answers only for the fingerprint of the files it has loaded.
            throw new Error(
              `the tile service does not hold version ${manifest.version}: the renderer is still restarting, or the manifest is older than the styles or data (run "bash pipeline/osm/06-manifest.sh")`,
            );
          }
          if (!probe.ok) throw new Error(`answered ${probe.status}`);
        } catch (error) {
          problem('basemap', `tile service cannot draw "${id}": ${describe(error)}`);
          return off(id);
        }
        const worldMax = manifest.world?.maxzoom;
        const detail = manifest.detail?.bbox;
        const regional =
          worldMax !== undefined &&
          detail !== undefined &&
          worldMax < manifest.maxzoom &&
          detail[0] < detail[2] &&
          detail[1] < detail[3]
            ? { worldMaxZoom: worldMax, detailBounds: detail }
            : {};
        const note = manifest.attribution.lowZoomNote;
        const attribution =
          note === undefined ? manifest.attribution.text : `${manifest.attribution.text}. ${note}`;
        const links = manifest.attribution.links.filter((link) => attribution.includes(link.text));
        return {
          id,
          available: true,
          // WebP: the renderer draws the same picture as PNG at about a third
          // of the bytes (measured on a zoom 9 @2x tile: 50 kB against 145 kB).
          urlTemplate: `${base}/{z}/{x}/{y}.webp`,
          retinaUrlTemplate: `${base}/{z}/{x}/{y}@2x.webp`,
          minZoom: manifest.minzoom,
          maxZoom: manifest.maxzoom,
          attribution,
          ...(links.length > 0 ? { attributionLinks: links } : {}),
          tileSize: manifest.tileSize,
          ...regional,
        };
      }),
    );
  }

  function satelliteBasemap(): BasemapConfig {
    const info = satellite.describe();
    return {
      id: 'satellite',
      available: info !== null,
      // The contract has one word for "needs a key", whether the key or the
      // provider choice is missing, and another for a provider that has its
      // key but stays off because this build does not meet its terms.
      ...(info === null
        ? {
            reason:
              satellite.reason === 'terms_not_met'
                ? ('provider_terms' as const)
                : ('missing_key' as const),
          }
        : {}),
      urlTemplate: '/api/imagery/satellite/{z}/{x}/{y}',
      minZoom: 0,
      maxZoom: info?.maxZoom ?? 0,
      attribution: info?.attribution ?? '',
      ...(info !== null && info.attributionLinks.length > 0
        ? { attributionLinks: [...info.attributionLinks] }
        : {}),
      tileSize: info?.tileSize ?? 256,
    };
  }

  async function layers(): Promise<MapLayerConfig[]> {
    let loads: GeodataLoad[] = [];
    try {
      loads = (await options.geodata?.()) ?? [];
    } catch (error) {
      // The map still works without layers; the panel says they are not built.
      options.onProblem?.('layers', describe(error));
    }
    return MAP_LAYER_IDS.map((id): MapLayerConfig => {
      const load = loads.find((entry) => entry.kind === id);
      if (load === undefined) {
        return {
          id,
          available: false,
          reason: 'not_built',
          buildCommand: LAYER_BUILD_COMMANDS[id],
          dataset: null,
        };
      }
      return {
        id,
        available: true,
        dataset: {
          id: load.dataset,
          title: load.title,
          status: load.status,
          version: load.version,
          records: load.records,
          loadedAt: load.loadedAt,
        },
        ...(load.attribution === null ? {} : { attribution: load.attribution }),
      };
    });
  }

  async function compute(): Promise<MapConfigResponse> {
    const [terrainConfig, reliefConfig, osmConfigs, layerConfigs] = await Promise.all([
      terrain(),
      relief(),
      osm(),
      layers(),
    ]);
    return {
      terrain: terrainConfig,
      basemaps: [reliefConfig, satelliteBasemap(), ...osmConfigs],
      bounds: { pakistan: PAKISTAN_VIEW },
      layers: layerConfigs,
    };
  }

  let cached: { at: number; value: MapConfigResponse } | null = null;
  let pending: Promise<MapConfigResponse> | null = null;

  return {
    get: () => {
      if (cached !== null && now() - cached.at < ttlMs) return Promise.resolve(cached.value);
      pending ??= compute()
        .then((value) => {
          cached = { at: now(), value };
          return value;
        })
        .finally(() => {
          pending = null;
        });
      return pending;
    },
  };
}

/** Drain a probe response so its connection can be reused. */
async function drain(response: Response): Promise<void> {
  await response.arrayBuffer();
}
