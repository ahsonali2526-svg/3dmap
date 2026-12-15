import { MIN_PASSWORD_LENGTH } from '../api';

/**
 * Account administration (permission `user:*`, admins only). The schemas are
 * the API's own (`../api`); this module adds the paths and the names the web
 * app uses for them.
 *
 * - `GET   /api/admin/users`              -> `adminUserListResponseSchema`
 * - `POST  /api/admin/users`              body `createUserRequestSchema` -> `adminUserResponseSchema`
 * - `PATCH /api/admin/users/:id/role`     body `{ role }` -> `adminUserResponseSchema`
 * - `POST  /api/admin/users/:id/disable`  -> `adminUserResponseSchema` (plus `revokedSessions`)
 * - `POST  /api/admin/users/:id/enable`   -> `adminUserResponseSchema` (plus `revokedSessions`)
 */
export {
  createUserRequestSchema,
  listUsersResponseSchema as adminUserListResponseSchema,
  userResponseSchema as adminUserResponseSchema,
  userSummarySchema as adminUserSchema,
  type CreateUserRequest,
  type ListUsersResponse as AdminUserListResponse,
  type UserResponse as AdminUserResponse,
  type UserSummary as AdminUser,
} from '../api';

export const ADMIN_USERS_PATH = '/api/admin/users';

export function adminUserPath(id: string): string {
  return `${ADMIN_USERS_PATH}/${encodeURIComponent(id)}`;
}

/** `PATCH`: change the role. */
export function adminUserRolePath(id: string): string {
  return `${adminUserPath(id)}/role`;
}

/** `POST`: disable (`true`) or re-enable (`false`) the account. */
export function adminUserDisabledPath(id: string, disabled: boolean): string {
  return `${adminUserPath(id)}/${disabled ? 'disable' : 'enable'}`;
}

export const MIN_USER_PASSWORD_LENGTH = MIN_PASSWORD_LENGTH;
/** Same bound as the API's display-name rule. */
export const MAX_USER_NAME_LENGTH = 120;
