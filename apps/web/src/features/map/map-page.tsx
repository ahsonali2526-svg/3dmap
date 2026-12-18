import type { MapConfigResponse } from '@pk3d/shared/contracts/map';
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
} from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { useLocation } from 'react-router';
import { QueryError } from '@/components/layout/query-error';
import { Button } from '@/components/ui/button';
import { isolate } from '@/lib/utils';
import {
  initialQualityTier,
  layerRegistry,
  readDeviceHints,
  type CameraView,
  type EngineEvent,
  type FlyToTarget,
  type QualityTier,
} from '@/engine';
import { Attribution } from './components/attribution';
import { DebugOverlay } from './components/debug-overlay';
import { MapNotices, type MapNotice } from './components/map-notices';
import { MapPanel } from './components/map-panel';
import { NavControls } from './components/nav-controls';
import { PositionReadout } from './components/position-readout';
import { ScaleBar } from './components/scale-bar';
import { SearchBox } from './search/search-box';
import {
  attributionCredits,
  MAP_CONFIG_QUERY_KEY,
  resolveBasemap,
  toBasemapSource,
  useMapConfig,
} from './map-config';
import { MapContext, type MapContextValue } from './map-context';
import { useMapStore } from './map-store';
import { useMapEngine } from './use-map-engine';
import { readInitialMapState, useMapUrlSync } from './use-url-sync';

/** Fractions of the screen and degrees moved per key press on the map itself. */
const KEY_PAN = 0.15;
const KEY_TURN = 15;
const KEY_TILT = 10;
/**
 * After a tile or terrain failure the map config is asked for again, at most this
 * often: when the server's data was rebuilt, the old addresses answer 404 by design
 * and only a fresh config has the new ones.
 */
const CONFIG_REFRESH_AFTER_ERROR_MS = 30_000;

/**
 * The credit for a layer that is on: the loaded dataset's own credit and
 * name from the server when it has one, so the map always says which data
 * it shows; otherwise the layer module's credit.
 */
function layerCredit(
  id: string,
  configs: MapConfigResponse['layers'],
  provisional: (title: string) => string,
): string | undefined {
  const config = configs.find((layer) => layer.id === id);
  if (config?.dataset?.status === 'provisional') {
    // Boundaries: the dataset's name is always on the map, marked provisional.
    return [provisional(config.dataset.title), config.attribution]
      .filter((part) => part !== undefined && part !== '')
      .join(' · ');
  }
  return config?.attribution ?? layerRegistry.get(id)?.attribution;
}

function isTyping(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  return target.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName);
}

function CentredMessage({
  title,
  body,
  children,
  busy = false,
}: {
  title: string;
  body?: string;
  children?: React.ReactNode;
  busy?: boolean;
}) {
  return (
    <div
      role={busy ? 'status' : 'alert'}
      className="absolute inset-0 z-20 grid place-items-center overflow-y-auto bg-background/80 p-4 backdrop-blur-sm"
    >
      <div className="w-full max-w-md rounded-xl border border-border bg-card p-6 text-center shadow-pop">
        <p
          className={
            busy
              ? 'animate-pulse text-sm text-muted-foreground'
              : 'font-display text-xl font-semibold text-balance'
          }
        >
          {title}
        </p>
        {body !== undefined && (
          <p className="mt-3 leading-relaxed text-pretty text-muted-foreground">{body}</p>
        )}
        {children !== undefined && <div className="mt-5 flex justify-center">{children}</div>}
      </div>
    </div>
  );
}

interface SessionProps {
  config: MapConfigResponse;
  quality: QualityTier;
  /** Where to start: the link's view, or where the previous engine stopped. */
  getStartView: () => CameraView | null;
  onView: (view: CameraView) => void;
  onRestart: () => void;
}

/**
 * One life of the engine, with everything that belongs to it: what failed,
 * which notices were dismissed, the URL controller. "Restart the map"
 * remounts this component, so none of that state can leak into the next life.
 */
function MapSession({ config, quality, getStartView, onView, onRestart }: SessionProps) {
  const { t } = useTranslation();
  const [surface, setSurface] = useState<HTMLDivElement | null>(null);
  const [host, setHost] = useState<HTMLDivElement | null>(null);
  const home = config.bounds.pakistan;

  const { engine, status, failure } = useMapEngine(host, () => ({
    homeBounds: home,
    initialView: getStartView() ?? undefined,
    quality,
  }));

  const basemapId = useMapStore((state) => state.basemap);
  const exaggeration = useMapStore((state) => state.exaggeration);
  const layers = useMapStore((state) => state.layers);
  const debug = useMapStore((state) => state.debug);
  const layerErrors = useMapStore((state) => state.layerErrors);

  const [terrainFailed, setTerrainFailed] = useState(false);
  const [failedBasemap, setFailedBasemap] = useState<string | null>(null);
  const [qualityLowered, setQualityLowered] = useState(false);
  const [stopped, setStopped] = useState<'context_lost' | 'render_error' | null>(null);
  const [dismissed, setDismissed] = useState<ReadonlySet<string>>(new Set());

  const resolved = useMemo(() => resolveBasemap(config, basemapId), [config, basemapId]);
  const activeBasemap = resolved.active;
  const terrain = config.terrain;

  const queryClient = useQueryClient();
  const lastConfigRefresh = useRef(Number.NEGATIVE_INFINITY);
  const refreshConfig = useCallback(() => {
    const now = Date.now();
    if (now - lastConfigRefresh.current < CONFIG_REFRESH_AFTER_ERROR_MS) return;
    lastConfigRefresh.current = now;
    void queryClient.invalidateQueries({ queryKey: MAP_CONFIG_QUERY_KEY });
  }, [queryClient]);

  // New tile addresses (the server's data was rebuilt): what failed before says
  // nothing about the new tiles.
  // (Adjusted while rendering, as React recommends for state that follows a prop.)
  const activeUrl = activeBasemap?.urlTemplate;
  const [failureUrl, setFailureUrl] = useState(activeUrl);
  if (failureUrl !== activeUrl) {
    setFailureUrl(activeUrl);
    setFailedBasemap(null);
  }

  // ------------------------------------------------- store/config -> engine
  useEffect(() => {
    if (engine === null) return;
    return engine.onEvent((event: EngineEvent) => {
      switch (event.kind) {
        case 'terrain_error':
          console.error('Terrain could not be loaded:', event.message);
          setTerrainFailed(true);
          refreshConfig();
          break;
        case 'terrain_ready':
          setTerrainFailed(false);
          break;
        case 'basemap_error':
          setFailedBasemap(event.basemapId);
          refreshConfig();
          break;
        case 'quality_lowered':
          setQualityLowered(true);
          break;
        case 'context_lost':
          setStopped('context_lost');
          break;
        case 'render_error':
          console.error('The map stopped drawing:', event.message);
          setStopped('render_error');
          break;
        case 'layer_status':
          if (event.status === 'error') {
            console.warn(`Layer "${event.layerId}" could not load its data:`, event.message);
          }
          useMapStore.getState().setLayerStatus(event.layerId, event.status, event.message);
          break;
      }
    });
  }, [engine, refreshConfig]);

  useEffect(() => {
    if (engine === null) return;
    void engine.setTerrain(terrain.available ? { url: terrain.url } : null);
  }, [engine, terrain.available, terrain.url]);

  useEffect(() => {
    engine?.setBasemap(activeBasemap === null ? null : toBasemapSource(activeBasemap));
  }, [engine, activeBasemap]);

  useEffect(() => {
    engine?.setTerrainExaggeration(exaggeration);
  }, [engine, exaggeration]);

  useEffect(() => {
    engine?.setLayers(layers);
  }, [engine, layers]);

  useEffect(() => {
    if (engine === null) return;
    return engine.onViewChange((change) => {
      onView(change.view);
    });
  }, [engine, onView]);

  // ------------------------------------------------------------ URL <-> map
  const applyView = useCallback(
    (view: CameraView | null) => {
      if (engine === null) return;
      if (view !== null) engine.setView(view);
      else void engine.flyTo({ kind: 'bounds', bounds: home }, { duration: 0 });
    },
    [engine, home],
  );
  const sync = useMapUrlSync({ engine, getFallbackView: getStartView, applyView });

  const actions = useMemo(
    () => ({
      goHome: () => {
        if (engine === null) return;
        sync.beginDiscreteMove();
        // Finished or interrupted: either way this move's claim on a history entry ends here.
        void engine.flyTo({ kind: 'bounds', bounds: home }).finally(sync.endDiscreteMove);
      },
      flyTo: (target: FlyToTarget) => {
        if (engine === null) return Promise.resolve(false);
        sync.beginDiscreteMove();
        return engine.flyTo(target).finally(sync.endDiscreteMove);
      },
      currentLink: () => {
        const link = new URL(window.location.href);
        link.hash = sync.flush();
        return link.toString();
      },
    }),
    [engine, sync, home],
  );

  const context = useMemo<MapContextValue>(
    () => ({ engine, config, actions, surface }),
    [engine, config, actions, surface],
  );

  // ---------------------------------------------------------------- notices
  const notices = useMemo(() => {
    const list: MapNotice[] = [];
    const name = (id: string): string =>
      t(`map.basemaps.${id as 'terrain' | 'satellite' | 'streets' | 'dark'}`);
    if (!terrain.available) {
      list.push({
        id: 'terrain-unavailable',
        tone: 'info',
        title: t('map.notices.terrainUnavailableTitle'),
        body:
          terrain.buildCommand === undefined
            ? t('map.notices.terrainUnavailableBody')
            : `${t('map.notices.terrainUnavailableBody')} ${t('map.notices.buildWith', { command: terrain.buildCommand })}`,
      });
    } else if (terrainFailed) {
      list.push({
        id: 'terrain-error',
        tone: 'warning',
        title: t('map.notices.terrainErrorTitle'),
        body: t('map.notices.terrainErrorBody'),
      });
    }
    if (activeBasemap === null) {
      list.push({
        id: 'no-basemap',
        tone: 'warning',
        title: t('map.notices.noBasemapTitle'),
        body: t('map.notices.noBasemapBody'),
      });
    } else if (resolved.unavailableRequest !== null) {
      list.push({
        id: `fallback-${resolved.unavailableRequest}`,
        tone: 'info',
        title: t('map.notices.fallbackTitle', { requested: name(resolved.unavailableRequest) }),
        body: t('map.notices.fallbackBody', { shown: name(activeBasemap.id) }),
      });
    }
    if (activeBasemap?.id !== undefined && failedBasemap === activeBasemap.id) {
      list.push({
        id: `basemap-error-${activeBasemap.id}`,
        tone: 'warning',
        title: t('map.notices.basemapErrorTitle', { name: name(activeBasemap.id) }),
        body: t('map.notices.basemapErrorBody'),
      });
    }
    for (const [layerId, reason] of Object.entries(layerErrors)) {
      const definition = layerRegistry.get(layerId);
      if (definition === undefined || reason === 'not_built') continue;
      list.push({
        id: `layer-error-${layerId}`,
        tone: 'warning',
        title: t('map.layers.failedTitle', {
          layer: t(definition.titleKey as 'map.layers.places.title'),
        }),
        body: t('map.layers.failedBody'),
      });
    }
    if (qualityLowered) {
      list.push({
        id: 'quality-lowered',
        tone: 'info',
        title: t('map.notices.qualityLoweredTitle'),
        body: t('map.notices.qualityLoweredBody'),
      });
    }
    return list.filter((notice) => !dismissed.has(notice.id));
  }, [
    t,
    terrain.available,
    terrain.buildCommand,
    terrainFailed,
    activeBasemap,
    resolved.unavailableRequest,
    failedBasemap,
    layerErrors,
    qualityLowered,
    dismissed,
  ]);

  const credits = useMemo(
    () =>
      attributionCredits([
        activeBasemap === null
          ? null
          : { attribution: activeBasemap.attribution, links: activeBasemap.attributionLinks },
        terrain.available && !terrainFailed
          ? { attribution: terrain.attribution, links: terrain.attributionLinks }
          : null,
        ...layers.map((layer) => ({
          attribution: layerCredit(layer.id, config.layers, (title) =>
            t('map.layers.provisionalCredit', { title: isolate(title) }),
          ),
        })),
      ]),
    [
      activeBasemap,
      terrain.available,
      terrain.attribution,
      terrain.attributionLinks,
      terrainFailed,
      layers,
      config.layers,
      t,
    ],
  );

  // --------------------------------------------------------------- keyboard
  const onMapKeyDown = (event: KeyboardEvent<HTMLDivElement>): void => {
    if (engine === null || event.target !== event.currentTarget) return;
    if (event.altKey || event.ctrlKey || event.metaKey) return;
    const arrows: Record<string, [number, number]> = {
      ArrowLeft: [-1, 0],
      ArrowRight: [1, 0],
      ArrowUp: [0, 1],
      ArrowDown: [0, -1],
    };
    const arrow = arrows[event.key];
    if (arrow !== undefined) {
      event.preventDefault();
      if (event.shiftKey) engine.orbitBy(arrow[0] * KEY_TURN, arrow[1] * KEY_TILT);
      else engine.panBy(arrow[0] * KEY_PAN, arrow[1] * KEY_PAN);
    } else if (event.key === '+' || event.key === '=') {
      event.preventDefault();
      engine.zoomBy(0.5);
    } else if (event.key === '-' || event.key === '_') {
      event.preventDefault();
      engine.zoomBy(2);
    }
  };

  return (
    <div
      ref={setSurface}
      data-testid="map-surface"
      data-engine={status}
      className="absolute inset-0 overflow-hidden bg-background"
    >
      <div
        ref={setHost}
        role="application"
        aria-label={t('map.canvasLabel')}
        tabIndex={0}
        onKeyDown={onMapKeyDown}
        className="absolute inset-0 outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
      />

      {status === 'loading' && <CentredMessage busy title={t('map.engineLoading')} />}

      {status === 'failed' && (
        <CentredMessage
          title={
            failure === 'webgl_unavailable'
              ? t('map.errors.webglTitle')
              : t('map.errors.engineTitle')
          }
          body={
            failure === 'webgl_unavailable' ? t('map.errors.webglBody') : t('map.errors.engineBody')
          }
        >
          <Button onClick={onRestart}>{t('common.retry')}</Button>
        </CentredMessage>
      )}

      {stopped !== null && status === 'ready' && (
        <CentredMessage
          title={
            stopped === 'context_lost'
              ? t('map.errors.contextLostTitle')
              : t('map.errors.renderErrorTitle')
          }
          body={
            stopped === 'context_lost'
              ? t('map.errors.contextLostBody')
              : t('map.errors.renderErrorBody')
          }
        >
          <Button onClick={onRestart}>{t('map.errors.restart')}</Button>
        </CentredMessage>
      )}

      {engine !== null && (
        <MapContext value={context}>
          {/* Safe-area paddings are physical on purpose: a notch does not move with the text direction. */}
          <div className="pointer-events-none absolute inset-0 z-10 flex flex-col justify-between gap-2 pt-3 pb-[max(0.5rem,env(safe-area-inset-bottom))] pl-[max(0.75rem,env(safe-area-inset-left))] pr-[max(0.75rem,env(safe-area-inset-right))]">
            <div className="flex min-h-0 items-start justify-between gap-2">
              <div className="relative flex shrink-0 flex-col items-start gap-2">
                <MapPanel activeBasemap={activeBasemap?.id ?? null} />
                {debug && <DebugOverlay engine={engine} />}
              </div>
              <div className="flex min-w-0 grow flex-col items-center gap-2">
                <SearchBox />
                <MapNotices
                  notices={notices}
                  onDismiss={(id) => {
                    setDismissed((current) => new Set(current).add(id));
                  }}
                />
              </div>
              <NavControls />
            </div>
            <div className="flex flex-wrap items-end justify-between gap-x-3 gap-y-1.5">
              <div className="flex min-w-0 flex-col items-start gap-1.5">
                <ScaleBar />
                <PositionReadout />
              </div>
              <Attribution credits={credits} className="ms-auto sm:max-w-[min(60%,34rem)]" />
            </div>
          </div>
        </MapContext>
      )}
    </div>
  );
}

function MapView({ config }: { config: MapConfigResponse }) {
  const location = useLocation();
  const [initial] = useState(() => readInitialMapState(location.hash));
  const [quality] = useState(() => initialQualityTier(readDeviceHints()));
  const [generation, setGeneration] = useState(0);
  const lastView = useRef<CameraView | null>(initial.view);
  const setDebug = useMapStore((state) => state.setDebug);

  // Before any child effect runs: the link decides basemap, exaggeration and layers.
  useLayoutEffect(() => {
    useMapStore.getState().applyUrlState(initial);
    if (new URLSearchParams(window.location.search).get('debug') === '1') setDebug(true);
  }, [initial, setDebug]);

  // Shift+D anywhere on the map page toggles the statistics overlay.
  useEffect(() => {
    const onKeyDown = (event: globalThis.KeyboardEvent): void => {
      if (event.key !== 'D' || !event.shiftKey || event.ctrlKey || event.metaKey || event.altKey) {
        return;
      }
      if (isTyping(event.target)) return;
      setDebug(!useMapStore.getState().debug);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [setDebug]);

  const getStartView = useCallback(() => lastView.current, []);
  const onView = useCallback((view: CameraView) => {
    lastView.current = view;
  }, []);
  const onRestart = useCallback(() => {
    setGeneration((value) => value + 1);
  }, []);

  return (
    <MapSession
      key={generation}
      config={config}
      quality={quality}
      getStartView={getStartView}
      onView={onView}
      onRestart={onRestart}
    />
  );
}

/**
 * The map route. It fills the area under the top bar edge to edge. Nothing is
 * drawn until the server has said what terrain and basemaps it has
 * (`GET /api/map/config`); if that fails, the page says so instead of showing
 * an empty globe.
 */
function MapPage() {
  const { t } = useTranslation();
  const config = useMapConfig();

  return (
    <section
      aria-label={t('map.regionLabel')}
      className="absolute inset-0 overflow-hidden bg-background"
    >
      <h1 className="sr-only">{t('map.title')}</h1>
      {config.isPending ? (
        <div
          role="status"
          className="bg-graticule grid h-full place-items-center p-4 text-sm text-muted-foreground"
        >
          <p className="animate-pulse">{t('map.loading')}</p>
        </div>
      ) : config.isError ? (
        <div className="bg-graticule grid h-full place-items-center overflow-y-auto p-4">
          <div className="w-full max-w-md">
            <QueryError
              title={t('map.configError')}
              error={config.error}
              retrying={config.isFetching}
              onRetry={() => void config.refetch()}
            />
          </div>
        </div>
      ) : (
        <MapView config={config.data} />
      )}
    </section>
  );
}

export { MapPage };
