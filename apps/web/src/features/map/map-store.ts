import { DEFAULT_BASEMAP_ID, type BasemapId } from '@pk3d/shared/contracts/map';
import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import type { ActiveLayer, CameraView } from '@/engine';
import { isCoordinateFormat, type CoordinateFormat } from './lib/coordinates';
import { DEFAULT_EXAGGERATION, type MapUrlState } from './url-state';

interface MapState {
  // --- what a link reproduces (together with the camera, which the engine owns) ---
  basemap: BasemapId;
  exaggeration: number;
  /** Bottom first. */
  layers: ActiveLayer[];

  /**
   * Where the camera was when the map was last on screen in this tab, so that
   * coming back from another page (Users, Provider keys) does not reset it.
   * Not persisted: a fresh visit starts at the home view or at the link's view.
   */
  lastView: CameraView | null;

  // --- preferences of this browser ---
  coordinateFormat: CoordinateFormat;

  // --- transient interface state ---
  panelOpen: boolean;
  debug: boolean;
  /** Layers whose data failed to load, with the reason (cleared when it loads again). */
  layerErrors: Record<string, string>;

  setBasemap: (basemap: BasemapId) => void;
  setExaggeration: (exaggeration: number) => void;
  setLayers: (layers: ActiveLayer[]) => void;
  setLastView: (view: CameraView | null) => void;
  /** Take basemap, exaggeration and layers from a link. */
  applyUrlState: (state: MapUrlState) => void;
  setCoordinateFormat: (format: CoordinateFormat) => void;
  setPanelOpen: (open: boolean) => void;
  setDebug: (debug: boolean) => void;
  setLayerStatus: (id: string, status: 'ok' | 'error', message?: string) => void;
  /** Switch a layer on (added on top, fully opaque) or off. */
  toggleLayer: (id: string, on: boolean) => void;
  setLayerOpacity: (id: string, opacity: number) => void;
}

export const MAP_STORE_DEFAULTS = {
  basemap: DEFAULT_BASEMAP_ID,
  exaggeration: DEFAULT_EXAGGERATION,
  layers: [] as ActiveLayer[],
  lastView: null,
  coordinateFormat: 'dd' as CoordinateFormat,
  panelOpen: false,
  debug: false,
  layerErrors: {} as Record<string, string>,
} satisfies Partial<MapState>;

/** Map state shared by the map's components. Only `coordinateFormat` is saved (storage key "pk3d-map"). */
export const useMapStore = create<MapState>()(
  persist(
    (set) => ({
      ...MAP_STORE_DEFAULTS,
      setBasemap: (basemap) => {
        set({ basemap });
      },
      setExaggeration: (exaggeration) => {
        set({ exaggeration });
      },
      setLayers: (layers) => {
        set({ layers });
      },
      setLastView: (lastView) => {
        set({ lastView });
      },
      applyUrlState: (state) => {
        set({ basemap: state.basemap, exaggeration: state.exaggeration, layers: state.layers });
      },
      setCoordinateFormat: (coordinateFormat) => {
        set({ coordinateFormat });
      },
      setPanelOpen: (panelOpen) => {
        set({ panelOpen });
      },
      setDebug: (debug) => {
        set({ debug });
      },
      setLayerStatus: (id, status, message) => {
        set((state) => {
          if (status === 'ok') {
            if (!(id in state.layerErrors)) return state;
            const { [id]: _cleared, ...rest } = state.layerErrors;
            return { layerErrors: rest };
          }
          return { layerErrors: { ...state.layerErrors, [id]: message ?? 'error' } };
        });
      },
      toggleLayer: (id, on) => {
        set((state) => {
          const present = state.layers.some((layer) => layer.id === id);
          if (on && !present) return { layers: [...state.layers, { id, opacity: 1 }] };
          if (!on && present) {
            const { [id]: _cleared, ...rest } = state.layerErrors;
            return { layers: state.layers.filter((layer) => layer.id !== id), layerErrors: rest };
          }
          return state;
        });
      },
      setLayerOpacity: (id, opacity) => {
        set((state) => ({
          layers: state.layers.map((layer) => (layer.id === id ? { ...layer, opacity } : layer)),
        }));
      },
    }),
    {
      name: 'pk3d-map',
      version: 1,
      partialize: (state) => ({ coordinateFormat: state.coordinateFormat }),
      merge: (persisted, current) => {
        const saved =
          typeof persisted === 'object' && persisted !== null && 'coordinateFormat' in persisted
            ? persisted.coordinateFormat
            : undefined;
        return {
          ...current,
          coordinateFormat: isCoordinateFormat(saved) ? saved : current.coordinateFormat,
        };
      },
    },
  ),
);
