/**
 * Coordinate text. Digits are always Western (0-9) and the hemisphere letters
 * are N/S/E/W in every interface language: coordinates are copied into other
 * tools, and that is the form those tools read.
 */

export const COORDINATE_FORMATS = ['dd', 'dms'] as const;

/** `dd`: decimal degrees. `dms`: degrees, minutes, seconds. */
export type CoordinateFormat = (typeof COORDINATE_FORMATS)[number];

export function isCoordinateFormat(value: unknown): value is CoordinateFormat {
  return typeof value === 'string' && (COORDINATE_FORMATS as readonly string[]).includes(value);
}

type Axis = 'lat' | 'lon';

function hemisphere(value: number, axis: Axis): string {
  if (axis === 'lat') return value < 0 ? 'S' : 'N';
  return value < 0 ? 'W' : 'E';
}

/** e.g. `30.37532° N`. Five decimals is about one metre. */
export function formatDecimalDegrees(value: number, axis: Axis, decimals = 5): string {
  const rounded = Math.abs(value).toFixed(decimals);
  // -0.000001 rounds to "0.00000": do not print it as south or west.
  const sign = Number(rounded) === 0 ? 0 : value;
  return `${rounded}° ${hemisphere(sign, axis)}`;
}

export interface DmsParts {
  degrees: number;
  minutes: number;
  seconds: number;
  negative: boolean;
}

/**
 * Split into whole degrees, whole minutes and seconds rounded to `decimals`,
 * carrying correctly (59.96" at one decimal becomes the next minute, never 60.0").
 */
export function toDms(value: number, decimals = 1): DmsParts {
  const scale = 10 ** decimals;
  const totalUnits = Math.round(Math.abs(value) * 3600 * scale);
  const unitsPerMinute = 60 * scale;
  const unitsPerDegree = 60 * unitsPerMinute;
  const degrees = Math.floor(totalUnits / unitsPerDegree);
  const minutes = Math.floor((totalUnits - degrees * unitsPerDegree) / unitsPerMinute);
  const seconds = (totalUnits - degrees * unitsPerDegree - minutes * unitsPerMinute) / scale;
  return { degrees, minutes, seconds, negative: value < 0 && totalUnits !== 0 };
}

/** e.g. `30°22'31.2" N`. One decimal of a second is about three metres. */
export function formatDms(value: number, axis: Axis, decimals = 1): string {
  const { degrees, minutes, seconds, negative } = toDms(value, decimals);
  const mm = String(minutes).padStart(2, '0');
  const ss = seconds.toFixed(decimals).padStart(decimals === 0 ? 2 : decimals + 3, '0');
  return `${degrees}°${mm}'${ss}" ${hemisphere(negative ? -1 : 1, axis)}`;
}

/** Latitude first, as on maps and in most GPS tools. */
export function formatCoordinates(
  position: { lon: number; lat: number },
  format: CoordinateFormat,
): string {
  if (!Number.isFinite(position.lat) || !Number.isFinite(position.lon)) return '';
  return format === 'dms'
    ? `${formatDms(position.lat, 'lat')} ${formatDms(position.lon, 'lon')}`
    : `${formatDecimalDegrees(position.lat, 'lat')}, ${formatDecimalDegrees(position.lon, 'lon')}`;
}

/** Whole metres; -0 is printed as 0. */
export function roundElevation(meters: number): number {
  const rounded = Math.round(meters);
  return rounded === 0 ? 0 : rounded;
}
