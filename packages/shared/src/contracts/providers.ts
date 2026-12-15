/**
 * `GET /api/providers/status` (permission `system:read-status`):
 * `{ providers: [{ id, enabled, reason }] }`. The schema is the API's own
 * (`../api`); this module only adds the path.
 */
export { providersStatusResponseSchema, type ProvidersStatusResponse } from '../api';

export const PROVIDERS_STATUS_PATH = '/api/providers/status';
