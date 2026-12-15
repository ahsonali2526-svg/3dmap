import { getAuthTables } from 'better-auth/db';
import { admin } from 'better-auth/plugins';
import { defaultStatements } from 'better-auth/plugins/admin/access';
import { getTableColumns, getTableName } from 'drizzle-orm';
import type { PgColumn } from 'drizzle-orm/pg-core';
import { describe, expect, it } from 'vitest';
import { PERMISSION_TABLE } from '@pk3d/shared/permissions';
import { authSchema } from '../src/schema/auth';

/**
 * No database needed. Compares our hand-written Drizzle tables with what the
 * installed better-auth version (plus the admin plugin) says it needs, and our
 * permission table with the admin plugin's own statements.
 */

const DRIZZLE_TYPE_FOR: Record<string, string> = {
  string: 'string',
  boolean: 'boolean',
  date: 'date',
  number: 'number',
};

const required = getAuthTables({ emailAndPassword: { enabled: true }, plugins: [admin()] });

describe('better-auth schema contract', () => {
  it('defines a table for every model better-auth needs', () => {
    expect(Object.keys(authSchema).sort()).toEqual(Object.keys(required).sort());
  });

  it.each(Object.keys(required))('table for "%s" has every required field', (model) => {
    const table = authSchema[model as keyof typeof authSchema];
    const columns: Record<string, PgColumn> = getTableColumns(table);
    const fields = required[model]?.fields ?? {};

    expect(columns).toHaveProperty('id');
    for (const [field, spec] of Object.entries(fields)) {
      const label = `${getTableName(table)}.${field}`;
      const column = columns[field];
      expect(column, `${label} is missing`).toBeDefined();
      if (column === undefined) continue;
      const expectedType = typeof spec.type === 'string' ? DRIZZLE_TYPE_FOR[spec.type] : undefined;
      expect(expectedType, `${label}: unhandled better-auth type`).toBeDefined();
      expect(column.dataType, `${label} type`).toBe(expectedType);
      // A field better-auth may leave out must not be NOT NULL without a default.
      if (spec.required === false) {
        expect(column.notNull && !column.hasDefault, `${label} must accept omission`).toBe(false);
      }
    }
  });

  it('cascades session and account rows when a user is deleted', () => {
    expect(required['session']?.fields['userId']?.references).toMatchObject({
      model: 'user',
      onDelete: 'cascade',
    });
    expect(required['account']?.fields['userId']?.references).toMatchObject({
      model: 'user',
      onDelete: 'cascade',
    });
  });
});

describe('better-auth admin statements', () => {
  it('are all present in the shared permission table', () => {
    const table: Record<string, Record<string, readonly string[]>> = PERMISSION_TABLE;
    for (const [resource, actions] of Object.entries(defaultStatements)) {
      for (const action of actions) {
        expect(table[resource], `resource "${resource}"`).toBeDefined();
        expect(table[resource]?.[action], `${resource}:${action}`).toBeDefined();
      }
    }
  });
});
