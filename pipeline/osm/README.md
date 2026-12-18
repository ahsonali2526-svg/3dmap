# OSM basemaps: Streets and Dark

Builds the two cartographic basemaps from OpenStreetMap and serves them as
raster tiles from our own server. Nothing is fetched from a public tile server
at run time.

```
OSM planet (AWS)  ──cut──►  region-YYMMDD.osm.pbf ─┐
Natural Earth, coastline ──────────────────────────┼─► Planetiler ─► pk-osm-world.pmtiles   (z0-7, planet)
                                                   │               └► pk-osm-detail.pmtiles  (z8-14, region)
Noto fonts, SVG icons ──► Martin ──► glyph ranges, sprite sheet
                                                   ▼
        tileserver-gl (MapLibre Native) + infra/tiles/styles/{streets,dark}.json
                                                   ▼
        nginx cache ──► /tiles/basemap/{version}/{style}/{z}/{x}/{y}[@2x].webp
```

## Reproduce

Needs: bash, curl, Python 3.11+, `osmium-tool`, Java 25 (Planetiler 0.11.2
refuses older ones), Node 22 (only to regenerate the styles), Docker.
On Ubuntu 24.04: `apt-get install osmium-tool openjdk-25-jre-headless`.
Everything else (Planetiler, Martin, go-pmtiles, a Python venv) is downloaded
into `data/osm/tools` by the first step.

```sh
bash pipeline/osm/build.sh                                         # about 70 minutes the first time
docker compose -f infra/compose/compose.tiles.yaml up -d --wait    # renderer + cache on :8090
data/osm/tools/venv/bin/python pipeline/osm/check.py               # sample tiles + latency -> data/tiles/_check
```

`build.sh` runs the numbered steps in order. Each one skips work that is
already done, so after a crash or a container restart run it again.

| Step             | What it does                                                                                        | Resumes how                                                                                             |
| ---------------- | --------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------- |
| `01-fetch.sh`    | Tools, 22 Natural Earth shapefiles, Daylight coastline archive, Noto fonts. Appends to `SOURCES.md` | Per file; a partial download continues (`curl -C -`)                                                    |
| `02-osm.sh`      | The OSM data, see below                                                                             | Per 1 GiB segment of the planet file (90 segments)                                                      |
| `04-tiles.sh`    | Calls `03-water.py` (coastline to GeoParquet), then Planetiler twice: world z0-7 and detail z8-14   | Per archive. Planetiler cannot continue a half-finished run; the longer of the two takes 5 minutes here |
| `05-assets.sh`   | Glyph ranges for the fonts and the sprite sheet, through a temporary Martin                         | All or nothing (20 seconds)                                                                             |
| `06-manifest.sh` | `data/tiles/basemap-manifest.json` (version, URL template, attribution)                             | Instant                                                                                                 |

Settings (bounding boxes, versions, the planet date) are in `config.sh` and can
be overridden from the environment.

### Where the OSM data comes from

The plan was the Geofabrik Pakistan extract. **From this build machine
`download.geofabrik.de` could not be used**: the host is on the allowlist but
every HTTPS connection is reset during the TLS handshake (checked with curl on
2026-12-15; plain HTTP only redirects to HTTPS). So no Geofabrik file, size or
md5 could be recorded.

What is used instead is the OSM Foundation's own weekly planet file in its AWS
bucket (`planet-261207.osm.pbf`, 96.3 GB, md5 `c82c3e97…` as published next to
it). It does not fit on the disk, so `planet_extract.py` never stores it: it
fetches the file in 1 GiB ranges, filters each with osmium and keeps only

- everything inside `EXTRACT_BBOX` = 59,22,80,39 (Pakistan with Afghanistan,
  the north-west of India, and parts of Iran, Tajikistan and western China), and
- the place nodes of countries, states, cities, seas and oceans of the whole
  world, so that the globe has labels everywhere at low zoom.

Limits of that method, stated plainly:

- The planet's md5 is recorded but **not verified** (the file is never whole
  on disk). The sha256 of the extract is recorded in `SOURCES.md`.
- It is osmium's "simple" strategy: ways and relations that cross the edge of
  the bbox are incomplete there. The map therefore advertises detail only for
  `COVERAGE_BBOX` = 59.5,22.5,79.5,38.5, half a degree inside.
- Where Geofabrik is reachable, `OSM_SOURCE=geofabrik bash pipeline/osm/build.sh`
  uses its Pakistan extract (md5-checked, resumable). That path is written
  but **could not be run here**. It gives Pakistan only, so set
  `EXTRACT_BBOX` to Pakistan's bounds and regenerate the styles (see below).

### Coastline and low zooms

- Zoom 0-7: Natural Earth (public domain) through the OpenMapTiles profile.
  Planetiler's default host for it (naciscdn.org) is blocked here; the same 22
  files are taken from Natural Earth's S3 bucket.
- Sea polygons: normally from osmdata.openstreetmap.de or
  planetiler.onthegomap.com, both blocked here. The same OSMCoastline product
  is in the Daylight Map Distribution on AWS. **Its last release is v1.58, from
  OSM data of October 2024**, so a coastline edited since then (for example
  land reclamation at Karachi port) is two years old in the sea layer, while
  roads and everything else are from December 2026.
- Lake centre lines (also from the blocked Planetiler host) are not available:
  a lake's name sits at a point inside it instead of following its shape.

## What comes out

Measured on 2026-12-15 on 4 cores / 15 GB, with another heavy job running on
the same machine for most of it.

| Output                             | Size    | Content                                                                | Time                                                              |
| ---------------------------------- | ------- | ---------------------------------------------------------------------- | ----------------------------------------------------------------- |
| `data/osm/region-261207.osm.pbf`   | 863 MB  | 121.0 M nodes, 11.96 M ways, 72,871 relations                          | 61 min (36 nodes, 20 ways, 5 relations and merge), 96 GB streamed |
| `data/tiles/pk-osm-world.pmtiles`  | 24 MB   | z0-7, planet, 17,798 tiles, OpenMapTiles 3.16 schema, names in en + ur | 1 min 48 s                                                        |
| `data/tiles/pk-osm-detail.pmtiles` | 1.15 GB | z8-14, bbox 59,22,80,39, 948,134 tiles                                 | 4 min 35 s                                                        |
| `data/tiles/fonts/`                | 13 MB   | 6 font faces x 256 glyph ranges (SDF, `.pbf`)                          | 20 s                                                              |
| `data/tiles/sprites/`              | 4 files | 14 icons at 1x and 2x                                                  | with the fonts                                                    |
| `data/tiles/basemap-manifest.json` | 1 kB    | version, URL template, zoom range, attribution                         | instant                                                           |

Downloads kept in `data/osm/src`: 1.9 GB (the coastline archive is 1.7 GB of
it). Tools in `data/osm/tools`: 0.7 GB. Peak extra disk during the build: about
10 GB. Peak memory: about 2.2 GB per parallel osmium job in the ways phase (4
at a time by default, `EXTRACT_WORKERS=4` halves that), 6 GB Java heap for
Planetiler (`PLANETILER_XMX`).

## Serving

`infra/compose/compose.tiles.yaml` starts two containers:

- `tiles-render`: `maptiler/tileserver-gl` 5.7.0 (MapLibre Native 6.4.1),
  config in `infra/tiles/config.json`. Not published.
- `tiles`: nginx 1.30 with a disk cache (`infra/tiles/nginx.conf.template`),
  on `127.0.0.1:8090` (`TILES_HOST_PORT`). Cache size limit `TILES_CACHE_MAX_SIZE`
  (default 20 GB), entries unused for 180 days are dropped. Unprivileged
  (user 101, read-only, no capabilities); rate limits per client address
  (`TILES_RATE_PER_SECOND`, `TILES_MISS_RATE_PER_SECOND` and their bursts, see
  docs/DEPLOYMENT.md section 6).
- `tiles-cache-owner`: one-shot, gives the cache volume to user 101.

`bash infra/tiles/test.sh` starts this pair on the committed test data (its own
Compose project, port 18090) and checks the version rule, the restart after a
style edit, the rate limit and the container's privileges.

### Contract for the web app

```
GET /tiles/basemap/manifest.json
GET /tiles/basemap/{version}/{style}/{z}/{x}/{y}.webp       256 px (the web app asks for WebP; .png also works)
GET /tiles/basemap/{version}/{style}/{z}/{x}/{y}@2x.webp    512 px, same area (for devicePixelRatio > 1)
GET /healthz
```

- `style`: `streets` or `dark`. `z`: 0 to 18. XYZ scheme, Web Mercator, 256 px
  grid. `.png` works in place of `.webp` (about three times the bytes). Anything else is 404.
- `version` comes from the manifest: 12 hex digits, the fingerprint of the
  styles, `config.json`, sprites, fonts and vector tiles
  (`infra/tiles/fingerprint.mjs`). The renderer answers only for the
  fingerprint of the files it has loaded and restarts itself when they change,
  so a new build or a style change gets fresh tiles, responses can be
  `immutable` for 30 days, and any other version is `404` (`no-store`, not
  drawn, not stored). After editing a style run `06-manifest.sh` again: the
  manifest must name the new fingerprint.
- `429` with `Retry-After: 1` when a client address exceeds the rate limits.
- Tiles are served for the whole world at every zoom. Only
  `manifest.detail.bbox` has OSM detail (to street level). Outside it the
  picture stops gaining detail at zoom 8 (`manifest.world.maxzoom`) and shows
  no labels above that zoom.
- Response headers: `Access-Control-Allow-Origin: *`, `X-Tile-Cache: MISS|HIT`.
- **Attribution that must be visible on the map** (also in the manifest):
  `© OpenMapTiles © OpenStreetMap contributors`, linking to
  https://openmaptiles.org/ and https://www.openstreetmap.org/copyright .

For CesiumJS: `UrlTemplateImageryProvider` with `WebMercatorTilingScheme`,
`tileWidth`/`tileHeight` 256, `maximumLevel` 18, and the `@2x` URL on high-DPI
screens (the tile covers the same area with four times the pixels).

### Latency

From `check.py` on this machine, through the cache, 256 px tiles over four
cities and zooms 5 to 17 (file `data/tiles/_check/latency.json`):

| Case                                               | Requests | Median | 95th percentile | Slowest                |
| -------------------------------------------------- | -------- | ------ | --------------- | ---------------------- |
| Rendered on request (cache MISS), 256 px and `@2x` | 190      | 51 ms  | 477 ms          | 914 ms (but see below) |
| Same tile again (cache HIT)                        | 210      | 1.2 ms | 1.9 ms          | 66 ms                  |

That is the last run (machine load average 2.7, cause not established); an earlier
run gave a 95th percentile of 143 ms for rendered tiles.
The first tile after the renderer starts takes 0.15 to 0.97 s (it loads the
style and opens the archives). **The very first tile after the machine itself
had restarted took 15.9 s once** (nothing in the disk cache yet); it could not
be reproduced by restarting only the container. For a cold measurement run
`check.py --version check-$(date +%s)`: with the manifest version every tile
is already cached. Average tile size: 42 kB
(256 px), 162 kB (`@2x`).

## Styles

`infra/tiles/styles/build.mjs` generates `streets.json` and `dark.json` (one
layer list, two palettes); edit the generator, not the JSON, then run
`node infra/tiles/styles/build.mjs`. Both are original to this project. Icons
are the SVG files in `infra/tiles/sprites-src` (drawn for this project).

- **Schema: OpenMapTiles**, because Planetiler's released jar builds it without
  a compile step, it carries Natural Earth for zoom 0-7 (so the globe is not an
  island around Pakistan) and `name:en` / `name:ur` / `name:latin` /
  `name:nonlatin` for bilingual labels. The cost is a visible credit to
  OpenMapTiles (schema licence CC-BY 4.0). Shortbread is also bundled and needs
  no schema credit, but has no low-zoom world data and only `name`, `name_en`,
  `name_de`.
- **Labels**: English first (`name:en`, else the Latin-script name), Urdu on a
  second line when OSM has it (`name:ur`, or a local name written in Arabic
  script). **Urdu is shaped correctly** by MapLibre Native (joined letters,
  right to left; checked by eye on Lahore, Karachi, Islamabad, Gilgit and
  others in `data/tiles/_check`). The typeface is Noto Sans Arabic, a Naskh
  design: Nastaliq cannot be rendered by this engine. Names that exist only in
  Devanagari, Gurmukhi, Chinese or Tibetan script are not drawn in that script
  (no fonts shipped, and the engine cannot shape Indic scripts); such a place
  shows its English or Latin name, or no label if it has neither.
- **Boundaries** are drawn as mapped in OSM and Natural Earth: de facto lines,
  with disputed stretches (including the Line of Control) dashed. No country is
  filled. **This has not been reviewed against the Survey of Pakistan's
  official depiction of Jammu and Kashmir**; that is a decision for the
  boundaries phase, not something this basemap settles.

## Known limits

- tileserver-gl 5.7.0 crashes (fatal error in the native binding) when a
  vector tile is missing and its `sparse` option is on. `infra/tiles/config.json`
  sets `"sparse": false`, and the two-archive layout exists so that the
  fallback to a parent tile is never needed. Do not turn `sparse` on.
- Labels are drawn into the raster tiles, so on a tilted 3D view they lie on
  the ground and are not upright. That is inherent to raster basemaps.
- A label that crosses a tile edge is drawn in both tiles (64 px render
  margin). Seams were checked by eye in the stitched samples; rare mismatches
  are possible.
- nginx resolves `tiles-render` once at start; if only that container is
  recreated (not just restarted), restart `tiles` too.
- Two requests for the same uncached tile at the same moment are both
  rendered (the cache lock was left off on purpose, see the nginx config).
- No points of interest below zoom 15, no one-way arrows, no house numbers.

## Tests

```sh
python3 -m unittest discover -s pipeline/osm/tests   # blob parsing of planet_extract.py
node infra/tiles/styles/build.mjs --check            # styles on disk match the generator
```
