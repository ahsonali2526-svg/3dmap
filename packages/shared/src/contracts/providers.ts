import { featureStatusListSchema, type FeatureStatus } from '../features';

/** `GET /api/providers/status` (permission `system:read-status`): `[{ id, enabled, reason }]`. */
export const PROVIDERS_STATUS_PATH = '/api/providers/status';

export const providersStatusResponseSchema = featureStatusListSchema;

export type ProvidersStatusResponse = FeatureStatus[];
