import { useCallback, useEffect, useMemo, useRef } from 'react';
import { useLocation, useNavigate } from 'react-router';
import { layerRegistry, type CameraView, type MapEngine } from '@/engine';
import { useMapStore } from './map-store';
import { nearlySameView, parseMapUrlState, type MapUrlState } from './url-state';
import { MapUrlSync } from './url-sync';

/** Layers in a link that this build does not know are dropped. */
function parseOptions() {
  return { knownLayerIds: new Set(layerRegistry.ids()) };
}

/**
 * What the map opens with: the link's state, or, for a bare "/" reached from
 * another page of the app, where the map was left in this tab.
 */
export function readInitialMapState(fragment: string): MapUrlState {
  const fromLink = parseMapUrlState(fragment, parseOptions());
  const bare = fragment === '' || fragment === '#';
  if (!bare) return fromLink;
  const store = useMapStore.getState();
  return {
    view: store.lastView,
    basemap: store.basemap,
    exaggeration: store.exaggeration,
    layers: store.layers,
  };
}

interface UrlSyncOptions {
  engine: MapEngine | null;
  /** The view to report until the engine can be asked (the one the map was opened with). */
  getFallbackView: () => CameraView | null;
  /** Put a view that came from Back/Forward onto the map; `null` means the home view. */
  applyView: (view: CameraView | null) => void;
}

export interface UrlSyncHandle {
  /** Call just before a button sends the camera somewhere else: the arrival becomes a history entry. */
  beginDiscreteMove: () => void;
  /** Call when that move is over (the flight finished or was interrupted). */
  endDiscreteMove: () => void;
  /** Write the current state to the address bar now; returns the fragment (without `#`). */
  flush: () => string;
}

/**
 * Wires `MapUrlSync` to the router (which owns the browser history), the map
 * store and the engine. Returns the operations that buttons drive directly
 * (Home, Copy link).
 */
export function useMapUrlSync({
  engine,
  getFallbackView,
  applyView,
}: UrlSyncOptions): UrlSyncHandle {
  const location = useLocation();
  const navigate = useNavigate();

  // The controller outlives renders; it reads the latest of these when it acts.
  const live = useRef({ engine, navigate, location, applyView, getFallbackView });
  useEffect(() => {
    live.current = { engine, navigate, location, applyView, getFallbackView };
  });

  const controller = useRef<MapUrlSync | null>(null);
  useEffect(() => {
    const sync = new MapUrlSync(
      {
        getView: () => live.current.engine?.getView() ?? live.current.getFallbackView(),
        getSettings: () => {
          const { basemap, exaggeration, layers } = useMapStore.getState();
          return { basemap, exaggeration, layers };
        },
        navigate: (fragment, mode) => {
          const { pathname, search } = live.current.location;
          void live.current.navigate(
            { pathname, search, hash: fragment === '' ? '' : `#${fragment}` },
            { replace: mode === 'replace', preventScrollReset: true },
          );
        },
        applyExternal: (state) => {
          useMapStore.getState().applyUrlState(state);
          live.current.applyView(state.view);
        },
        parseOptions: parseOptions(),
      },
      live.current.location.hash,
    );
    controller.current = sync;

    // Settings -> URL. A change that came from the URL itself is ignored by the controller.
    const unsubscribe = useMapStore.subscribe((state, previous) => {
      if (state.basemap !== previous.basemap || state.layers !== previous.layers) {
        sync.settingChanged('discrete');
      } else if (state.exaggeration !== previous.exaggeration) {
        sync.settingChanged('continuous');
      }
    });
    // Back/Forward straight from the browser as well: when a history step
    // follows one of our own writes within the same frame, React can fold the
    // two location updates into one render and the effect below never sees
    // the change. The controller ignores whichever report comes second.
    const onPopState = (): void => {
      if (window.location.pathname === live.current.location.pathname) {
        sync.locationChanged(window.location.hash);
      }
    };
    window.addEventListener('popstate', onPopState);
    return () => {
      window.removeEventListener('popstate', onPopState);
      unsubscribe();
      sync.dispose();
      controller.current = null;
    };
  }, []);

  // Back, Forward, or an address edited by hand.
  useEffect(() => {
    controller.current?.locationChanged(location.hash);
  }, [location.hash]);

  // Camera -> URL (debounced), and remember the view for a return to "/".
  useEffect(() => {
    if (engine === null) return;
    // Opening the map must not rewrite the address by itself: the URL starts
    // to follow the camera once the camera has left where it started.
    let start: CameraView | null = engine.getView();
    return engine.onViewChange((change) => {
      if (!change.moving) useMapStore.getState().setLastView(change.view);
      if (start !== null) {
        if (nearlySameView(change.view, start)) return;
        start = null;
      }
      controller.current?.viewChanged();
    });
  }, [engine]);

  const beginDiscreteMove = useCallback(() => {
    controller.current?.beginDiscreteMove();
  }, []);
  const endDiscreteMove = useCallback(() => {
    controller.current?.endDiscreteMove();
  }, []);
  const flush = useCallback(() => controller.current?.flush() ?? '', []);

  return useMemo(
    () => ({ beginDiscreteMove, endDiscreteMove, flush }),
    [beginDiscreteMove, endDiscreteMove, flush],
  );
}
