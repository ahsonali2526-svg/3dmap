# @pk3d/db

Drizzle schema, SQL migrations, the migration runner and the first-admin seed.

## Commands (run from the repo root)

| Command            | What it does                                                              |
| ------------------ | ------------------------------------------------------------------------- |
| `pnpm db:migrate`  | Apply pending migrations to `DATABASE_URL`. Safe to run concurrently.     |
| `pnpm db:seed`     | Create the first admin from `ADMIN_EMAIL` / `ADMIN_PASSWORD`. Idempotent. |
| `pnpm db:generate` | Write a new SQL migration from changes in `src/schema/` (no database).    |

Both runners load the repo-root `.env` when it exists and exit non-zero on failure.
They run TypeScript directly through `tsx`, which is a runtime dependency of this
package for that reason (a container only needs `node_modules` and this folder).

## Migrations

`migrations/` is applied in order by `src/migrate.ts` (Drizzle's migrator, inside
one transaction, behind a PostgreSQL advisory lock).

| File                             | Kind         | Content                                                       |
| -------------------------------- | ------------ | ------------------------------------------------------------- |
| `0000_enable_postgis.sql`        | hand-written | `CREATE EXTENSION postgis`                                    |
| `0001_auth_and_audit_log.sql`    | generated    | `users`, `sessions`, `accounts`, `verifications`, `audit_log` |
| `0002_audit_log_append_only.sql` | hand-written | triggers rejecting UPDATE / DELETE / TRUNCATE on `audit_log`  |

- Schema change: edit `src/schema/*.ts`, run `pnpm db:generate`, review the SQL, commit it.
- Anything Drizzle cannot express (extensions, triggers, functions, GiST indexes on
  non-point geometry): `pnpm --filter @pk3d/db run generate:custom --name=<what>` and
  write the SQL by hand.
- Never edit a migration that has been applied anywhere; add a new one.

## Auth tables

`src/schema/auth.ts` holds the tables better-auth 1.7 needs with the `admin` plugin
(role, ban fields, `impersonated_by`). They are plural (`users`, not the reserved
word `user`); hand `authSchema` to better-auth's adapter:

```ts
drizzleAdapter(db, { provider: 'pg', schema: authSchema });
```

`test/auth-contract.test.ts` compares these tables with what the installed
better-auth version asks for, so an upgrade that adds a field fails a test.

## Decision: the seed and password hashing live here, not in apps/api

The seed has to store a password hash that better-auth will accept at sign-in.
Rather than make the seed depend on the API (and its whole configuration), the
hashing functions live in this package:

- `src/password.ts` exports `hashPassword` / `verifyPassword` (argon2id via
  `@node-rs/argon2`, prebuilt binaries, no compiler needed).
- apps/api must pass the same two functions to better-auth:
  `emailAndPassword: { enabled: true, password: { hash: hashPassword, verify: verifyPassword } }`.
- `src/seed.ts` writes what better-auth writes on sign-up: a `users` row
  (`role = 'admin'`, `email_verified = true`), a `credential` row in `accounts`
  with the hash, and an `audit_log` row, in one transaction.

`test/seed.test.ts` seeds an admin and then signs in through a real better-auth
instance configured that way, so the two cannot drift apart silently.

The seed never changes an existing account. If the email already belongs to a
non-admin, it says so and leaves it alone.

## audit_log

Written with `recordAudit(tx, entry)` from `src/audit.ts`, inside the transaction
that makes the change. Append-only at the database level. `actor_user_id` is not a
foreign key on purpose: the log keeps the id after the account is deleted.

## Tests

`pnpm --filter @pk3d/db test`. Tests that need a server are skipped (and shown as
skipped) unless `TEST_DATABASE_URL` points at a PostgreSQL with PostGIS available
and a role that may create databases; each test file creates and drops its own
scratch database.

```sh
docker run -d --name pk3d-test-db -e POSTGRES_USER=pk3d -e POSTGRES_PASSWORD=pk3d \
  -p 127.0.0.1:55432:5432 postgis/postgis:18-3.7
TEST_DATABASE_URL=postgres://pk3d:pk3d@127.0.0.1:55432/postgres pnpm test
```
