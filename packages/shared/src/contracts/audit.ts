/**
 * `GET /api/admin/audit?limit=&cursor=` (permission `audit:read`).
 * Newest first. Pass the previous page's `nextCursor` to read older entries.
 * The schemas are the API's own (`../api`); this module adds the path and the
 * names the web app uses for them.
 */
export {
  auditItemSchema as auditEntrySchema,
  listAuditResponseSchema as auditPageSchema,
  type AuditItem as AuditEntry,
  type ListAuditResponse as AuditPage,
} from '../api';

export const ADMIN_AUDIT_PATH = '/api/admin/audit';

export const AUDIT_PAGE_SIZE_DEFAULT = 50;
