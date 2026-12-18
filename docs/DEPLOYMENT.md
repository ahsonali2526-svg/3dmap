# Deployment

How to run Pakistan 3D Map on one cloud server with Docker Compose.

**Scope: Phase 1.** This covers the stack that exists today: Caddy (TLS, the
web app, the map data, reverse proxy), the API, the worker, PostgreSQL +
PostGIS, Valkey, and the tile renderer with its cache. It grows with later
phases (search, routing, object storage, 3D Tiles volumes); final server
sizing is settled in Phase 9. Sections that will change are marked "later
phases".

## 1. What runs

```
internet ─► web (Caddy :80/:443) ─► api ─► postgres
             │  │                  worker ─┘└► valkey
             │  └─ /terrain, /tiles/relief: files from the map data directory
             └──► tiles (nginx cache) ─► tiles-render (tileserver-gl)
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
| `tiles-render` | `maptiler/tileserver-gl` 5.7.0 (pinned by digest) | Draws Streets and Dark raster tiles from the vector tiles in the map data directory. Waits, healthy, when they are not built; restarts itself when the styles or the data change; answers only for the fingerprint of the files it has loaded |
| `tiles` | `nginx` 1.30 (pinned by digest) | Keeps every drawn tile in the `tiles-cache` volume and limits request rates per client; the only thing Caddy and the API ask for basemap tiles. Runs as the unprivileged `nginx` user (101), read-only, without capabilities |
| `tiles-cache-owner` | the `nginx` image | One-shot: gives the `tiles-cache` volume to user 101 (`chown`, the only capability it has), then exits; `tiles` waits for it |

Networks and credentials:

- Four Docker networks. `tiles` joins Caddy and the API with the tile cache
  and renderer; it is internal (no route out: the renderer needs no network).
  `edge` joins Caddy and the API. `data` joins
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

- A 64-bit Linux server with a public IPv4 address. Disk is what the map
  needs most; see "Map data" below for measured figures (about 10 GB of tiles
  to serve, 20 GB more for the tile cache at its default limit, and the images).
  CPU and memory: the stack was developed and tested on 4 vCPU and 15 GB RAM,
  where the renderer draws an uncached tile in about 50 ms (median; 0.5 s at
  the 95th percentile) and serves a cached one in about 1 ms. No load test has
  been run, so treat 4 vCPU / 8 GB as a starting point, not a measured
  capacity; server sizing is settled in Phase 9.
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
| Provider keys | optional; see the keys table in the README. `SATELLITE_PROVIDER` + `SATELLITE_API_KEY` switch the Satellite basemap on (billed per tile) |
| `PK3D_DATA_DIR` | optional; absolute path of the map data directory (section 6). Default: `data/` in the checkout |
| `TILES_CACHE_MAX_SIZE` | optional; disk for drawn basemap tiles, default `20g` |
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

- `build` builds the four images from this checkout (the tile renderer and its
  cache are published images, pulled on first start).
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

## 6. Map data

The map's tiles are not in the images and not in the database: they are files
in one directory on the server, the **map data directory**, which the stack
mounts read-only. By default it is `data/` in the checkout; set `PK3D_DATA_DIR`
in `.env` to an absolute path to keep it elsewhere (a separate disk, say).

The stack starts without it. Until the data is built the globe is drawn smooth
and without a picture, and the map tells the signed-in user what is "not built
on this server yet" with the command to run. Nothing is substituted.

### Building

On the server (or on another machine, then copy the directory), from the
repository root:

```sh
bash pipeline/terrain/run_all.sh    # terrain mesh + the Terrain basemap
bash pipeline/osm/build.sh          # Streets and Dark
bash pipeline/places/build.sh       # search and place names (needs the OSM build)
bash pipeline/boundaries/build.sh   # administrative boundaries (provisional)
```

Both can be interrupted and run again; finished steps are skipped. Each writes
its sources to `SOURCES.md`. See `pipeline/terrain/README.md` and
`pipeline/osm/README.md` for requirements and options. If `PK3D_DATA_DIR` is
not `data/`, build there or move the result: the stack expects
`<dir>/terrain/tiles/mesh`, `<dir>/terrain/tiles/relief` and `<dir>/tiles`.

No restart is needed afterwards, neither after a first build nor after a
rebuild or a style edit. The API looks again every 15 seconds, the renderer
starts by itself when its files appear, and Caddy reads the files on each
request.

**Basemap version.** Every Streets and Dark tile address carries a version:
the fingerprint (12 hex digits, `infra/tiles/fingerprint.mjs`) of the styles,
`infra/tiles/config.json`, sprites, fonts and vector tiles. Three parties
compute it with the same function and must agree:

- the renderer serves a style only under the fingerprint of the files it has
  loaded, checks every `TILES_WATCH_SECONDS` (default 5) whether they changed,
  and restarts itself when they did;
- `pipeline/osm/06-manifest.sh` writes it into `tiles/basemap-manifest.json`
  (`build.sh` runs it as its last step);
- the API hands the app addresses with the manifest's version.

So a picture drawn from old styles or data can never be stored or served
under a new address, whatever is restarted or not, and any other version in an
address is `404`, not drawn and not stored. The other side of it: **after
editing anything in `infra/tiles/styles` or `infra/tiles/config.json`, run
`bash pipeline/osm/06-manifest.sh`** (a data rebuild does it by itself). Until
the manifest names the fingerprint the renderer holds, `GET /api/map/config`
reports Streets and Dark as not available, with the reason in the API log,
rather than show tiles of unknown age. Tiles of earlier versions stay in the
cache volume until they are evicted (least recently used first, or unused for
180 days); they cannot be reached.
If the map data directory itself is deleted and re-created, restart `web`,
`api`, `tiles` and `tiles-render`: a bind mount follows the directory it was
given, not the path.

**Search, place names and boundaries** are different: they live in the
database. The `migrate` job (run by every `up`) looks in `<dir>/places` and
`<dir>/boundaries`, checks each file against the sha256 in its manifest, and
loads a dataset only when its files changed; a file that fails the check, or
a record that fails validation, is refused and the old data stays. So after
building them, run `docker compose -f compose.prod.yaml up -d` (or
`run --rm migrate`). Until they are loaded, search says it has no data and the
layers panel shows the command to build them. The boundary build checks its
downloads against pinned checksums; where this server cannot reach GitHub's
file storage, put the four files in `<dir>/boundaries/src/` by hand
(`pipeline/boundaries/README.md`).

### Disk (measured on the build of 2026-12-15)

| Path under the map data directory | Contents | Size | Needed to serve? |
| --- | --- | --- | --- |
| `terrain/tiles/mesh` | Terrain, quantized-mesh, levels 0-13, 721,578 files | 8.4 GB | yes |
| `terrain/tiles/relief` | Terrain basemap, WebP, zoom 0-12, 75,925 files | 589 MB | yes |
| `tiles` | OSM vector tiles (1.17 GB), fonts (13 MB), sprites, manifest | 1.2 GB | yes |
| `terrain/src` | Downloaded source rasters (291 GLO-30 tiles and others) | 12 GB | no; keep it to rebuild without downloading again |
| `terrain/work`, `terrain/.venv` | Intermediate files, Python environment | 1.2 GB | no |
| `osm` | Regional OSM extract, tools | 3.4 GB | no |
| `places` | Gazetteer, 173,742 places (build of 2026-12-18) | 4.3 MB | only until loaded into the database |

So: **about 10.2 GB to serve**, 26.8 GB with everything kept. Add:

- the `tiles-cache` volume: drawn Streets and Dark tiles, up to
  `TILES_CACHE_MAX_SIZE` (default `20g`; least recently used tiles are dropped
  beyond that, and anything unused for 180 days). It only fills as people look
  at places. It can be deleted at any time; tiles are drawn again on demand;
- the Docker images: about 4.5 GB in all (the renderer image alone is 1.3 GB);
- the database, which is small in this phase.

A 60 GB disk holds a serving copy with the default cache limit and room for
the build's working files; 40 GB is enough if the data is built elsewhere and
only the three serving directories are copied over. The mesh is 720,000 small
files: copy it with `rsync -a` or as a tar stream, not file by file over SFTP,
and expect it to use many inodes.

### How it is served

| Path | From | Cache-Control |
| --- | --- | --- |
| `/terrain/v-<hash>/...` | Caddy, `terrain/tiles/mesh`. Tiles are stored gzip-compressed and sent with `Content-Encoding: gzip`, `Content-Type: application/vnd.quantized-mesh` | `public, max-age=31536000, immutable` |
| `/tiles/relief/v-<hash>/...` | Caddy, `terrain/tiles/relief` | same |
| `/terrain/...`, `/tiles/relief/...` without a version | the same files | `public, max-age=300` |
| `/tiles/basemap/{version}/{style}/{z}/{x}/{y}[@2x].webp` | `tiles` (cache) in front of `tiles-render` | `public, max-age=2592000, immutable` |

The API puts the version (a hash of the tileset's description file) into the
addresses it gives the app, so a rebuilt tileset is fetched afresh while
unchanged tiles stay cached for a year. A tile that does not exist is a plain
`404`; the app only asks for tiles the tileset says it has.

These paths need no sign-in and send no CORS headers: the tiles are derived
from open data and may be cached by browsers and by a CDN in front of the
server, but cannot be drawn into another site's WebGL map. `/api` stays
private. If the deployment must not be visible at all without an account, put
it behind a VPN or an authenticating proxy; a cookie check on tile requests is
deliberately not built in.

Basemap tiles are the one public path that costs CPU (a tile not yet in the
cache is drawn, about 50 ms). Two things bound that
(`infra/tiles/nginx.conf.template`; `bash infra/tiles/test.sh` proves both):

- only the current version exists (see "Basemap version" above): a made-up
  version is `404` with `Cache-Control: no-store`, is not drawn and is not
  stored, so the cache cannot be filled with junk;
- rate limits per client address, answered with `429` and `Retry-After: 1`:

| Variable | Default | Meaning |
| --- | --- | --- |
| `TILES_RATE_PER_SECOND`, `TILES_BURST` | 300, 1500 | every basemap tile request |
| `TILES_MISS_RATE_PER_SECOND`, `TILES_MISS_BURST`, `TILES_MISS_BURST_AT_ONCE` | 40, 600, 300 | tiles that have to be drawn: bursts up to 600, the first 300 at once and the rest paced at the rate |

The defaults let one browser open a tilted city view on an empty cache (about
300 tiles) without a refusal. The client address is the one Caddy saw; if a
CDN or load balancer is in front of Caddy, configure Caddy's `trusted_proxies`
as described at the end of section 3, or every visitor shares one limit.
Many people behind one address (an office) share one limit too: raise the
values if they are refused. Terrain and relief tiles are static files and are
not rate-limited.

Satellite imagery is different: it is not on disk at all. See "Satellite
imagery" in the README for providers, cost and caching.

## 7. Day to day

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
tools; `tiles` answers a probe; `tiles-render` is healthy when it draws, and
also while it waits for map data that has not been built (the API, not the
health check, reports whether Streets and Dark can be shown).

## 8. Backups

What holds state, and what losing it costs:

| Volume | Contents | If lost |
| --- | --- | --- |
| `pk3d_pgdata` | Everything: accounts, sessions, the audit log | Unrecoverable without a backup |
| `pk3d_caddy-data` | TLS certificates, ACME account | Re-issued automatically (rate limits apply) |
| `pk3d_valkey-data` | Job schedules and cache | Rebuilt on start; nothing of value yet |
| `pk3d_tiles-cache` | Drawn Streets and Dark tiles | Drawn again on demand; no backup needed |
| the map data directory | Terrain, relief and OSM tiles | Rebuilt by the pipelines, which read about 108 GB over the network (the 96 GB OSM planet file and 12 GB of elevation rasters); keep a copy of the three serving directories if a rebuild would hurt |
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
loading the data, so the restore is not blocked. Later phases add uploads in
object storage, which will need backing up.

## 9. Upgrades

```sh
# 1. Back up the database (section 8).
git pull
docker compose -f compose.prod.yaml build
docker compose -f compose.prod.yaml up -d --wait
```

`up` runs the `migrate` job from the new `api` image before starting the new
`api` and `worker`, so the schema always matches the code. Migrations run in
one transaction: if one fails, the database is left as it was and the new
containers do not start. There is a short interruption while containers are
replaced; zero-downtime rollout is not built yet.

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

## 10. Later phases

Not present yet, listed so nobody plans around a wrong picture:

- photon (search), valhalla (routing), nodeodm (photogrammetry), the
  collaboration server and optional GlitchTip, each as a Compose service added
  in the phase that first needs it; possibly martin for data-layer vector tiles.
- A static volume for 3D Tiles served by Caddy under `/3dtiles`, and the
  pipeline that builds it.
- Object storage for uploads and captures.
- A separate Valkey instance for the job queues, once feed caching makes
  eviction desirable on the cache instance.
- Server sizing, monitoring and alerting guidance (Phase 9).
