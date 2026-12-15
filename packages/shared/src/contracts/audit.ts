import { z } from 'zod';

/**
 * `GET /api/admin/audit?limit=&cursor=` (permission `audit:read`).
 * Newest first. Pass the previous page's `nextCursor` to read older entries.
 */
export const ADMIN_AUDIT_PATH = '/api/admin/audit';

export const AUDIT_PAGE_SIZE_DEFAULT = 50;
export const AUDIT_PAGE_SIZE_MAX = 200;

export const auditQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(AUDIT_PAGE_SIZE_MAX).default(AUDIT_PAGE_SIZE_DEFAULT),
  cursor: z.string().min(1).optional(),
});

export type AuditQuery = z.infer<typeof auditQuerySchema>;

export const auditEntrySchema = z.object({
  id: z.string().min(1),
  /** ISO 8601 timestamp. */
  occurredAt: z.iso.datetime({ offset: true }),
  /** Null for `system` and `anonymous` actors. */
  actorUserId: z.string().nullable(),
  /** Email of the actor when the account still exists. */
  actorEmail: z.string().nullable(),
  /** `admin` | `editor` | `viewer` | `system` | `anonymous`. */
  actorRole: z.string(),
  /** Dotted verb, e.g. `user.create`. */
  action: z.string(),
  targetType: z.string().nullable(),
  targetId: z.string().nullable(),
  before: z.record(z.string(), z.unknown()).nullable(),
  after: z.record(z.string(), z.unknown()).nullable(),
  ip: z.string().nullable(),
  requestId: z.string().nullable(),
});

export type AuditEntry = z.infer<typeof auditEntrySchema>;

export const auditPageSchema = z.object({
  items: z.array(auditEntrySchema),
  /** Null on the last page. */
  nextCursor: z.string().nullable(),
});

export type AuditPage = z.infer<typeof auditPageSchema>;
