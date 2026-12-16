import type { MapEngine, MapEngineOptions } from './types';

/**
 * The door to the engine. Importing this module does NOT load CesiumJS:
 * `loadMapEngine` fetches the engine chunk (several megabytes) the first time
 * a map is actually shown, so the sign-in page and the admin pages never pay
 * for it.
 */
export type CreateMapEngine = (container: HTMLElement, options: MapEngineOptions) => MapEngine;

export async function loadMapEngine(): Promise<CreateMapEngine> {
  const module = await import('./cesium-engine');
  return module.createMapEngine;
}

export * from './types';
export { layerRegistry } from './layers';
export { initialQualityTier, readDeviceHints, QUALITY_SETTINGS, type DeviceHints } from './quality';
