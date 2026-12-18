/**
 * Camera arithmetic that does not need the rendering library, kept apart so
 * it can be unit-tested.
 */

const DEGREES_PER_RADIAN = 180 / Math.PI;

export function toDegrees(radians: number): number {
  return radians * DEGREES_PER_RADIAN;
}

export function toRadians(degrees: number): number {
  return degrees / DEGREES_PER_RADIAN;
}

/** Any angle to 0 <= heading < 360. */
export function normalizeHeading(degrees: number): number {
  const wrapped = degrees % 360;
  const positive = wrapped < 0 ? wrapped + 360 : wrapped;
  // -1e-14 % 360 + 360 rounds to exactly 360.
  return positive >= 360 ? 0 : positive;
}

/** Any longitude to -180 <= lon < 180. */
export function normalizeLongitude(degrees: number): number {
  const wrapped = (((degrees + 180) % 360) + 360) % 360;
  return wrapped - 180;
}

export function clamp(value: number, minimum: number, maximum: number): number {
  return Math.min(maximum, Math.max(minimum, value));
}

/**
 * Metres covered by one CSS pixel at a surface point `distance` metres from a
 * perspective camera, measured at right angles to the line of sight.
 *
 * With no roll, the screen's horizontal axis through the centre is exactly
 * such a direction and it lies along the ground, so this is the ground scale
 * across the screen at its centre whatever the tilt. (Up the screen, a tilted
 * view covers more ground per pixel; a scale bar is horizontal, so that is
 * the direction that matters.)
 *
 * @param distance        metres from the camera to the point at the screen centre
 * @param verticalFov     the camera's vertical field of view, radians
 * @param viewportHeight  height of the view in CSS pixels
 */
export function metersPerPixel(
  distance: number,
  verticalFov: number,
  viewportHeight: number,
): number | null {
  if (!(distance > 0) || !(viewportHeight > 0)) return null;
  if (!(verticalFov > 0) || verticalFov >= Math.PI) return null;
  return (2 * distance * Math.tan(verticalFov / 2)) / viewportHeight;
}

/**
 * Vertical exaggeration scales heights about a reference height. This undoes
 * it: from a height on the drawn surface back to the true one.
 */
/** The drawn height of a real height: the inverse of `unexaggerateHeight`. */
export function exaggerateHeight(
  height: number,
  exaggeration: number,
  relativeHeight: number,
): number {
  if (!(exaggeration > 0) || exaggeration === 1) return height;
  return relativeHeight + (height - relativeHeight) * exaggeration;
}

/**
 * Whether a flight that aimed at `aimedHeight` must be corrected once the
 * ground under the target is known to be at `exactHeight` (both as drawn).
 * Looking down at an angle, aiming too low puts the screen centre short of the
 * place by about (error / tan(pitch)): at K2, aiming at the coarse terrain of a
 * far-away view put the centre 3 km south of the summit. A miss smaller than
 * 1% of the viewing distance, or 30 m, is not worth a second movement.
 */
export function needsAimCorrection(
  aimedHeight: number,
  exactHeight: number,
  range: number,
): boolean {
  if (!Number.isFinite(aimedHeight) || !Number.isFinite(exactHeight)) return false;
  return Math.abs(exactHeight - aimedHeight) > Math.max(30, range * 0.01);
}

export function unexaggerateHeight(
  drawnHeight: number,
  exaggeration: number,
  relativeHeight: number,
): number {
  if (!(exaggeration > 0) || exaggeration === 1) return drawnHeight;
  return relativeHeight + (drawnHeight - relativeHeight) / exaggeration;
}

/**
 * Elevation of the fixed "cartographic" light above the horizon, by camera
 * height. Close to the ground the light is low enough (45 degrees) to model
 * slopes; from orbit it is overhead so the visible disc is evenly lit and no
 * part of it looks like night.
 */
export function lightElevationForHeight(cameraHeight: number): number {
  const LOW = 45;
  const HIGH = 90;
  const START = 200_000;
  const END = 6_000_000;
  if (!(cameraHeight > START)) return LOW;
  if (cameraHeight >= END) return HIGH;
  const t = Math.log(cameraHeight / START) / Math.log(END / START);
  return LOW + (HIGH - LOW) * t;
}

/** Seconds a camera flight takes by default. */
export const DEFAULT_FLIGHT_SECONDS = 1.2;

/**
 * How long a camera flight may take. Someone who asked their system to reduce
 * motion gets a jump (0) whatever was requested: a flight across the country
 * is the largest motion the map has.
 */
export function flightDuration(requested: number | undefined, reducedMotion: boolean): number {
  if (reducedMotion) return 0;
  const seconds = requested ?? DEFAULT_FLIGHT_SECONDS;
  return Number.isFinite(seconds) && seconds > 0 ? seconds : 0;
}

/**
 * The pitch after tilting by `delta` degrees when the camera is turned in
 * place (no ground at the screen centre to orbit around: the view is mostly
 * sky). Controls never tilt flatter than `flattest`; a camera that is already
 * above that (a link, or free look with the mouse) may come down from where
 * it is but is not pushed further up.
 */
export function lookPitch(current: number, delta: number, flattest: number): number {
  return clamp(current + delta, -90, Math.max(flattest, current));
}
