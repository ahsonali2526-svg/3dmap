import { basemapIdSchema, DEFAULT_BASEMAP_ID, type BasemapId } from '@pk3d/shared/contracts/map';
import { z } from 'zod';
import { LAYER_ID_PATTERN } from '@/engine/layer-registry';
import type { ActiveLayer, CameraView } from '@/engine/types';
import { normalizeHeading, normalizeLongitude } from '@/engine/view-math';

/**
 * The part of the map that a link reproduces, and its text form.
 *
 * WHERE: the URL fragment (`#...`), not the query string.
 * - The fragment is never sent to the server, so the view a person is looking
 *   at does not end up in access logs, and every map link is the same HTTP
 *   request (one cached `index.html`, one service-worker navigation entry).
 * - It changes many times a minute while the map moves; the query string
 *   stays free for things the server or router acts on (`?next=`, `?debug=1`).
 * - docs/ARCHITECTURE.md, section 4, already fixes "serialises it to the hash".
 *
 * FORM: `#v=lon,lat,height[,heading[,pitch[,roll]]]&b=basemap&x=exaggeration&l=id~opacity,id`
 * - `v`  camera: degrees with 6 decimals at most (0.1 m), height in metres
 *        with one decimal, angles with 2 decimals. Trailing angles that are
 *        at their defaults (heading 0, pitch -90, roll 0) are left out.
 * - `b`  basemap id; left out for the default.
 * - `x`  terrain exaggeration, 1..5; left out for 1.
 * - `l`  layers, bottom first; `~opacity` (0..1, 2 decimals) is left out for 1.
 * Keys are always written in that order and numbers without trailing zeros,
 * so the same state always gives the same text.
 */

export const EXAGGERATION_MIN = 1;
export const EXAGGERATION_MAX = 5;
export const EXAGGERATION_STEP = 0.1;
export const DEFAULT_EXAGGERATION = 1;

/** Lowest and highest camera a link may carry (the engine has its own, tighter limits). */
const HEIGHT_MIN = -500;
const HEIGHT_MAX = 100_000_000;

const MAX_LAYERS = 64;

export interface MapUrlState {
  /** `null`: no view in the link; the map opens on its home view. */
  view: CameraView | null;
  basemap: BasemapId;
  exaggeration: number;
  layers: ActiveLayer[];
}

export const DEFAULT_MAP_URL_STATE: MapUrlState = {
  view: null,
  basemap: DEFAULT_BASEMAP_ID,
  exaggeration: DEFAULT_EXAGGERATION,
  layers: [],
};

const DEFAULT_HEADING = 0;
const DEFAULT_PITCH = -90;
const DEFAULT_ROLL = 0;

/** Only plain decimal numbers: no exponents, hex, "Infinity" or blank strings (which `Number` would accept). */
const DECIMAL = /^-?(?:\d+\.?\d*|\.\d+)$/;

const numberText = z
  .string()
  .regex(DECIMAL)
  .transform((text) => Number(text))
  .pipe(z.number());

const viewSchema = z
  .tuple([
    numberText.pipe(z.number().min(-180).max(180)),
    numberText.pipe(z.number().min(-90).max(90)),
    numberText.pipe(z.number().min(HEIGHT_MIN).max(HEIGHT_MAX)),
  ])
  .rest(numberText)
  .refine((parts) => parts.length <= 6)
  .transform(([lon, lat, height, heading, pitch, roll]) => ({
    lon,
    lat,
    height,
    heading: heading ?? DEFAULT_HEADING,
    pitch: pitch ?? DEFAULT_PITCH,
    roll: roll ?? DEFAULT_ROLL,
  }))
  .pipe(
    z.object({
      lon: z.number(),
      lat: z.number(),
      height: z.number(),
      heading: z.number().min(-360).max(360),
      pitch: z.number().min(-90).max(90),
      roll: z.number().min(-180).max(180),
    }),
  );

const exaggerationSchema = numberText.pipe(z.number().min(EXAGGERATION_MIN).max(EXAGGERATION_MAX));

const layerSchema = z
  .string()
  .transform((text) => {
    const [id = '', opacity, ...rest] = text.split('~');
    const extra: 0 | 1 = rest.length === 0 ? 0 : 1;
    return opacity === undefined ? { id, extra } : { id, opacity, extra };
  })
  .pipe(
    z.object({
      id: z.string().regex(LAYER_ID_PATTERN),
      opacity: numberText.pipe(z.number().min(0).max(1)).optional(),
      extra: z.literal(0),
    }),
  )
  .transform(({ id, opacity }) => ({ id, opacity: opacity ?? 1 }));

function round(value: number, decimals: number): number {
  const rounded = Number(value.toFixed(decimals));
  return rounded === 0 ? 0 : rounded;
}

/** Shortest decimal text of a number already rounded: no exponent, no trailing zeros. */
function text(value: number, decimals: number): string {
  const fixed = round(value, decimals).toFixed(decimals);
  return fixed.includes('.') ? fixed.replace(/\.?0+$/, '') : fixed;
}

/** The view as the URL stores it: rounded to the URL's precision and wrapped into range. */
export function canonicalView(view: CameraView): CameraView {
  const heading = round(normalizeHeading(view.heading), 2);
  const lon = round(normalizeLongitude(view.lon), 6);
  return {
    lon: lon === -180 ? 180 : lon,
    lat: round(Math.min(90, Math.max(-90, view.lat)), 6),
    height: round(Math.min(HEIGHT_MAX, Math.max(HEIGHT_MIN, view.height)), 1),
    heading: heading === 360 ? 0 : heading,
    pitch: round(Math.min(90, Math.max(-90, view.pitch)), 2),
    roll: round(normalizeLongitude(view.roll), 2),
  };
}

/** Whether two views are the same link (equal at the URL's precision). */
export function sameView(a: CameraView | null, b: CameraView | null): boolean {
  if (a === null || b === null) return a === b;
  return serializeView(a) === serializeView(b);
}

/** Shortest way round between two angles, in degrees. */
function angleBetween(a: number, b: number): number {
  const difference = Math.abs(a - b) % 360;
  return difference > 180 ? 360 - difference : difference;
}

/**
 * Whether the camera is still where a link put it. Looser than `sameView`:
 * setting a camera and reading it back goes through trigonometry and can come
 * out a rounding step away, which must not count as "the person moved the map".
 * Tolerances: about 0.3 m on the ground, 0.3 m (or 1 part in a million) in
 * height, 0.03 degrees in direction. Looking straight down, heading and roll
 * turn the picture the same way, so only their sum is compared.
 */
export function nearlySameView(a: CameraView, b: CameraView): boolean {
  const heightTolerance = Math.max(0.3, Math.abs(a.height) * 1e-6);
  if (Math.abs(a.lat - b.lat) > 3e-6) return false;
  if (angleBetween(a.lon, b.lon) * Math.cos((a.lat * Math.PI) / 180) > 3e-6) return false;
  if (Math.abs(a.height - b.height) > heightTolerance) return false;
  if (Math.abs(a.pitch - b.pitch) > 0.03) return false;
  const straightDown = a.pitch < -89.9 && b.pitch < -89.9;
  if (straightDown) return angleBetween(a.heading - a.roll, b.heading - b.roll) <= 0.03;
  return angleBetween(a.heading, b.heading) <= 0.03 && angleBetween(a.roll, b.roll) <= 0.03;
}

function serializeView(view: CameraView): string {
  const v = canonicalView(view);
  const parts = [text(v.lon, 6), text(v.lat, 6), text(v.height, 1)];
  const angles = [
    { value: v.heading, fallback: DEFAULT_HEADING },
    { value: v.pitch, fallback: DEFAULT_PITCH },
    { value: v.roll, fallback: DEFAULT_ROLL },
  ];
  let last = angles.length - 1;
  while (last >= 0 && angles[last]?.value === angles[last]?.fallback) last -= 1;
  for (let index = 0; index <= last; index += 1) parts.push(text(angles[index]?.value ?? 0, 2));
  return parts.join(',');
}

function canonicalLayers(layers: readonly ActiveLayer[]): ActiveLayer[] {
  const seen = new Set<string>();
  const result: ActiveLayer[] = [];
  for (const layer of layers) {
    if (!LAYER_ID_PATTERN.test(layer.id) || seen.has(layer.id)) continue;
    if (!Number.isFinite(layer.opacity)) continue;
    seen.add(layer.id);
    result.push({ id: layer.id, opacity: round(Math.min(1, Math.max(0, layer.opacity)), 2) });
    if (result.length === MAX_LAYERS) break;
  }
  return result;
}

/**
 * State to fragment text, without the leading `#`. Empty for the default
 * state. Out-of-range values are clamped, so the result always parses back.
 */
export function serializeMapUrlState(state: MapUrlState): string {
  const parts: string[] = [];
  if (state.view !== null && Object.values(state.view).every(Number.isFinite)) {
    parts.push(`v=${serializeView(state.view)}`);
  }
  if (state.basemap !== DEFAULT_BASEMAP_ID) parts.push(`b=${state.basemap}`);

  const exaggeration = Number.isFinite(state.exaggeration)
    ? round(Math.min(EXAGGERATION_MAX, Math.max(EXAGGERATION_MIN, state.exaggeration)), 2)
    : DEFAULT_EXAGGERATION;
  if (exaggeration !== DEFAULT_EXAGGERATION) parts.push(`x=${text(exaggeration, 2)}`);

  const layers = canonicalLayers(state.layers);
  if (layers.length > 0) {
    parts.push(
      `l=${layers
        .map((layer) => (layer.opacity === 1 ? layer.id : `${layer.id}~${text(layer.opacity, 2)}`))
        .join(',')}`,
    );
  }
  return parts.join('&');
}

export interface ParseOptions {
  /** When given, layers that are not in this set are dropped (old links to layers that no longer exist). */
  knownLayerIds?: ReadonlySet<string>;
}

/**
 * Fragment text (with or without `#`) to state. Never throws: each field is
 * validated on its own and falls back to its default when it is missing or
 * wrong, so one bad value does not discard the rest of a link.
 */
export function parseMapUrlState(fragment: string, options: ParseOptions = {}): MapUrlState {
  const raw = fragment.startsWith('#') ? fragment.slice(1) : fragment;
  // Far longer than any link this app writes: do not spend time on it.
  if (raw.length > 4096) return { ...DEFAULT_MAP_URL_STATE, layers: [] };

  let params: URLSearchParams;
  try {
    params = new URLSearchParams(raw);
  } catch {
    return { ...DEFAULT_MAP_URL_STATE, layers: [] };
  }

  const view = viewSchema.safeParse((params.get('v') ?? '').split(','));
  const basemap = basemapIdSchema.safeParse(params.get('b'));
  const exaggeration = exaggerationSchema.safeParse(params.get('x') ?? '');

  const layers: ActiveLayer[] = [];
  const layerText = params.get('l');
  if (layerText !== null && layerText !== '') {
    for (const item of layerText.split(',').slice(0, MAX_LAYERS * 4)) {
      const parsed = layerSchema.safeParse(item);
      if (!parsed.success) continue;
      if (options.knownLayerIds !== undefined && !options.knownLayerIds.has(parsed.data.id)) {
        continue;
      }
      layers.push(parsed.data);
    }
  }

  return {
    view: view.success ? canonicalView(view.data) : null,
    basemap: basemap.success ? basemap.data : DEFAULT_BASEMAP_ID,
    exaggeration: exaggeration.success ? round(exaggeration.data, 2) : DEFAULT_EXAGGERATION,
    layers: canonicalLayers(layers),
  };
}

/** The canonical text of whatever a fragment means (used to tell "our own write" from a real change). */
export function canonicalFragment(fragment: string, options: ParseOptions = {}): string {
  return serializeMapUrlState(parseMapUrlState(fragment, options));
}
