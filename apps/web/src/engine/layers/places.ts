import type { PlaceLabel } from '@pk3d/shared/contracts/search';
import type { LayerDefinition } from '../layer-registry';
import type { TextStyle } from '../text-image';
import type { CesiumLayerContext } from './context';

/**
 * Place names from the gazetteer (`pipeline/places`), drawn on the ground.
 *
 * This module is read by the UI, so it imports nothing from `cesium` at run
 * time; the drawing code is in `places-labels.ts`, loaded when the layer is
 * switched on.
 */
export const PLACES_LAYER_ID = 'places';

export const placesLayer: LayerDefinition<CesiumLayerContext> = {
  id: PLACES_LAYER_ID,
  titleKey: 'map.layers.places.title',
  attribution: '© OpenStreetMap contributors',
  mount: async (context) => {
    const { mountPlaceLabels } = await import('./places-labels');
    return mountPlaceLabels(context);
  },
};

/**
 * The least important rank to ask for at a camera height (metres): the
 * higher the camera, the fewer and bigger the places. Ranks are the
 * gazetteer's: 1 the largest cities, 9 the smallest features.
 */
export function maxRankForHeight(height: number): number {
  if (!Number.isFinite(height)) return 1;
  if (height > 4_000_000) return 1;
  if (height > 1_500_000) return 2;
  if (height > 600_000) return 3;
  if (height > 200_000) return 4;
  if (height > 60_000) return 5;
  if (height > 20_000) return 6;
  return 8;
}

/** The name in the reader's language when the data has it, else the local name. */
export function labelText(label: PlaceLabel, language: string): string {
  const preferred = language.startsWith('ur') ? label.nameUr : label.nameEn;
  return preferred !== null && preferred.trim() !== '' ? preferred : label.name;
}

const WATER = new Set<PlaceLabel['kind']>(['lake', 'river', 'glacier']);
const NATURE = new Set<PlaceLabel['kind']>(['peak', 'pass', 'park']);

/** Bigger, bolder text for more important places; water in blue, mountains in sand. */
export function labelStyle(label: PlaceLabel): TextStyle {
  const halo = 'rgba(11, 18, 32, 0.92)';
  if (WATER.has(label.kind)) {
    return { size: 12, weight: 500, italic: true, fill: '#9fd3ff', halo };
  }
  if (NATURE.has(label.kind)) {
    return { size: 12, weight: 500, fill: '#f3dfb4', halo };
  }
  if (label.rank <= 1) return { size: 16, weight: 700, fill: '#ffffff', halo };
  if (label.rank <= 3) return { size: 14, weight: 600, fill: '#ffffff', halo };
  return { size: 12, weight: 500, fill: '#e8edf5', halo };
}

/** A label's box on the screen, in CSS pixels, centred on (x, y). */
export interface ScreenBox {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** Room kept clear around every name, in CSS pixels. */
export const LABEL_GAP = 4;

/**
 * Which names to show so that none covers another. `boxes` is in order of
 * importance, most important first; a name is kept when it clears every name
 * already kept, so a city always wins over the village beside it. A `null`
 * box (the place is behind the camera) is hidden and takes no room.
 */
export function declutter(boxes: readonly (ScreenBox | null)[], gap = LABEL_GAP): boolean[] {
  const kept: ScreenBox[] = [];
  return boxes.map((box) => {
    if (box === null) return false;
    const clear = kept.every(
      (other) =>
        Math.abs(box.x - other.x) * 2 >= box.width + other.width + gap * 2 ||
        Math.abs(box.y - other.y) * 2 >= box.height + other.height + gap * 2,
    );
    if (clear) kept.push(box);
    return clear;
  });
}
