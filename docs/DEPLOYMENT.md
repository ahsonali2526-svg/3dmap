# Deployment

How to run Pakistan 3D Map on one cloud server with Docker Compose.

**Scope: Phase 0.** This covers the stack that exists today: Caddy (TLS, the
web app, reverse proxy), the API, the worker, PostgreSQL + PostGIS and Valkey.
It grows with later phases (tile server, search, routing, object storage,
terrain and 3D Tiles volumes); server sizing is settled in Phase 9. Sections
that will change are marked "later phases".

## 1. What runs

```
internet ─► web (Caddy :80/:443) ─► api ─► postgres
                                   worker ─┘└► valkey
            migrate (one-shot, before api and worker)
```

| Service | Image | Notes |
| --- | --- | --- |
| `web` | `infra/docker/web.Dockerfile` (Caddy 2) | The only published ports. Serves the app, proxies `/api` and `/ws` |
| `api` | `infra/docker/api.Dockerfile` (Node 24) | Also contains the migrations and the seed command |
| `worker` | `infra/docker/worker.Dockerfile` (Node 24) | Background jobs |
| `migrate` | the `api` image | Applies pending migrations as the database owner, sets the application role's password, then exits; `api` and `worker` wait for it |
| `postgres` | `infra/docker/postgres.Dockerfile` (`postgis/postgis:18-3.7`) | Data in the `pgdata` volume |
| `valkey` | `valkey/valkey:9.2-alpine` | Rate-limit counters, pub/sub and job queues; password required; data in `valkey-data` |

Networks and credentials:

- Three Docker networks. `edge` joins Caddy and the API. `data` joins
  PostgreSQL and Valkey with the API, the worker and the migrate/seed jobs; it
  is an internal network (no route in or out, no published ports) and Caddy is
  not on it. `egress` gives the worker a way out to providers.
- Two database roles. The owner (`POSTGRES_USER`, a superuser created by the
  image) owns the schema and is used only by the `migrate` job. The API, the
  worker and the seed connect as `pk3d_app`, which is not a superuser, owns
  nothing and may only INSERT into and SELECT from `audit_log`. The API refuses
  to start in production if its role is a superuser or could rewrite the audit
  log.
- Valkey requires `VALKEY_PASSWORD` from every client.

App containers run as unprivileged users with a read-only filesystem and no
Linux capabilities.

## 2. Server

- A 64-bit Linux server with a public IPv4 address. For Phase 0, 2 vCPU, 4 GB
  RAM and 20 GB of disk are ample (the idle stack uses well under 1 GB). This
  will rise sharply when map data arrives; do not size a long-term server from
  this figure.
- Docker Engine with the Compose plugin, recent enough to support `include`
  in Compose files (developed and tested with Compose v5.7).
- Firewall: allow inbound TCP 80 and 443 and UDP 443 (HTTP/3), plus SSH from
  your own addresses. Nothing else needs to be open.
- Keep the server's clock synchronised (sessions and certificates depend on it).

## 3. DNS and TLS

1. Create an `A` record (and `AAAA` if the server has IPv6) for your host name,
   for example `map.example.org`, pointing at the server.
2. Set `SITE_ADDRESS=map.example.org` and `PUBLIC_URL=https://map.example.org`
   in `.env` (next section).

That is all. On first start Caddy obtains a certificate from Let's Encrypt for
that name, renews it automatically, and redirects HTTP to HTTPS. For this to
work, ports 80 and 443 must be reachable from the internet and the DNS record
must already resolve to the server. Certificates and the ACME account are kept
in the `caddy-data` volume; keep that volume across upgrades, because Let's
Encrypt limits how often a new certificate may be requested.

If a load balancer or CDN sits in front of the server, add its address ranges
as trusted proxies in `infra/caddy/Caddyfile` (the comment at the top says
where); otherwise every visitor appears to come from the balancer, which
breaks rate limiting and the audit log's IP column.

## 4. Configuration

```sh
git clone <this repository> pakistan-3d-map && cd pakistan-3d-map
cp .env.example .env
chmod 600 .env
```

Set these in `.env`:

| Variable | Value |
| --- | --- |
| `PUBLIC_URL` | `https://map.example.org` (must be exactly what users type; no path) |
| `SITE_ADDRESS` | `map.example.org` |
| `POSTGRES_USER`, `POSTGRES_DB` | keep `pk3d` or choose your own |
| `POSTGRES_PASSWORD` | password of the database owner. A long random value using only letters, digits and `-_.~` (it is placed inside a connection URL): `openssl rand -hex 24` |
| `APP_DATABASE_PASSWORD` | password of the application role `pk3d_app`. Same rules, a different value |
| `VALKEY_PASSWORD` | password of Valkey. Same rules, a different value |
| `BETTER_AUTH_SECRET` | `openssl rand -base64 32`. Changing it later signs everyone out |
| `ADMIN_EMAIL`, `ADMIN_PASSWORD`, `ADMIN_NAME` | the first administrator (password: 12 characters or more). Used only by the seed command |
| Provider keys | optional; see the keys table in the README |
| `SENTRY_DSN`, `VITE_SENTRY_DSN` | optional error reporting. If `VITE_SENTRY_DSN` is set, also put its origin in `CSP_CONNECT_SRC` and rebuild the `web` image |

All three passwords are empty in `.env.example` and the stack does not start
until they are set. The value `change-me-local-only` that appears in the
development URLs of `.env.example` is refused: with it in a database URL the
`migrate` job fails and nothing else starts.

In the production stack `DATABASE_URL`, `DATABASE_MIGRATION_URL`, `VALKEY_URL`,
`VALKEY_QUEUE_URL`, `NODE_ENV`, `API_HOST`, `API_PORT` and `TRUST_PROXY_HOPS`
are set by the compose file; whatever `.env` says for them is ignored (queues,
counters and pub/sub all use the one bundled Valkey for now). Each container
receives only the variables it needs: the administrator's seed password, for
example, reaches the `seed` job only, and the owner's database password
reaches `postgres` and `migrate` only.

Changing passwords later:

- `APP_DATABASE_PASSWORD`: change it in `.env` and run `up -d`. The `migrate`
  job sets the new password on the role before the API and worker restart.
- `VALKEY_PASSWORD`: change it in `.env` and run `up -d`.
- `POSTGRES_PASSWORD` (the owner) is fixed when the `pgdata` volume is first
  created. Changing it in `.env` alone does not change it in the database: run
  `ALTER ROLE` first (`docker compose -f compose.prod.yaml exec postgres psql
  -U "$POSTGRES_USER" -d "$POSTGRES_DB"`), then update `.env`.

## 5. First start

```sh
docker compose -f compose.prod.yaml build
docker compose -f compose.prod.yaml up -d --wait
docker compose -f compose.prod.yaml run --rm seed
```

- `build` builds the four images from this checkout.
- `up -d --wait` starts everything in order and returns once every service is
  healthy. The `migrate` job runs first: it applies the migrations and gives
  the application role its password. If it fails, `api` and `worker` do not
  start and the command exits with an error.
- `run --rm seed` creates the administrator from `ADMIN_EMAIL` /
  `ADMIN_PASSWORD`. It is safe to run again: it never changes an existing
  account.

Check it:

```sh
docker compose -f compose.prod.yaml ps
curl https://map.example.org/api/health    # {"status":"ok",...}  the API process is up
curl https://map.example.org/api/ready     # {"status":"ready",...} database and Valkey answer
```

Then open the site and sign in. After the first sign-in you may remove
`ADMIN_PASSWORD` from `.env`.

Building behind a TLS-inspecting corporate proxy: see
`infra/compose/compose.build-ca.yaml`.

### Trying it locally without a domain

Leave `SITE_ADDRESS` at `http://`, set `PUBLIC_URL=http://localhost:8080` and
`HTTP_PORT=8080`, and run the same three commands. Browsers accept the secure
session cookie on `localhost`; on any other plain-HTTP host name sign-in will
not work, by design.

## 6. Day to day

```sh
docker compose -f compose.prod.yaml logs -f api worker   # follow logs (JSON lines)
docker compose -f compose.prod.yaml ps                    # state and health
docker compose -f compose.prod.yaml restart api           # after changing a key in .env use "up -d" instead
docker compose -f compose.prod.yaml up -d                 # apply .env changes (recreates what changed)
docker compose -f compose.prod.yaml down                  # stop; volumes (data) are kept
```

Container logs are capped at 5 files of 20 MB per service. Health checks:
`api` answers `/api/health`; `worker` is healthy while its heartbeat job keeps
completing; `web` has an internal probe; `postgres` and `valkey` use their own
tools.

## 7. Backups

What holds state, and what losing it costs:

| Volume | Contents | If lost |
| --- | --- | --- |
| `pk3d_pgdata` | Everything: accounts, sessions, the audit log | Unrecoverable without a backup |
| `pk3d_caddy-data` | TLS certificates, ACME account | Re-issued automatically (rate limits apply) |
| `pk3d_valkey-data` | Job schedules and cache | Rebuilt on start; in Phase 0 nothing of value |
| `.env` | Secrets and keys | Store a copy in a password manager, not next to the backups |

Back up the database with a logical dump (consistent, and restorable into a
newer PostgreSQL):

```sh
docker compose -f compose.prod.yaml exec -T postgres \
  sh -c 'pg_dump --format=custom --username "$POSTGRES_USER" "$POSTGRES_DB"' \
  > "pk3d-$(date -u +%Y%m%dT%H%M%SZ).dump"
```

Run it from cron at least daily, copy the file off the server, keep several
generations, and test a restore from time to time: a backup that has never
been restored is a hope, not a backup.

Restore into an empty database (a new server, or after `down --volumes`):

```sh
docker compose -f compose.prod.yaml up -d --wait postgres
docker compose -f compose.prod.yaml run --rm migrate
docker compose -f compose.prod.yaml exec -T postgres \
  sh -c 'pg_restore --clean --if-exists --no-owner --username "$POSTGRES_USER" --dbname "$POSTGRES_DB"' \
  < pk3d-20270101T000000Z.dump
docker compose -f compose.prod.yaml up -d --wait
```

The `migrate` step before the restore matters: it creates the application
role `pk3d_app`, which the dump's `GRANT` statements refer to (roles are not
part of a database dump). `pg_restore --clean` then replaces the empty tables
with the dumped ones.

The audit log is append-only for the application (no privilege) and by
database trigger for everyone else; `pg_restore` creates the triggers after
loading the data, so the restore is not blocked. Later phases add large, reproducible data (terrain,
tiles) that is rebuilt by the pipeline rather than backed up, and uploads in
object storage that do need backing up.

## 8. Upgrades

```sh
# 1. Back up the database (section 7).
git pull
docker compose -f compose.prod.yaml build
docker compose -f compose.prod.yaml up -d --wait
```

`up` runs the `migrate` job from the new `api` image before starting the new
`api` and `worker`, so the schema always matches the code. Migrations run in
one transaction: if one fails, the database is left as it was and the new
containers do not start. There is a short interruption while containers are
replaced; zero-downtime rollout is not part of Phase 0.

Rolling back: check out the previous version, build, and `up -d --wait`. This
works only if the newer version's migrations did not change the schema in a
way the older code cannot read; if they did, restore the backup taken in
step 1.

Set `PK3D_VERSION` in `.env` (for example to the git tag) to tag the images
you build, so an older set stays available on the server.

PostgreSQL major versions (18 to 19, later) are not upgraded by changing the
image tag: dump with the old version, start the new one on a fresh volume, and
restore. Minor image updates (`docker compose -f compose.prod.yaml build
--pull`) are safe.

## 9. Later phases

Not present yet, listed so nobody plans around a wrong picture:

- martin (vector tiles), photon (search), valhalla (routing), nodeodm
  (photogrammetry), the collaboration server and optional GlitchTip, each as a
  Compose service added in the phase that first needs it.
- Static volumes for terrain and 3D Tiles served by Caddy under `/terrain` and
  `/3dtiles`, and the pipeline that builds them.
- Object storage for uploads and captures.
- A separate Valkey instance for the job queues, once feed caching makes
  eviction desirable on the cache instance.
- Server sizing, monitoring and alerting guidance (Phase 9).
