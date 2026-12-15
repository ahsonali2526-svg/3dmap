import { describe, expect, it } from 'vitest';
import {
  PERMISSIONS,
  PERMISSION_TABLE,
  allStatements,
  can,
  canAll,
  isPermission,
  permissionSchema,
  permissionsFor,
  rolesFor,
  statementsForRole,
  type Permission,
} from './permissions';
import { DEFAULT_ROLE, ROLES, isRole, roleSchema } from './roles';

describe('roles', () => {
  it('are exactly admin, editor and viewer', () => {
    expect(ROLES).toEqual(['admin', 'editor', 'viewer']);
  });

  it('new accounts get the least privileged role', () => {
    expect(DEFAULT_ROLE).toBe('viewer');
  });

  it('isRole and roleSchema reject anything else', () => {
    expect(isRole('editor')).toBe(true);
    expect(isRole('user')).toBe(false);
    expect(isRole(undefined)).toBe(false);
    expect(roleSchema.safeParse('superadmin').success).toBe(false);
  });
});

describe('permission table', () => {
  it('only names known roles, without repeats', () => {
    const table: Record<string, Record<string, readonly string[]>> = PERMISSION_TABLE;
    for (const [resource, actions] of Object.entries(table)) {
      for (const [action, roles] of Object.entries(actions)) {
        const label = `${resource}:${action}`;
        expect(new Set(roles).size, label).toBe(roles.length);
        for (const role of roles) expect(ROLES, label).toContain(role);
      }
    }
  });

  it('lists every resource:action pair exactly once', () => {
    const expected = Object.entries(PERMISSION_TABLE).flatMap(([resource, actions]) =>
      Object.keys(actions).map((action) => `${resource}:${action}`),
    );
    expect([...PERMISSIONS]).toEqual(expected);
    expect(new Set(PERMISSIONS).size).toBe(PERMISSIONS.length);
  });

  it('gives admin every permission except impersonation, which nobody has', () => {
    const withheld = PERMISSIONS.filter((permission) => !can('admin', permission));
    expect(withheld).toEqual(['user:impersonate', 'user:impersonate-admins']);
    for (const permission of withheld) expect(rolesFor(permission)).toEqual([]);
  });

  it('nests the roles: viewer within editor within admin', () => {
    const admin = new Set(permissionsFor('admin'));
    const editor = new Set(permissionsFor('editor'));
    for (const permission of permissionsFor('viewer')) expect(editor).toContain(permission);
    for (const permission of editor) expect(admin).toContain(permission);
    expect(editor.size).toBeGreaterThan(permissionsFor('viewer').length);
    expect(admin.size).toBeGreaterThan(editor.size);
  });
});

describe('can', () => {
  it.each<[Permission, boolean, boolean, boolean]>([
    // permission, admin, editor, viewer
    ['user:create', true, false, false],
    ['user:set-role', true, false, false],
    ['user:ban', true, false, false],
    ['user:impersonate', false, false, false],
    ['user:impersonate-admins', false, false, false],
    ['session:revoke', true, false, false],
    ['audit:read', true, false, false],
    ['feed:manage', true, false, false],
    ['system:read-diagnostics', true, false, false],
    ['site:create', true, true, false],
    ['site:delete', true, true, false],
    ['upload:create', true, true, false],
    ['layer:configure', true, true, false],
    ['capture:create', true, true, false],
    ['annotation:write', true, true, false],
    ['site:read', true, true, true],
    ['layer:read', true, true, true],
    ['feed:read', true, true, true],
    ['assistant:use', true, true, true],
    ['system:read-status', true, true, true],
  ])('%s -> admin %s, editor %s, viewer %s', (permission, admin, editor, viewer) => {
    expect(can('admin', permission)).toBe(admin);
    expect(can('editor', permission)).toBe(editor);
    expect(can('viewer', permission)).toBe(viewer);
  });

  it('viewers cannot change anything', () => {
    const readOnly = /:(read|read-status|use)$/;
    for (const permission of permissionsFor('viewer')) expect(permission).toMatch(readOnly);
  });

  it('fails closed for a missing role, an unknown role and an unknown permission', () => {
    expect(can(null, 'site:read')).toBe(false);
    expect(can(undefined, 'site:read')).toBe(false);
    expect(can('user', 'site:read')).toBe(false);
    expect(can('', 'site:read')).toBe(false);
    expect(can('admin', 'site:destroy')).toBe(false);
    expect(can('admin', 'toString')).toBe(false);
    expect(can('admin', '__proto__:constructor')).toBe(false);
  });

  it('canAll requires every permission', () => {
    expect(canAll('editor', ['site:read', 'site:create'])).toBe(true);
    expect(canAll('editor', ['site:create', 'audit:read'])).toBe(false);
    expect(canAll(null, [])).toBe(true);
  });
});

describe('helpers', () => {
  it('rolesFor returns roles most privileged first', () => {
    expect(rolesFor('audit:read')).toEqual(['admin']);
    expect(rolesFor('site:update')).toEqual(['admin', 'editor']);
    expect(rolesFor('site:read')).toEqual(['admin', 'editor', 'viewer']);
  });

  it('isPermission and permissionSchema accept only table entries', () => {
    expect(isPermission('site:create')).toBe(true);
    expect(isPermission('site')).toBe(false);
    expect(isPermission(42)).toBe(false);
    expect(permissionSchema.safeParse('audit:read').success).toBe(true);
    expect(permissionSchema.safeParse('audit:write').success).toBe(false);
  });

  it('statementsForRole agrees with can() for every role and permission', () => {
    for (const role of ROLES) {
      const granted = Object.entries(statementsForRole(role)).flatMap(([resource, actions]) =>
        actions.map((action) => `${resource}:${action}`),
      );
      expect(granted).toEqual([...permissionsFor(role)]);
    }
  });

  it('statementsForRole omits resources a role cannot touch', () => {
    const viewer = statementsForRole('viewer');
    expect(viewer.user).toBeUndefined();
    expect(viewer.audit).toBeUndefined();
    expect(viewer.site).toEqual(['read']);
    expect(statementsForRole('admin').user).not.toContain('impersonate');
    expect(statementsForRole('editor').site).toEqual(['read', 'create', 'update', 'delete']);
  });

  it('allStatements covers the whole table', () => {
    const all = allStatements();
    expect(Object.keys(all)).toEqual(Object.keys(PERMISSION_TABLE));
    expect(all.session).toEqual(['list', 'revoke', 'delete']);
  });
});
