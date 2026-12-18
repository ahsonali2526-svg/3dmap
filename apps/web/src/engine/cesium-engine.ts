import {
  BillboardCollection,
  BoundingSphere,
  Camera,
  Cartesian2,
  Cartesian3,
  Cartographic,
  CesiumTerrainProvider,
  CesiumWidget,
  Color,
  DirectionalLight,
  DynamicAtmosphereLightingType,
  EllipsoidTerrainProvider,
  HeadingPitchRange,
  HeightReference,
  HorizontalOrigin,
  ImageryLayer,
  Math as CesiumMath,
  Matrix4,
  PerspectiveFrustum,
  Ray,
  Rectangle,
  sampleTerrainMostDetailed,
  Transforms,
  UrlTemplateImageryProvider,
  VerticalOrigin,
  WebMercatorTilingScheme,
  type Scene,
} from 'cesium';
import './engine.css';
import { LayerHost } from './layer-registry';
import { drawText, type TextStyle } from './text-image';
import { layerRegistry, type CesiumLayerContext } from './layers';
import {
  declaredTilePixels,
  effectivePixelRatio,
  QUALITY_SETTINGS,
  QualityGovernor,
  wantsRetinaTiles,
} from './quality';
import {
  MapEngineError,
  type ActiveLayer,
  type BasemapSource,
  type BoundsTuple,
  type CameraView,
  type EngineEvent,
  type EngineStats,
  type FlyToOptions,
  type FlyToTarget,
  type GroundPosition,
  type MapEngine,
  type MapMarker,
  type MapEngineOptions,
  type QualityTier,
  type TerrainSource,
  type Unsubscribe,
  type ViewChange,
} from './types';
import {
  clamp,
  exaggerateHeight,
  flightDuration,
  lightElevationForHeight,
  lookPitch,
  metersPerPixel,
  needsAimCorrection,
  normalizeHeading,
  toDegrees,
  toRadians,
  unexaggerateHeight,
} from './view-math';

/**
 * The CesiumJS implementation of `MapEngine`. This file, `layers/` and
 * nothing else in the app import `cesium`.
 *
 * No Cesium ion: there is no ion imagery, terrain or geocoder, no ion token,
 * and Cesium's own credit strip is not shown (attribution is drawn by the app
 * from the map config). Every tile comes from the URLs the caller passes in.
 */

/** Closest the camera may come to the point it looks at: street level. */
const MINIMUM_ZOOM_DISTANCE = 25;
/** Farthest: the whole globe with room around it. */
const MAXIMUM_ZOOM_DISTANCE = 30_000_000;
/** Buttons and keys never tilt flatter than this (the horizon is at 0). */
const FLATTEST_PITCH = -8;

/** The camera counts as at rest when it has not changed for this long. */
const SETTLE_MS = 250;

/** The fixed light comes from the north-west, the convention for shaded relief. */
const LIGHT_AZIMUTH = toRadians(315);

/** How strongly the lit terrain is shaded: `ambient` is the brightness of a slope facing away from the light. */
const SHADING = {
  /** Basemaps with relief already painted in: shade lightly, or slopes are darkened twice. */
  shadedRelief: { ambient: 0.68, diffuse: 0.45 },
  flat: { ambient: 0.4, diffuse: 0.75 },
} as const;

/** Strength of the atmospheric haze over the ground from far away (Cesium's default is 10). */
const GROUND_HAZE_INTENSITY = 2;

const GLOBE_BASE_COLOR = '#16222c';
const SPACE_COLOR = '#05090d';

interface Orbit {
  target: Cartesian3;
  /** Radians, in the east-north-up frame at `target`. */
  heading: number;
  pitch: number;
  range: number;
}

function webglAvailable(): boolean {
  try {
    const canvas = document.createElement('canvas');
    const gl = canvas.getContext('webgl2') ?? canvas.getContext('webgl');
    if (gl === null) return false;
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    return true;
  } catch {
    return false;
  }
}

function messageOf(error: unknown): string {
  if (error instanceof Error) return error.message;
  if (typeof error === 'object' && error !== null && 'message' in error) {
    return String(error.message);
  }
  return String(error);
}

/** Pitch of a flight to a point: looking down at it at an angle, so relief reads. */
const DEFAULT_POINT_PITCH = -50;

/** A plain map pin (drawn here, so no asset request and no licence to track). */
const MARKER_IMAGE = `data:image/svg+xml,${encodeURIComponent(
  '<svg xmlns="http://www.w3.org/2000/svg" width="28" height="40" viewBox="0 0 28 40">' +
    '<path d="M14 1C7 1 1.5 6.4 1.5 13.3 1.5 23 14 39 14 39s12.5-16 12.5-25.7C26.5 6.4 21 1 14 1z" fill="#e5484d" stroke="#fff" stroke-width="2"/>' +
    '<circle cx="14" cy="13.5" r="4.5" fill="#fff"/></svg>',
)}`;

const MARKER_TEXT: TextStyle = { size: 15, weight: 600, fill: '#ffffff', halo: '#0b1220' };

function rectangleOf(bounds: BoundsTuple): Rectangle {
  return Rectangle.fromDegrees(bounds[0], bounds[1], bounds[2], bounds[3]);
}

function easeInOut(t: number): number {
  return t < 0.5 ? 2 * t * t : 1 - (-2 * t + 2) ** 2 / 2;
}

class CesiumMapEngine implements MapEngine {
  readonly #container: HTMLElement;
  readonly #widget: CesiumWidget;
  readonly #scene: Scene;
  readonly #camera: Camera;
  readonly #canvas: HTMLCanvasElement;
  readonly #light: DirectionalLight;
  readonly #layerHost: LayerHost<CesiumLayerContext>;
  readonly #markerPins: BillboardCollection;
  readonly #governor: QualityGovernor;
  readonly #mercator = new WebMercatorTilingScheme();
  readonly #cleanups: (() => void)[] = [];
  readonly #viewListeners = new Set<(change: ViewChange) => void>();
  readonly #eventListeners = new Set<(event: EngineEvent) => void>();

  #quality: QualityTier;
  #pixelRatio = 1;
  #destroyed = false;

  #basemap: BasemapSource | null = null;
  #basemapLayers: ImageryLayer[] = [];
  /** Tier and pixel ratio the basemap layers were built for. */
  #basemapBuiltFor: string | null = null;
  #basemapErrorAt = 0;

  #terrainToken = 0;
  #terrainReady = false;
  #tilesQueued = 0;

  #moving = false;
  /** Counts camera moves that start a flight or set a view, so a late aim correction knows it is stale. */
  #pointFlight = 0;
  #movedLastFrame = false;
  #settleTimer: ReturnType<typeof setTimeout> | null = null;
  #lastCamera: { position: Cartesian3; direction: Cartesian3; up: Cartesian3 } | null = null;
  #animation = 0;
  #frameTimes: number[] = [];
  #renderer: string | null = null;

  // Scratch objects: this code runs every frame, so it does not allocate.
  readonly #ray = new Ray();
  readonly #window = new Cartesian2();
  readonly #hit = new Cartesian3();
  readonly #carto = new Cartographic();
  readonly #enu = new Matrix4();
  readonly #enuInverse = new Matrix4();
  readonly #vectorA = new Cartesian3();
  readonly #keepPosition = new Cartesian3();
  readonly #keepDirection = new Cartesian3();
  readonly #keepUp = new Cartesian3();
  readonly #keepRight = new Cartesian3();
  readonly #vectorB = new Cartesian3();
  readonly #lightDirection = new Cartesian3();

  constructor(container: HTMLElement, options: MapEngineOptions) {
    this.#container = container;
    this.#quality = options.quality;
    this.#governor = new QualityGovernor(options.quality);

    Camera.DEFAULT_VIEW_RECTANGLE = rectangleOf(options.homeBounds);
    Camera.DEFAULT_VIEW_FACTOR = 0;

    // Cesium wants somewhere to put its credit strip and credit pop-up. The app
    // draws attribution itself, so these stay out of the document.
    const creditSink = document.createElement('div');

    const widget = new CesiumWidget(container, {
      // No default imagery: Cesium's default is an ion asset.
      baseLayer: false,
      terrainProvider: new EllipsoidTerrainProvider(),
      scene3DOnly: true,
      // Draw only when something changed (camera, tiles, our own requestRender calls).
      // Nothing is animated by the clock in Phase 1, so time passing never forces a frame.
      requestRenderMode: true,
      maximumRenderTimeChange: Number.POSITIVE_INFINITY,
      showRenderLoopErrors: false,
      creditContainer: creditSink,
      creditViewport: creditSink,
      msaaSamples: QUALITY_SETTINGS[options.quality].msaaSamples,
      useBrowserRecommendedResolution: false,
      contextOptions: { webgl: { powerPreference: 'high-performance', alpha: false } },
    });
    this.#widget = widget;
    this.#scene = widget.scene;
    this.#camera = widget.camera;
    this.#canvas = widget.canvas;

    const scene = this.#scene;
    const globe = scene.globe;

    scene.backgroundColor = Color.fromCssColorString(SPACE_COLOR);
    globe.baseColor = Color.fromCssColorString(GLOBE_BASE_COLOR);
    globe.depthTestAgainstTerrain = true;
    globe.showGroundAtmosphere = true;
    // Cesium's default ground haze is tuned for dark satellite imagery; over
    // pale map colours it washes the globe out when seen from far away.
    globe.atmosphereLightIntensity = GROUND_HAZE_INTENSITY;
    scene.fog.enabled = true;
    if (scene.skyAtmosphere !== undefined) scene.skyAtmosphere.show = true;
    scene.highDynamicRange = false;

    // LIGHTING (Phase 1): a fixed daytime light, not the real sun.
    // The terrain is lit through its vertex normals by one directional light
    // that always comes from the north-west of whatever the camera is over,
    // 45 degrees up near the ground and overhead from orbit. So relief reads
    // the same everywhere and at every hour, and no part of the globe is on a
    // "night side". Phase 4 replaces this with the true sun position driven by
    // the time slider (scene.light = new SunLight(), clock animation).
    this.#light = new DirectionalLight({ direction: new Cartesian3(0, 0, -1), intensity: 2 });
    scene.light = this.#light;
    globe.enableLighting = true;
    globe.dynamicAtmosphereLighting = true;
    globe.dynamicAtmosphereLightingFromSun = false;
    scene.atmosphere.dynamicLighting = DynamicAtmosphereLightingType.SCENE_LIGHT;
    // The real sun and moon would contradict the fixed light.
    if (scene.sun !== undefined) scene.sun.show = false;
    if (scene.moon !== undefined) scene.moon.show = false;
    this.#applyShading();

    // Camera limits. Collision detection keeps the camera above the terrain.
    const controller = scene.screenSpaceCameraController;
    controller.minimumZoomDistance = MINIMUM_ZOOM_DISTANCE;
    controller.maximumZoomDistance = MAXIMUM_ZOOM_DISTANCE;
    controller.enableCollisionDetection = true;

    this.#layerHost = new LayerHost<CesiumLayerContext>(
      layerRegistry,
      {
        scene,
        imageryLayers: scene.imageryLayers,
        primitives: scene.primitives,
        requestRender: () => {
          this.#requestRender();
        },
        reportStatus: (layerId, status, message) => {
          if (this.#destroyed) return;
          this.#emit({
            kind: 'layer_status',
            layerId,
            status,
            ...(message === undefined ? {} : { message }),
          });
        },
      },
      (id, error) => {
        console.error(`Layer "${id}" failed to mount`, error);
        this.#emit({
          kind: 'layer_status',
          layerId: id,
          status: 'error',
          message: messageOf(error),
        });
      },
    );

    // The search pin, above every layer. Drawn over the terrain so a ridge
    // between the camera and the place never hides it.
    this.#markerPins = scene.primitives.add(new BillboardCollection({ scene }));

    this.#applyQuality();
    this.#listen();

    if (options.initialView === undefined) {
      this.#camera.setView({ destination: rectangleOf(options.homeBounds) });
    } else {
      this.setView(options.initialView);
    }
    this.#updateLight();
  }

  // ---------------------------------------------------------------- lifecycle

  destroy(): void {
    if (this.#destroyed) return;
    this.#destroyed = true;
    this.#cancelAnimation();
    if (this.#settleTimer !== null) clearTimeout(this.#settleTimer);
    for (const cleanup of this.#cleanups.splice(0)) cleanup();
    this.#viewListeners.clear();
    this.#eventListeners.clear();
    this.#layerHost.destroy();
    const canvas = this.#canvas;
    // Browsers allow only a handful of live WebGL contexts per page, and
    // Cesium does not release its own. Take it from the canvas before the
    // widget lets go of it.
    const gl = canvas.getContext('webgl2') ?? canvas.getContext('webgl');
    this.#widget.destroy();
    gl?.getExtension('WEBGL_lose_context')?.loseContext();
  }

  resize(): void {
    if (this.#destroyed) return;
    this.#widget.resize();
    this.#requestRender();
  }

  // ------------------------------------------------------------------ content

  async setTerrain(source: TerrainSource | null): Promise<void> {
    if (this.#destroyed) return;
    this.#terrainToken += 1;
    const token = this.#terrainToken;
    if (source === null) {
      this.#scene.terrainProvider = new EllipsoidTerrainProvider();
      this.#terrainReady = false;
      this.#requestRender();
      return;
    }
    try {
      const provider = await CesiumTerrainProvider.fromUrl(source.url, {
        requestVertexNormals: true,
      });
      if (this.#isStale(token)) return;
      this.#scene.terrainProvider = provider;
      this.#terrainReady = true;
      this.#requestRender();
      this.#emit({ kind: 'terrain_ready' });
    } catch (error) {
      if (this.#isStale(token)) return;
      this.#scene.terrainProvider = new EllipsoidTerrainProvider();
      this.#terrainReady = false;
      this.#requestRender();
      this.#emit({ kind: 'terrain_error', message: messageOf(error) });
    }
  }

  /** Whether an asynchronous terrain load has been overtaken by a newer one, or by destroy. */
  #isStale(token: number): boolean {
    return this.#destroyed || token !== this.#terrainToken;
  }

  setBasemap(source: BasemapSource | null): void {
    if (this.#destroyed) return;
    this.#basemap = source;
    this.#rebuildBasemap();
  }

  setTerrainExaggeration(factor: number): void {
    if (this.#destroyed || !Number.isFinite(factor) || factor <= 0) return;
    this.#scene.verticalExaggeration = factor;
    this.#scene.verticalExaggerationRelativeHeight = 0;
    this.#requestRender();
  }

  setLayers(layers: readonly ActiveLayer[]): string[] {
    if (this.#destroyed) return [];
    const unknown = this.#layerHost.set(layers);
    this.#requestRender();
    return unknown;
  }

  setQuality(tier: QualityTier): void {
    if (this.#destroyed) return;
    this.#quality = tier;
    this.#governor.reset(tier);
    this.#applyQuality();
  }

  // ------------------------------------------------------------------- camera

  getView(): CameraView {
    const camera = this.#camera;
    const position = camera.positionCartographic;
    // Reading heading, pitch and roll makes Cesium move the camera into a
    // local frame and back, which can shift its vectors by one unit in the
    // last place; Cesium would then draw a frame for a camera that "moved".
    // A read must leave the camera exactly as it was (see #cameraChanged).
    Cartesian3.clone(camera.position, this.#keepPosition);
    Cartesian3.clone(camera.direction, this.#keepDirection);
    Cartesian3.clone(camera.up, this.#keepUp);
    Cartesian3.clone(camera.right, this.#keepRight);
    const view = {
      lon: toDegrees(position.longitude),
      lat: toDegrees(position.latitude),
      height: position.height,
      heading: normalizeHeading(toDegrees(camera.heading)),
      pitch: toDegrees(camera.pitch),
      roll: toDegrees(CesiumMath.negativePiToPi(camera.roll)),
    };
    Cartesian3.clone(this.#keepPosition, camera.position);
    Cartesian3.clone(this.#keepDirection, camera.direction);
    Cartesian3.clone(this.#keepUp, camera.up);
    Cartesian3.clone(this.#keepRight, camera.right);
    return view;
  }

  setView(view: CameraView): void {
    if (this.#destroyed) return;
    this.#pointFlight += 1;
    this.#cancelAnimation();
    this.#camera.cancelFlight();
    this.#camera.setView({
      destination: Cartesian3.fromDegrees(view.lon, view.lat, view.height),
      orientation: {
        heading: toRadians(view.heading),
        pitch: toRadians(view.pitch),
        roll: toRadians(view.roll),
      },
    });
    this.#requestRender();
  }

  flyTo(target: FlyToTarget, options: FlyToOptions = {}): Promise<boolean> {
    if (this.#destroyed) return Promise.resolve(false);
    this.#pointFlight += 1;
    this.#cancelAnimation();
    // Every flight goes through here (Home now, search results later), so
    // this is where "reduce motion" is honoured for all of them.
    const duration = flightDuration(options.duration, this.#reducedMotion());
    return new Promise<boolean>((resolve) => {
      const callbacks = {
        duration,
        complete: () => {
          resolve(true);
        },
        cancel: () => {
          resolve(false);
        },
      };
      if (target.kind === 'bounds') {
        this.#camera.flyTo({ destination: rectangleOf(target.bounds), ...callbacks });
      } else if (target.kind === 'point') {
        this.#flyToPoint(target, callbacks);
      } else {
        const { view } = target;
        this.#camera.flyTo({
          destination: Cartesian3.fromDegrees(view.lon, view.lat, view.height),
          orientation: {
            heading: toRadians(view.heading),
            pitch: toRadians(view.pitch),
            roll: toRadians(view.roll),
          },
          ...callbacks,
        });
      }
      this.#requestRender();
    });
  }

  setMarker(marker: MapMarker | null): void {
    if (this.#destroyed) return;
    this.#markerPins.removeAll();
    if (marker !== null && Number.isFinite(marker.lon) && Number.isFinite(marker.lat)) {
      const position = Cartesian3.fromDegrees(marker.lon, marker.lat);
      this.#markerPins.add({
        position,
        image: MARKER_IMAGE,
        width: 28,
        height: 40,
        verticalOrigin: VerticalOrigin.BOTTOM,
        heightReference: HeightReference.CLAMP_TO_GROUND,
        disableDepthTestDistance: Number.POSITIVE_INFINITY,
      });
      const label =
        marker.label === undefined || marker.label === ''
          ? null
          : drawText(marker.label, MARKER_TEXT);
      if (label !== null) {
        this.#markerPins.add({
          position,
          image: label.canvas,
          width: label.width,
          height: label.height,
          horizontalOrigin: HorizontalOrigin.CENTER,
          verticalOrigin: VerticalOrigin.BOTTOM,
          pixelOffset: new Cartesian2(0, -40),
          heightReference: HeightReference.CLAMP_TO_GROUND,
          disableDepthTestDistance: Number.POSITIVE_INFINITY,
        });
      }
    }
    this.#requestRender();
  }

  zoomBy(factor: number): void {
    if (this.#destroyed || !(factor > 0)) return;
    const orbit = this.#currentOrbit();
    if (orbit === null) {
      // Nothing under the screen centre (sky): there is no point to zoom
      // towards, and moving along the line of sight would climb into the sky.
      // Change the camera's height above the ground under it instead.
      const { ground, above } = this.#heightAboveGround();
      const next = clamp(above * factor, MINIMUM_ZOOM_DISTANCE, MAXIMUM_ZOOM_DISTANCE);
      const view = this.getView();
      this.#cancelAnimation();
      this.#camera.cancelFlight();
      this.#placeCamera(view.lon, view.lat, ground + next, view.heading, view.pitch);
      return;
    }
    const range = clamp(orbit.range * factor, MINIMUM_ZOOM_DISTANCE, MAXIMUM_ZOOM_DISTANCE);
    this.#animateOrbit(orbit, { ...orbit, range }, 280);
  }

  rotateTo(heading: number): void {
    if (this.#destroyed) return;
    const orbit = this.#currentOrbit();
    if (orbit === null) {
      this.#camera.setView({
        orientation: { heading: toRadians(heading), pitch: this.#camera.pitch, roll: 0 },
      });
      this.#requestRender();
      return;
    }
    this.#animateOrbit(orbit, { ...orbit, heading: toRadians(heading) }, 450);
  }

  tiltTo(pitch: number): void {
    if (this.#destroyed) return;
    const orbit = this.#currentOrbit();
    if (orbit === null) {
      // Looking at the sky (a link with the camera pitched up, or free look
      // with the mouse): there is no ground point to tilt around, so the
      // camera turns where it stands. This is the way back to the map.
      this.#animateLook(clamp(pitch, -90, FLATTEST_PITCH), 500);
      return;
    }
    const target = toRadians(clamp(pitch, -90, FLATTEST_PITCH));
    this.#animateOrbit(orbit, { ...orbit, pitch: target }, 500);
  }

  orbitBy(deltaHeading: number, deltaPitch: number): void {
    if (this.#destroyed) return;
    this.#cancelAnimation();
    const orbit = this.#currentOrbit();
    if (orbit === null) {
      // No ground at the screen centre: turn in place (see tiltTo).
      const view = this.getView();
      this.#camera.cancelFlight();
      this.#placeCamera(
        view.lon,
        view.lat,
        view.height,
        view.heading + deltaHeading,
        lookPitch(view.pitch, deltaPitch, FLATTEST_PITCH),
      );
      return;
    }
    this.#applyOrbit({
      ...orbit,
      heading: orbit.heading + toRadians(deltaHeading),
      pitch: clamp(orbit.pitch + toRadians(deltaPitch), toRadians(-90), toRadians(FLATTEST_PITCH)),
    });
  }

  panBy(right: number, up: number): void {
    if (this.#destroyed) return;
    this.#cancelAnimation();
    const orbit = this.#currentOrbit();
    if (orbit === null) {
      this.#panInPlace(right, up);
      return;
    }
    const scale = this.#metersPerPixelAt(orbit.range);
    if (scale === null) return;
    const across = right * this.#canvas.clientWidth * scale;
    // Up the screen a tilted view covers more ground per pixel.
    const foreshortening = Math.max(Math.sin(-orbit.pitch), 0.25);
    const along = (up * this.#canvas.clientHeight * scale) / foreshortening;
    const east = across * Math.cos(orbit.heading) + along * Math.sin(orbit.heading);
    const north = -across * Math.sin(orbit.heading) + along * Math.cos(orbit.heading);

    const targetHeight = Cartographic.fromCartesian(orbit.target, undefined, this.#carto).height;
    const enu = Transforms.eastNorthUpToFixedFrame(orbit.target, undefined, this.#enu);
    const moved = Matrix4.multiplyByPoint(enu, new Cartesian3(east, north, 0), this.#vectorA);
    const cartographic = Cartographic.fromCartesian(moved, undefined, this.#carto);
    const target = Cartesian3.fromRadians(
      cartographic.longitude,
      cartographic.latitude,
      targetHeight,
    );
    this.#applyOrbit({ ...orbit, target });
  }

  // ------------------------------------------------------------ subscriptions

  onViewChange(listener: (change: ViewChange) => void): Unsubscribe {
    this.#viewListeners.add(listener);
    return () => {
      this.#viewListeners.delete(listener);
    };
  }

  onEvent(listener: (event: EngineEvent) => void): Unsubscribe {
    this.#eventListeners.add(listener);
    return () => {
      this.#eventListeners.delete(listener);
    };
  }

  // ------------------------------------------------------------------ queries

  pick(x: number, y: number): GroundPosition | null {
    if (this.#destroyed) return null;
    const hit = this.#pickSurface(x, y);
    return hit === null ? null : this.#groundPosition(hit.point, hit.onTerrain);
  }

  async sampleElevation(lon: number, lat: number): Promise<number | null> {
    const provider = this.#scene.terrainProvider;
    if (this.#destroyed || !this.#terrainReady || !(provider instanceof CesiumTerrainProvider)) {
      return null;
    }
    try {
      const [sample] = await sampleTerrainMostDetailed(
        provider,
        [Cartographic.fromDegrees(lon, lat)],
        true,
      );
      const height = sample?.height;
      return height !== undefined && Number.isFinite(height) ? height : null;
    } catch {
      return null;
    }
  }

  snapshot(): ViewChange {
    const view = this.getView();
    if (this.#destroyed) return { view, moving: false, center: null, metersPerPixel: null };
    const hit = this.#pickSurface(this.#canvas.clientWidth / 2, this.#canvas.clientHeight / 2);
    if (hit === null) return { view, moving: this.#moving, center: null, metersPerPixel: null };
    const distance = Cartesian3.distance(this.#camera.positionWC, hit.point);
    return {
      view,
      moving: this.#moving,
      center: this.#groundPosition(hit.point, hit.onTerrain),
      metersPerPixel: this.#metersPerPixelAt(distance),
    };
  }

  getStats(): EngineStats {
    const now = performance.now();
    const recent = this.#frameTimes.filter((time) => now - time <= 1000);
    let frameIntervalMs: number | null = null;
    if (recent.length >= 2) {
      const first = recent[0] ?? now;
      const last = recent[recent.length - 1] ?? now;
      frameIntervalMs = (last - first) / (recent.length - 1);
    }
    return {
      framesLastSecond: recent.length,
      frameIntervalMs,
      tilesQueued: this.#tilesQueued,
      tilesLoaded: this.#destroyed ? false : this.#scene.globe.tilesLoaded,
      moving: this.#moving,
      canvasWidth: this.#canvas.width,
      canvasHeight: this.#canvas.height,
      pixelRatio: this.#pixelRatio,
      quality: this.#quality,
      imageryLayers: this.#destroyed ? 0 : this.#scene.imageryLayers.length,
      terrainReady: this.#terrainReady,
      renderer: this.#renderer,
    };
  }

  // ------------------------------------------------------------------ private

  #requestRender(): void {
    if (!this.#destroyed) this.#scene.requestRender();
  }

  #emit(event: EngineEvent): void {
    for (const listener of [...this.#eventListeners]) listener(event);
  }

  /**
   * Stops the map drawing for ever while nothing moves.
   *
   * Before every frame Cesium asks the camera whether it turned (for its
   * `camera.changed` event, which the widget's own entity clustering listens
   * to). That check reads `camera.heading` and `camera.roll`, and those reads
   * move the camera into a local frame and back. At some positions the round
   * trip shifts the direction by one unit in the last place each time, so
   * Cesium sees a camera that "moved", draws a frame, and checks again:
   * measured over Lahore in a phone-sized window, 3 frames a second without
   * end, which on a phone is a drained battery.
   *
   * The check is wrapped so that the camera's vectors are exactly what they
   * were before it. `_updateCameraChanged` is not public API: if a Cesium
   * release renames it the wrapper is skipped, and the end-to-end test "the
   * map stops drawing when nothing moves" says so.
   */
  #keepCameraStillWhenRead(): void {
    const camera = this.#camera;
    const internals = camera as unknown as { _updateCameraChanged?: () => void };
    const original = internals._updateCameraChanged;
    if (typeof original !== 'function') return;
    const position = new Cartesian3();
    const direction = new Cartesian3();
    const up = new Cartesian3();
    const right = new Cartesian3();
    internals._updateCameraChanged = () => {
      Cartesian3.clone(camera.position, position);
      Cartesian3.clone(camera.direction, direction);
      Cartesian3.clone(camera.up, up);
      Cartesian3.clone(camera.right, right);
      original.call(camera);
      Cartesian3.clone(position, camera.position);
      Cartesian3.clone(direction, camera.direction);
      Cartesian3.clone(up, camera.up);
      Cartesian3.clone(right, camera.right);
    };
  }

  #listen(): void {
    const scene = this.#scene;
    const canvas = this.#canvas;

    this.#keepCameraStillWhenRead();
    this.#cleanups.push(
      scene.preUpdate.addEventListener(() => {
        this.#updateLight();
      }),
      scene.postRender.addEventListener(() => {
        this.#afterFrame();
      }),
      scene.globe.tileLoadProgressEvent.addEventListener((queued: number) => {
        this.#tilesQueued = queued;
        // The surface under a still camera has just become more detailed (or
        // has only now appeared): centre position, elevation and scale are due again.
        if (queued === 0) this.#notifyView();
      }),
      scene.renderError.addEventListener((_scene: Scene, error: unknown) => {
        this.#emit({ kind: 'render_error', message: messageOf(error) });
      }),
    );

    const onContextLost = (event: Event): void => {
      event.preventDefault();
      this.#emit({ kind: 'context_lost' });
    };
    // A person taking over the camera ends any animation of ours, and any flight:
    // Cesium's flight tween rewrites the camera every frame and does not stop for input.
    const onInput = (): void => {
      this.#cancelAnimation();
      this.#camera.cancelFlight();
    };
    canvas.addEventListener('webglcontextlost', onContextLost);
    canvas.addEventListener('pointerdown', onInput);
    canvas.addEventListener('wheel', onInput, { passive: true });
    this.#cleanups.push(() => {
      canvas.removeEventListener('webglcontextlost', onContextLost);
      canvas.removeEventListener('pointerdown', onInput);
      canvas.removeEventListener('wheel', onInput);
    });

    const observer = new ResizeObserver(() => {
      this.resize();
    });
    observer.observe(this.#container);
    this.#cleanups.push(() => {
      observer.disconnect();
    });

    // Browser zoom, or the window moving to a screen with another pixel density.
    let media: MediaQueryList | null = null;
    const onDensityChange = (): void => {
      this.#applyQuality();
      watchDensity();
    };
    const watchDensity = (): void => {
      media?.removeEventListener('change', onDensityChange);
      media = window.matchMedia(`(resolution: ${window.devicePixelRatio}dppx)`);
      media.addEventListener('change', onDensityChange);
    };
    watchDensity();
    this.#cleanups.push(() => {
      media?.removeEventListener('change', onDensityChange);
    });

    try {
      const gl = canvas.getContext('webgl2') ?? canvas.getContext('webgl');
      const info = gl?.getExtension('WEBGL_debug_renderer_info');
      const renderer: unknown =
        gl != null && info != null ? gl.getParameter(info.UNMASKED_RENDERER_WEBGL) : null;
      this.#renderer = typeof renderer === 'string' ? renderer : null;
    } catch {
      this.#renderer = null;
    }
  }

  #afterFrame(): void {
    const now = performance.now();
    const previous = this.#frameTimes[this.#frameTimes.length - 1];
    this.#frameTimes.push(now);
    if (this.#frameTimes.length > 240) this.#frameTimes.splice(0, 120);

    if (!this.#cameraChanged()) {
      this.#movedLastFrame = false;
      return;
    }
    // Judge smoothness only between two consecutive frames in which the camera
    // moved: frames drawn while tiles arrive under a still camera are irregular
    // by nature and say nothing about how the map feels.
    if (this.#movedLastFrame && previous !== undefined) {
      const lowered = this.#governor.frame(now - previous);
      if (lowered !== null) {
        this.#quality = lowered;
        this.#applyQuality();
        this.#emit({ kind: 'quality_lowered', tier: lowered });
      }
    }
    this.#movedLastFrame = true;
    this.#moving = true;
    // Cesium's own moveEnd event can lag by seconds when frames are slow, so
    // "the camera has come to rest" is decided here.
    if (this.#settleTimer !== null) clearTimeout(this.#settleTimer);
    this.#settleTimer = setTimeout(() => {
      this.#settleTimer = null;
      this.#moving = false;
      this.#notifyView();
    }, SETTLE_MS);
    this.#notifyView();
  }

  /**
   * Whether the camera is somewhere else than at the last call.
   *
   * Runs after every frame, so it must only read. `camera.heading`, `pitch`
   * and `roll` are not plain reads: Cesium moves the camera into a local frame
   * and back to compute them, and the round trip can shift the direction by
   * one unit in the last place. Cesium then sees a camera that changed and
   * draws another frame, which reads the angles again: at some positions the
   * map never stopped drawing (found on a phone-sized window over Lahore, 3
   * frames a second for ever with nothing moving). The world-frame vectors
   * carry the same information without touching the camera.
   */
  #cameraChanged(): boolean {
    const camera = this.#camera;
    const last = this.#lastCamera;
    if (last === null) {
      this.#lastCamera = {
        position: Cartesian3.clone(camera.positionWC),
        direction: Cartesian3.clone(camera.directionWC),
        up: Cartesian3.clone(camera.upWC),
      };
      return true;
    }
    const changed =
      !Cartesian3.equalsEpsilon(last.position, camera.positionWC, 0, 0.005) ||
      !Cartesian3.equalsEpsilon(last.direction, camera.directionWC, 0, 1e-6) ||
      !Cartesian3.equalsEpsilon(last.up, camera.upWC, 0, 1e-6);
    if (changed) {
      Cartesian3.clone(camera.positionWC, last.position);
      Cartesian3.clone(camera.directionWC, last.direction);
      Cartesian3.clone(camera.upWC, last.up);
    }
    return changed;
  }

  #notifyView(): void {
    if (this.#viewListeners.size === 0 || this.#destroyed) return;
    const change = this.snapshot();
    for (const listener of [...this.#viewListeners]) listener(change);
  }

  /** Point the fixed light at the ground under the camera, from the north-west. */
  #updateLight(): void {
    const position = this.#camera.positionCartographic;
    const elevation = toRadians(lightElevationForHeight(position.height));
    const below = Cartesian3.fromRadians(
      position.longitude,
      position.latitude,
      0,
      undefined,
      this.#vectorA,
    );
    const enu = Transforms.eastNorthUpToFixedFrame(below, undefined, this.#enu);
    // Unit vector from the ground towards the light, in east-north-up; the
    // light travels the opposite way.
    const towardsLight = Cartesian3.fromElements(
      Math.sin(LIGHT_AZIMUTH) * Math.cos(elevation),
      Math.cos(LIGHT_AZIMUTH) * Math.cos(elevation),
      Math.sin(elevation),
      this.#vectorB,
    );
    const direction = Matrix4.multiplyByPointAsVector(enu, towardsLight, this.#lightDirection);
    Cartesian3.negate(direction, direction);
    Cartesian3.normalize(direction, direction);
    this.#light.direction = direction;
  }

  #applyShading(): void {
    const shading = this.#basemap?.shadedRelief === true ? SHADING.shadedRelief : SHADING.flat;
    const globe = this.#scene.globe;
    globe.vertexShadowDarkness = shading.ambient;
    globe.lambertDiffuseMultiplier = shading.diffuse;
  }

  #applyQuality(): void {
    const settings = QUALITY_SETTINGS[this.#quality];
    const dpr = window.devicePixelRatio > 0 ? window.devicePixelRatio : 1;
    this.#pixelRatio = effectivePixelRatio(this.#quality, dpr);
    this.#widget.useBrowserRecommendedResolution = false;
    this.#widget.resolutionScale = this.#pixelRatio / dpr;

    const scene = this.#scene;
    scene.globe.maximumScreenSpaceError = settings.maximumScreenSpaceError;
    scene.globe.tileCacheSize = settings.tileCacheSize;
    scene.globe.preloadSiblings = settings.preloadSiblings;
    scene.msaaSamples = settings.msaaSamples;
    scene.postProcessStages.fxaa.enabled = settings.fxaa;

    // Tile size and retina choice both depend on the tier.
    if (this.#basemap !== null && this.#basemapBuiltFor !== this.#basemapKey()) {
      this.#rebuildBasemap();
    }
    this.#requestRender();
  }

  #basemapKey(): string {
    return `${this.#quality}@${this.#pixelRatio}`;
  }

  #usesRetina(source: BasemapSource): boolean {
    return source.retinaUrlTemplate !== undefined && wantsRetinaTiles(this.#pixelRatio);
  }

  #rebuildBasemap(): void {
    const layers = this.#scene.imageryLayers;
    for (const layer of this.#basemapLayers) layers.remove(layer, true);
    this.#basemapLayers = [];
    this.#basemapErrorAt = 0;
    this.#applyShading();

    const source = this.#basemap;
    if (source !== null) {
      const retina = this.#usesRetina(source);
      this.#basemapBuiltFor = this.#basemapKey();
      const url = retina ? (source.retinaUrlTemplate ?? source.urlTemplate) : source.urlTemplate;
      // What Cesium is told the tile size is decides which zoom it asks for;
      // see declaredTilePixels. The real size of the image (256, or 512 for
      // @2x) does not enter into it.
      const declaredPixels = declaredTilePixels(
        source.tileSize,
        this.#pixelRatio,
        QUALITY_SETTINGS[this.#quality].maximumScreenSpaceError,
      );

      const build = (
        maximumLevel: number,
        bounds?: BoundsTuple,
        minimumTerrainLevel?: number,
      ): ImageryLayer => {
        const provider = new UrlTemplateImageryProvider({
          url,
          tilingScheme: this.#mercator,
          maximumLevel,
          tileWidth: declaredPixels,
          tileHeight: declaredPixels,
          enablePickFeatures: false,
          ...(bounds === undefined ? {} : { rectangle: rectangleOf(bounds) }),
        });
        provider.errorEvent.addEventListener((error: unknown) => {
          this.#onBasemapError(source.id, error);
        });
        return new ImageryLayer(
          provider,
          minimumTerrainLevel === undefined ? {} : { minimumTerrainLevel },
        );
      };

      if (source.worldMaxZoom !== undefined && source.detailBounds !== undefined) {
        // Two layers so that no tile is requested that does not exist: the world
        // at low zoom, and the detailed region on top of it.
        // The detailed layer joins in only where the terrain is fine enough to
        // ask for zooms the world layer does not have (a terrain tile of level
        // L is draped with imagery of about zoom L + 1). From farther away the
        // two would show the same tiles, but Cesium may pick a different zoom
        // for the smaller rectangle: a patch with labels of another size, cut
        // off at the region's edge, in the middle of the globe.
        this.#basemapLayers = [
          build(source.worldMaxZoom),
          build(source.maxZoom, source.detailBounds, Math.max(0, source.worldMaxZoom - 1)),
        ];
      } else {
        this.#basemapLayers = [build(source.maxZoom)];
      }
      // Below every other imagery layer, in order.
      this.#basemapLayers.forEach((layer, index) => {
        layers.add(layer, index);
      });
    }
    this.#requestRender();
  }

  #onBasemapError(basemapId: string, error: unknown): void {
    if (this.#destroyed || this.#basemap?.id !== basemapId) return;
    const now = performance.now();
    // One report per ten seconds is enough to tell the person; every failed tile is not.
    if (this.#basemapErrorAt !== 0 && now - this.#basemapErrorAt < 10_000) return;
    this.#basemapErrorAt = now;
    this.#emit({ kind: 'basemap_error', basemapId, message: messageOf(error) });
  }

  /** The drawn surface under a canvas position: terrain where loaded, otherwise the ellipsoid. */
  #pickSurface(x: number, y: number): { point: Cartesian3; onTerrain: boolean } | null {
    const position = Cartesian2.fromElements(x, y, this.#window);
    const ray = this.#camera.getPickRay(position, this.#ray);
    if (ray === undefined) return null;
    const onTerrain = this.#scene.globe.pick(ray, this.#scene, this.#hit);
    // Without a loaded terrain the globe is the flat ellipsoid: a hit on it is a
    // position, not an elevation (it would read 0 m, or minus the geoid at sea level).
    if (onTerrain !== undefined) return { point: onTerrain, onTerrain: this.#terrainReady };
    const onEllipsoid = this.#camera.pickEllipsoid(position, undefined, this.#hit);
    return onEllipsoid === undefined ? null : { point: onEllipsoid, onTerrain: false };
  }

  #groundPosition(point: Cartesian3, onTerrain: boolean): GroundPosition {
    const cartographic = Cartographic.fromCartesian(point, undefined, this.#carto);
    return {
      lon: toDegrees(cartographic.longitude),
      lat: toDegrees(cartographic.latitude),
      height: onTerrain
        ? unexaggerateHeight(
            cartographic.height,
            this.#scene.verticalExaggeration,
            this.#scene.verticalExaggerationRelativeHeight,
          )
        : null,
    };
  }

  #metersPerPixelAt(distance: number): number | null {
    const frustum = this.#camera.frustum;
    if (!(frustum instanceof PerspectiveFrustum)) return null;
    const fovy = frustum.fovy;
    return fovy === undefined ? null : metersPerPixel(distance, fovy, this.#canvas.clientHeight);
  }

  /** The camera described as heading, pitch and distance around the surface point at the screen centre. */
  #currentOrbit(): Orbit | null {
    const hit = this.#pickSurface(this.#canvas.clientWidth / 2, this.#canvas.clientHeight / 2);
    if (hit === null) return null;
    const camera = this.#camera;
    const target = Cartesian3.clone(hit.point);
    const enu = Transforms.eastNorthUpToFixedFrame(target, undefined, this.#enu);
    const inverse = Matrix4.inverseTransformation(enu, this.#enuInverse);
    const direction = Matrix4.multiplyByPointAsVector(inverse, camera.directionWC, this.#vectorA);
    const up = Matrix4.multiplyByPointAsVector(inverse, camera.upWC, this.#vectorB);
    const pitch = Math.asin(clamp(direction.z, -1, 1));
    // Looking straight down, the view direction has no compass bearing; the top of the screen does.
    const heading =
      Math.abs(direction.z) > 0.9995
        ? Math.atan2(up.x, up.y)
        : Math.atan2(direction.x, direction.y);
    const range = Cartesian3.distance(camera.positionWC, target);
    return range > 0 ? { target, heading, pitch, range } : null;
  }

  #flyToPoint(
    target: Extract<FlyToTarget, { kind: 'point' }>,
    callbacks: { duration: number; complete: () => void; cancel: () => void },
  ): void {
    const cartographic = Cartographic.fromDegrees(target.lon, target.lat);
    const exaggeration = this.#scene.verticalExaggeration;
    const relative = this.#scene.verticalExaggerationRelativeHeight;
    // The drawn surface is scaled by the exaggeration; aim at what is drawn.
    // Without a given height, only the terrain already loaded is known, which
    // from far away is a coarse level (several kilometres low on a peak), so
    // the exact height is fetched while the camera flies and the aim is put
    // right at the end if it was off by enough to see.
    const exact = target.height === undefined ? this.sampleElevation(target.lon, target.lat) : null;
    const aimed =
      target.height === undefined
        ? (this.#scene.globe.getHeight(cartographic) ?? 0)
        : exaggerateHeight(target.height, exaggeration, relative);
    const range = Math.max(target.range, MINIMUM_ZOOM_DISTANCE * 4);
    const pitch = toRadians(clamp(target.pitch ?? DEFAULT_POINT_PITCH, -90, -10));
    const flight = this.#pointFlight;
    const aimAt = (height: number, options: typeof callbacks): void => {
      this.#camera.flyToBoundingSphere(
        new BoundingSphere(Cartesian3.fromDegrees(target.lon, target.lat, height), 0),
        {
          ...options,
          offset: new HeadingPitchRange(this.#camera.heading, pitch, range),
        },
      );
    };
    aimAt(aimed, {
      ...callbacks,
      complete: () => {
        if (exact === null) {
          callbacks.complete();
          return;
        }
        const arrived = Cartesian3.clone(this.#camera.positionWC);
        void exact.then((height) => {
          const stillHere =
            !this.#destroyed &&
            flight === this.#pointFlight &&
            Cartesian3.equalsEpsilon(arrived, this.#camera.positionWC, 0, 0.5);
          const drawn =
            height === null ? Number.NaN : exaggerateHeight(height, exaggeration, relative);
          if (!stillHere || !needsAimCorrection(aimed, drawn, range)) {
            callbacks.complete();
            return;
          }
          aimAt(drawn, { ...callbacks, duration: this.#reducedMotion() ? 0 : 0.8 });
          this.#requestRender();
        });
      },
    });
  }

  #reducedMotion(): boolean {
    return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  }

  /** Jump to a position and orientation (degrees), keeping the camera upright. */
  #placeCamera(lon: number, lat: number, height: number, heading: number, pitch: number): void {
    this.#camera.setView({
      destination: Cartesian3.fromDegrees(lon, lat, height),
      orientation: { heading: toRadians(heading), pitch: toRadians(pitch), roll: 0 },
    });
    this.#requestRender();
  }

  /** The camera's height above the terrain under it (above the ellipsoid where no terrain is loaded). */
  #heightAboveGround(): { ground: number; above: number } {
    const position = this.#camera.positionCartographic;
    const ground = this.#scene.globe.getHeight(position) ?? 0;
    return { ground, above: Math.max(position.height - ground, MINIMUM_ZOOM_DISTANCE) };
  }

  /**
   * Arrow keys while the screen centre shows sky: slide the camera over the
   * ground it stands above, by the same fraction of the screen as usual,
   * scaled by its height.
   */
  #panInPlace(right: number, up: number): void {
    const scale = this.#metersPerPixelAt(this.#heightAboveGround().above);
    if (scale === null) return;
    const view = this.getView();
    const heading = toRadians(view.heading);
    const across = right * this.#canvas.clientWidth * scale;
    const along = up * this.#canvas.clientHeight * scale;
    const east = across * Math.cos(heading) + along * Math.sin(heading);
    const north = -across * Math.sin(heading) + along * Math.cos(heading);
    const below = Cartesian3.fromDegrees(view.lon, view.lat, 0, undefined, this.#vectorB);
    const enu = Transforms.eastNorthUpToFixedFrame(below, undefined, this.#enu);
    const moved = Matrix4.multiplyByPoint(enu, new Cartesian3(east, north, 0), this.#vectorA);
    const cartographic = Cartographic.fromCartesian(moved, undefined, this.#carto);
    this.#camera.cancelFlight();
    this.#placeCamera(
      toDegrees(cartographic.longitude),
      toDegrees(cartographic.latitude),
      view.height,
      view.heading,
      view.pitch,
    );
  }

  /** Tilt the camera where it stands to `toPitch` degrees. */
  #animateLook(toPitch: number, durationMs: number): void {
    this.#cancelAnimation();
    this.#camera.cancelFlight();
    const from = this.getView();
    if (this.#reducedMotion() || durationMs <= 0) {
      this.#placeCamera(from.lon, from.lat, from.height, from.heading, toPitch);
      return;
    }
    const start = performance.now();
    const step = (now: number): void => {
      if (this.#destroyed) return;
      const t = clamp((now - start) / durationMs, 0, 1);
      const pitch = from.pitch + (toPitch - from.pitch) * easeInOut(t);
      this.#placeCamera(from.lon, from.lat, from.height, from.heading, pitch);
      this.#animation = t < 1 ? requestAnimationFrame(step) : 0;
    };
    this.#animation = requestAnimationFrame(step);
  }

  #applyOrbit(orbit: Orbit): void {
    const camera = this.#camera;
    camera.lookAt(orbit.target, new HeadingPitchRange(orbit.heading, orbit.pitch, orbit.range));
    // lookAt leaves the camera locked to the target's frame; give it back to the controller.
    camera.lookAtTransform(Matrix4.IDENTITY);
    this.#requestRender();
  }

  #animateOrbit(from: Orbit, to: Orbit, durationMs: number): void {
    this.#cancelAnimation();
    this.#camera.cancelFlight();
    if (this.#reducedMotion() || durationMs <= 0) {
      this.#applyOrbit(to);
      return;
    }
    const start = performance.now();
    const headingDelta = CesiumMath.negativePiToPi(to.heading - from.heading);
    const logFrom = Math.log(from.range);
    const logTo = Math.log(to.range);
    const step = (now: number): void => {
      if (this.#destroyed) return;
      const t = clamp((now - start) / durationMs, 0, 1);
      const k = easeInOut(t);
      this.#applyOrbit({
        target: to.target,
        heading: from.heading + headingDelta * k,
        pitch: from.pitch + (to.pitch - from.pitch) * k,
        // Zooming feels even when the distance changes by a constant ratio per frame.
        range: Math.exp(logFrom + (logTo - logFrom) * k),
      });
      this.#animation = t < 1 ? requestAnimationFrame(step) : 0;
    };
    this.#animation = requestAnimationFrame(step);
  }

  #cancelAnimation(): void {
    if (this.#animation !== 0) cancelAnimationFrame(this.#animation);
    this.#animation = 0;
  }
}

/**
 * Create the engine inside `container` (which must have a size).
 * Throws `MapEngineError`: `webgl_unavailable` when the browser cannot give
 * us a WebGL context, `engine_failed` for anything else.
 */
export function createMapEngine(container: HTMLElement, options: MapEngineOptions): MapEngine {
  if (!webglAvailable()) {
    throw new MapEngineError('webgl_unavailable', 'This browser could not create a WebGL context.');
  }
  try {
    return new CesiumMapEngine(container, options);
  } catch (error) {
    const message = messageOf(error);
    // Cesium's own wording when context creation or a required capability fails.
    const webgl = /webgl|context/i.test(message);
    throw new MapEngineError(webgl ? 'webgl_unavailable' : 'engine_failed', message, {
      cause: error,
    });
  }
}
