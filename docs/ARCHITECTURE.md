# Architecture: Live 3D Map of Pakistan

Status: living document. Written before Phase 0 from the docs research in
`docs/research/` (2026-12-15). Every version, price and licence statement here
traces to one of those files; items marked **unconfirmed** could only be checked
through search extracts, not a direct read of the vendor page.

## 1. System overview

```
 Browser (PWA)                               Server (Docker Compose)
┌──────────────────────────────┐          ┌───────────────────────────────────────────┐
│ React 19 + TS + Vite 8       │  HTTPS   │ caddy (TLS, static web, reverse proxy)    │
│ Zustand (view/layer state)   │◄────────►│   ├─ /api, /ws  → api  (Fastify 5)        │
│ TanStack Query (server data) │   WSS    │   ├─ /tiles     → tiles (raster, cached)  │
│ Tailwind 4 + shadcn/Radix    │          │   ├─ /terrain, /3dtiles → static volumes  │
│ i18next (en, ur + RTL)       │          │   └─ /collab    → collab (Hocuspocus/Yjs) │
│ CesiumJS 1.148 engine        │          │ worker  (BullMQ: feeds, history, builds)  │
│  ├ terrain (quantized-mesh)  │          │ postgres 18 + PostGIS 3.7 (+SFCGAL)       │
│  ├ imagery (raster via API)  │          │ valkey 9 (cache, queue, pub/sub)          │
│  ├ 3D Tiles (generated,      │          │ search: PostGIS   valhalla (routing)      │
│  │  captured, landmarks)     │          │ nodeodm (photogrammetry, on demand)       │
│  └ primitives (columns,      │          │ object storage (uploads, captures)        │
│     heat map, paths, wind)   │          │ glitchtip or Sentry (errors)              │
└──────────────────────────────┘          └───────────────────────────────────────────┘
```

As built in Phase 1, `/tiles` is two things: `/tiles/relief` is static files
served by Caddy, and `/tiles/basemap` is tileserver-gl (MapLibre Native,
drawing raster tiles from PMTiles vector tiles) behind an nginx disk cache.
martin is not in the stack; it remains the candidate for data-layer vector
tiles in Phase 2. `/3dtiles` and `/collab` do not exist yet.

Rule: **the browser talks only to our origin.** Provider keys live in server
environment variables. Each provider has a server module that reports
`{enabled, reason}`; when a key is missing the API returns
`503 {code: "feature_disabled"}` and the UI shows "Add a key to enable".

## 2. Decisions that differ from the build prompt, and why

| Prompt said | Decision | Reason (research file) |
|---|---|---|
| NestJS or Fastify | **Fastify 5** | Smaller surface, first-class zod/OpenAPI, better-auth support is first-party; Nest 12's is community beta (04) |
| Redis | **Valkey 9** | Redis 8 is RSAL/SSPL/AGPL; Valkey is BSD and BullMQ documents it as compatible (04) |
| deck.gl or Cesium primitives | **Cesium primitives only** | deck.gl has no Cesium integration; two WebGL contexts cannot share depth (02) |
| Google Photorealistic 3D "where they cover Pakistan" | Wired behind a key, **expected to cover nothing in Pakistan** (unconfirmed until tested with a key in Phase 3) | Coverage list shows no Pakistani city; terms also forbid caching, offline use and measurement on the mesh (02, 03, 09) |
| Merge OSM + Google + Microsoft footprints ourselves | **Overture buildings** as the base (already that merge, de-duplicated), heights from Open Buildings 2.5D Temporal | Verified on Lahore/Karachi/Islamabad samples (03) |
| TomTom live traffic | Wired behind a key, but **Pakistan is absent from TomTom's traffic coverage table** (unconfirmed by direct read); history recording is against standard terms | Alternative to test in Phase 4: Google 2D traffic overlay tiles (05, 09) |
| Open-Meteo | Free API is **non-commercial**; production needs the paid plan or the self-hosted server | (05) |
| Reconstruction from street-level sequences | Not built unless Mapillary gives written permission | Terms bar derivative works (09) |
| Vector tiles in Cesium | Server-rasterised tiles as the baseline; Cesium's experimental `MVTDataProvider` behind a flag | (02) |
| martin serves `/tiles` | Basemaps are rasterised by **tileserver-gl 5.7** behind an nginx cache; martin is not deployed | Cesium draws raster imagery, so a renderer is needed, not a vector tile server. OpenMapTiles schema (CC-BY) for its low-zoom world data and `name:en` / `name:ur` (pipeline/osm/README) |
| ctb-quantized-mesh for terrain | **Our own builder** (pydelatin + scipy, `pipeline/terrain`) | Control over the datum step, vertex normals and resumable tiling |
| OSM extract from Geofabrik | Cut from the **OSM Foundation planet file on AWS** | `download.geofabrik.de` was not reachable from the build machine; the Geofabrik path exists but is untested |
| Map tiles behind the session | **Public** (no session) for open-data tiles; `/api` stays private | Open data, 720,000 static files, CDN-cacheable; no CORS headers. Satellite imagery, which uses a paid key, does require a session (DEPLOYMENT section 6) |
| Photon (or Nominatim) for search | **PostGIS gazetteer with `pg_trgm`** in the existing database, built from our own OSM extract (`pipeline/places`) | Photon's prebuilt dumps were not reachable from the build machine, and a second Java service for about 200,000 names is not needed: one SQL query ranks exact, prefix, contains and typo matches, in English and Urdu, near the camera first |
| geoBoundaries / OCHA boundaries, provisional | **geoBoundaries gbOpen PAK** pinned to a commit with per-file sha256 (`pipeline/boundaries/sources.json`), marked provisional on the map | The release files are Git LFS objects that this build machine cannot download; the pipeline accepts the same files from a folder and refuses any other bytes. OCHA HDX was not reachable either |

## 3. Repository layout

```
pakistan-3d-map/
├─ apps/
│  ├─ web/            React app (Cesium viewer, panels, i18n, PWA)
│  │   └─ src/{app,features/<feature>,engine,components/ui,i18n,stores,lib}
│  ├─ api/            Fastify: REST + WebSocket, auth, provider proxies
│  │   └─ src/{plugins,modules/<module>,providers,ws,config}
│  ├─ worker/         BullMQ workers: feed polling, history, tile/photogrammetry jobs
│  └─ collab/         Hocuspocus server (Phase 7)
├─ packages/
│  ├─ shared/         zod schemas, role/permission table, layer registry, types
│  ├─ db/             Drizzle schema, SQL migrations, seed
│  └─ config/         shared tsconfig / eslint presets
├─ pipeline/          Repeatable data builds (each: fetch → verify → load → tile)
│  ├─ terrain/  osm/  buildings/  boundaries/  population/  climate/  landmarks/
│  └─ lib/            download-with-checksum, SOURCES.md writer
├─ infra/
│  ├─ docker/         Dockerfiles (web, api, worker, postgres+sfcgal)
│  ├─ caddy/          Caddyfile, mapdata.caddy (/terrain, /tiles routes)
│  ├─ tiles/          tileserver-gl config, Streets/Dark styles, nginx cache
│  ├─ photon/  valhalla/            (later phases)
│  └─ compose/        compose.yaml (dev), compose.prod.yaml, compose.tiles.yaml
├─ e2e/               Playwright tests; fixtures/mapdata = tiny map data for CI
├─ data/              built map data (git-ignored): terrain/, tiles/, osm/
├─ docs/              ARCHITECTURE, DEPLOYMENT, research/, phase reports + screenshots
├─ .github/workflows/ ci.yml
├─ SOURCES.md  README.md  .env.example
```

## 4. Frontend

- **State split.** Zustand holds what the URL must reproduce (camera, basemap,
  active layers with opacity and order, time). A single `urlState` module
  serialises it to the hash; TanStack Query holds everything fetched.
- **Engine boundary.** `apps/web/src/engine/` is the only code that imports
  `cesium`. It exposes a typed `MapEngine` (flyTo, setLayer, setTime, pick,
  measure...). React components, the assistant's tools and the presentation
  player all call that one interface, which is also what makes "the assistant
  may only call the app's own functions" enforceable.
- **Layer registry.** Each layer is one module: id, i18n title, legend, source
  badge (`Live` / `Simulated` / `Captured` / `Generated` / `Provisional`),
  `lastUpdated`, and `mount/unmount/setOpacity/setTime` against the engine.
- **RTL.** `dir` on `<html>`, Radix `DirectionProvider`, Tailwind logical
  utilities only (`ms-`, `pe-`, `start-`), Noto Naskh Arabic for UI and Noto
  Nastaliq Urdu for headings.

## 5. Backend

- **api**: Fastify 5 + zod type provider + OpenAPI. Modules: auth, users,
  audit, sites, uploads, layers, feeds, search, routing, capture, assistant,
  providers (imagery, google, tomtom, mapillary proxies). Built so far: auth,
  users, audit, health, providers status, **map** (`GET /api/map/config`) and
  **imagery** (the satellite proxy).
- **Map config**: `GET /api/map/config` (contract in
  `packages/shared/src/contracts/map.ts`) is computed from what is really
  there: it reads `layer.json` / `tilejson.json` in the map data directory and
  asks the tile service for its manifest and for one drawn tile per style. The
  answer is reused for 15 seconds. A terrain or relief address carries a hash
  of the tileset's description file, so rebuilt tiles are never served from an
  old cache. A Streets or Dark address carries the fingerprint of the styles
  and vector data (`infra/tiles/fingerprint.mjs`); the renderer answers only
  for the fingerprint of the files it has loaded and restarts itself when they
  change, and the nginx cache rate-limits per client, so a stale or made-up
  version is never drawn, stored or served. Credits carry structured links
  (`attributionLinks`) for the parts a licence wants linked.
- **Satellite proxy**: `GET /api/imagery/satellite/{z}/{x}/{y}`, one adapter
  per provider (`apps/api/src/providers/satellite`). Session required,
  per-user rate limit, 10 s provider timeout, no redirects, streamed and never
  stored; the browser cache lifetime follows the provider's own header, capped
  per provider, always `private`. A tile budget in Valkey (per user per day,
  all users per day and per month; default inside the provider's free
  allowance) answers 429 when spent. Providers whose display terms this build
  does not meet (google, mapbox) stay off, `terms_not_met`, unless
  `SATELLITE_ALLOW_UNVERIFIED=true`.
- **Auth**: better-auth, cookie sessions, argon2id, roles `admin | editor |
  viewer` from one permission table in `packages/shared` used by both API
  guards and UI. Every mutating request writes an `audit_log` row
  (actor, action, target, before/after, ip, time). For changes the API makes
  itself (account administration) the row is in the same transaction as the
  change. Sign-in, sign-up, sign-out and password change are committed by
  better-auth first and audited immediately afterwards, not atomically: if
  that write fails, sign-in deletes the session it created and sign-up deletes
  the account it created (so nothing unaudited is usable); a password change
  or sign-out stands and the request answers 500.
- **Database roles**: migrations run as the schema owner; the API and worker
  connect as `pk3d_app`, which is not a superuser, owns nothing, and has only
  INSERT and SELECT on `audit_log`. Append-only is therefore enforced by
  privilege for the application and by trigger for the owner.
- **worker**: BullMQ Job Schedulers. One poller per feed writes the latest
  snapshot to Valkey, appends to a history table (partitioned by month) and
  publishes on Valkey pub/sub; the API fans that out to WebSocket subscribers.
  A feed that fails keeps its last good snapshot with `stale: true` and the
  error; nothing is ever synthesised.
- **Database**: PostGIS, SRID 4326 storage, geography for measurements.
  Boundaries carry a `dataset` column so the provisional set is replaceable
  with one pipeline run.

## 6. 3D pipeline

- **Terrain**: GLO-30 (EGM2008) → add EGM2008 geoid → ellipsoidal heights →
  quantized-mesh tiles to zoom 13 → static hosting. As built: 291 source tiles
  (11.8 GB) for 60-79 E, 23-39 N, wider than first planned; 721,578 mesh tiles,
  8.4 GB; levels 0-6 cover the world from a provisional low-resolution source.
  `geoid.json` next to the mesh lets the app show heights above sea level.
- **Tier 1 generated cities**: Overture footprints → PostGIS; height =
  tagged height → levels × 3 m → zonal statistic of the Open Buildings 2.5D
  raster → estimate. `year_built` (integer) from the first year of 2016-2023
  presence. Roofs by `CG_GenerateRoof` (needs a Postgres image with SFCGAL
  ≥ 2.3), tiled by pg2b3dm into 3D Tiles 1.1 with per-feature metadata;
  a Cesium `CustomShader` draws facades and night-lit windows; the time
  slider filters on `year_built`.
- **Tier 2 captured**: upload → BullMQ → NodeODM → Obj2Tiles → 3D Tiles; a
  `ClippingPolygonCollection` hides generated buildings inside the footprint.
- **Tier 3 landmarks**: almost nothing open-licensed exists; they are
  modelled for this project (procedural glTF), each labelled "Modelled".

## 7. Honesty and licensing mechanics

- Layer badges and a consolidated attribution control come from the layer
  registry; exports (PNG, video, PDF) stamp the same attributions.
- `SOURCES.md` is appended by the pipeline itself (source, URL, licence,
  retrieval date, checksum), not written by hand.
- ODbL: tiles derived from OSM/Overture are published under ODbL and the
  merged buildings table is offered on request.
- Google 3D mesh, if ever enabled: no caching, and measurement/analysis tools
  refuse to sample it.

## 8. Known running costs (to confirm before depending on each)

| Service | Free allowance | Paid |
|---|---|---|
| Google 3D Tiles | 1,000 root requests/month | $6 per 1,000 |
| Google 2D tiles (satellite, traffic overlay) | 100,000 tiles/month | $0.60 per 1,000 |
| Esri World Imagery | 2M tiles/month | $0.15 per 1,000 |
| Mapbox Satellite | 750K tiles/month (unconfirmed) | $0.25 per 1,000 |
| MapTiler Satellite | about 100K requests/month, non-commercial only | plans from about $25/month (unconfirmed) |
| Open-Meteo | non-commercial only | Standard plan, about $29/month for 1M calls (unconfirmed) |
| TomTom | 50,000 tiles/day (unconfirmed) | about $0.08 per 1,000 tiles (unconfirmed) |
| Mapillary | free | - |
| Assistant (Claude Haiku 5.5) | none | about $1-2.40 per 1,000 requests (estimate) |
| Cesium ion | not used | - |
| Hosting | - | sized in Phase 9 |
