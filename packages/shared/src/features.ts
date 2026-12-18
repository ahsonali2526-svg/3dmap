import { z } from 'zod';

/**
 * Optional, key-gated features. Each one is reported to the UI as
 * `{ id, enabled, reason }`; a disabled feature shows "Add a key to enable"
 * and its API routes answer `503 { code: "feature_disabled" }`.
 */
export const FEATURE_IDS = [
  'google_maps',
  'cesium_ion',
  'satellite_imagery',
  'tomtom_traffic',
  'mapillary',
  'assistant',
  'error_monitoring',
] as const;

export type FeatureId = (typeof FEATURE_IDS)[number];

export const featureIdSchema = z.enum(FEATURE_IDS);

/**
 * Why a feature is off.
 * - `missing_key`: the environment variable holding its key or token is empty.
 * - `not_configured`: a required choice is missing (e.g. no SATELLITE_PROVIDER).
 * - `invalid_config`: a value is present but unusable.
 * - `terms_not_met`: the key is there, but this build is known not to meet the
 *   provider's terms (see `SATELLITE_PROVIDERS_WITH_UNMET_TERMS`); it stays off
 *   until the operator takes responsibility with `SATELLITE_ALLOW_UNVERIFIED`.
 */
export const FEATURE_DISABLED_REASONS = [
  'missing_key',
  'not_configured',
  'invalid_config',
  'terms_not_met',
] as const;

export type FeatureDisabledReason = (typeof FEATURE_DISABLED_REASONS)[number];

export const featureDisabledReasonSchema = z.enum(FEATURE_DISABLED_REASONS);

/** How much of a metered allowance is used: `limit` 0 means the feature is switched off by its budget. */
export const usageCounterSchema = z.object({
  used: z.number().int().min(0),
  limit: z.number().int().min(0),
});

export type UsageCounter = z.infer<typeof usageCounterSchema>;

/**
 * Billable tiles the satellite proxy has fetched, against the server's own
 * budget (UTC day and UTC calendar month).
 */
export const imageryUsageSchema = z.object({
  day: usageCounterSchema,
  month: usageCounterSchema,
  /** What one signed-in user may fetch per day. */
  perUserPerDay: z.number().int().min(0),
});

export type ImageryUsage = z.infer<typeof imageryUsageSchema>;

/** `reason` is `null` exactly when `enabled` is `true`. */
export const featureStatusSchema = z
  .object({
    id: featureIdSchema,
    enabled: z.boolean(),
    reason: featureDisabledReasonSchema.nullable(),
    /**
     * Optional. What the operator must know about the chosen provider before
     * relying on it (what has and has not been verified, terms that are not
     * met). English; the server's own text.
     */
    note: z.string().max(1000).optional(),
    /** Optional, for metered features that are on: the budget counters. */
    usage: imageryUsageSchema.optional(),
  })
  .refine((status) => status.enabled === (status.reason === null), {
    error: 'reason must be null when enabled and set when disabled',
    path: ['reason'],
  });

export type FeatureStatus = z.infer<typeof featureStatusSchema>;

export const featureStatusListSchema = z.array(featureStatusSchema);

export const SATELLITE_PROVIDERS = ['esri', 'mapbox', 'maptiler', 'google'] as const;

export type SatelliteProvider = (typeof SATELLITE_PROVIDERS)[number];

/**
 * Providers whose terms this build is known not to meet, or could not confirm
 * where there is a concrete doubt:
 * - `google`: the Map Tiles API policies require Google's logo and the
 *   per-viewport data credits; only the text "Imagery © Google" is shown.
 * - `mapbox`: an older Mapbox licence text forbids redistributing tiles "by
 *   proxying"; the current terms could not be read.
 * A key alone does not switch these on (`terms_not_met`); the operator has to
 * set `SATELLITE_ALLOW_UNVERIFIED=true` after settling the terms themselves.
 */
export const SATELLITE_PROVIDERS_WITH_UNMET_TERMS: readonly SatelliteProvider[] = [
  'google',
  'mapbox',
];

/**
 * Environment variables an operator has to set to switch each feature on.
 * The UI names these next to "Add a key to enable"; values never leave the server.
 */
export const FEATURE_ENV_VARS = {
  google_maps: ['GOOGLE_MAPS_API_KEY'],
  cesium_ion: ['CESIUM_ION_TOKEN'],
  satellite_imagery: ['SATELLITE_PROVIDER', 'SATELLITE_API_KEY'],
  tomtom_traffic: ['TOMTOM_API_KEY'],
  mapillary: ['MAPILLARY_ACCESS_TOKEN'],
  assistant: ['ANTHROPIC_API_KEY'],
  error_monitoring: ['SENTRY_DSN'],
} as const satisfies Record<FeatureId, readonly string[]>;

/** The provider-related part of the server environment (see `providerEnvSchema`). */
export interface ProviderKeys {
  GOOGLE_MAPS_API_KEY?: string | undefined;
  CESIUM_ION_TOKEN?: string | undefined;
  SATELLITE_PROVIDER?: SatelliteProvider | undefined;
  SATELLITE_API_KEY?: string | undefined;
  /** The operator's explicit acceptance of a provider in `SATELLITE_PROVIDERS_WITH_UNMET_TERMS`. */
  SATELLITE_ALLOW_UNVERIFIED?: boolean | undefined;
  TOMTOM_API_KEY?: string | undefined;
  MAPILLARY_ACCESS_TOKEN?: string | undefined;
  ANTHROPIC_API_KEY?: string | undefined;
  SENTRY_DSN?: string | undefined;
}

export function featureEnabled(id: FeatureId): FeatureStatus {
  return { id, enabled: true, reason: null };
}

export function featureDisabled(id: FeatureId, reason: FeatureDisabledReason): FeatureStatus {
  return { id, enabled: false, reason };
}

function hasValue(value: string | undefined): boolean {
  return value !== undefined && value.trim() !== '';
}

function keyGated(id: FeatureId, key: string | undefined): FeatureStatus {
  return hasValue(key) ? featureEnabled(id) : featureDisabled(id, 'missing_key');
}

function satelliteStatus(keys: ProviderKeys): FeatureStatus {
  const id = 'satellite_imagery';
  if (keys.SATELLITE_PROVIDER === undefined) return featureDisabled(id, 'not_configured');
  // Google imagery is billed on the Google Maps key; a separate key is optional.
  const key =
    keys.SATELLITE_PROVIDER === 'google' && !hasValue(keys.SATELLITE_API_KEY)
      ? keys.GOOGLE_MAPS_API_KEY
      : keys.SATELLITE_API_KEY;
  if (!hasValue(key)) return featureDisabled(id, 'missing_key');
  if (
    SATELLITE_PROVIDERS_WITH_UNMET_TERMS.includes(keys.SATELLITE_PROVIDER) &&
    keys.SATELLITE_ALLOW_UNVERIFIED !== true
  ) {
    return featureDisabled(id, 'terms_not_met');
  }
  return featureEnabled(id);
}

/**
 * Whether one feature is usable with the given keys. This only checks that a
 * key is present; it does not call the provider, so a wrong key still shows as
 * enabled until the provider rejects it.
 */
export function resolveFeatureStatus(id: FeatureId, keys: ProviderKeys): FeatureStatus {
  switch (id) {
    case 'google_maps':
      return keyGated(id, keys.GOOGLE_MAPS_API_KEY);
    case 'cesium_ion':
      return keyGated(id, keys.CESIUM_ION_TOKEN);
    case 'satellite_imagery':
      return satelliteStatus(keys);
    case 'tomtom_traffic':
      return keyGated(id, keys.TOMTOM_API_KEY);
    case 'mapillary':
      return keyGated(id, keys.MAPILLARY_ACCESS_TOKEN);
    case 'assistant':
      return keyGated(id, keys.ANTHROPIC_API_KEY);
    case 'error_monitoring':
      return keyGated(id, keys.SENTRY_DSN);
  }
}

/** Status of every feature, in `FEATURE_IDS` order. */
export function resolveFeatureStatuses(keys: ProviderKeys): FeatureStatus[] {
  return FEATURE_IDS.map((id) => resolveFeatureStatus(id, keys));
}
