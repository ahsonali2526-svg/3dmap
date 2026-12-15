# Phase 0 release test

Date: 2026-12-15. Tester: release-test agent. Scope: the foundation only (repo,
Compose, database, API, worker, accounts, web shell, CI file). No map, feeds or
data pipeline exist yet.

Machine: Linux, Node v22.23.5, pnpm 12.29.0 (selected by `packageManager`),
Docker with Compose, behind a TLS-inspecting proxy with an outbound allowlist.

**Result: everything a new developer does per `README.md` and
`docs/DEPLOYMENT.md` worked. Six defects were found on the way and fixed; the
affected checks were re-run and pass. Open items are listed at the end.**

Every command below was run; the result next to it is what was seen.

## 1. Clean state

| Command                                                                      | Result                                                           |
| ---------------------------------------------------------------------------- | ---------------------------------------------------------------- |
| `docker ps -a`, `docker compose ls -a`                                       | No containers or Compose projects from this repo were running    |
| `git clean -fdX` (removes only ignored files: `node_modules`, `dist`, cache) | Done, so the install below is a real one                         |
| `cp .env.example .env`, then set `BETTER_AUTH_SECRET`, `ADMIN_EMAIL`, `ADMIN_PASSWORD` | Done as the README says. `.env` is git-ignored            |

## 2. Install, lint, typecheck, test, build

First run (before any fix):

| Command                                                | Result                                                                                                                                    |
| ------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------- |
| `flock /tmp/pk3d-pnpm.lock pnpm install --frozen-lockfile` | Pass. 798 packages, 2 s (all from the local store)                                                                                    |
| `pnpm lint`                                            | Pass. ESLint with zero warnings, Prettier clean (31 s)                                                                                    |
| `pnpm typecheck`                                       | Pass. 6 of 6 tasks                                                                                                                        |
| `pnpm test`                                            | Exit 0, **but 18 of the 29 `packages/db` tests were skipped without failing** (defect 1). shared 57, worker 7, web 48, api 98 passed      |
| `pnpm build`                                           | Pass. 3 of 3 tasks. Vite warns that the main web chunk is over 500 kB (1,004 kB, 307 kB gzipped)                                          |

Final run (after all fixes in section 7):

| Command          | Result                                                                                                         |
| ---------------- | -------------------------------------------------------------------------------------------------------------- |
| `pnpm lint`      | Pass                                                                                                           |
| `pnpm typecheck` | Pass                                                                                                           |
| `pnpm test`      | Pass, nothing skipped: shared 57, db 29, worker 7, web 48, api 98 (239 tests). Integration tests ran against throwaway `postgis/postgis:18-3.7` and `valkey/valkey:9.2-alpine` containers, which were removed afterwards |
| `pnpm build`     | Pass                                                                                                           |

Turbo tried to reach `telemetry.vercel.com` on each run and was refused by the
proxy. It has no effect on the results; see "Does not work / deferred".

## 3. Development quick start (README)

| Command                          | Result                                                                                                  |
| -------------------------------- | ------------------------------------------------------------------------------------------------------- |
| `docker compose up -d --wait`    | Pass. `pk3d-dev-postgres-1` and `pk3d-dev-valkey-1` healthy                                             |
| `pnpm db:migrate`                | Pass. "Applied 3 migration(s); 3 in total."                                                             |
| `pnpm db:seed`                   | Pass. "Created admin admin@pk3d.example.org". Second run: "already exists; nothing changed."            |
| `pnpm dev`                       | Pass. Vite on :5173, API on :3000, worker started with its 15 s heartbeat                               |
| `curl localhost:5173/api/ready`  | 200, database and Valkey both `ok` (through the Vite proxy)                                             |
| Sign in with curl through :5173, then `/api/me` | 200, role `admin` with the full permission list                                                        |
| Stop `pnpm dev`, `docker compose down -v` | Clean. No process left behind                                                                  |

## 4. Production stack and end-to-end tests

The throwaway stack the tests use (`pk3d-e2e`, settings in `e2e/stack.env`):

| Command                                                                                     | Result                                                                                         |
| ------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------- |
| `docker compose ... -f compose.prod.yaml -f infra/compose/compose.build-ca.yaml build`      | Pass, 4 images. On this machine the CA overlay is required (proxy). Layers came from the build cache, so this was not a cold build |
| `pnpm --filter @pk3d/e2e stack:up`                                                          | Pass. All services healthy in 22 s; `migrate` exited 0 ("Applied 3 migration(s)"); seed created the administrator |
| `curl localhost:8080/api/health`, `/api/ready`                                              | 200 and 200 through Caddy                                                                      |
| `pnpm e2e --trace off` (first run)                                                          | **55 passed** (38 s), desktop Chromium and a 360 px phone                                      |
| `pnpm e2e --trace off` (after the fixes, web image rebuilt)                                 | **55 passed** (38 s)                                                                           |
| `pnpm --filter @pk3d/e2e stack:down`                                                        | Clean, volumes removed                                                                         |

Playwright found its bundled Chromium by itself; no `playwright install` and no
`PLAYWRIGHT_CHROMIUM_EXECUTABLE` were needed.

The deployment path in `docs/DEPLOYMENT.md` ("Trying it locally without a
domain"), with the root `.env`, default rate limits and two made-up provider
keys:

| Command                                              | Result                                                         |
| ---------------------------------------------------- | -------------------------------------------------------------- |
| `docker compose -f compose.prod.yaml ... build`      | Pass (with the CA overlay)                                     |
| `docker compose -f compose.prod.yaml up -d --wait`   | Pass. All healthy                                              |
| `docker compose -f compose.prod.yaml run --rm seed`  | Pass. "Created admin admin@pk3d.example.org"                   |
| `docker compose -f compose.prod.yaml down --volumes` | Clean                                                          |

## 5. Screenshots

Taken by `node e2e/scripts/screenshots.mjs docs/phase-reports/screenshots/phase-0`
(new, kept in the repo) against the real stack, signed in through the login
form. Desktop shots are 1440 x 900 at device scale factor 2; phone shots use
Playwright's "Pixel 7". Files are in `screenshots/phase-0/`. The pictures are
from the final build, after the fixes.

| File                                 | Shows                                             | Verdict after looking at it                                                                                              |
| ------------------------------------ | ------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------ |
| `01-login-en.png`                    | Login, English, dark                              | Clean. The "ready to open without a connection" toast is the real PWA message                                            |
| `02-shell-desktop.png`               | Shell after login                                 | Clean. States plainly that the map arrives in Phase 1; no fake globe                                                      |
| `03-admin-users.png`                 | Users page                                        | Clean. Rows are the accounts the e2e suite created                                                                        |
| `04-audit-log.png`                   | Audit log, real rows                              | Clean. Sign-ins, a failed sign-in, account creation, with actor and IP                                                    |
| `05-settings-keys.png`               | Provider keys, all "Add a key to enable"          | Clean                                                                                                                     |
| `06-shell-urdu.png`                  | Shell in Urdu                                     | Right-to-left throughout, Nastaliq headings, Naskh body, no missing glyphs                                                |
| `07-shell-phone.png`                 | Shell on a phone                                  | Clean. Navigation collapses to a menu button, brand shortens                                                              |
| `08` to `09`, `17`                   | Light theme (login, shell, keys)                  | Clean, contrast is fine                                                                                                   |
| `10` to `12`                         | Users, audit log, keys in Urdu                    | Clean after fixes 2 to 4                                                                                                  |
| `13` to `15`                         | Users, audit log, keys on a phone                 | Clean after fix 5: rows are cards, nothing is cut off                                                                     |
| `16-login-urdu-phone.png`            | Login, Urdu, phone                                | Acceptable. The last word of the subtitle wraps onto a line of its own                                                    |
| `18-settings-keys-two-keys-set.png`  | Keys page with two made-up keys set on the server | Shows "Enabled" for those two; the key text is nowhere in the page                                                        |
| `19-audit-detail.png`                | Audit entry dialog                                | Shows target and IP address (added in fix 5)                                                                              |

Remaining cosmetic points, not fixed: the heading font (Space Grotesk) draws
"1" with a long flag, which some may read as odd in "Phase 1"; audit targets
are shown as a raw id ("user 6765f597...") rather than a name.

## 6. Behaviour probes with curl (through Caddy on :8080)

| Probe                                                              | Result                                                                                                                    |
| ------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------- |
| `GET /api/me` without a cookie                                     | 401 `{"code":"unauthenticated"}`                                                                                          |
| `GET /api/admin/users`, `/api/admin/audit`, `/api/providers/status` without a cookie | 401 each                                                                                                |
| Sign-in as administrator                                           | 200. Cookie `__Secure-pk3d.session_token`: `HttpOnly; Secure; SameSite=Lax; Max-Age=604800`                                |
| Viewer: `GET /api/admin/users`, `GET /api/admin/audit`, `POST /api/admin/users` | 403 `{"code":"forbidden"}` each. Viewer's `/api/me` lists 8 permissions, none of them administrative                            |
| Administrator `POST` with `Origin: https://evil.example`           | 403 "Requests from this origin are not allowed."                                                                          |
| Administrator `POST` with no `Origin` header at all                | 201 (accepted). Browsers always send `Origin` on such requests, so this is not a cross-site hole, but it is noted          |
| Wrong password, and unknown email                                  | 401 with the same message "Invalid email or password" for both (no account enumeration)                                   |
| 13 wrong passwords in a row (default limit 10 per minute)          | 401 ten times, then 429 `{"code":"rate_limited"}` with `Retry-After: 59`                                                   |
| Correct password while limited; and after restarting the API       | 429 both times (the counter lives in Valkey, not in the process). After the minute passed: 200                            |
| WebSocket upgrade on `/ws` without a cookie                        | 401                                                                                                                       |
| WebSocket upgrade with a cookie but a foreign `Origin`             | 403                                                                                                                       |
| WebSocket upgrade with a cookie                                    | 101 Switching Protocols                                                                                                   |
| Headers on `/`                                                     | CSP (`default-src 'self'`, `frame-ancestors 'none'`, `object-src 'none'`, no `unsafe-eval`), HSTS, `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy`, `Permissions-Policy`, `Cross-Origin-Opener-Policy` |
| Headers on `/api/health`                                           | `default-src 'none'` CSP, HSTS, nosniff, `Referrer-Policy: no-referrer`, `X-Request-Id`                                   |
| Caching                                                            | `/assets/*` immutable for a year; `index.html` and `sw.js` `no-cache`                                                     |
| `GET /assets/index-*.js.map`                                       | 404: source maps are not in the web image                                                                                 |
| `GET /api/nope`                                                    | 404 JSON. `GET /api/docs` without a cookie: 401                                                                           |
| `/api/providers/status` with two made-up keys set                  | `enabled: true, reason: null` for those two, nothing else: no key, no prefix, no length                                   |
| Search every API response above (bodies and headers) for the two keys, the admin password, the database password, the auth secret and `argon2` | 0 hits in `/api/me`, `/api/providers/status`, `/api/admin/users`, `/api/admin/audit?limit=100`, `/api/health`, `/api/ready` |
| Search the 33 files the web image serves, and the 38 files in `apps/web/dist`, for the same values | 0 hits                                                                                    |
| Search `dist` for `BETTER_AUTH_SECRET`, `DATABASE_URL`, `postgres://`, key-shaped strings | One hit: the **name** `BETTER_AUTH_SECRET` inside the better-auth client library's own code. No value |
| Environment inside the containers                                  | `web`: no secrets at all. `worker`: provider keys and database URL, no auth secret. `api`: provider keys, database URL, auth secret. None has `ADMIN_PASSWORD` (seed job only) |
| Search all container logs for the keys, the passwords and the wrong password that was tried | 0 hits                                                                                           |

## 7. Defects found and fixed

1. **`pnpm test` silently skipped the database tests.** With `TEST_DATABASE_URL`
   unset, 18 of 29 `packages/db` tests (migrations, seed, audit triggers) were
   skipped and the run still exited 0, although the README says the tests
   start throwaway containers. Added `packages/db/test/global-setup.ts`, which
   starts a throwaway PostGIS container when the variable is unset (and fails
   in CI if neither is available). Now 29 of 29 run. `packages/db/README.md`
   updated.
2. **Urdu: names, emails, dates and initials were drawn in a serif face.** The
   Naskh font also contains Latin letters and was listed first, so all Latin
   text in the Urdu interface changed typeface. The Latin face is now first
   for interface text; Arabic-script text still uses Naskh
   (`apps/web/src/index.css`).
3. **Urdu audit log cut identifiers at the wrong end.** A long target showed
   as "...2c-4802-835a-73d89ccc1668", losing the "user" prefix. Latin
   identifiers and emails now keep left-to-right order and are cut at their
   end (`audit-page.tsx`, `users-page.tsx`).
4. **Urdu keys page showed "env." instead of ".env".** The dot was moved by
   the text-direction algorithm. Isolated in `ur.json`.
5. **Phone layout of the two tables.** The users table ran off the right edge
   (the role box was cut, status and "Disable" needed sideways scrolling) and
   the audit log showed only two columns. Below 640 px both tables are now
   lists of cards (`components/ui/table.tsx`, with explicit ARIA table roles
   so screen readers still get a table). The audit entry dialog now also shows
   the target and IP address, which narrow screens hide from the table.
6. **Users page truncated email addresses on a wide screen** while the role
   column had room to spare. The name column is wider from 1024 px up.

Also added: `e2e/scripts/screenshots.mjs` and a paragraph about it in
`e2e/README.md`.

Re-run after these changes: `pnpm lint`, `pnpm typecheck`, `pnpm test`,
`pnpm build`, web image rebuild, `pnpm e2e --trace off` (55 passed), all
screenshots retaken and looked at again.

## 8. Final state

`docker ps -a` shows no container from this project, `docker volume ls` no
`pk3d` volume, and no dev process is running. The root `.env` created for the
test is left in place (git-ignored) with the made-up provider keys removed.
Nothing was committed.

## Works

- Fresh install, lint, typecheck, 282 unit and integration tests (none skipped), production build.
- Development quick start exactly as in the README: Compose services, migrate,
  idempotent seed, `pnpm dev`, sign-in through the Vite proxy.
- Production stack from built images behind Caddy: ordered start-up with a
  one-shot migration, health checks, seed, clean teardown.
- 57 end-to-end tests on desktop and a 360 px phone.
- Sign-in and sign-out, three roles enforced by the API (not only by the
  screens), admin user management, append-only audit log with real entries.
- Provider key status: "Add a key to enable" without a key, "Enabled" with
  one, and the key never leaves the server (responses, page, bundle, logs).
- Login rate limit per client address (10 per minute by default; IPv6 by
  /64) and per account (10 unsuccessful attempts per 15 minutes from any
  address), both in Valkey so they survive an API restart.
- The API, worker and seed connect to PostgreSQL as `pk3d_app` (not a
  superuser, not the owner): it cannot change or delete audit rows, drop or
  disable the triggers, or use `session_replication_role`. The API refuses to
  start in production as a superuser, as the owner, with wider audit-log
  privileges, or with the placeholder database password.
- Valkey requires a password in production and, with PostgreSQL, sits on an
  internal network that Caddy is not on.
- A password change, sign-out, role change, disable or session revoke closes
  the account's open WebSockets; a periodic re-check closes any socket whose
  session row has gone.
- Users page: search by name or email, 25 per page, total shown.
- Backup and restore as written in `docs/DEPLOYMENT.md` (dump, new volume,
  migrate, `pg_restore`, start, sign in).
- WebSocket refuses visitors without a session and foreign origins.
- Security headers and caching rules through Caddy; no source maps served.
- English and Urdu with correct right-to-left layout, light and dark themes,
  phone layout, on every page that exists.

## Does not work / deferred

- **The CI workflow has never run on GitHub.** It was only checked with
  actionlint by the infrastructure agent; this test did not run it either.
- **Automatic HTTPS with a real domain is untested.** Everything here ran on
  `http://localhost:8080`.
- **Image builds were not cold.** They used cached layers, and on this machine
  need the CA overlay because of the proxy. A cold build on a normal network
  has not been observed.
- The Caddy base image is pinned as `caddy:2-alpine`, not to an exact version.
- The web app ships as one 1,004 kB script (307 kB gzipped); it is not
  code-split. Worth doing before the Cesium viewer is added in Phase 1.
- The Content-Security-Policy for Cesium is from documentation; no viewer has
  run under it.
- `postgis/postgis:18-3.7` reports SFCGAL 2.3.0 according to the
  infrastructure agent, which contradicts the research notes; roof generation
  is untested. Not re-checked here.
- Valkey has one shared password, not per-service ACL users, and one instance
  still carries counters, pub/sub and queues (`VALKEY_QUEUE_URL` is ignored by
  the production stack).
- The per-account sign-in limit lets anyone who knows an email address lock
  that account out of sign-in for up to 15 minutes by failing 10 times. That is
  the usual price of a lockout; there is no growing delay or admin "unlock".
- Sign-in, sign-up and password change still share one per-address budget, so
  people behind one NAT share 10 attempts per minute.
- An audit-write failure after a password change or sign-out cannot be undone:
  the change stands and the request answers 500 (documented in ARCHITECTURE).
- The installed app does not work offline; the toast no longer claims it does.
- Safe-area padding was fixed in the top bar by reading the classes; it was
  not checked on a notched device, and other screens were not audited for it.
- A state-changing API request with a valid session cookie and no `Origin`
  header is accepted. Not exploitable from a browser; consider requiring the
  header.
- The API sends HSTS with 180 days and Caddy with one year; harmless, but
  inconsistent.
- No invite-by-email or password-reset email; administrators set passwords.
- `/settings/keys` is visible to viewers (they hold `system:read-status`). It
  shows only which services are on.
- Turbo's telemetry calls to `telemetry.vercel.com` are not switched off in
  the repo (set `TURBO_TELEMETRY_DISABLED=1` to silence them).
- The infrastructure agent's report that Escape sometimes needs two presses to
  close the phone menu was not reproduced or investigated here.
- Cosmetic: the "1" glyph in headings, raw ids as audit targets, and one
  orphaned word in the Urdu login subtitle on a phone.
- Dark and light themes and both languages were looked at in Chromium only; no
  Firefox or Safari run.

## Review findings

Two reviewers reported 14 findings. Each was checked against the code first;
all 14 were real (SEC-2 and Q3 are the same defect). Fixed and re-tested on
2026-12-15.

| id | severity | verdict | what changed |
| --- | --- | --- | --- |
| SEC-1 | medium | fixed | Migration `0003_runtime_role.sql` creates `pk3d_app` (no superuser, owns nothing; `SELECT, INSERT` only on `audit_log`, row access to the other tables, no default privileges). The migrate command runs as the owner (`DATABASE_MIGRATION_URL`) and sets the role's password from `DATABASE_URL`. `compose.prod.yaml` gives api, worker and seed the `pk3d_app` URL; only `migrate` holds the owner's. The API inspects its role at start-up and refuses a superuser, the owner, or UPDATE/DELETE/TRUNCATE on `audit_log` in production. Tests: `packages/db/test/runtime-role.test.ts` (12 tests, including the reported bypass, DROP/DISABLE TRIGGER, COPY PROGRAM); all 118 API tests now run as `pk3d_app`. Re-run on the production stack: every statement of the reported bypass is refused, 35 rows before and after |
| SEC-2 | medium | fixed | `change-password` with `revokeOtherSessions` publishes a user-wide disconnect (better-auth deletes every session, the caller's included, and issues a new one). The hub also re-checks open sockets against the sessions table every 60 s as a backstop. Tests in `ws.integration.test.ts` (3 new). Through Caddy: the other session's socket closed with 4401 about 0.2 s after the change |
| SEC-3 | low | fixed | New Valkey-backed limit per account: `AUTH_ATTEMPTS_PER_ACCOUNT` (default 10) unsuccessful sign-ins per 15 minutes from any address, checked before the password, same answer for unknown emails, one `auth.login_throttled` audit row per window, reset on success; the same limit for wrong current passwords on change-password. Addresses are keyed by /64 for IPv6. Tests: 5 new in `rate-limit.integration.test.ts`, `client-key.test.ts`. Not done: growing delay; the shared per-address budget is unchanged |
| SEC-4 | low | fixed (partly) | Production Valkey requires `VALKEY_PASSWORD`; PostgreSQL and Valkey are on an internal `data` network that `web` does not join (`edge` for Caddy and API, `egress` for the worker). Checked on the stack: unauthenticated `PING`, `PUBLISH`, `CONFIG GET` answer `NOAUTH`; from the Caddy container neither host resolves. Deferred: per-service ACL users (one shared password today) |
| SEC-5 | low | fixed | `POSTGRES_PASSWORD`, `APP_DATABASE_PASSWORD` and `VALKEY_PASSWORD` are empty in `.env.example` and required by the production compose file. The placeholder `change-me-local-only` stays only as the development default and in the development URLs; api, worker, migrate and seed refuse it when `NODE_ENV=production` (tests in shared, api, worker) |
| SEC-6 | low | fixed | The disable route accepts a missing body (`disableUserBodySchema`). Regression test with no body and no content-type; it failed with 422 before the change |
| Q1 | medium | fixed | Users page: server-side search, 25 per page with Previous/Next, "Showing 1-25 of N accounts", English and Urdu. `users-page.test.tsx` (5 tests, including reaching the oldest account) and one end-to-end test |
| Q2 | medium | fixed | The worker suite uses its own Valkey (`TEST_WORKER_VALKEY_URL`, a second CI service) and `FLUSHDB` instead of `FLUSHALL`; the WebSocket tests ignore events they did not publish. Three simulated CI runs with shared services passed. The workflow itself has still never run on GitHub |
| Q3 | low | fixed | Same defect as SEC-2 |
| Q4 | low | fixed | `mkdir -p e2e/test-results` before the log redirect in `ci.yml` |
| Q5 | low | fixed | If the audit row cannot be written, sign-in deletes the session it created and sign-up deletes the account it created (tests in `auth.integration.test.ts`). A password change or sign-out cannot be undone; ARCHITECTURE section 5 now says auth events are audited after the fact |
| Q6 | low | fixed | `.env.example` now describes the throwaway test container and says the production stack ignores `VALKEY_URL` and `VALKEY_QUEUE_URL` |
| Q7 | low | fixed | Top bar uses `pl-/pr-[max(...,env(safe-area-inset-*))]` at every width; a test forbids safe-area insets in logical paddings. Not checked on a notched device |
| Q8 | low | fixed | Toast reworded to "Installed. The app will load faster next time." (and Urdu). Offline use is not provided |

Found while fixing, and fixed:

- With default privileges on the schema, `pg_restore --clean` re-created
  `audit_log` with UPDATE and DELETE for `pk3d_app`. The API's start-up check
  caught it (it refused to start). Default privileges were removed from the
  migration and the restore procedure in `docs/DEPLOYMENT.md` now runs
  `migrate` first; the procedure was then run end to end successfully.

Gate after the fixes (clean state, `git clean -fdX`, frozen install):

| Step | Result |
| --- | --- |
| `pnpm lint` | pass |
| `pnpm typecheck` | pass, 6 of 6 |
| `pnpm test` | pass, 282 tests, none skipped (shared 61, db 41, worker 8, web 54, api 118) |
| `pnpm build` | pass; web bundle still one 1,010 kB chunk |
| Same tests with `CI=true` and shared service containers, three times | pass each time |
| `docker compose up -d --wait`, `pnpm db:migrate`, `pnpm db:seed` twice, `pnpm dev`, sign-in through :5173 | pass |
| Production images (with the CA overlay), `stack:up`, seed | pass, all five services healthy |
| `pnpm e2e --trace off` | 57 passed |
| Screenshots | 01 to 17 retaken, 20 and 21 added (Users pager, desktop and Urdu phone); 18 and 19 are from the earlier run. The accounts in them are test fixtures on the throwaway stack |
| `stack:down`, `docker compose down --volumes` | clean: no containers, volumes or networks left |

