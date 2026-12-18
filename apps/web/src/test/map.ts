import type { MapConfigResponse } from '@pk3d/shared/contracts/map';
import { vi } from 'vitest';
import type {
  CameraView,
  EngineEvent,
  EngineStats,
  MapEngine,
  MapEngineOptions,
  ViewChange,
} from '@/engine';

/**
 * A `GET /api/map/config` body in the real contract shape, as a server with
 * terrain and the OSM basemaps built but no satellite key would send it.
 * Pass `patch` to describe other servers.
 */
export function mockMapConfig(patch: Partial<MapConfigResponse> = {}): MapConfigResponse {
  return {
    terrain: {
      url: '/terrain',
      attribution: 'Terrain: Copernicus GLO-30 (test credit)',
      maxZoom: 13,
      available: true,
      coverageNote: 'Detailed terrain inside 60-79 E, 23-39 N; coarse elsewhere.',
      geoidUrl: '/terrain/geoid.json',
    },
    basemaps: [
      {
        id: 'terrain',
        available: true,
        urlTemplate: '/tiles/relief/{z}/{x}/{y}.webp',
        minZoom: 0,
        maxZoom: 11,
        attribution: 'Relief: Copernicus GLO-30 (test credit)',
        tileSize: 256,
        worldMaxZoom: 6,
        detailBounds: [60, 23, 79, 39],
      },
      {
        id: 'satellite',
        available: false,
        reason: 'missing_key',
        urlTemplate: '/api/imagery/satellite/{z}/{x}/{y}',
        minZoom: 0,
        maxZoom: 19,
        attribution: '',
        tileSize: 256,
      },
      {
        id: 'streets',
        available: true,
        urlTemplate: '/tiles/basemap/v1/streets/{z}/{x}/{y}.png',
        retinaUrlTemplate: '/tiles/basemap/v1/streets/{z}/{x}/{y}@2x.png',
        minZoom: 0,
        maxZoom: 18,
        attribution: '© OpenMapTiles © OpenStreetMap contributors',
        attributionLinks: [
          { text: '© OpenMapTiles', url: 'https://openmaptiles.org/' },
          {
            text: '© OpenStreetMap contributors',
            url: 'https://www.openstreetmap.org/copyright',
          },
        ],
        tileSize: 256,
      },
      {
        id: 'dark',
        available: true,
        urlTemplate: '/tiles/basemap/v1/dark/{z}/{x}/{y}.png',
        retinaUrlTemplate: '/tiles/basemap/v1/dark/{z}/{x}/{y}@2x.png',
        minZoom: 0,
        maxZoom: 18,
        attribution: '© OpenMapTiles © OpenStreetMap contributors',
        tileSize: 256,
      },
    ],
    layers: [
      {
        id: 'places',
        available: true,
        dataset: {
          id: 'osm-places',
          title: 'OpenStreetMap places',
          status: 'reference',
          version: 'test',
          records: 3,
          loadedAt: '2026-12-18T05:00:00.000Z',
        },
        attribution: '© OpenStreetMap contributors',
      },
      {
        id: 'boundaries',
        available: false,
        reason: 'not_built',
        buildCommand: 'bash pipeline/boundaries/build.sh',
        dataset: null,
      },
    ],
    bounds: { pakistan: [60.87, 23.63, 77.84, 37.1] },
    ...patch,
  };
}

const HOME_VIEW: CameraView = {
  lon: 69.35,
  lat: 30.37,
  height: 2_600_000,
  heading: 0,
  pitch: -90,
  roll: 0,
};

/** A `MapEngine` that draws nothing and records what it was asked to do. */
export function createFakeEngine(options: MapEngineOptions) {
  let view: CameraView = options.initialView ?? HOME_VIEW;
  const viewListeners = new Set<(change: ViewChange) => void>();
  const eventListeners = new Set<(event: EngineEvent) => void>();
  const snapshot = (moving = false): ViewChange => ({
    view,
    moving,
    center: { lon: view.lon, lat: view.lat, height: 420 },
    metersPerPixel: view.height / 600,
  });
  const stats: EngineStats = {
    framesLastSecond: 0,
    frameIntervalMs: null,
    tilesQueued: 0,
    tilesLoaded: true,
    moving: false,
    canvasWidth: 800,
    canvasHeight: 600,
    pixelRatio: 1,
    quality: options.quality,
    imageryLayers: 0,
    terrainReady: false,
    renderer: 'fake',
  };

  const engine = {
    destroy: vi.fn<MapEngine['destroy']>(),
    resize: vi.fn<MapEngine['resize']>(),
    setTerrain: vi.fn<MapEngine['setTerrain']>(() => Promise.resolve()),
    setBasemap: vi.fn<MapEngine['setBasemap']>(),
    setTerrainExaggeration: vi.fn<MapEngine['setTerrainExaggeration']>(),
    setLayers: vi.fn<MapEngine['setLayers']>(() => []),
    setQuality: vi.fn<MapEngine['setQuality']>(),
    getView: vi.fn<MapEngine['getView']>(() => view),
    setView: vi.fn<MapEngine['setView']>((next) => {
      view = next;
    }),
    flyTo: vi.fn<MapEngine['flyTo']>(() => Promise.resolve(true)),
    setMarker: vi.fn<MapEngine['setMarker']>(),
    zoomBy: vi.fn<MapEngine['zoomBy']>(),
    rotateTo: vi.fn<MapEngine['rotateTo']>(),
    tiltTo: vi.fn<MapEngine['tiltTo']>(),
    orbitBy: vi.fn<MapEngine['orbitBy']>(),
    panBy: vi.fn<MapEngine['panBy']>(),
    onViewChange: vi.fn<MapEngine['onViewChange']>((listener) => {
      viewListeners.add(listener);
      return () => viewListeners.delete(listener);
    }),
    onEvent: vi.fn<MapEngine['onEvent']>((listener) => {
      eventListeners.add(listener);
      return () => eventListeners.delete(listener);
    }),
    pick: vi.fn<MapEngine['pick']>(() => ({ lon: 73.0479, lat: 33.6844, height: 540 })),
    sampleElevation: vi.fn<MapEngine['sampleElevation']>(() => Promise.resolve(540)),
    snapshot: vi.fn<MapEngine['snapshot']>(() => snapshot()),
    getStats: vi.fn<MapEngine['getStats']>(() => stats),
  } satisfies MapEngine;

  return {
    engine,
    options,
    /** Pretend the camera moved (for example at the end of a drag). */
    moveTo(next: CameraView, moving = false): void {
      view = next;
      for (const listener of [...viewListeners]) listener(snapshot(moving));
    },
    emit(event: EngineEvent): void {
      for (const listener of [...eventListeners]) listener(event);
    },
  };
}

export type FakeEngine = ReturnType<typeof createFakeEngine>;
