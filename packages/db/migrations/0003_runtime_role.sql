-- The role the running application (api, worker) connects as: "pk3d_app".
--
-- Until now the apps connected as the role that owns the schema, which on the
-- stock image is also the cluster superuser. The append-only triggers on
-- audit_log (0002) do not bind such a role: it can drop or disable them, or
-- switch them off for a transaction with "SET session_replication_role".
--
-- From here on there are two roles:
--   * the OWNER (whoever runs these migrations): DDL, used only by the migrate
--     job;
--   * pk3d_app: no superuser, owns nothing, cannot create objects. Ordinary
--     row access to the application tables; on audit_log it may only INSERT
--     and SELECT. It cannot touch the triggers (not the owner) and cannot set
--     session_replication_role (not a superuser).
--
-- The role is created WITHOUT a password and cannot log in. The migrate
-- command gives it one from the environment after the migrations ran
-- (packages/db/src/app-role.ts), so no secret is ever written in a migration.
--
-- Roles are cluster-wide while migrations run per database, so creation must
-- tolerate the role already existing (and another database creating it at the
-- same moment).
DO $$
BEGIN
  CREATE ROLE pk3d_app NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;
EXCEPTION
  WHEN duplicate_object OR unique_violation THEN NULL;
END;
$$;
--> statement-breakpoint
-- The role may exist from an earlier installation: make sure it has none of
-- the attributes that would let it step around the grants below. (Only when
-- needed: an unconditional ALTER ROLE from two databases at once would
-- collide on the shared role row.)
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM pg_roles
    WHERE rolname = 'pk3d_app'
      AND (rolsuper OR rolcreatedb OR rolcreaterole OR rolreplication OR rolbypassrls)
  ) THEN
    ALTER ROLE pk3d_app NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;
  END IF;
END;
$$;
--> statement-breakpoint
-- No ALTER DEFAULT PRIVILEGES, on purpose. Default privileges would also apply
-- when a table is re-created by "pg_restore --clean", handing pk3d_app UPDATE
-- and DELETE on a restored audit_log (the dump's own GRANT only adds to them).
-- So: EVERY later migration that creates a table or sequence must GRANT
-- pk3d_app what it needs, explicitly. packages/db/test/runtime-role.test.ts
-- fails for a table the application role cannot use, and for any table whose
-- privileges are wider than intended.
GRANT USAGE ON SCHEMA public TO pk3d_app;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON users, accounts, sessions, verifications TO pk3d_app;
--> statement-breakpoint
-- Append-only for the application: no UPDATE, DELETE or TRUNCATE privilege at
-- all. The triggers of 0002 stay as a second barrier (they also stop the owner
-- from changing rows by accident).
GRANT SELECT, INSERT ON audit_log TO pk3d_app;
