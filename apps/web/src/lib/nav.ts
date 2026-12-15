import { can, type Permission } from '@pk3d/shared/permissions';
import type { Role } from '@pk3d/shared/roles';

export type NavItemId = 'map' | 'users' | 'audit' | 'keys';

export interface NavItem {
  id: NavItemId;
  to: string;
  /** Permission needed to see the link. The route is guarded by the same one. */
  permission: Permission | null;
  /** Match the path exactly (for "/"). */
  end: boolean;
}

/**
 * The app's destinations. Visibility comes from the shared permission table,
 * the same one the API guards use, so a link is shown exactly when its page is allowed.
 */
export const NAV_ITEMS: readonly NavItem[] = [
  { id: 'map', to: '/', permission: null, end: true },
  { id: 'users', to: '/admin/users', permission: 'user:list', end: false },
  { id: 'audit', to: '/admin/audit', permission: 'audit:read', end: false },
  { id: 'keys', to: '/settings/keys', permission: 'system:read-status', end: false },
];

export function navItemsFor(role: Role | null | undefined): readonly NavItem[] {
  return NAV_ITEMS.filter((item) => item.permission === null || can(role, item.permission));
}

export function navItem(id: NavItemId): NavItem {
  const item = NAV_ITEMS.find((candidate) => candidate.id === id);
  if (item === undefined) throw new Error(`Unknown nav item: ${id}`);
  return item;
}
