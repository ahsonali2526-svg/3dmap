import type { QualityTier } from './types';

/**
 * What each quality tier sets. These are starting points chosen from the
 * Cesium performance guidance (docs/research/02, section 4.16), not measured
 * on real phones yet.
 */
export interface QualitySettings {
  /** Upper limit on device pixels drawn per CSS pixel. */
  maxPixelRatio: number;
  /** Terrain level-of-detail error in pixels: higher loads fewer, coarser tiles. */
  maximumScreenSpaceError: number;
  /** Terrain tiles kept in memory beyond those in view. */
  tileCacheSize: number;
  /** Multisample anti-aliasing samples (1 = off). */
  msaaSamples: number;
  /** Cheap post-process anti-aliasing, used where MSAA is off. */
  fxaa: boolean;
  /** Load neighbouring tiles ahead of camera movement. */
  preloadSiblings: boolean;
}

export const QUALITY_SETTINGS: Readonly<Record<QualityTier, QualitySettings>> = {
  // Phones start here. One device pixel per CSS pixel on a 2.6x phone screen
  // is visibly soft and stair-stepped along ridge lines (seen in the Phase 1
  // phone captures), so low still draws 1.5 and smooths edges with FXAA; the
  // saving is in the coarser terrain and the small tile cache.
  low: {
    maxPixelRatio: 1.5,
    maximumScreenSpaceError: 4,
    tileCacheSize: 60,
    msaaSamples: 1,
    fxaa: true,
    preloadSiblings: false,
  },
  medium: {
    maxPixelRatio: 1.5,
    maximumScreenSpaceError: 3,
    tileCacheSize: 120,
    msaaSamples: 1,
    fxaa: true,
    preloadSiblings: false,
  },
  high: {
    maxPixelRatio: 2,
    maximumScreenSpaceError: 2,
    tileCacheSize: 300,
    msaaSamples: 4,
    fxaa: false,
    preloadSiblings: true,
  },
};

/** Device pixels the engine should draw per CSS pixel on this screen. */
export function effectivePixelRatio(tier: QualityTier, devicePixelRatio: number): number {
  const dpr = Number.isFinite(devicePixelRatio) && devicePixelRatio > 0 ? devicePixelRatio : 1;
  return Math.min(dpr, QUALITY_SETTINGS[tier].maxPixelRatio);
}

/** Retina (`@2x`) tiles are worth their bytes from 1.5 device pixels per CSS pixel. */
export function wantsRetinaTiles(pixelRatio: number): boolean {
  return pixelRatio >= 1.5;
}

/**
 * The tile size to declare to Cesium so that a basemap tile designed for
 * `tileSize` CSS pixels is drawn at about that size on screen.
 *
 * Cesium does not choose the imagery zoom from the screen: it picks the zoom
 * whose texel spacing matches the geometric error of the terrain tile the
 * imagery is draped on, and that terrain tile is refined until its error is
 * `screenSpaceError` device pixels. The result is that a tile declared `D`
 * pixels wide is drawn about `D x screenSpaceError` DEVICE pixels wide
 * (measured with e2e/scripts/probe-imagery-zoom.mjs: with the real pixel size
 * declared, Streets came out 1.2 to 2.2 zoom levels coarser than a flat web
 * map of the same view: labels two to four times their designed size, and
 * blurred). Declaring `tileSize x pixelRatio / screenSpaceError` cancels both
 * factors, whatever the real pixel size of the image (256 or 512 for @2x).
 *
 * `BASEMAP_DRAWN_SCALE` then backs off a little. The zoom is a whole number,
 * so the size a tile is drawn at swings over a factor of two as the camera
 * moves. Measured on Streets, top-down and tilted, 1440 x 900 at 1.5x:
 *   1.0: tiles at about 0.8 to 1.6 times their designed size; up to 410 tiles
 *        requested for one tilted city view, and labels sometimes too small;
 *   1.4: 1.15 to 2.3 times; 60 to 145 tiles; city labels sometimes clumsy;
 *   1.2: in between, and what a flat web map does (1 to 2 times).
 */
export const BASEMAP_DRAWN_SCALE = 1.2;

export function declaredTilePixels(
  tileSize: number,
  pixelRatio: number,
  screenSpaceError: number,
): number {
  const ratio = Number.isFinite(pixelRatio) && pixelRatio > 0 ? pixelRatio : 1;
  const error = Number.isFinite(screenSpaceError) && screenSpaceError > 0 ? screenSpaceError : 2;
  // Never below 32: each halving quadruples the number of tiles requested.
  return Math.max(32, Math.round((tileSize * ratio * BASEMAP_DRAWN_SCALE) / error));
}

/** What the browser tells us about the device. All optional: browsers hide some of these. */
export interface DeviceHints {
  /** `(pointer: coarse)`: the main input is a finger. */
  coarsePointer: boolean;
  /** Shorter side of the screen in CSS pixels. */
  screenShortSide: number;
  /** `navigator.deviceMemory` in GB (Chromium only). */
  deviceMemory?: number | undefined;
  /** `navigator.hardwareConcurrency`. */
  cpuCores?: number | undefined;
  /** `Save-Data` / reduced-data preference. */
  saveData?: boolean | undefined;
}

/**
 * First guess at a tier before anything has been drawn:
 * - phones (finger input, narrow screen): `low`, or `medium` when the device
 *   reports plenty of memory and cores;
 * - tablets and touch laptops: `medium`;
 * - everything else: `high`, or `medium` on machines with little memory or few cores.
 * The frame-rate governor (`QualityGovernor`) lowers it afterwards if needed.
 */
export function initialQualityTier(hints: DeviceHints): QualityTier {
  const memory = hints.deviceMemory;
  const cores = hints.cpuCores;
  const weak = (memory !== undefined && memory <= 4) || (cores !== undefined && cores <= 4);
  const strong = (memory === undefined || memory >= 8) && cores !== undefined && cores >= 8;

  if (hints.saveData === true) return 'low';
  if (hints.coarsePointer && hints.screenShortSide < 600) return strong ? 'medium' : 'low';
  if (hints.coarsePointer) return weak ? 'low' : 'medium';
  return weak ? 'medium' : 'high';
}

/** Read the hints from the running browser. */
export function readDeviceHints(): DeviceHints {
  const nav = navigator as Navigator & {
    deviceMemory?: number;
    connection?: { saveData?: boolean };
  };
  return {
    coarsePointer: window.matchMedia('(pointer: coarse)').matches,
    screenShortSide: Math.min(window.screen.width, window.screen.height),
    deviceMemory: typeof nav.deviceMemory === 'number' ? nav.deviceMemory : undefined,
    cpuCores: typeof nav.hardwareConcurrency === 'number' ? nav.hardwareConcurrency : undefined,
    saveData: nav.connection?.saveData,
  };
}

const TIER_ORDER: readonly QualityTier[] = ['low', 'medium', 'high'];

export function lowerTier(tier: QualityTier): QualityTier | null {
  const index = TIER_ORDER.indexOf(tier);
  return index > 0 ? (TIER_ORDER[index - 1] ?? null) : null;
}

export interface GovernorOptions {
  /** Below this many frames per second the view counts as struggling. */
  minimumFps?: number;
  /** Seconds of continuous struggling before stepping down. */
  sustainSeconds?: number;
  /** Seconds to wait after a change before judging again (tiles and shaders are still loading). */
  cooldownSeconds?: number;
}

/**
 * Steps the quality down one tier when the map stays slow while it is being
 * moved. It never steps back up: a view that just became smooth because it
 * was made cheaper would otherwise flip back and forth.
 *
 * Feed it the time between consecutive frames. Gaps longer than
 * `idleGapMs` mean the engine was at rest (it draws on demand) and are
 * not evidence of slowness.
 */
export class QualityGovernor {
  static readonly idleGapMs = 500;

  readonly #minimumFps: number;
  readonly #sustainMs: number;
  readonly #cooldownMs: number;
  #tier: QualityTier;
  #slowMs = 0;
  #cooldownLeftMs: number;

  constructor(tier: QualityTier, options: GovernorOptions = {}) {
    this.#tier = tier;
    this.#minimumFps = options.minimumFps ?? 18;
    this.#sustainMs = (options.sustainSeconds ?? 3) * 1000;
    this.#cooldownMs = (options.cooldownSeconds ?? 4) * 1000;
    this.#cooldownLeftMs = this.#cooldownMs;
  }

  get tier(): QualityTier {
    return this.#tier;
  }

  /** The user (or the app) chose a tier; start judging afresh. */
  reset(tier: QualityTier): void {
    this.#tier = tier;
    this.#slowMs = 0;
    this.#cooldownLeftMs = this.#cooldownMs;
  }

  /** Returns the new tier when it is time to step down, otherwise `null`. */
  frame(intervalMs: number): QualityTier | null {
    if (!Number.isFinite(intervalMs) || intervalMs <= 0) return null;
    if (intervalMs > QualityGovernor.idleGapMs) {
      this.#slowMs = 0;
      return null;
    }
    if (this.#cooldownLeftMs > 0) {
      this.#cooldownLeftMs -= intervalMs;
      return null;
    }
    if (intervalMs > 1000 / this.#minimumFps) this.#slowMs += intervalMs;
    else this.#slowMs = Math.max(0, this.#slowMs - intervalMs * 2);

    if (this.#slowMs < this.#sustainMs) return null;
    const next = lowerTier(this.#tier);
    this.#slowMs = 0;
    this.#cooldownLeftMs = this.#cooldownMs;
    if (next === null) return null;
    this.#tier = next;
    return next;
  }
}
