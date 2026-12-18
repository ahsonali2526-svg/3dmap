/**
 * The map engine's public surface. Nothing in this file (or anything it
 * imports) touches `cesium`: React components, the URL state, later the
 * assistant's tools and the presentation player are all written against
 * these types only. The one implementation is `cesium-engine.ts`.
 *
 * Units: angles in degrees, distances and heights in metres. Heights are
 * above the WGS 84 ellipsoid unless a name says otherwise.
 */

/** Where the camera is and where it looks. */
export interface CameraView {
  /** Camera longitude, -180..180. */
  lon: number;
  /** Camera latitude, -90..90. */
  lat: number;
  /** Camera height above the ellipsoid. */
  height: number;
  /** Compass direction the camera faces: 0 north, 90 east. 0..360. */
  heading: number;
  /** -90 looks straight down, 0 looks at the horizon. */
  pitch: number;
  roll: number;
}

/** A point on the drawn surface. */
export interface GroundPosition {
  lon: number;
  lat: number;
  /**
   * Terrain height above the ellipsoid as currently DRAWN there (vertical
   * exaggeration removed). From far away the drawn terrain is coarse and this
   * can be hundreds of metres off: use `MapEngine.sampleElevation` for a
   * figure to show to people. `null` where no terrain is loaded.
   */
  height: number | null;
}

export interface ViewChange {
  view: CameraView;
  /** True while the camera is still moving (drag, inertia, flight). */
  moving: boolean;
  /** The surface point at the centre of the screen; `null` when the centre shows sky. */
  center: GroundPosition | null;
  /**
   * Ground metres covered by one CSS pixel at the centre of the screen,
   * measured across the screen (left to right). `null` when the centre shows sky.
   */
  metersPerPixel: number | null;
}

/** `[west, south, east, north]` in degrees. */
export type BoundsTuple = readonly [west: number, south: number, east: number, north: number];

export interface TerrainSource {
  /** Base URL of a quantized-mesh tileset (`<url>/layer.json`). */
  url: string;
}

export interface BasemapSource {
  /** Stable id, used to tell whether the basemap really changed. */
  id: string;
  /** XYZ Web Mercator template with `{z}`, `{x}`, `{y}`. */
  urlTemplate: string;
  /** Same grid at twice the pixel density; used when the canvas is drawn at 1.5 device pixels per CSS pixel or more. */
  retinaUrlTemplate?: string | undefined;
  minZoom: number;
  maxZoom: number;
  tileSize: number;
  /** Levels above this exist only inside `detailBounds` (see the map config contract). */
  worldMaxZoom?: number | undefined;
  detailBounds?: BoundsTuple | undefined;
  /**
   * `true` when relief shading is already painted into the tiles; the engine
   * then lights the terrain more gently so slopes are not shaded twice.
   */
  shadedRelief: boolean;
}

export type FlyToTarget =
  | { kind: 'bounds'; bounds: BoundsTuple }
  | { kind: 'view'; view: CameraView }
  /**
   * Look at a point from `range` metres away, keeping the current heading.
   * `height` is the ground height there when known (a peak's elevation);
   * otherwise the engine uses the terrain it has drawn.
   */
  | {
      kind: 'point';
      lon: number;
      lat: number;
      range: number;
      height?: number | undefined;
      pitch?: number | undefined;
    };

/** A pin on the map, for a search result or a typed coordinate. */
export interface MapMarker {
  lon: number;
  lat: number;
  /** Shown next to the pin. */
  label?: string | undefined;
}

export interface FlyToOptions {
  /** Seconds. 0 jumps. Default 1.2. Always a jump for people who asked their system to reduce motion. */
  duration?: number;
}

/** Rendering cost tiers; see `quality.ts` for what each one sets. */
export const QUALITY_TIERS = ['low', 'medium', 'high'] as const;

export type QualityTier = (typeof QUALITY_TIERS)[number];

export interface EngineStats {
  /** Frames drawn in the last second. The engine draws only when something changes, so 0 at rest is normal. */
  framesLastSecond: number;
  /** Mean time between frames while frames were being drawn continuously, in ms; `null` at rest. */
  frameIntervalMs: number | null;
  /** Terrain and imagery tiles waiting to load. */
  tilesQueued: number;
  /** True when every tile needed for the current view has loaded. */
  tilesLoaded: boolean;
  /** True while the camera is moving (the only time smoothness is judged). */
  moving: boolean;
  /** Drawing buffer size in device pixels. */
  canvasWidth: number;
  canvasHeight: number;
  /** Device pixels drawn per CSS pixel. */
  pixelRatio: number;
  quality: QualityTier;
  /** Imagery layers currently on the globe. */
  imageryLayers: number;
  terrainReady: boolean;
  /** The WebGL renderer string, when the browser reveals it. */
  renderer: string | null;
}

export type EngineEvent =
  /** The terrain tileset could not be opened; the globe is drawn flat. */
  | { kind: 'terrain_error'; message: string }
  | { kind: 'terrain_ready' }
  /** Basemap tiles failed to load (after the engine's own retries). */
  | { kind: 'basemap_error'; basemapId: string; message: string }
  /** The map stayed slow while being moved, so the engine stepped the quality down. */
  | { kind: 'quality_lowered'; tier: QualityTier }
  /** The browser took the WebGL context away (GPU reset, too many contexts, tab in background on a phone). */
  | { kind: 'context_lost' }
  /** Drawing a frame threw; the render loop has stopped. */
  | { kind: 'render_error'; message: string }
  /** A data layer could not load its data (`error`), or loaded it again after a failure (`ok`). */
  | { kind: 'layer_status'; layerId: string; status: 'ok' | 'error'; message?: string };

export type MapEngineErrorCode = 'webgl_unavailable' | 'engine_failed';

/** Thrown by `createMapEngine`. `code` is what the UI translates. */
export class MapEngineError extends Error {
  override readonly name = 'MapEngineError';
  readonly code: MapEngineErrorCode;

  constructor(code: MapEngineErrorCode, message: string, options?: { cause?: unknown }) {
    super(message, options?.cause === undefined ? undefined : { cause: options.cause });
    this.code = code;
  }
}

/** One entry of the ordered layer list (bottom first). */
export interface ActiveLayer {
  id: string;
  /** 0..1. */
  opacity: number;
}

export type Unsubscribe = () => void;

export interface MapEngineOptions {
  /** Where the camera starts when no view is given, and where "home" goes. */
  homeBounds: BoundsTuple;
  initialView?: CameraView | undefined;
  quality: QualityTier;
}

export interface MapEngine {
  /** Free the WebGL context and every listener. The engine is unusable afterwards. */
  destroy(): void;
  /** Re-measure the container. Called automatically when the container resizes. */
  resize(): void;

  /** `null` draws the smooth ellipsoid. Resolves when the tileset is open (or has failed: see `terrain_error`). */
  setTerrain(source: TerrainSource | null): Promise<void>;
  /** `null` removes the basemap. */
  setBasemap(source: BasemapSource | null): void;
  /** 1 is true scale. */
  setTerrainExaggeration(factor: number): void;
  /** Reconcile mounted layers with this ordered list (bottom first). Returns the ids that are not registered. */
  setLayers(layers: readonly ActiveLayer[]): string[];
  setQuality(tier: QualityTier): void;

  getView(): CameraView;
  /** Jump, without animation. */
  setView(view: CameraView): void;
  /** Resolves `true` when the flight finished, `false` when it was interrupted. */
  flyTo(target: FlyToTarget, options?: FlyToOptions): Promise<boolean>;
  /** Put the one pin on the map, or take it away with `null`. */
  setMarker(marker: MapMarker | null): void;

  /** Multiply the distance to the point at the screen centre: 0.5 zooms in, 2 zooms out. Animated. */
  zoomBy(factor: number): void;
  /** Turn to a compass heading around the point at the screen centre. Animated. */
  rotateTo(heading: number): void;
  /**
   * Tilt to a pitch (-90 straight down) around the point at the screen centre. Animated.
   *
   * This and the three methods around it need a surface point at the screen
   * centre. When the centre shows sky they still act, on the camera where it
   * stands: it turns in place, slides over the ground below it, or changes
   * its height above that ground. No control is ever dead.
   */
  tiltTo(pitch: number): void;
  /** Turn and tilt around the point at the screen centre by these amounts, immediately (for dragging). */
  orbitBy(deltaHeading: number, deltaPitch: number): void;
  /** Slide the map by a fraction of the screen: `right` and `up` in -1..1. Immediate (for arrow keys). */
  panBy(right: number, up: number): void;

  /** Called on every drawn frame in which the camera changed, and once when it comes to rest. */
  onViewChange(listener: (change: ViewChange) => void): Unsubscribe;
  onEvent(listener: (event: EngineEvent) => void): Unsubscribe;

  /**
   * The surface point under a position inside the map container, in CSS
   * pixels from its top-left corner. `null` over sky.
   */
  pick(x: number, y: number): GroundPosition | null;
  /**
   * True terrain height above the ellipsoid at a point, from the most detailed
   * tile the terrain has there, whatever the camera is looking at. Fetches a
   * tile when it is not cached, so it is asynchronous; call it for one point
   * at a time, not per frame. `null` without terrain or when the tile cannot be read.
   */
  sampleElevation(lon: number, lat: number): Promise<number | null>;
  /** The latest view, centre and scale, computed now. */
  snapshot(): ViewChange;

  getStats(): EngineStats;
}
