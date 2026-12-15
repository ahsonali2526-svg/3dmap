# Pakistan 3D Map

A live, three-dimensional map of Pakistan that runs in the browser: terrain,
generated and captured 3D buildings, live feeds and analysis tools, in English
and Urdu. It is self-hosted with Docker Compose; the browser talks only to your
own server, and provider keys never leave it.

**Where it stands today: Phase 0, the foundation.** There is no map yet. What
exists is the platform the map will be built on: accounts and roles, the audit
log, the API and worker, the database, the deployment stack and the tests. The
home screen says so ("3D map arrives in Phase 1") rather than showing a
placeholder globe.

- Architecture and decisions: [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)
- Deploying to a server: [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md)
- Research behind the decisions: [docs/research/](docs/research/)
- Data and asset licences: [SOURCES.md](SOURCES.md)

## Status

Only phases whose content is fixed in `docs/ARCHITECTURE.md` are listed. "Not
started" means no code for it exists in this repository.

| Phase               | What it delivers                                                                                                                                                                                                                                                         | Status                                                                          |
| ------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------- |
| 0. Foundation       | Monorepo, Docker Compose (dev and production), PostgreSQL 18 + PostGIS 3.7, Valkey, Fastify API, BullMQ worker, sign-in with admin / editor / viewer roles, audit log, provider-key status page, English and Urdu (right-to-left) shell, PWA shell, CI, end-to-end tests | **Done**                                                                        |
| 1. Map              | CesiumJS viewer behind the `MapEngine` boundary, terrain, basemap imagery, shareable view state                                                                                                                                                                          | Not started                                                                     |
| 3. Generated cities | Overture building footprints with heights, roofs, 3D Tiles, time slider; Google Photorealistic 3D tested behind a key                                                                                                                                                    | Not started                                                                     |
| 4. Live feeds       | Feed pollers in the worker, history tables, WebSocket fan-out, traffic                                                                                                                                                                                                   | Not started (the worker to browser channel exists and carries a heartbeat only) |
| 7. Collaboration    | Shared editing through a Hocuspocus server                                                                                                                                                                                                                               | Not started                                                                     |
| 9. Hosting          | Server sizing and production hardening                                                                                                                                                                                                                                   | Not started                                                                     |
| Other phases        | Search, routing, photogrammetry capture, landmarks, the map assistant, exports                                                                                                                                                                                           | Not started                                                                     |

Known limits of Phase 0, stated plainly:

- Accounts are created by an administrator with a password; there is no
  invite-by-email or password-reset email.
- `/settings/keys` shows which provider keys are present. No provider is called
  yet, so a key is not validated until the feature that uses it exists.
- The production Content-Security-Policy already allows what CesiumJS is
  documented to need (blob workers, WebAssembly), but no viewer has run under
  it yet.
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
docker compose up -d --wait      # PostgreSQL + PostGIS and Valkey, on localhost
pnpm db:migrate                  # create the schema and the app's database role
pnpm db:seed                     # create the first administrator
pnpm dev                         # web :5173, api :3000, worker
```

Open http://localhost:5173 and sign in with `ADMIN_EMAIL` / `ADMIN_PASSWORD`.

The apps run on your machine with hot reload; Compose only provides the
database and Valkey (`infra/compose/compose.yaml`). Stop them with
`docker compose down`; add `--volumes` to also delete their data.

To run the whole thing as it runs in production (built images behind Caddy),
see [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md).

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
| `pnpm e2e`                                        | Playwright end-to-end tests against a running stack ([e2e/README.md](e2e/README.md))                                                                                                                      |
| `pnpm --filter @pk3d/e2e stack:up` / `stack:down` | Start / delete the throwaway production stack the end-to-end tests use                                                                                                                                    |

## Layout

```
apps/web        React app (shell today; the Cesium viewer from Phase 1)
apps/api        Fastify: REST, WebSocket, auth, provider proxies
apps/worker     BullMQ worker
packages/shared roles and permission table, API contract, env schemas
packages/db     Drizzle schema, SQL migrations, seed
packages/config shared TypeScript presets
infra/docker    Dockerfiles: api (also migrate/seed), worker, web (Caddy), postgres
infra/caddy     Caddyfile: TLS, static app, reverse proxy, security headers
infra/compose   compose.yaml (dev services), compose.prod.yaml (production)
e2e             Playwright tests
docs            architecture, deployment, research
```

## Keys

Every key is optional. Without a key the feature is switched off: the API
answers `503 {"code":"feature_disabled"}`, the interface shows "Add a key to
enable", and nothing is simulated in its place. Keys are set in `.env` on the
server and are never sent to the browser.

Costs are the figures in `docs/ARCHITECTURE.md` section 8 as researched on
2026-12-15. Those marked unconfirmed could not be read on the provider's own
page; check each provider's current pricing before depending on it.

| Variable                                          | Enables                                                                                                       | Free allowance                 | Paid                                            |
| ------------------------------------------------- | ------------------------------------------------------------------------------------------------------------- | ------------------------------ | ----------------------------------------------- |
| `GOOGLE_MAPS_API_KEY`                             | Google Photorealistic 3D Tiles (expected to cover no Pakistani city; to be tested in Phase 3)                 | 1,000 root requests/month      | $6 per 1,000                                    |
| `GOOGLE_MAPS_API_KEY`                             | Google 2D tiles: satellite and the traffic overlay                                                            | 100,000 tiles/month            | $0.60 per 1,000                                 |
| `SATELLITE_PROVIDER=esri` + `SATELLITE_API_KEY`   | Esri World Imagery basemap                                                                                    | 2M tiles/month                 | $0.15 per 1,000                                 |
| `SATELLITE_PROVIDER=mapbox` + `SATELLITE_API_KEY` | Mapbox Satellite basemap                                                                                      | 750K tiles/month (unconfirmed) | $0.25 per 1,000                                 |
| `SATELLITE_PROVIDER=google`                       | Google satellite basemap (uses `GOOGLE_MAPS_API_KEY`)                                                         | as Google 2D tiles             | as Google 2D tiles                              |
| `TOMTOM_API_KEY`                                  | TomTom traffic flow and incidents (Pakistan appears to be absent from TomTom's traffic coverage; unconfirmed) | 50,000 tiles/day (unconfirmed) | about $0.08 per 1,000 tiles (unconfirmed)       |
| `MAPILLARY_ACCESS_TOKEN`                          | Street-level photos                                                                                           | free                           | -                                               |
| `ANTHROPIC_API_KEY`                               | Map assistant (Claude Haiku 5.5)                                                                              | none                           | about $1 to $2.40 per 1,000 requests (estimate) |
| `CESIUM_ION_TOKEN`                                | Cesium ion hosted assets. Not used: terrain and tiles are self-hosted                                         | -                              | -                                               |
| `SENTRY_DSN`                                      | Server error reports to Sentry or a self-hosted GlitchTip                                                     | depends on the service         | depends on the service                          |

Not a key, but a cost to know about: weather data from Open-Meteo is free for
non-commercial use only; commercial use needs their paid plan (about $29/month
for 1M calls, unconfirmed) or their self-hosted server. Hosting cost is sized
in Phase 9.

## Roadmap for the stack

These services are part of the architecture and are added to Compose in the
phase that first uses them. None is present or referenced today:

| Service             | Purpose                                            |
| ------------------- | -------------------------------------------------- |
| martin              | Vector tiles (MVT, PMTiles) under `/tiles`         |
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

Fonts are bundled under the SIL Open Font License; see [SOURCES.md](SOURCES.md),
which the data pipeline will extend as real data sources are added.
