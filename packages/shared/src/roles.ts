import { z } from 'zod';

/**
 * The three account roles, most privileged first.
 *
 * What each role may do is defined in exactly one place: `PERMISSION_TABLE` in
 * `./permissions.ts`. Never branch on a role name elsewhere; ask `can()`.
 */
export const ROLES = ['admin', 'editor', 'viewer'] as const;

export type Role = (typeof ROLES)[number];

export const roleSchema = z.enum(ROLES);

/** Role given to a newly created account unless an admin chooses another. */
export const DEFAULT_ROLE: Role = 'viewer';

export function isRole(value: unknown): value is Role {
  return typeof value === 'string' && (ROLES as readonly string[]).includes(value);
}
