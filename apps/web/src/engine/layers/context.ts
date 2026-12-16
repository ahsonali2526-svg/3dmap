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
}
