import type { DatabaseHandle } from '@pk3d/db';
import type { Auth } from './auth/auth';
import type { AppConfig } from './config/env';
import type { MapConfigService } from './modules/map/service';
import type { ProviderRegistry } from './providers/registry';
import type { ImageryBudget } from './providers/satellite/budget';
import type { SatelliteService } from './providers/satellite/service';
import type { Valkey } from './valkey';
import type { RealtimeHub } from './ws/hub';

/** What route modules receive: every dependency is explicit, nothing is global. */
export interface AppContext {
  config: AppConfig;
  database: DatabaseHandle;
  /** Commands and PUBLISH. */
  valkey: Valkey;
  auth: Auth;
  providers: ProviderRegistry;
  realtime: RealtimeHub;
  /** The satellite imagery proxy (off without a key). */
  satellite: SatelliteService;
  /** The satellite proxy's spending limit; `null` when the proxy is off. */
  imageryBudget: ImageryBudget | null;
  /** What `GET /api/map/config` answers. */
  mapConfig: MapConfigService;
}

export const SERVICE_NAME = 'pk3d-api';
