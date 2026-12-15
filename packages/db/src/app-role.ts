import pg from 'pg';

/**
 * Name of the PostgreSQL role the running application connects as. Created,
 * without a password, by migration 0003_runtime_role.sql: no superuser, owns
 * nothing, INSERT + SELECT only on audit_log.
 */
export const APP_DATABASE_ROLE = 'pk3d_app';

export interface ProvisionAppRoleOptions {
  /** Connection of the role that ran the migrations (it must be allowed to alter roles). */
  ownerUrl: string;
  /** Password `pk3d_app` signs in with from now on. */
  password: string;
}

const ATTEMPTS = 8;

/** Same statement as migration 0003: harmless when the role already exists. */
const CREATE_ROLE_IF_MISSING = `
  DO $$
  BEGIN
    CREATE ROLE ${APP_DATABASE_ROLE} NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;
  EXCEPTION
    WHEN duplicate_object OR unique_violation THEN NULL;
  END;
  $$`;

function isConcurrentRoleUpdate(error: unknown): boolean {
  // Roles are cluster-wide: two databases being migrated at the same moment
  // (parallel test suites) can both alter the same pg_authid row.
  return error instanceof Error && /tuple concurrently updated/i.test(error.message);
}

/**
 * Let the application role log in with `password`. Run after the migrations,
 * every time: it is how the password is set on first install and how it is
 * rotated later (change it in the environment, run the migrate job, restart
 * the apps).
 */
export async function provisionAppRole(options: ProvisionAppRoleOptions): Promise<void> {
  const client = new pg.Client({
    connectionString: options.ownerUrl,
    application_name: 'pk3d-migrate',
  });
  await client.connect();
  try {
    // ALTER ROLE takes no bind parameters; format() quotes the literal safely.
    const prepared = await client.query<{ statement: string }>(
      "select format('ALTER ROLE %I WITH LOGIN PASSWORD %L', $1::text, $2::text) as statement",
      [APP_DATABASE_ROLE, options.password],
    );
    const statement = prepared.rows[0]?.statement;
    if (statement === undefined) throw new Error('could not prepare the ALTER ROLE statement');
    for (let attempt = 1; ; attempt += 1) {
      try {
        await client.query(CREATE_ROLE_IF_MISSING);
        await client.query(statement);
        return;
      } catch (error) {
        if (attempt >= ATTEMPTS || !isConcurrentRoleUpdate(error)) {
          // pg echoes nothing of the statement in its errors, but be certain
          // the password cannot travel in a message.
          const reason = error instanceof Error ? error.message : String(error);
          throw new Error(
            `Could not set the password of role ${APP_DATABASE_ROLE}: ${reason.replaceAll(options.password, '***')}`,
            { cause: error },
          );
        }
        await new Promise((resolve) => setTimeout(resolve, 25 * attempt));
      }
    }
  } finally {
    await client.end();
  }
}

/** `url` with its user and password replaced by the application role's. */
export function appRoleUrl(url: string, password: string): string {
  const result = new URL(url);
  result.username = APP_DATABASE_ROLE;
  // The URL setters percent-encode what needs it.
  result.password = password;
  return result.toString();
}

export interface RoleFacts {
  role: string;
  superuser: boolean;
  /** True when the role owns audit_log (and so could drop its triggers). */
  ownsAuditLog: boolean;
  /** True when the role may UPDATE, DELETE or TRUNCATE audit_log. */
  canRewriteAuditLog: boolean;
}

interface RoleFactsRow {
  role: string;
  superuser: boolean;
  owns_audit_log: boolean;
  can_rewrite: boolean;
}

/** What the role behind `connection` could do to the audit log. One cheap query. */
export async function inspectRole(connection: pg.Pool | pg.Client): Promise<RoleFacts> {
  const result = await connection.query<RoleFactsRow>(`
    select current_user::text as role,
           coalesce((select rolsuper from pg_roles where rolname = current_user), false) as superuser,
           pg_has_role(
             current_user,
             (select relowner from pg_class where oid = 'public.audit_log'::regclass),
             'USAGE'
           ) as owns_audit_log,
           has_table_privilege(current_user, 'public.audit_log', 'UPDATE')
             or has_table_privilege(current_user, 'public.audit_log', 'DELETE')
             or has_table_privilege(current_user, 'public.audit_log', 'TRUNCATE') as can_rewrite`);
  const row = result.rows[0];
  if (row === undefined) throw new Error('role inspection returned no row');
  return {
    role: row.role,
    superuser: row.superuser,
    ownsAuditLog: row.owns_audit_log,
    canRewriteAuditLog: row.can_rewrite,
  };
}

/**
 * The reasons this role must not run the application, empty when it is fit.
 * Production refuses to start on any of them; development only warns.
 */
export function roleProblems(facts: RoleFacts): string[] {
  const problems: string[] = [];
  if (facts.superuser) problems.push('it is a superuser');
  if (facts.ownsAuditLog) problems.push('it owns the audit_log table');
  if (facts.canRewriteAuditLog) problems.push('it may UPDATE, DELETE or TRUNCATE audit_log');
  return problems;
}
