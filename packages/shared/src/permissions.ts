import { z } from 'zod';
import { ROLES, type Role } from './roles';

const EVERYONE = ['admin', 'editor', 'viewer'] as const satisfies readonly Role[];
const EDITORS = ['admin', 'editor'] as const satisfies readonly Role[];
const ADMINS = ['admin'] as const satisfies readonly Role[];
/** Switched off for every role. */
const NOBODY = [] as const satisfies readonly Role[];

/**
 * THE permission table: resource x action -> roles that may perform it.
 *
 * API guards and UI visibility both read this table (through `can()`), so the
 * two can never disagree. To change who may do something, edit a row here.
 *
 * The action names of `user` and `session` are the ones better-auth's admin
 * plugin checks for its own endpoints, so `statementsForRole()` can be handed
 * to its access control unchanged. `packages/db/test/auth-contract.test.ts`
 * fails if a better-auth upgrade adds a statement this table does not cover.
 */
export const PERMISSION_TABLE = {
  /** Accounts. */
  user: {
    list: ADMINS,
    get: ADMINS,
    create: ADMINS,
    update: ADMINS,
    'set-role': ADMINS,
    'set-password': ADMINS,
    'set-email': ADMINS,
    'set-phone': ADMINS,
    ban: ADMINS,
    delete: ADMINS,
    // Impersonation would let one person act under another's name in the audit
    // log, so it is off for everyone. Grant it here if that is ever wanted.
    impersonate: NOBODY,
    'impersonate-admins': NOBODY,
  },
  /** Other people's login sessions. */
  session: {
    list: ADMINS,
    revoke: ADMINS,
    delete: ADMINS,
  },
  /** The append-only audit log. */
  audit: {
    read: ADMINS,
  },
  /** Saved sites / places of interest. */
  site: {
    read: EVERYONE,
    create: EDITORS,
    update: EDITORS,
    delete: EDITORS,
  },
  /** Uploaded datasets (GeoJSON, KML, CSV, Shapefile, GeoTIFF). */
  upload: {
    read: EVERYONE,
    create: EDITORS,
    delete: EDITORS,
  },
  /** Map layers and their shared configuration. */
  layer: {
    read: EVERYONE,
    configure: EDITORS,
  },
  /** Live feeds: read snapshots, or pause/resume/retry the pollers. */
  feed: {
    read: EVERYONE,
    manage: ADMINS,
  },
  /** Photogrammetry captures (upload, process, publish). */
  capture: {
    read: EVERYONE,
    create: EDITORS,
    delete: EDITORS,
  },
  /** Shared annotations and presentations. */
  annotation: {
    read: EVERYONE,
    write: EDITORS,
  },
  /** The map assistant. */
  assistant: {
    use: EVERYONE,
  },
  /** Provider status ("Add a key to enable") and system health details. */
  system: {
    'read-status': EVERYONE,
    'read-diagnostics': ADMINS,
  },
} as const satisfies Record<string, Record<string, readonly Role[]>>;

export type Resource = keyof typeof PERMISSION_TABLE;

export type ActionOf<R extends Resource> = keyof (typeof PERMISSION_TABLE)[R] & string;

/** A permission written as `"resource:action"`, e.g. `"site:create"`. */
export type Permission = { [R in Resource]: `${R}:${ActionOf<R>}` }[Resource];

/** `{ resource: [actions] }`, the shape better-auth's access control uses. */
export type PermissionStatements = { [R in Resource]?: ActionOf<R>[] };

const RESOURCES = Object.keys(PERMISSION_TABLE) as Resource[];

function buildIndex(): ReadonlyMap<string, ReadonlySet<Role>> {
  const index = new Map<string, ReadonlySet<Role>>();
  for (const resource of RESOURCES) {
    const actions: Record<string, readonly Role[]> = PERMISSION_TABLE[resource];
    for (const [action, roles] of Object.entries(actions)) {
      index.set(`${resource}:${action}`, new Set(roles));
    }
  }
  return index;
}

const INDEX = buildIndex();

/** Every permission in the table, in table order. */
export const PERMISSIONS = [...INDEX.keys()] as readonly Permission[];

export const permissionSchema = z.custom<Permission>(
  (value) => typeof value === 'string' && INDEX.has(value),
  { error: 'Unknown permission' },
);

export function isPermission(value: unknown): value is Permission {
  return typeof value === 'string' && INDEX.has(value);
}

/**
 * May `role` perform `permission`?
 *
 * Fails closed: a missing role (signed-out user), an unknown role string or an
 * unknown permission string is always `false`.
 */
export function can(role: Role | null | undefined, permission: Permission): boolean;
export function can(role: string | null | undefined, permission: string): boolean;
export function can(role: string | null | undefined, permission: string): boolean {
  if (role == null) return false;
  const allowed: ReadonlySet<string> | undefined = INDEX.get(permission);
  return allowed?.has(role) ?? false;
}

/** May `role` perform every one of `permissions`? */
export function canAll(role: Role | null | undefined, permissions: readonly Permission[]): boolean {
  return permissions.every((permission) => can(role, permission));
}

/** Roles allowed to perform `permission`. */
export function rolesFor(permission: Permission): readonly Role[] {
  const allowed = INDEX.get(permission);
  return ROLES.filter((role) => allowed?.has(role) ?? false);
}

/** Every permission `role` holds. */
export function permissionsFor(role: Role): readonly Permission[] {
  return PERMISSIONS.filter((permission) => can(role, permission));
}

function statements(filter: (permission: string) => boolean): PermissionStatements {
  const result: Record<string, string[]> = {};
  for (const resource of RESOURCES) {
    const actions = Object.keys(PERMISSION_TABLE[resource]).filter((action) =>
      filter(`${resource}:${action}`),
    );
    if (actions.length > 0) result[resource] = actions;
  }
  return result;
}

/** All resources and actions, as `{ resource: [actions] }`. */
export function allStatements(): PermissionStatements {
  return statements(() => true);
}

/** What `role` may do, as `{ resource: [actions] }` (resources with nothing allowed are omitted). */
export function statementsForRole(role: Role): PermissionStatements {
  return statements((permission) => can(role, permission));
}
