import type { MapConfigResponse } from '@pk3d/shared/contracts/map';
import { createContext, use, useMemo, useSyncExternalStore } from 'react';
import type { FlyToTarget, MapEngine, ViewChange } from '@/engine';

export interface MapActions {
  /** Fly to the home view (all of Pakistan), as one step in the browser history. */
  goHome: () => void;
  /** Fly somewhere (a search result, a typed position) as one step in the browser history. */
  flyTo: (target: FlyToTarget) => Promise<boolean>;
  /** The full address of the current view, after writing it to the address bar. */
  currentLink: () => string;
}

export interface MapContextValue {
  /** `null` until the engine has started, and again after it has failed or been torn down. */
  engine: MapEngine | null;
  config: MapConfigResponse;
  actions: MapActions;
  /** The element the map fills: target for full screen and for pointer tracking. */
  surface: HTMLElement | null;
}

export const MapContext = createContext<MapContextValue | null>(null);

export function useMap(): MapContextValue {
  const value = use(MapContext);
  if (value === null) throw new Error('useMap must be used inside the map page');
  return value;
}

interface ViewStore {
  subscribe: (onChange: () => void) => () => void;
  get: () => ViewChange;
}

function createViewStore(engine: MapEngine): ViewStore {
  let current = engine.snapshot();
  return {
    subscribe: (onChange) => {
      // Anything may have happened between render and subscription.
      current = engine.snapshot();
      return engine.onViewChange((change) => {
        current = change;
        onChange();
      });
    },
    get: () => current,
  };
}

const subscribeToNothing = (): (() => void) => () => undefined;
const getNothing = (): null => null;

/**
 * The engine's latest view report (camera, screen-centre position, scale).
 * Updates on every drawn frame in which the camera moved, so keep the
 * components that use it small.
 */
export function useViewChange(engine: MapEngine | null): ViewChange | null {
  const store = useMemo(() => (engine === null ? null : createViewStore(engine)), [engine]);
  return useSyncExternalStore(store?.subscribe ?? subscribeToNothing, store?.get ?? getNothing);
}
