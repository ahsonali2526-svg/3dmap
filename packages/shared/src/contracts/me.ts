/**
 * `GET /api/me`: the signed-in account. Answers 401 `unauthenticated` when
 * there is no session. The schemas are the API's own (`../api`); this module
 * only adds the path.
 */
export { meResponseSchema, sessionUserSchema, type MeResponse, type SessionUser } from '../api';

export const ME_PATH = '/api/me';
