# Pakistan 3D Map

A live, three-dimensional map of Pakistan that runs in the browser: terrain,
generated and captured 3D buildings, live feeds and analysis tools, in English
and Urdu. It is self-hosted with Docker Compose; the browser talks only to your
own server, and provider keys never leave it.

**Where it stands today: Phase 1, the map core.** A 3D globe with real terrain
(Copernicus GLO-30, about 30 m, for Pakistan and its surroundings), four
basemaps (Terrain, Streets and Dark are self-hosted from open data; Satellite
needs a provider key), rotate / tilt / zoom from the whole globe to street
level, terrain exaggeration, scale bar, compass, coordinates and elevation, and
links that reopen the same view. Under it: accounts and roles, the audit log,
the API and worker, the database, the deployment stack and the tests. There are
no data layers, search, 3D buildings or live feeds yet.

- Architecture and decisions: [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)
- Deploying to a server: [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md)
- Research behind the decisions: [docs/research/](docs/research/)
- Data and asset licences: [SOURCES.md](SOURCES.md)

## Status

Only phases whose content is fixed in `docs/ARCHITECTURE.md` are listed. "Not
started" means no code for it exists in this repository.

| Phase               | What it delivers                                                                                                                                                                                                                                                                                 | Status                                                                          |
| ------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------- |
| 0. Foundation       | Monorepo, Docker Compose (dev and production), PostgreSQL 18 + PostGIS 3.7, Valkey, Fastify API, BullMQ worker, sign-in with admin / editor / viewer roles, audit log, provider-key status page, English and Urdu (right-to-left) shell, PWA shell, CI, end-to-end tests                         | **Done**                                                                        |
| 1. Map core         | CesiumJS globe behind the `MapEngine` boundary; self-hosted terrain (quantized-mesh to level 13) and relief, Streets and Dark basemaps; Satellite through a key-holding proxy; controls, readouts, shareable links; `GET /api/map/config`; map data served by Caddy; end-to-end tests of the map | **Done**, with the limits listed below                                          |
| 3. Generated cities | Overture building footprints with heights, roofs, 3D Tiles, time slider; Google Photorealistic 3D tested behind a key                                                                                                                                                                            | Not started                                                                     |
| 4. Live feeds       | Feed pollers in the worker, history tables, WebSocket fan-out, traffic                                                                                                                                                                                                                           | Not started (the worker to browser channel exists and carries a heartbeat only) |
| 7. Collaboration    | Shared editing through a Hocuspocus server                                                                                                                                                                                                                                                       | Not started                                                                     |
| 9. Hosting          | Server sizing and production hardening                                                                                                                                                                                                                                                           | Not started                                                                     |
| Other phases        | Search, routing, photogrammetry capture, landmarks, the map assistant, exports                                                                                                                                                                                                                   | Not started                                                                     |

Known limits, stated plainly:

- **Speed on real devices is unverified.** Every check so far ran in headless
  Chromium with software WebGL (4 to 10 frames a second). Whether the map is
  smooth on a laptop GPU and usable on a phone has to be tried on those devices.
- **Satellite has never been shown.** No provider key was available. The proxy
  is tested against a stand-in server only; the four providers' request shapes
  come from documentation research and none has been run against its live
  service (see the keys table).
- Detailed terrain covers 60-79 E, 23-39 N. The rest of the world is a
  provisional low-resolution backdrop. GLO-30 smooths summits (K2 reads about
  8,571 m, not 8,611 m).
- Streets and Dark have street detail inside 59.5-79.5 E, 22.5-38.5 N only.
  Boundaries are drawn as OpenStreetMap and Natural Earth map them (the Line of
  Control dashed) and have not been reviewed against the Survey of Pakistan's
  depiction.
- Place names on Streets and Dark are painted into the tiles and lie on the
  ground. Where the 3D engine draws near and far ground at different detail,
  names change size by a factor of two across a visible line (for example
  across the north of the first view of Pakistan on Streets), and on steep
  ground seen from an angle they are stretched. Names drawn as separate labels
  that face the viewer belong to Phase 2.
- The Terrain basemap has no names or borders. Its picture goes to zoom 12
  (about 33 m a pixel at this latitude, the resolution of the elevation data
  it is painted from), so from a few kilometres above the ground it is soft:
  there is no finer open elevation data to paint. The terrain mesh itself is
  about 30 m.
- Lighting is a fixed light from the north-west, not the sun. The relief
  basemap has hillshade painted in, so slopes are shaded twice on it.
- Accounts are created by an administrator with a password; there is no
  invite-by-email or password-reset email.
- `/settings/keys` shows which provider keys are present. A key is not
  validated until a request to the provider fails.
- The worker runs one job: a 15-second heartbeat that proves the
  worker → Valkey → API → WebSocket path.

## Quick start (development)

Needs: Node.js 22.22 or newer (24 LTS recommended), pnpm (the version in
`package.json` is selected automatically), Docker with Compose.

```sh
cp .env.example .env
# In .env set at least:
#   BETTER_AUTH_SECRET   (openssl rand -base64 32)
#   ADMIN_EMAIL, ADMIN_PASSWORD   (password: 12 characters or more)

pnpm install
docker compose up -d --wait      # PostgreSQL + PostGIS, Valkey and the map data servers, on localhost
pnpm db:migrate                  # create the schema and the app's database role
pnpm db:seed                     # create the first administrator
pnpm dev                         # web :5173, api :3000, worker
```

Open http://localhost:5173 and sign in with `ADMIN_EMAIL` / `ADMIN_PASSWORD`.

The apps run on your machine with hot reload; Compose provides what they need
(`infra/compose/compose.yaml`): the database, Valkey, the tile renderer with
its cache, and a small Caddy that serves `/terrain` and `/tiles` from `data/`
exactly as production does. Stop them with `docker compose down`; add
`--volumes` to also delete their data.

The globe appears as soon as you sign in. What it shows depends on what has
been built under `data/` (next section): with nothing built the stack still
starts, the globe is drawn smooth and without a picture, and the map says what
is "not built on this server yet" together with the command that builds it.

To run the whole thing as it runs in production (built images behind Caddy),
see [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md).

## Map data

The tiles are built from open data by two pipelines, into `data/` (git-ignored).
Both can be stopped and started again: finished work is not redone. Every
source, with its licence and attribution, is recorded in [SOURCES.md](SOURCES.md).

| What                                 | Command (from the repository root) | Output                                                                                                                              | Size                                                                                | Disk                                                                                                  |
| ------------------------------------ | ---------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------- |
| Terrain mesh and the Terrain basemap | `bash pipeline/terrain/run_all.sh` | `data/terrain/tiles/mesh` (quantized-mesh, levels 0-13, 721,578 tiles), `data/terrain/tiles/relief` (WebP, zoom 0-12, 75,925 tiles) | 8.4 GB + 589 MB served; 12 GB of source rasters and 0.8 GB of working files besides | 22 GB of disk in all while building (measured)                                                        |
| Streets and Dark                     | `bash pipeline/osm/build.sh`       | `data/tiles/pk-osm-world.pmtiles` (zoom 0-7), `pk-osm-detail.pmtiles` (zoom 8-14), fonts, sprites, manifest                         | 1.2 GB served; 3.4 GB of extracts and tools besides                                 | 4.6 GB of disk in all (measured); reads the 96 GB OSM planet file over the network without storing it |

Details, options and checks: [pipeline/terrain/README.md](pipeline/terrain/README.md),
[pipeline/osm/README.md](pipeline/osm/README.md).

How it reaches the browser:

| Path                                                     | Served by                                                                                                        | Caching                                                                                                  |
| -------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------- |
| `/terrain/v-<hash>/...`                                  | Caddy, files from `data/terrain/tiles/mesh` (stored gzip-compressed, sent as such)                               | one year, immutable; the hash changes when the tileset is rebuilt                                        |
| `/tiles/relief/v-<hash>/{z}/{x}/{y}.webp`                | Caddy, files from `data/terrain/tiles/relief`                                                                    | one year, immutable                                                                                      |
| `/tiles/basemap/{version}/{style}/{z}/{x}/{y}[@2x].webp` | tileserver-gl draws the tile from the vector tiles; nginx keeps it (up to `TILES_CACHE_MAX_SIZE`, default 20 GB) | 30 days, immutable; the version is the fingerprint of the styles and data, and no other version is drawn |
| `/api/imagery/satellite/{z}/{x}/{y}`                     | the API, from the provider chosen in `.env`, for signed-in users                                                 | private; never stored on the server                                                                      |
| `GET /api/map/config`                                    | the API: what is built and reachable right now (checked at most every 15 seconds)                                | not cached                                                                                               |

Terrain, relief, Streets and Dark tiles need **no sign-in**: they are derived
from open data, and public responses can be cached by browsers and a CDN. They
carry no CORS headers, so other websites cannot use this server as their tile
host for WebGL maps. Everything under `/api` (accounts, the audit log, the
satellite proxy and its key) requires a session.

Other locations: set `PK3D_DATA_DIR` (absolute path) for Compose and
`MAP_DATA_DIR` for the API under `pnpm dev`; see `.env.example`.

Map link format: `/#v=lon,lat,height[,heading,pitch,roll]&b=basemap&x=exaggeration&l=layer~opacity,...`
(see `apps/web/src/features/map/url-state.ts`). `?debug=1` or Shift+D shows render statistics.

`node apps/web/scripts/check-map.mjs --out data/_check/web` photographs a set
of views of the built app for a person to look at
(with `node apps/web/scripts/dev-map-server.mjs`, a stand-in that needs no database).

## Scripts

Run from the repository root.

| Command                                           | What it does                                                                                                                                                                                              |
| ------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `pnpm dev`                                        | Web, API and worker with hot reload                                                                                                                                                                       |
| `pnpm build`                                      | Production builds of the apps                                                                                                                                                                             |
| `pnpm lint`                                       | ESLint (type-aware, no warnings allowed) and Prettier check                                                                                                                                               |
| `pnpm lint:fix` / `pnpm format`                   | Fix what can be fixed automatically                                                                                                                                                                       |
| `pnpm typecheck`                                  | TypeScript, strict, every package                                                                                                                                                                         |
| `pnpm test`                                       | Unit and integration tests. The integration tests use a real PostgreSQL and Valkey: set `TEST_DATABASE_URL` / `TEST_VALKEY_URL` / `TEST_WORKER_VALKEY_URL`, or let them start throwaway Docker containers |
| `pnpm db:generate`                                | Write a SQL migration from schema changes                                                                                                                                                                 |
| `pnpm db:migrate`                                 | Apply pending migrations (as `DATABASE_MIGRATION_URL`) and set the password of the application role `pk3d_app` to the one in `DATABASE_URL`                                                               |
| `pnpm db:seed`                                    | Create the first administrator (idempotent)                                                                                                                                                               |
| `pnpm e2e`                                        | Playwright end-to-end tests against a running stack, including the map in a real browser ([e2e/README.md](e2e/README.md))                                                                                 |
| `pnpm --filter @pk3d/e2e stack:up` / `stack:down` | Start / delete the throwaway production stack the end-to-end tests use                                                                                                                                    |

## Layout

```
apps/web        React app: the Cesium map behind src/engine, panels, i18n, PWA
apps/api        Fastify: REST, WebSocket, auth, map config, satellite imagery proxy
apps/worker     BullMQ worker
packages/shared roles and permission table, API contracts, env schemas
packages/db     Drizzle schema, SQL migrations, seed
packages/config shared TypeScript presets
pipeline        repeatable data builds: terrain (mesh, relief), osm (vector tiles, fonts)
infra/docker    Dockerfiles: api (also migrate/seed), worker, web (Caddy), postgres
infra/caddy     Caddyfile (TLS, static app, reverse proxy, security headers), mapdata.caddy (/terrain, /tiles)
infra/tiles     tile renderer configuration and the Streets / Dark styles
infra/compose   compose.yaml (dev services), compose.prod.yaml (production), compose.tiles.yaml (renderer + cache)
e2e             Playwright tests, and the small map data fixture they use in CI
docs            architecture, deployment, research
data            built map data (git-ignored)
```

## Keys

Every key is optional. Without a key the feature is switched off: the API
answers `503 {"code":"feature_disabled"}`, the interface shows "Add a key to
enable", and nothing is simulated in its place. Keys are set in `.env` on the
server and are never sent to the browser.

Costs are the figures in `docs/ARCHITECTURE.md` section 8 as researched on
2026-12-15. Those marked unconfirmed could not be read on the provider's own
page; check each provider's current pricing before depending on it.

| Variable                                   | Enables                                                                                                       | Free allowance                 | Paid                                            |
| ------------------------------------------ | ------------------------------------------------------------------------------------------------------------- | ------------------------------ | ----------------------------------------------- |
| `GOOGLE_MAPS_API_KEY`                      | Google Photorealistic 3D Tiles (expected to cover no Pakistani city; to be tested in Phase 3)                 | 1,000 root requests/month      | $6 per 1,000                                    |
| `SATELLITE_PROVIDER` + `SATELLITE_API_KEY` | The Satellite basemap (one provider at a time; table below)                                                   | per provider                   | per provider                                    |
| `TOMTOM_API_KEY`                           | TomTom traffic flow and incidents (Pakistan appears to be absent from TomTom's traffic coverage; unconfirmed) | 50,000 tiles/day (unconfirmed) | about $0.08 per 1,000 tiles (unconfirmed)       |
| `MAPILLARY_ACCESS_TOKEN`                   | Street-level photos                                                                                           | free                           | -                                               |
| `ANTHROPIC_API_KEY`                        | Map assistant (Claude Haiku 5.5)                                                                              | none                           | about $1 to $2.40 per 1,000 requests (estimate) |
| `CESIUM_ION_TOKEN`                         | Cesium ion hosted assets. Not used: terrain and tiles are self-hosted                                         | -                              | -                                               |
| `SENTRY_DSN`                               | Server error reports to Sentry or a self-hosted GlitchTip                                                     | depends on the service         | depends on the service                          |

### Satellite imagery

Satellite is the one basemap that is not self-hosted: no open imagery is both
recent and detailed enough. The API fetches each tile from the chosen provider
with the server's key and streams it to the signed-in user
(`GET /api/imagery/satellite/{z}/{x}/{y}`); without a key it answers
`503 {"code":"feature_disabled","reason":"missing_key"}` and the basemap shows
"Add a key to enable". For every provider: tiles are **never stored on the
server** (no disk or Valkey cache), responses are marked `private` so no shared
cache keeps them, each user is limited to `IMAGERY_RATE_LIMIT_PER_MINUTE` tiles
(default 1,200), a provider request is abandoned after 10 seconds, and
redirects are not followed.

Spending is capped on the server, in tiles: per user per day, all users per
day, and all users per month (UTC), counted in Valkey. Beyond a limit the
proxy answers `429` with the reason until the period is over; the other
basemaps are not affected. Unless set (`IMAGERY_TILES_PER_MONTH`,
`IMAGERY_TILES_PER_DAY`, `IMAGERY_TILES_PER_USER_PER_DAY` in `.env`) the
limits are derived from the provider's free allowance in the table below:
month = 90 % of it, day = month / 15, one user = day / 4 (Esri: 1,800,000 /
120,000 / 30,000). `0` fetches nothing (a kill switch). The counters are shown
on `/settings/keys`. The free allowances are the researched figures, some
unconfirmed: check them against your own plan.

`google` and `mapbox` stay **off even with a key**
(`reason: "terms_not_met"`, shown on `/settings/keys` with the explanation),
because this build is known not to meet their terms (see the State column).
`SATELLITE_ALLOW_UNVERIFIED=true` switches them on; set it only after settling
the terms with the provider yourself.

Running cost: a 3D view loads a few hundred imagery tiles, and every tile is
billed. The "5 M tiles/month" column is the list price for five million tiles
in one month, worked out in `docs/research/06`; your traffic decides the real
figure, so watch the provider's usage page after enabling one.

| `SATELLITE_PROVIDER` | Service                                                                                           | Free per month                                  | Then                                          | 5 M tiles/month | Browser may keep a tile                      | State                                                                                                                                                                                                                                                                                                           |
| -------------------- | ------------------------------------------------------------------------------------------------- | ----------------------------------------------- | --------------------------------------------- | --------------- | -------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `esri`               | Esri World Imagery (ArcGIS Location Platform basemap tiles)                                       | 2,000,000 tiles                                 | $0.15 per 1,000                               | about $450      | as long as Esri's header says, at most 1 day | Implemented; tested against a stand-in only. The authenticated host name is unverified                                                                                                                                                                                                                          |
| `mapbox`             | Mapbox Satellite (Raster Tiles API)                                                               | 750,000 tiles (unconfirmed)                     | $0.25 per 1,000, less at volume               | about $910      | as Mapbox's header says, at most 12 hours    | Implemented; tested against a stand-in only. An older Mapbox licence text forbids redistributing tiles "by proxying": **confirm the current terms with Mapbox before enabling**                                                                                                                                 |
| `maptiler`           | MapTiler Satellite                                                                                | about 100,000 requests, non-commercial use only | paid plans from about $25/month (unconfirmed) | not established | as MapTiler's header says, at most 1 day     | Implemented; tested against a stand-in only                                                                                                                                                                                                                                                                     |
| `google`             | Google Map Tiles API, 2D satellite (uses `GOOGLE_MAPS_API_KEY` unless `SATELLITE_API_KEY` is set) | 100,000 tiles                                   | $0.60 per 1,000, less at volume               | about $2,940    | exactly what Google's header says            | Request path implemented (session tokens, renewed automatically); tested against a stand-in only. **Not ready for production:** Google requires its logo and per-view data credits, which are not implemented (only "Imagery © Google" is shown), and its default quota may be 15,000 tiles a day (unconfirmed) |

None of the providers' terms on proxying and caching could be read during
research (their sites were not reachable), which is why the proxy stores
nothing and passes the provider's own cache lifetime to the browser, capped.
Read the terms of the provider you choose before going live.

Not a key, but a cost to know about: weather data from Open-Meteo is free for
non-commercial use only; commercial use needs their paid plan (about $29/month
for 1M calls, unconfirmed) or their self-hosted server. Hosting cost is sized
in Phase 9.

## Roadmap for the stack

These services are part of the architecture and are added to Compose in the
phase that first uses them. None is present or referenced today. (Vector tiles
for data layers, Phase 2, may add martin; the basemaps are drawn by
tileserver-gl, which is in the stack now.)

| Service             | Purpose                                            |
| ------------------- | -------------------------------------------------- |
| photon              | Place search                                       |
| valhalla            | Routing                                            |
| nodeodm             | Photogrammetry for captured sites, on demand       |
| collab (Hocuspocus) | Shared editing under `/collab`                     |
| glitchtip           | Self-hosted error tracking (alternative to Sentry) |
| object storage      | Uploads and captures                               |

Also planned: a PostgreSQL image with SFCGAL 2.3 or newer if the stock image
proves insufficient for roof generation (see the note in
`infra/docker/postgres.Dockerfile`).

## Licence and attribution

Map data and fonts come from open sources, each with its own licence and
required credit; [SOURCES.md](SOURCES.md) lists them (it is extended by the
pipelines as sources are added). The credits of whatever is on screen are shown
on the map itself. The OpenStreetMap vector tiles are a
Derivative Database made available under the ODbL 1.0, with
`pipeline/osm` as the published method; the picture tiles drawn from them for
the Streets and Dark basemaps are a Produced Work that carries the credit (see
SOURCES.md). The OpenStreetMap and OpenMapTiles credits on the map are links
to their licence pages. Fonts are bundled under the SIL Open Font License; the 3D
engine (CesiumJS, Apache 2.0) ships with its licence file at
`/cesiumStatic/LICENSE.md`.
