import type { ImageryLayerCollection, PrimitiveCollection, Scene } from 'cesium';

/**
 * What the Cesium engine hands to a layer module when it mounts it. Layer
 * modules live in this folder (they are engine code and may import `cesium`).
 */
export interface CesiumLayerContext {
  scene: Scene;
  /** Draped rasters. Index 0 and 1 may be the basemap; add overlays above them. */
  imageryLayers: ImageryLayerCollection;
  /** 3D Tiles, models and other primitives. */
  primitives: PrimitiveCollection;
  /** The engine draws on demand: call this after changing anything that should be seen. */
  requestRender(): void;
  /**
   * Tell the app whether the layer's data loaded. A layer that cannot load
   * its data says so here, so the app shows the failure instead of an empty map.
   */
  reportStatus(layerId: string, status: 'ok' | 'error', message?: string): void;
}
