import { describe, expect, it } from 'vitest';
import { auditLog, type Database } from '@pk3d/db';
import type { AuthContext } from '../../auth/session';
import { AppError } from '../../errors';
import {
  auditContextOf,
  decodeCursor,
  encodeCursor,
  sanitizeAuditState,
  writeAudit,
  type AuditContext,
} from './service';

const ADMIN: AuthContext = {
  user: {
    id: 'user-1',
    email: 'admin@example.org',
    name: 'Admin',
    role: 'admin',
    emailVerified: true,
    createdAt: new Date('2026-01-01T00:00:00Z'),
  },
  session: { id: 'session-1', expiresAt: new Date('2027-01-01T00:00:00Z') },
};

describe('sanitizeAuditState', () => {
  it('returns null for an absent snapshot', () => {
    expect(sanitizeAuditState(null)).toBeNull();
    expect(sanitizeAuditState(undefined)).toBeNull();
  });

  it('redacts secret-looking keys at any depth and keeps the rest', () => {
    expect(
      sanitizeAuditState({
        email: 'a@example.org',
        role: 'editor',
        password: 'hunter2',
        passwordHash: '$argon2id$...',
        nested: { apiKey: 'k', api_key: 'k', sessionToken: 't', keep: 1 },
        list: [{ Authorization: 'Bearer x', ok: true }],
      }),
    ).toEqual({
      email: 'a@example.org',
      role: 'editor',
      password: '[redacted]',
      passwordHash: '[redacted]',
      nested: {
        apiKey: '[redacted]',
        api_key: '[redacted]',
        sessionToken: '[redacted]',
        keep: 1,
      },
      list: [{ Authorization: '[redacted]', ok: true }],
    });
  });

  it('serialises dates, copies instead of aliasing, and truncates runaway depth', () => {
    const input = { at: new Date('2026-12-15T10:00:00.000Z'), inner: { value: 1 } };
    const output = sanitizeAuditState(input);
    expect(output).toEqual({ at: '2026-12-15T10:00:00.000Z', inner: { value: 1 } });
    expect(output?.['inner']).not.toBe(input.inner);

    let deep: Record<string, unknown> = { leaf: true };
    for (let level = 0; level < 20; level += 1) deep = { next: deep };
    expect(JSON.stringify(sanitizeAuditState(deep))).toContain('[truncated]');
  });
});

describe('auditContextOf', () => {
  it('takes the actor from the session and the rest from the request', () => {
    expect(
      auditContextOf(
        { ip: '203.0.113.7', id: 'req-1', headers: { 'user-agent': 'vitest' } },
        ADMIN,
      ),
    ).toEqual({
      actorUserId: 'user-1',
      actorRole: 'admin',
      ip: '203.0.113.7',
      userAgent: 'vitest',
      requestId: 'req-1',
    });
  });

  it('records an anonymous actor, drops a non-address ip and bounds the user agent', () => {
    const context = auditContextOf(
      { ip: 'not-an-ip', id: 'req-2', headers: { 'user-agent': 'x'.repeat(5_000) } },
      null,
    );
    expect(context.actorUserId).toBeNull();
    expect(context.actorRole).toBe('anonymous');
    expect(context.ip).toBeNull();
    expect(context.userAgent).toHaveLength(512);
    expect(auditContextOf({ ip: '2001:db8::1', id: 'r', headers: {} }, null)).toMatchObject({
      ip: '2001:db8::1',
      userAgent: null,
    });
  });
});

describe('writeAudit', () => {
  const context: AuditContext = {
    actorUserId: 'user-1',
    actorRole: 'admin',
    ip: '203.0.113.7',
    userAgent: 'vitest',
    requestId: 'req-1',
  };

  /** Stands in for a Drizzle handle and records what would be inserted. */
  function recordingDb(returned: { id: string }[]) {
    const inserted: { table: unknown; values: unknown }[] = [];
    const db = {
      insert: (table: unknown) => ({
        values: (values: unknown) => {
          inserted.push({ table, values });
          return { returning: () => Promise.resolve(returned) };
        },
      }),
    } as unknown as Database;
    return { db, inserted };
  }

  it('inserts one audit_log row combining context and event, with secrets redacted', async () => {
    const { db, inserted } = recordingDb([{ id: 'audit-1' }]);
    const id = await writeAudit(db, context, {
      action: 'user.set_role',
      targetType: 'user',
      targetId: 'user-2',
      before: { role: 'viewer' },
      after: { role: 'editor', password: 'must-not-be-stored' },
    });
    expect(id).toBe('audit-1');
    expect(inserted).toHaveLength(1);
    expect(inserted[0]?.table).toBe(auditLog);
    expect(inserted[0]?.values).toEqual({
      actorUserId: 'user-1',
      actorRole: 'admin',
      action: 'user.set_role',
      targetType: 'user',
      targetId: 'user-2',
      before: { role: 'viewer' },
      after: { role: 'editor', password: '[redacted]' },
      ip: '203.0.113.7',
      userAgent: 'vitest',
      requestId: 'req-1',
    });
  });

  it('stores nulls for the optional parts of an event', async () => {
    const { db, inserted } = recordingDb([{ id: 'audit-2' }]);
    await writeAudit(
      db,
      { ...context, actorUserId: null, actorRole: 'anonymous' },
      {
        action: 'auth.login_failed',
      },
    );
    expect(inserted[0]?.values).toMatchObject({
      actorUserId: null,
      actorRole: 'anonymous',
      targetType: null,
      targetId: null,
      before: null,
      after: null,
    });
  });

  it('rejects when the row was not written, so the surrounding transaction rolls back', async () => {
    const { db } = recordingDb([]);
    await expect(writeAudit(db, context, { action: 'user.create' })).rejects.toThrow(
      /returned no row/,
    );
  });
});

describe('audit cursor', () => {
  const cursor = { at: '2026-12-15T10:00:00.123456Z', id: '7b0e3b53-93f4-4f0e-9d0c-0a4b0e0f6d11' };

  it('round-trips with microsecond precision', () => {
    expect(decodeCursor(encodeCursor(cursor))).toEqual(cursor);
  });

  it.each([
    ['garbage', 'not-a-cursor'],
    ['millisecond precision', encodeCursor({ ...cursor, at: '2026-12-15T10:00:00.123Z' })],
    ['a non-uuid id', encodeCursor({ ...cursor, id: "1'; drop table audit_log; --" })],
    ['extra parts', Buffer.from(`${cursor.at}|${cursor.id}|x`).toString('base64url')],
    ['empty', ''],
  ])('rejects %s with 400', (_label, value) => {
    let thrown: unknown;
    try {
      decodeCursor(value);
    } catch (error) {
      thrown = error;
    }
    expect(thrown).toBeInstanceOf(AppError);
    expect(thrown).toMatchObject({ code: 'bad_request', statusCode: 400 });
  });
});
