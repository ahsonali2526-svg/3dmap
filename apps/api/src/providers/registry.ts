import {
  FEATURE_IDS,
  resolveFeatureStatus,
  type FeatureId,
  type FeatureStatus,
  type ProviderKeys,
} from '@pk3d/shared';
import { featureDisabled } from '../errors';

/**
 * Which key-gated providers are usable on this server.
 *
 * Built once from the validated environment. A provider module (Phase 3+)
 * calls `requireEnabled(id)` at the top of its routes: when the key is missing
 * the request ends with `503 { code: "feature_disabled", feature }` and nothing
 * is simulated in its place. Keys themselves never leave this object's inputs.
 */
export interface ProviderRegistry {
  /** Status of every provider, in `FEATURE_IDS` order. Safe to send to a browser. */
  list: () => FeatureStatus[];
  status: (id: FeatureId) => FeatureStatus;
  isEnabled: (id: FeatureId) => boolean;
  /** Throws `AppError('feature_disabled')` when the provider is off. */
  requireEnabled: (id: FeatureId) => void;
}

export function createProviderRegistry(keys: ProviderKeys): ProviderRegistry {
  const statuses = new Map<FeatureId, FeatureStatus>(
    FEATURE_IDS.map((id) => [id, Object.freeze(resolveFeatureStatus(id, keys))]),
  );
  const status = (id: FeatureId): FeatureStatus => {
    const found = statuses.get(id);
    if (found === undefined) throw new Error(`Unknown provider "${id}"`);
    return found;
  };
  return {
    list: () => FEATURE_IDS.map((id) => ({ ...status(id) })),
    status: (id) => ({ ...status(id) }),
    isEnabled: (id) => status(id).enabled,
    requireEnabled: (id) => {
      const current = status(id);
      if (!current.enabled) throw featureDisabled(id, current.reason ?? undefined);
    },
  };
}
