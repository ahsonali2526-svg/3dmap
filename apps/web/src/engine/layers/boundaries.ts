import type { LayerDefinition } from '../layer-registry';
import type { CesiumLayerContext } from './context';

/**
 * Administrative boundaries (country, provinces, districts, tehsils) from the
 * boundary dataset loaded on the server (`pipeline/boundaries`). The dataset's
 * name, and "provisional" until an official one is chosen, are shown with the
 * layer in the panel and in the map's credits.
 *
 * Read by the UI: no run-time `cesium` import here; the drawing code is in
 * `boundaries-outlines.ts`.
 */
export const BOUNDARIES_LAYER_ID = 'boundaries';

export const boundariesLayer: LayerDefinition<CesiumLayerContext> = {
  id: BOUNDARIES_LAYER_ID,
  titleKey: 'map.layers.boundaries.title',
  mount: async (context) => {
    const { mountBoundaryOutlines } = await import('./boundaries-outlines');
    return mountBoundaryOutlines(context);
  },
};

/** Which levels to draw at a camera height (metres): finer units only when close enough to see them. */
export function boundaryLevelsForHeight(height: number): number[] {
  if (!Number.isFinite(height) || height > 2_500_000) return [0, 1];
  if (height > 400_000) return [0, 1, 2];
  return [0, 1, 2, 3];
}

export interface OutlineStyle {
  /** Screen pixels. */
  width: number;
  /** CSS colour. */
  color: string;
}

/** Thicker and brighter for the bigger units, so the hierarchy reads at a glance. */
export const OUTLINE_STYLES: readonly OutlineStyle[] = [
  { width: 3, color: '#ffffff' },
  { width: 2.2, color: '#ffd166' },
  { width: 1.4, color: '#e2e8f0' },
  { width: 1, color: '#a8b3c2' },
];
