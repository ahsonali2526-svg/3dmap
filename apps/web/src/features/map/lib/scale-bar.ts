/**
 * Scale-bar arithmetic. The engine reports ground metres per CSS pixel at the
 * centre of the screen; this picks a round length that fits and says how wide
 * to draw it.
 */

export type ScaleUnit = 'm' | 'km';

export interface ScaleBar {
  /** Ground length the bar stands for, in metres: 1, 2 or 5 times a power of ten. */
  meters: number;
  /** Width to draw, in CSS pixels. */
  widthPx: number;
  /** `meters` in the unit to print. */
  value: number;
  unit: ScaleUnit;
}

const STEPS = [5, 2, 1] as const;

/** The largest of 1, 2, 5 x 10^n that is not above `meters`. */
export function roundLengthDown(meters: number): number | null {
  if (!Number.isFinite(meters) || meters <= 0) return null;
  const magnitude = 10 ** Math.floor(Math.log10(meters));
  // Floating point: 10 ** Math.floor(Math.log10(1000)) can come out as 999.99... on some engines.
  for (const candidate of [magnitude * 10, magnitude]) {
    for (const step of STEPS) {
      const length = step * candidate;
      if (length <= meters * (1 + 1e-12)) return tidy(length);
    }
  }
  return tidy(magnitude / 2);
}

/** Remove binary noise such as 0.30000000000000004. */
function tidy(value: number): number {
  return Number(value.toPrecision(12));
}

/**
 * @param metersPerPixel ground metres per CSS pixel at the screen centre
 * @param maxWidthPx     the widest the bar may be drawn
 * @returns `null` when there is no meaningful scale (sky at the centre, or bad input)
 */
export function computeScaleBar(
  metersPerPixel: number | null,
  maxWidthPx: number,
): ScaleBar | null {
  if (metersPerPixel === null || !Number.isFinite(metersPerPixel) || metersPerPixel <= 0) {
    return null;
  }
  if (!Number.isFinite(maxWidthPx) || maxWidthPx <= 0) return null;
  const meters = roundLengthDown(metersPerPixel * maxWidthPx);
  if (meters === null) return null;
  const widthPx = meters / metersPerPixel;
  return meters >= 1000
    ? { meters, widthPx, value: tidy(meters / 1000), unit: 'km' }
    : { meters, widthPx, value: meters, unit: 'm' };
}

const EARTH_MEAN_RADIUS = 6_371_008.8;

/**
 * Great-circle distance in metres on a sphere of the Earth's mean radius
 * (haversine). Within 0.5 % of the ellipsoidal distance, which is ample for
 * checking a scale bar.
 */
export function haversineDistance(
  a: { lon: number; lat: number },
  b: { lon: number; lat: number },
): number {
  const toRad = Math.PI / 180;
  const dLat = (b.lat - a.lat) * toRad;
  const dLon = (b.lon - a.lon) * toRad;
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(a.lat * toRad) * Math.cos(b.lat * toRad) * Math.sin(dLon / 2) ** 2;
  return 2 * EARTH_MEAN_RADIUS * Math.asin(Math.min(1, Math.sqrt(h)));
}
