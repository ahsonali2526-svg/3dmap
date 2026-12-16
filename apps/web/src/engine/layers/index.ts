import { LayerRegistry } from '../layer-registry';
import type { CesiumLayerContext } from './context';

/**
 * Every data layer the app knows. Empty in Phase 1: Phase 2 adds one module
 * per layer in this folder and registers it here, for example
 *
 *   layerRegistry.register(adminBoundariesLayer);
 *
 * This module imports only types from `cesium`, so the UI can read the
 * registry (titles, badges, attribution) without downloading the engine.
 */
export const layerRegistry = new LayerRegistry<CesiumLayerContext>();

export type { CesiumLayerContext };
