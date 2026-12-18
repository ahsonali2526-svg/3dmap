import { LayerRegistry } from '../layer-registry';
import type { CesiumLayerContext } from './context';
import { boundariesLayer } from './boundaries';
import { placesLayer } from './places';

/**
 * Every data layer the app knows: one module per layer in this folder,
 * registered here in the order the layers panel lists them.
 *
 * This module imports only types from `cesium`, so the UI can read the
 * registry (titles, badges, attribution) without downloading the engine.
 */
export const layerRegistry = new LayerRegistry<CesiumLayerContext>();
layerRegistry.register(placesLayer);
layerRegistry.register(boundariesLayer);

export type { CesiumLayerContext };
