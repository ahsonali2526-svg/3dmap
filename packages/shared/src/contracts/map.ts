import { z } from 'zod';

/**
 * `GET /api/map/config`: everything the web map needs to know about the
 * self-hosted terrain and the basemaps before it draws anything.
 *
 * Rules the API side must keep:
 * - Every URL is on OUR origin (a path, or an absolute URL of this
 *   deployment). The browser never talks to a tile provider directly; the
 *   satellite basemap is a proxy route that holds the key on the server.
 * - A basemap that cannot be shown is still listed, with `available: false`
 *   and a `reason`; the UI then shows it disabled ("Add a key to enable" for
 *   `missing_key`). Nothing is substituted in its place.
 * - `attribution` is the legal credit text and is shown verbatim;
 *   `attributionLinks` names the parts of it that the licence wants linked.
 */
export const MAP_CONFIG_PATH = '/api/map/config';

export const BASEMAP_IDS = ['terrain', 'satellite', 'streets', 'dark'] as const;

export type BasemapId = (typeof BASEMAP_IDS)[number];

export const basemapIdSchema = z.enum(BASEMAP_IDS);

/** The basemap a new visitor sees. */
export const DEFAULT_BASEMAP_ID: BasemapId = 'terrain';

/**
 * Why a basemap is off.
 * - `missing_key`: it needs a provider key that the server does not have.
 * - `not_built`: its tiles have not been generated on this deployment.
 * - `provider_terms`: the key is there, but this build does not meet the
 *   provider's terms and the operator has not overridden that.
 */
export const BASEMAP_UNAVAILABLE_REASONS = ['missing_key', 'not_built', 'provider_terms'] as const;

export type BasemapUnavailableReason = (typeof BASEMAP_UNAVAILABLE_REASONS)[number];

export const basemapUnavailableReasonSchema = z.enum(BASEMAP_UNAVAILABLE_REASONS);

/** `[west, south, east, north]` in degrees (WGS 84). */
export const boundsSchema = z
  .tuple([
    z.number().min(-180).max(180),
    z.number().min(-90).max(90),
    z.number().min(-180).max(180),
    z.number().min(-90).max(90),
  ])
  .refine(([west, south, east, north]) => west < east && south < north, {
    error: 'bounds must be [west, south, east, north] with west < east and south < north',
  });

export type Bounds = z.infer<typeof boundsSchema>;

const zoomSchema = z.number().int().min(0).max(24);

/**
 * A same-origin path ("/terrain") or an absolute http(s) URL. Relative paths
 * without a leading slash, protocol-relative URLs and other schemes are
 * rejected so a bad config cannot point the map at an arbitrary host by accident.
 */
const urlSchema = z
  .string()
  .min(1)
  .max(2048)
  .refine((value) => /^\/(?!\/)/.test(value) || /^https?:\/\//i.test(value), {
    error: 'must be a path starting with "/" or an http(s) URL',
  });

/** An XYZ tile URL with `{z}`, `{x}` and `{y}` placeholders (Web Mercator, y from the top). */
const tileTemplateSchema = urlSchema.refine(
  (value) => ['{z}', '{x}', '{y}'].every((token) => value.includes(token)),
  { error: 'tile URL template must contain {z}, {x} and {y}' },
);

/**
 * A part of an `attribution` text that must be shown as a link to its source
 * (OpenStreetMap's copyright page, for instance). `text` occurs verbatim in
 * the `attribution` it belongs to; the UI turns that occurrence into a link
 * and shows everything else as plain text. Exports keep the plain text.
 * The one place where the map points at another origin, so: https only.
 */
export const attributionLinkSchema = z.object({
  text: z.string().min(1).max(200),
  url: z
    .string()
    .max(500)
    .refine((value) => /^https:\/\/[a-z0-9.-]+(\/[^\s"'<>]*)?$/i.test(value), {
      error: 'must be an https URL',
    }),
});

export type AttributionLink = z.infer<typeof attributionLinkSchema>;

const attributionLinksSchema = z.array(attributionLinkSchema).max(8);

export const terrainConfigSchema = z.object({
  /** Base URL of the quantized-mesh tileset; `<url>/layer.json` must exist. */
  url: urlSchema,
  attribution: z.string().max(2000),
  /** Optional: the parts of `attribution` that are links. */
  attributionLinks: attributionLinksSchema.optional(),
  /** Deepest level that holds real data; the engine upsamples beyond it. */
  maxZoom: zoomSchema,
  /** `false`: the tiles are not on this deployment. The globe is then drawn flat, and the UI says so. */
  available: z.boolean(),
  /** Plain-language statement of where the terrain is detailed and where it is not. */
  coverageNote: z.string().max(2000),
  /**
   * Optional. URL of the geoid grid written by the terrain pipeline
   * (`geoid.json`), used to turn ellipsoidal heights into heights above sea
   * level. Without it the UI labels elevations as "above the ellipsoid".
   */
  geoidUrl: urlSchema.optional(),
  /**
   * Optional, when `available` is `false`: the command (run from the
   * repository root on the server) that builds the tiles. Shown verbatim.
   */
  buildCommand: z.string().max(300).optional(),
});

export type TerrainConfig = z.infer<typeof terrainConfigSchema>;

export const basemapConfigSchema = z
  .object({
    id: basemapIdSchema,
    available: z.boolean(),
    /** Set exactly when `available` is `false`. */
    reason: basemapUnavailableReasonSchema.optional(),
    urlTemplate: tileTemplateSchema,
    /** Tiles with twice the pixels on the same grid (for example `@2x`), for high-density screens. */
    retinaUrlTemplate: tileTemplateSchema.optional(),
    minZoom: zoomSchema,
    maxZoom: zoomSchema,
    attribution: z.string().max(2000),
    /** Optional: the parts of `attribution` that are links. */
    attributionLinks: attributionLinksSchema.optional(),
    /** Edge of a standard tile in pixels (retina tiles are twice this). */
    tileSize: z.union([z.literal(256), z.literal(512)]),
    /**
     * Optional, for tile sets that are detailed only inside one region: levels
     * above `worldMaxZoom` exist only for tiles that intersect `detailBounds`.
     * The engine then never asks for a tile that does not exist. Give both or neither.
     */
    worldMaxZoom: zoomSchema.optional(),
    detailBounds: boundsSchema.optional(),
    /**
     * Optional, with `reason: 'not_built'`: the command (run from the
     * repository root on the server) that builds the tiles. Shown verbatim.
     */
    buildCommand: z.string().max(300).optional(),
  })
  .refine((basemap) => basemap.available === (basemap.reason === undefined), {
    error: 'reason must be set when the basemap is unavailable and omitted when it is available',
    path: ['reason'],
  })
  .refine((basemap) => basemap.minZoom <= basemap.maxZoom, {
    error: 'minZoom must not exceed maxZoom',
    path: ['minZoom'],
  })
  .refine(
    (basemap) => (basemap.worldMaxZoom === undefined) === (basemap.detailBounds === undefined),
    { error: 'worldMaxZoom and detailBounds go together', path: ['worldMaxZoom'] },
  )
  .refine(
    (basemap) => basemap.worldMaxZoom === undefined || basemap.worldMaxZoom < basemap.maxZoom,
    {
      error: 'worldMaxZoom must be below maxZoom',
      path: ['worldMaxZoom'],
    },
  );

export type BasemapConfig = z.infer<typeof basemapConfigSchema>;

/**
 * Data layers this deployment can draw over the basemap. Like basemaps,
 * every layer the product has is listed, built or not, so the layers panel
 * can say "not built" instead of hiding it.
 */
export const MAP_LAYER_IDS = ['places', 'boundaries'] as const;

export type MapLayerId = (typeof MAP_LAYER_IDS)[number];

export const mapLayerConfigSchema = z.object({
  id: z.enum(MAP_LAYER_IDS),
  available: z.boolean(),
  /** Set when `available` is false. */
  reason: z.enum(['not_built']).optional(),
  /** The command that builds the data, for an operator reading the panel. */
  buildCommand: z.string().optional(),
  /** The dataset that is loaded; the UI shows its title on the map. */
  dataset: z
    .object({
      id: z.string(),
      title: z.string(),
      /** `provisional` until the operator names the official boundary dataset. */
      status: z.enum(['provisional', 'official', 'reference']),
      version: z.string(),
      records: z.number().int().nonnegative(),
      loadedAt: z.iso.datetime(),
    })
    .nullable(),
  attribution: z.string().optional(),
});

export type MapLayerConfig = z.infer<typeof mapLayerConfigSchema>;

export const mapConfigResponseSchema = z.object({
  terrain: terrainConfigSchema,
  /** One entry per basemap the product has, available or not; ids are unique. */
  basemaps: z
    .array(basemapConfigSchema)
    .max(BASEMAP_IDS.length)
    .refine((list) => new Set(list.map((basemap) => basemap.id)).size === list.length, {
      error: 'basemap ids must be unique',
    }),
  bounds: z.object({
    /** The "home" view. */
    pakistan: boundsSchema,
  }),
  /** One entry per data layer the product has (servers before Phase 2 send none). */
  layers: z.array(mapLayerConfigSchema).max(MAP_LAYER_IDS.length).default([]),
});

export type MapConfigResponse = z.infer<typeof mapConfigResponseSchema>;
