import { z } from 'zod';
import { MAX_PASSWORD_LENGTH, MIN_ADMIN_PASSWORD_LENGTH } from '../env';
import { roleSchema } from '../roles';

/**
 * Account administration (permission `user:*`, admins only).
 *
 * - `GET   /api/admin/users`      -> `adminUserListResponseSchema`
 * - `POST  /api/admin/users`      body `createUserRequestSchema` -> `adminUserResponseSchema`
 * - `PATCH /api/admin/users/:id`  body `updateUserRequestSchema` -> `adminUserResponseSchema`
 *   (change the role and/or disable or re-enable the account)
 */
export const ADMIN_USERS_PATH = '/api/admin/users';

export function adminUserPath(id: string): string {
  return `${ADMIN_USERS_PATH}/${encodeURIComponent(id)}`;
}

export const MIN_USER_PASSWORD_LENGTH = MIN_ADMIN_PASSWORD_LENGTH;
export const MAX_USER_NAME_LENGTH = 120;

export const adminUserSchema = z.object({
  id: z.string().min(1),
  email: z.email(),
  name: z.string(),
  role: roleSchema,
  /** A disabled account cannot sign in and its sessions are revoked. */
  disabled: z.boolean(),
  /** ISO 8601 timestamp. */
  createdAt: z.iso.datetime({ offset: true }),
});

export type AdminUser = z.infer<typeof adminUserSchema>;

export const adminUserListResponseSchema = z.object({
  users: z.array(adminUserSchema),
  total: z.number().int().nonnegative(),
});

export type AdminUserListResponse = z.infer<typeof adminUserListResponseSchema>;

export const adminUserResponseSchema = z.object({ user: adminUserSchema });

export type AdminUserResponse = z.infer<typeof adminUserResponseSchema>;

export const createUserRequestSchema = z.object({
  email: z.email().max(254),
  name: z.string().trim().min(1).max(MAX_USER_NAME_LENGTH),
  password: z.string().min(MIN_USER_PASSWORD_LENGTH).max(MAX_PASSWORD_LENGTH),
  role: roleSchema,
});

export type CreateUserRequest = z.infer<typeof createUserRequestSchema>;

export const updateUserRequestSchema = z
  .object({
    role: roleSchema.optional(),
    disabled: z.boolean().optional(),
  })
  .refine((value) => value.role !== undefined || value.disabled !== undefined, {
    error: 'Provide role and/or disabled',
  });

export type UpdateUserRequest = z.infer<typeof updateUserRequestSchema>;
