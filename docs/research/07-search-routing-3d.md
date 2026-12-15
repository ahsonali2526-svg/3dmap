# 07 - Self-hosted search, routing and 3D generation tooling (research, 2026-12-15)

## How to read this file

- Every version number below was read on 2026-12-15 from a primary source: `git ls-remote --tags` on the upstream repo, the repo's README/CHANGELOG/docs at `raw.githubusercontent.com`, `npm view`, or the PyPI JSON API.
- **Dates marked "(tag commit)"** are the commit date of the tagged commit, not necessarily the GitHub release publication date (the GitHub REST API was not reachable from this session). Dates without that mark come from a changelog or registry.
- **Hosts that were NOT reachable** from this session (DNS-blocked): `download1.graphhopper.com`, `nominatim.org`, `api.sketchfab.com`, `overpass-api.de`, `commons.wikimedia.org`, `docs.opendronemap.org`, `download.geofabrik.de`, `mapillary.com`. Anything that could only be confirmed there is marked **UNVERIFIED**. Web search snippets were used as a secondary source and are labelled as such.
- Docker image names are quoted from upstream READMEs; the registries themselves (Docker Hub, GHCR) were not queried, so exact tag existence is **UNVERIFIED** unless a README names the tag.
- Nothing here is legal advice; licence notes are a reading of the licence texts.

Contents: 1 Geocoder - 2 Routing - 3 Photogrammetry - 4 Building 3D Tiles - 5 Landmark models - 6 Consolidated UNVERIFIED list.

---

## 1. Geocoder: Photon vs Pelias vs Nominatim

### 1.1 Summary table

| | Photon (komoot) | Nominatim | Pelias |
|---|---|---|---|
| Latest version | **1.3.0** (release 7 Aug 2026; tag commit 2026-08-07) | **5.3.3** (tag commit 2026-10-14) | No single version; rolling per-service images. `pelias/api` tag **v7.12.0** (tag commit 2026-11-30) |
| Licence | Apache-2.0 | GPL-3.0-or-later (Python), Lua configs Apache-2.0, other files GPLv2 | MIT |
| Runtime | Java 21+, embedded OpenSearch (or external **OpenSearch 3.x**) | PostgreSQL + PostGIS, Python (`nominatim-api`, `nominatim-db`), osm2pgsql | ~10 containers: Elasticsearch (`pelias/elasticsearch:8.19.25` in the example compose), api, placeholder, libpostal, pip-service, interpolation, importers |
| Docker | **No official image** (no Dockerfile in the repo). Community: `rtuszik/photon-docker` (unofficial) | Community standard `mediagis/nominatim:5.3` | Official `pelias/*` images + `pelias/docker` project framework |
| Needs Nominatim import? | **No** - can import a JSON dump | n/a | No (own importers: OSM, OpenAddresses, WhosOnFirst, Geonames) |
| Autocomplete / typo tolerance | Yes (core feature) | No real search-as-you-type | Yes (`/v1/autocomplete`) |
| API style | GeocodeJSON (GeoJSON FeatureCollection) | Own JSON / GeoJSON / GeocodeJSON | GeoJSON |
| Ops complexity | Low (one jar + one data dir) | Medium (Postgres import) | High |

Sources: <https://github.com/komoot/photon> (README, `docs/usage.md`, `docs/api-v1.md`), <https://github.com/komoot/photon/releases>, <https://github.com/osm-search/Nominatim>, <https://github.com/mediagis/nominatim-docker>, <https://github.com/pelias/docker> (`projects/portland-metro/docker-compose.yml`), <https://github.com/pelias/api>.

### 1.2 Photon - details

**Does Photon still need a Nominatim import?** No. Since the August 2025 export overhaul there are two kinds of download on `https://download1.graphhopper.com/public/`:

1. **Database dumps** (`photon-db-*.tar.bz2`): unzip-and-go; available for the planet, continents and "some selected countries". The README states these contain names in **English, German, French and local language only** and no full geometries.
2. **JSON dumps** (`photon-dump-*.jsonl.zst`, zstd): available for planet, continents and country extracts. They carry many more languages - the announcement lists `en, ru, zh, ja, uk, ar, ko, ca, fr, de, fi, be, pl, es, sr, br, he, sv, el, it, th, ga, oc, kn, **ur**, ms, nl, my, eu, ka, hu, fa, hi, pt, lt, ro, cs` - plus (almost) the full OSM tag set as extratags and full geometries.

"There are no database dumps anymore for smaller, less popular countries ... you have to create your own database from the JSON dumps ... This usually won't take more than an hour." (Nominatim blog, 13 Aug 2025: <https://nominatim.org/2025/08/13/photon-exports-renewed.html>, read via the site source at `osm-search/nominatim-org-site`.)

Layout change (breaking): the old `extracts/by-country-code/` directory was replaced by a continent/country hierarchy, e.g. `https://download1.graphhopper.com/public/europe/belgium/index.html`. Example file name from the blog: `photon-dump-europe-0.7-latest.jsonl.zst`; from the README: `photon-db-planet-1.0-latest.tar.bz2`. The middle component is the Photon data-format version; "Follow the instruction on the webpage to find the right dump suitable for your version."

- **UNVERIFIED:** whether a Pakistan-specific extract (expected at `.../public/asia/pakistan/`) exists, its exact file name, and which dump version string matches Photon 1.3.0. Fallback that is certain to work: download the Asia (or planet) JSON dump and filter with `-country-codes pk`.

Build command for our case (current CLI, from `docs/usage.md`; note the blog post still shows the pre-1.0 `-nominatim-import ... -countries` syntax, which has changed):

```
zstd --stdout -d photon-dump-<region>-<ver>-latest.jsonl.zst \
  | java -jar photon-1.3.0.jar import -import-file - -country-codes pk -languages en,ur -extra-tags ALL
java -jar photon-1.3.0.jar serve -listen-ip 0.0.0.0 -listen-port 2322 -cors-origin https://our.domain -default-language en
```

Relevant flags (all from `docs/usage.md`): `-data-dir`, `-languages` (default en,de,fr,it - **must be set to include `ur` at import time; it also determines which `lang=` values can be requested**), `-extra-tags`, `-full-geometries`, `-reverse-only`, `-normalization-filters` (import-time only), `-max-results`, `-query-timeout` (default 7 s), `-metrics-enable` (Prometheus `/metrics`), `-transport-addresses` + `-cluster` for external OpenSearch.

**Updates:** incremental updates are only possible from a Nominatim database (`update-init`, `update`, `-enable-update-api` -> `/nominatim-update`). Without Nominatim the documented path is a weekly re-import from a fresh dump into a second data dir, then swap directories and restart (needs 2x disk during the swap). For our use (place search, not live OSM editing) weekly re-import is sufficient.

**API (port 2322):**

- `GET /api?q=...` - forward/autocomplete. Params: `lat`,`lon`,`zoom` (default 12),`location_bias_scale` (0.0-1.0, default 0.4), `bbox=minLon,minLat,maxLon,maxLat`, `countrycode`, `limit` (capped by `-max-results`, default 50), `lang` (one language; else `Accept-Language`), `layer` (house, street, locality, district, city, county, state, country, other), `include`/`exclude` category filters, `osm_tag` (deprecated in favour of categories `osm.<key>.<value>`), `dedupe=0`.
- `GET /structured?city=&street=&housenumber=&postcode=&district=&county=&state=&countrycode=`
- `GET /reverse?lon=&lat=&radius=` (km, 0-5000)
- `GET /status`
- Response: GeocodeJSON FeatureCollection; `properties` include `name, street, housenumber, postcode, city, state, country, countrycode, osm_key, osm_value, osm_type, osm_id, extent, extra`.

**Resources.** Official figures exist only for the planet: ~95 GB disk (2026, +10%/yr), 64 GB RAM recommended, planet import "about half a day"; heap example `-Xmx8G`. **UNVERIFIED** for Pakistan: no published per-country numbers. Pakistan's OSM address/POI density is low, so a database of a few hundred MB to low single-digit GB and a 2-4 GB heap is a reasonable planning assumption to validate in a spike - treat as an estimate, not a fact.

**Urdu / multilingual.** Supported if (a) built from the JSON dump (the prebuilt DB dumps do not include `ur`), and (b) imported with `-languages en,ur`. Results come back in `lang=ur` where OSM has `name:ur`; otherwise fallback to `-default-language` then local `name`. Quality is bounded by OSM `name:ur` coverage in Pakistan (**UNVERIFIED**, not measured). Photon has "limited support for synonyms" (`docs/synonyms.md`) which we can use for transliteration variants (e.g. "Rd/Road", "Masjid/Mosque").

**Gotchas / breaking changes**

- 1.3.0: Prometheus metrics renamed `jetty_server_requests_seconds*` -> `http_server_requests_seconds*`.
- Backend switched from Elasticsearch to OpenSearch during 0.7; "Photon 0.7.3 and later will refuse to start if you use the wrong file" - dump version must match jar version.
- CLI moved to git-style subcommands (`import`, `serve`, `update`, `update-init`, `dump-nominatim-db`) with 1.x; older blog/StackOverflow commands do not work verbatim.
- `master` README already references "Photon >= 1.4.0" (pgpass support) - 1.4.0 is not tagged yet.
- CORS is off by default (`-cors-any` / `-cors-origin`).
- The public demo `photon.komoot.io` is for "very occasional searches" only, no availability guarantee - not a production dependency.
- No official Docker image: we write a ~10-line Dockerfile (JRE 21 base + release jar + volume for `photon_data`).

### 1.3 Nominatim - details

- 5.3.3; install via `pip install nominatim-db nominatim-api`, import with `nominatim import --osm-file pakistan-latest.osm.pbf`, serve with `nominatim serve` (uvicorn + falcon). Docker: `mediagis/nominatim:5.3` with `PBF_URL` / `REPLICATION_URL` env vars.
- Strengths: best address hierarchy and reverse geocoding, minutely OSM replication, also the upstream of Photon data. Weakness: not built for autocomplete or typo tolerance, which is what a map search box needs.
- Requirements: official docs give only a floor ("minimum of 2GB of RAM", per web-search snippet of the install page) and planet figures (64-128 GB RAM, ~1 TB disk). **UNVERIFIED** for a Pakistan extract.
- API: `/search?q=&format=jsonv2&accept-language=ur,en&countrycodes=pk`, `/reverse`, `/lookup`, `/status` (standard Nominatim API; not re-fetched today because nominatim.org was unreachable - **UNVERIFIED** against 5.3 docs).

### 1.4 Pelias - details

- Best-in-class address parsing (libpostal) and multi-source import (OpenAddresses, WhosOnFirst, Geonames), but Pakistan has essentially no OpenAddresses coverage (**UNVERIFIED**), so the main advantage does not apply.
- `pelias/docker`: "At least 8GB RAM is required"; uses Elasticsearch (`pelias/elasticsearch:8.19.25`), all service images referenced as `:master` (rolling, no pinned release) - a reproducibility cost.
- Many moving parts for one country; not recommended.

### 1.5 Recommendation

**Photon 1.3.0, built from the JSON dump with `-country-codes pk -languages en,ur`, in our own small Docker image, re-imported weekly.** Single process, Apache-2.0, purpose-built for search-as-you-type with location bias (we pass the camera centre as `lat/lon/zoom`), reverse geocoding included, Urdu names available.

Add Nominatim later only if we need (a) minutely OSM updates or (b) our own POI/extra data merged into the gazetteer (then Photon imports from that Nominatim DB, or we append our own records to the JSON dump - the dump format is documented in `docs/json-dump-format-0.1.0.md`).

---

## 2. Routing: Valhalla vs OSRM

### 2.1 Summary table

| | Valhalla | OSRM | (alt) GraphHopper |
|---|---|---|---|
| Latest | **3.9.3** (CHANGELOG release date 2026-11-16) | **v26.11.0** (tag commit 2026-11-01) | 11.1 (tag commit 2026-09-29) |
| Licence | MIT | BSD-2-Clause | Apache-2.0 |
| Docker | `ghcr.io/valhalla/valhalla` (base), **`ghcr.io/valhalla/valhalla-scripted`** (env-var driven), `ghcr.io/valhalla/valhalla-dev` | `ghcr.io/project-osrm/osrm-backend` (tags `latest`, `<tag>`, `-debug`, `-assertions`) | not checked |
| Alternates | `alternates: n` | `alternatives=true|n` | yes (not re-verified) |
| Isochrones | **Yes** `/isochrone` (GeoJSON, GeoTIFF) | **No** | yes (not re-verified) |
| Elevation | **Yes** `/height`, `elevation_interval` on routes, elevation-aware costing | No | - |
| Traffic | Historical (`valhalla_add_predicted_traffic`) + live (`traffic.tar`), time-dependent routing | Speed-file re-customisation only, not time-dependent | - |
| Costing at request time | Yes (dynamic costing: auto, truck, bicycle, pedestrian, motorcycle, motor_scooter, bus, taxi, multimodal) | No (profile baked at build) | partly (custom models) |
| Raw speed | Fast enough for a country | Fastest | - |

Sources: <https://github.com/valhalla/valhalla> (README, `CHANGELOG.md`, `docker/README.md`, `docs/docs/api/route/api-reference.md`, `api/isochrone.md`, `api/elevation.md`, `concepts/historical-traffic.md`), <https://github.com/Project-OSRM/osrm-backend> (README, `docs/http.md`, wiki `Traffic`, wiki `Disk-and-Memory-Requirements`).

### 2.2 Valhalla - details

**Images.** `nilsnolde/docker-valhalla` / `gis-ops/docker-valhalla` is **archived**: "The code moved to upstream". Use `ghcr.io/valhalla/valhalla-scripted:<tag>`. Changes vs the old image: `do_admins`/`do_timezones`/`use_default_speeds_config` now default True; `VALHALLA_UID/GID` deprecated. (Exact tag string for 3.9.3 on GHCR **UNVERIFIED**; the README only shows `:latest`.)

```
docker run -dt --name valhalla -p 8002:8002 -v $PWD/custom_files:/custom_files \
  -e tile_urls=https://download.geofabrik.de/asia/pakistan-latest.osm.pbf \
  -e build_elevation=True -e build_admins=True -e build_time_zones=True \
  -e traffic_name=traffic.tar \
  ghcr.io/valhalla/valhalla-scripted:latest
```

Env vars (verbatim from the README): `tile_urls`, `use_tiles_ignore_pbf` (True), `force_rebuild`, `build_elevation` (False; True downloads elevation tiles covering the graph), `build_admins` (True), `build_time_zones` (True), `build_transit`, `build_tar` (True), `server_threads`, `path_extension`, `serve_tiles`, `tileset_name`, `traffic_name` (empty = no traffic archive), `update_existing_config`, `use_default_speeds_config`, `default_speeds_config_url`. Custom elevation goes in `custom_files/elevation_data/N33/N33E073.hgt` (SRTM HGT naming) - we can feed our own DEM so routing elevation matches the terrain we render.

**API (port 8002, GET `?json=` or POST JSON):** `/route`, `/optimized_route`, `/sources_to_targets` (matrix), `/isochrone`, `/height`, `/trace_route`, `/trace_attributes` (map matching), `/locate`, `/expansion`, `/status`, `/tile` (vector tiles of the graph; recent addition per changelog).

Route with alternates:

```json
POST /route
{"locations":[{"lat":33.6844,"lon":73.0479},{"lat":31.5204,"lon":74.3587}],
 "costing":"auto","alternates":2,"units":"kilometers",
 "elevation_interval":30,
 "date_time":{"type":0}}
```

- `alternates`: "A number denoting how many alternate routes should be provided. There may be no alternates or less alternates than the user specifies. **Alternates are not yet supported on multipoint routes (more than 2 locations). They are also not supported on time dependent routes.**" -> **design gotcha:** you get either alternates or a `date_time`/traffic-aware route, not both in one request. Plan: one request with `alternates` (no `date_time`) for the route choices, then a time-dependent request per chosen route if we want a traffic ETA.
- `format`: `json` (default), `gpx`, `osrm` (OSRM-compatible JSON; `shape_format` = `polyline6` default / `polyline5` / `geojson` / `no_shape`), `pbf`. Default shape encoding is polyline with **6** decimal digits.
- `date_time.type`: 0 current departure, 1 specified departure, 2 specified arrival, 3 invariant.
- `speed_types`: any of `freeflow`, `constrained`, `predicted`, `current`.
- `elevation_interval` (metres; 30 recommended) returns an `elevation` array per leg; requires the graph to be built with elevation.
- Isochrone: `{"locations":[...],"costing":"auto","contours":[{"time":15,"color":"ff0000"}],"polygons":true,"denoise":0.5,"generalize":50,"reverse":false}`; up to four contours by default; `time` minutes or `distance` km.
- Height: `/height` with `shape` or `encoded_polyline`, `range:true` for profiles, `resample_distance`, `height_precision` 0-2.

**Traffic.** Two mechanisms: (1) historical/predicted - CSV per graph tile `edge_id,freeflow_speed,constrained_speed,historical_speeds` (2016 five-minute buckets per week, DCT-encoded) applied with `valhalla_add_predicted_traffic -t <dir>`; (2) live - a memory-mapped `traffic.tar` alongside the tiles (enabled by `traffic_name`) that an external process rewrites. Valhalla supplies the mechanism, not the data: **there is no open live-traffic feed for Pakistan** that we found; traffic-influenced ETAs need a data source (commercial feed, or our own probe/aggregated data). Without it Valhalla uses OSM maxspeed + the OpenStreetMapSpeeds `default_speeds.json`.

**Build cost for Pakistan: UNVERIFIED.** No official figures per extract. Anecdotal upstream guidance is "start exploring with 32 GB RAM and 4 cores" for large builds; a single mid-size-country PBF is far smaller than that. Measure in a spike (`/usr/bin/time -v`). The Geofabrik Pakistan PBF size could not be read (**UNVERIFIED**).

**Recent breaking changes (CHANGELOG):** 3.9.2 "BREAKING: consistent incident serialization in route and locate"; 3.9.2 fixed "ETA were off by 27 secs per leg" (ETAs differ from older builds); error codes for matrix/isochrone/trace now e.g. 446 instead of 171. Release cadence is fast (3.8.0 Jul 2026 -> 3.9.3 Nov 2026): pin the image tag and rebuild tiles when bumping.

### 2.3 OSRM - details

- Versioning changed to calendar style (`v26.11.0` = 2026-11); `CHANGELOG.md` was removed from the repo (404 on master) - release notes are generated from Conventional Commits. A specific list of v26 breaking changes is **UNVERIFIED** (one noted behaviour change from a release aggregator: v26.8.0 treats `access=unknown` as restricted in the car profile).
- Build: `osrm-extract -p /opt/car.lua` -> `osrm-partition` -> `osrm-customize` -> `osrm-routed --algorithm mld` (port 5000). One dataset per profile (car, bike, foot are separate graphs and processes).
- API: `GET /route/v1/{profile}/{lon,lat;lon,lat}?alternatives={true|false|number}&steps=true&geometries={polyline|polyline6|geojson}&overview={full|simplified|false}&annotations=...`; also `/table`, `/match`, `/trip`, `/nearest`, `/tile`. `docs/http.md` on master also documents JSON POST bodies.
- Node bindings `@project-osrm/osrm` require Node.js >= 22.9.0.
- Traffic: `osrm-customize data.osrm --segment-speed-file updates.csv` (CSV `from_osm_node,to_osm_node,speed_kmh[,rate]`), described upstream as experimental; a snapshot, not time-dependent.
- No isochrone service, no elevation service.
- Memory (wiki, planet Nov 2021, car): extract 415 GiB peak, runtime ~123 GiB; "sizes scale roughly linear with input data size". Pakistan-specific numbers **UNVERIFIED**.

### 2.4 Recommendation

**Valhalla 3.9.3 via `ghcr.io/valhalla/valhalla-scripted`.** It covers every requirement in one service - alternates, isochrones, elevation profiles (from our own DEM), multi-modal costing chosen per request (motorcycle and truck matter in Pakistan), historical + live traffic hooks, map matching - and can emit OSRM-format responses (`"format":"osrm"`) so client libraries built for OSRM/Mapbox directions still work. OSRM is only preferable for very large matrices or extreme QPS, neither of which is a v1 need.

Blocker to plan around: traffic-aware ETAs need a traffic data source; and alternates + time-dependent routing are mutually exclusive per request.

---

## 3. Photogrammetry: OpenDroneMap, Obj2Tiles and street-level reconstruction

### 3.1 Versions and licences

| Component | Latest | Licence | Docker |
|---|---|---|---|
| ODM | **3.6.2** (`VERSION` file; tag commit 2026-08-11) | AGPL-3.0 | `opendronemap/odm`, GPU: `opendronemap/odm:gpu`, pinned `opendronemap/odm:<version>-gpu`, dev `:edge` / `:edge-gpu` |
| NodeODM | **3.6.2** (`package.json`; tag commit 2026-09-17; built `FROM opendronemap/odm:3.6.2`). Version numbering now tracks ODM (previous tag was v2.2.3, May 2024) | AGPL-3.0 | `opendronemap/nodeodm`, GPU: `opendronemap/nodeodm:gpu` (`--gpus all`) |
| ClusterODM | 1.5.5 (tag commit 2025-07-07) | AGPL-3.0 | `opendronemap/clusterodm` |
| Obj2Tiles | **1.12.0** (tag commit 2026-12-02) | AGPL-3.0 | none documented; prebuilt binaries (Win/Linux/macOS) on Releases; bundled inside the ODM image |
| PyODM (Python client) | 1.5.13 (PyPI, 2026-04-13) | BSD | - |

Sources: <https://github.com/OpenDroneMap/ODM>, <https://github.com/OpenDroneMap/NodeODM> (`docs/index.adoc`), <https://github.com/OpenDroneMap/ClusterODM>, <https://github.com/OpenDroneMap/Obj2Tiles>, <https://github.com/OpenDroneMap/docs> (`source/outputs.rst`, `arguments.rst`, `installation.rst`).

### 3.2 NodeODM REST API (spec document version 2.2.1, port 3000)

| Endpoint | Use |
|---|---|
| `GET /info` | version, queue count, engine, `maxImages`, memory/CPU |
| `GET /options` | all ODM options accepted by this node |
| `POST /task/new` | multipart: `images` (files; may include `geo.txt`, GCP `*.txt`, `image_groups.txt`, `seed.zip`, `align.las/laz/tif`), `zipurl`, `name`, `options` (JSON string `[{"name":"dsm","value":true},...]`), `outputs` (JSON list of paths to include in `all.zip`), `webhook` (URL called on completion), `skipPostProcessing`, `dateCreated`; header `set-uuid`; query `token` |
| `POST /task/new/init` -> `POST /task/new/upload/{uuid}` -> `POST /task/new/commit/{uuid}` | chunked upload for large jobs (use this path from our backend) |
| `GET /task/{uuid}/info` | `status.code` (10 QUEUED, 20 RUNNING, 30 FAILED, 40 COMPLETED, 50 CANCELED), `progress` (0-100), `processingTime`, `imagesCount`, `options` |
| `GET /task/{uuid}/output` | console output (param `line` = start line) |
| `GET /task/{uuid}/download/all.zip` | all assets (the documented enum value is `all.zip`) |
| `POST /task/cancel`, `/task/remove`, `/task/restart` | body `uuid` |
| `GET /task/list` | all tasks |
| `GET /auth/info`, `POST /auth/login`, `POST /auth/register` | token auth (ClusterODM/Lightning style) |

**Outputs in the project / `all.zip`** (from `outputs.rst` and the ODM source):

- `odm_texturing/odm_textured_model_geo.obj` (+ `.mtl`, `texture_N.jpg`) - textured mesh in the projected (UTM) frame with an offset; `odm_textured_model.obj` - local frame. `--gltf` adds a single-file GLB.
- `odm_orthophoto/odm_orthophoto.tif` (GeoTIFF)
- `odm_dem/dsm.tif`, `odm_dem/dtm.tif` (only with `--dsm` / `--dtm`)
- `odm_georeferencing/odm_georeferenced_model.laz` (point cloud), `ground_control_points.geojson`
- `odm_report/report.pdf` (quality report), `odm_report/stats.json` (machine-readable: OpenSfM stats incl. reconstruction, GPS/GCP error statistics - exact field names not enumerated here, **UNVERIFIED**), `odm_report/shots.geojson` (camera positions)
- `opensfm/reconstruction.json`, `cameras.json`
- `3d_tiles/model/` (tileset from Obj2Tiles) and `3d_tiles/pointcloud/` (via entwine) when `--3d-tiles` is set.

**ODM's own `--3d-tiles`** simply shells out to the bundled Obj2Tiles: `Obj2Tiles "{input}" "{output}" --divisions {n} --lat {lat} --lon {lon} --alt {alt}` (`opendm/ogctiles.py`) - i.e. default 3 LODs, b3dm content, no KTX2. For production quality we should take the OBJ from `all.zip` and run Obj2Tiles 1.12 ourselves with explicit flags (below).

**Video input:** "Starting from version 3.0.4, ODM can automatically extract images from video files (.mp4, .mov, .lrv, .ts) ... Subtitles files (.srt) with GPS information are also supported." Options `--video-limit` (max frames, default 500, 0 = unlimited) and `--video-resolution` (default 4000 px).

**GPU:** CUDA/NVIDIA only. The README scopes GPU to SIFT feature extraction ("about 2x faster"); the docs installation page still says a GPU "currently has no impact on performance" (stale relative to the README). GPU also accelerates the OpenMVS dense step in the gpu image (**UNVERIFIED** - not stated in the pages read).

**Resource needs (docs `installation.rst`, "Minimum RAM needed for N images", RAM or RAM+swap):**

| Images | 40 | 250 | 500 | 1500 | 2500 | 3500 | 5000 |
|---|---|---|---|---|---|---|---|
| RAM (GB) | 4 | 16 | 32 | 64 | 128 | 192 | 256 |

Minimum 20 GB disk / 4 GB RAM; recommended 100 GB disk / 16 GB RAM for "a few hundred images"; scale RAM and disk linearly. `--pc-quality` steps cost ~4x time each. For larger sets use split-merge (`--split <n>`, `--split-overlap`, `--sm-cluster http://clusterodm:3000`).

**ClusterODM:** reverse proxy/load balancer speaking the NodeODM API (port 3000 proxy, 8080 telnet admin CLI e.g. `NODE ADD host 3000`, 10000 web admin). Optional cloud autoscaling uses `docker-machine` (the GitLab-maintained fork) - an ageing dependency; last ClusterODM tag is July 2025. Requires at least one static NodeODM node.

**AGPL-3.0 when called as a separate service.** Running unmodified NodeODM/ODM in their own containers and calling them over HTTP from our (differently licensed) backend does not make our code a derivative work; AGPL section 13 is triggered when we *modify* the program and let users interact with it over a network - then the modified source must be offered to those users. Practical rules: (1) do not copy ODM/NodeODM/Obj2Tiles code into our repo; (2) keep them as stock images, or publish any fork; (3) outputs (meshes, orthophotos, tiles) are not covered by the AGPL; (4) PyODM is BSD, and writing our own TS HTTP client is unencumbered. Get this confirmed by counsel if the product is distributed to customers on-prem.

### 3.3 Obj2Tiles 1.12.0

Pipeline: Decimation -> Splitting -> Tiling. `Obj2Tiles [options] <input.obj> <output-folder | file.3tz>`.

- **Georeferenced placement:** `--lat` (WGS84 deg), `--lon`, `--alt` (metres above the **WGS84 ellipsoid**, default 0), `--scale`, `--local` (identity transform), `--y-up-to-z-up`. The tileset root gets an ECEF transform; it places the model origin at one point, it does not reproject vertices - so feed the local-frame OBJ and the dataset's reference lat/lon/alt, and convert ODM's orthometric altitude to ellipsoidal (geoid offset) or the model floats/sinks.
- **LODs:** `-l, --lods` (default 3); quality per LOD `1 - ((i+1)/lods)`; `-d, --divisions` (default 2); `-z, --zsplit`; `--octree` (proper parent/child hierarchy); `--split-strategy` (`VertexBaricenter` default, `AbsoluteCenter`, `GlobalBounding`, `VertexMedian`); `--decimation-mode` (`Aggressive`/`Standard`/`Quality`); `--lod-texture-scale` (0.5).
- **Output version:** default is `.b3dm` content (3D Tiles 1.0 style). `--glb` writes `.glb` content with `asset.version` 1.1 (3D Tiles **1.1**). `--preset Standard` = `--octree --local --zsplit --lod-texture-scale 0.5 --decimation-mode Quality --glb --texture-quality 80 ...` (note it includes `--local`, so add explicit georeferencing handling if using the preset - check `--help`).
- **Textures:** `--texture-format Jpeg|Webp|Ktx2` (`EXT_texture_webp` / `KHR_texture_basisu`), `--ktx2-uastc`, `--max-texture-size` (4096), `--unlit` (`KHR_materials_unlit`, typical for photogrammetry).
- **Packaging:** `--3tz` single-file 3D Tiles archive (< 4 GB, no ZIP64). `--progress` emits JSON lines for our job runner. Exit codes 0/1/2.
- No per-feature metadata (it is a mesh tiler).

Suggested invocation for a captured landmark:

```
Obj2Tiles --lods 5 --divisions 2 --octree --zsplit --glb --texture-format Ktx2 --unlit \
  --lat <lat> --lon <lon> --alt <ellipsoidal_m> --progress odm_textured_model.obj ./tiles
```

**Alternatives for mesh -> 3D Tiles**

| Tool | Latest | Licence | Notes |
|---|---|---|---|
| ODM `--3d-tiles` | 3.6.2 | AGPL-3.0 | Calls Obj2Tiles with defaults; also makes point-cloud tiles |
| CesiumGS `3d-tiles-tools` | 0.5.4 (npm, 2026-07-15) | Apache-2.0 | Not a mesh tiler. Post-processing: `upgrade --targetVersion 1.1`, `merge`/`mergeJson`/`combine`, `gzip`, `implicitToExplicit`, `b3dmToGlb`/`glbToB3dm`, `createTilesetJson`, 3TZ/3dtiles packaging. Useful to merge our many tilesets into one root |
| `3d-tiles-validator` | 0.6.1 (npm) | Apache-2.0 | CI validation of everything we generate |
| py3dtiles | 12.1.1 (PyPI, 2026-03-20; Python >=3.10,<3.15) | Apache-2.0 | Converts **las/laz, xyz, ply, wkb** to pnts/b3dm; reads/writes tilesets; `merge`. Good for point clouds; README lists b3dm/batch table, no glTF-1.1 metadata path |
| mago-3d-tiler | 1.18.1 (tag commit 2026-12-10; Java, release built on OpenJDK 25) | MPL-2.0 | `gaia3d/mago-3d-tiler` image. Inputs: 3DS, OBJ, FBX, DAE, glTF/GLB, CityGML, IFC, LAS/LAZ, SHP/GeoJSON/GPKG extrusion. `-tv 1.1` default; Draco (`-mcp draco`), KTX2 (`-tcp ktx2`); experimental `-pg` photogrammetry mode and `-tm implicit` |

### 3.4 Street-level sequence reconstruction

| Tool | Latest | Licence | Fit |
|---|---|---|---|
| OpenSfM (mapillary) | last tag v0.5.1 (2020) but repo HEAD active (commit 2026-12-08); ODM uses its own fork (HEAD 2026-08-25) | BSD-2-Clause | SfM used inside ODM; handles GPS-tagged sequences and spherical cameras |
| COLMAP | **4.2.1** (tag commit 2026-09-29) | BSD-3-Clause ("new BSD") for COLMAP itself; dependencies separately licensed | Reference SfM/MVS; best general choice for ground sequences; produces poses for splat training |
| gsplat (nerfstudio) | 1.5.3 (tag commit 2025-07-04) | Apache-2.0 | Commercially usable 3DGS trainer |
| Inria `gaussian-splatting` | - | **Non-commercial research licence** ("THE USER CANNOT USE, EXPLOIT OR DISTRIBUTE THE SOFTWARE FOR COMMERCIAL PURPOSES") | Do not use in this product |

Reality check: forward-facing vehicle sequences give long, thin baselines; meshes from them are poor (facades smeared, roofs missing). Splats look good only near the capture path. Treat street-level reconstruction as an optional "street tier" experiment, and combine with drone obliques for landmarks. Rendering splats in CesiumJS (glTF `KHR_gaussian_splatting` path) is covered in `02-cesium.md`; not re-verified here (**UNVERIFIED**).

**Does Mapillary's licence allow it?** Partly verified:

- Images are published under **CC BY-SA 4.0** (Mapillary help centre "CC BY-SA license for open data"; Terms of Use effective 15 Feb 2024 - via search snippets). CC BY-SA permits adaptation including commercial use, with attribution and **share-alike**: a mesh/splat reconstructed from the images is arguably an adaptation and would have to be released under CC BY-SA 4.0 with per-contributor attribution.
- Separately, the Terms of Use govern *access*: API use is subject to "Additional Terms for Developers" (section 11) and commercial use to section 12; the terms prohibit making "derivative works based upon the Mapillary Services" (the service, not the images) and any use "other than as specifically authorized". The text of sections 11-12 (bulk download, caching, rate limits) could not be read - **UNVERIFIED**.
- Practical view: coverage and image geometry in Pakistan are thin anyway. Recommended: capture our own imagery (we then own the rights), optionally upload to Mapillary/Panoramax as a contribution, and treat Mapillary only as a viewer layer. If Mapillary images are ever used for reconstruction, publish the result as CC BY-SA and get written confirmation of the API terms first.

---

## 4. Generating our own building 3D Tiles from PostGIS (whole country)

### 4.1 Tool comparison

| Tool | Latest | Licence | Input | Output | Per-feature metadata | LOD | Roofs | Textures | Country-scale evidence |
|---|---|---|---|---|---|---|---|---|---|
| **pg2b3dm** (Geodan) | **2.28.0** (tag commit 2026-10-01); .NET 8 tool `dotnet tool install -g pg2b3dm`, image `geodan/pg2b3dm`, binaries x64/ARM | MIT | PostGIS table: LineString/Polygon/MultiPolygon/PolyhedralSurface/TIN **with Z** (triangulates itself) | 3D Tiles 1.1 glb with **implicit tiling (default)** or explicit; 1.0 b3dm; QUADTREE/OCTREE; EPSG:4978 | **Yes** - `-a col1,col2` -> `EXT_mesh_features` + `EXT_structural_metadata` (or b3dm batch table) | `--lodcolumn`, `-g/--geometricerror`, `--geometricerrorfactor`, `-r ADD|REPLACE` (LOD not with OCTREE) | Whatever geometry we put in the table | Per-feature PBR colours via `--shaderscolumn`; image textures only via 3DCityDB v5 appearance (`--theme`) | README benchmark: Dutch 3D BAG 9.7 M buildings in 1 h 54 m; French IGN 46.3 M buildings in 3 h 21 m (117,745 tiles, 11 GB compressed) |
| tyler (3DGI) | 0.4.1 (tag commit 2026-04-30; image `3dgi/tyler:<version>`, README example tag `0.4.1-beta1`) | Apache-2.0 | Directory of CityJSON / CityJSONSeq | 3D Tiles 1.1 glb, optional implicit tiling, `EXT_mesh_features`/`EXT_structural_metadata`, `KHR_mesh_quantization` + `EXT_meshopt_compression` | Yes (`--object-attributes name:type`) | Picks one input LoD per CityObject type (`--lod-<type>`) | From input LoD2 | No | Built for 3DBAG (NL); pre-1.0 |
| mago-3d-tiler | 1.18.1 | MPL-2.0 | GeoJSON/SHP/GPKG extrusion (`-hc height`, `-ac altitude`, `-mh`, `-sh` skirt), CityGML, meshes, point clouds | 1.1 (default) or 1.0; explicit (implicit experimental) | Attribute carry-through not confirmed (**UNVERIFIED**) | `-nl/-xl` min/max LOD | Flat extrusion only | KTX2/Draco for meshes | No file-per-country benchmark found |
| py3dtiles | 12.1.1 | Apache-2.0 | las/laz/xyz/ply/**wkb** (PostGIS extra) | pnts / b3dm (1.0-style) | Batch table | Limited | No | No | Point-cloud oriented |
| 3DCityDB | schema **5.2.0** (tag commit 2026-12-07); `citydb-tool` **2.0.0** (tag commit 2026-12-09 - brand-new major) | Apache-2.0 | CityGML / CityJSON import to PostgreSQL | No native 3D Tiles; TUM `citydb-3dtiler` wraps **pg2b3dm** | via pg2b3dm | via pg2b3dm | From CityGML LoD2 | Yes (appearances -> pg2b3dm) | Heavy schema; pays off only if we adopt CityGML |
| Cesium `3d-tiles-tools` | 0.5.4 | Apache-2.0 | Existing tilesets | merge/upgrade/package | Preserves | - | - | - | Post-processing only, not a generator |
| **Custom Node/TS** (`@gltf-transform/core` **4.5.1**, `/extensions`, `/functions`, MIT; `earcut` 3.2.4 ISC; `meshoptimizer` 1.3.0 MIT) | - | ours | PostGIS via SQL cursor | Anything we write: glb + implicit subtrees + metadata | Full control | Full control | Full control | Full control (facade atlases, KTX2) | We carry all the risk |

Sources: <https://github.com/Geodan/pg2b3dm>, <https://github.com/3DGI/tyler>, <https://github.com/gaia3d/mago-3d-tiler>, <https://gitlab.com/py3dtiles/py3dtiles>, <https://github.com/3dcitydb/citydb-tool>, <https://github.com/CesiumGS/3d-tiles-tools>, npm registry.

pg2b3dm specifics worth knowing:

- Type mapping to `EXT_structural_metadata`: boolean; smallint/integer/bigint -> int16/32/64; real/numeric -> float32; double precision -> float64; varchar -> string; **datetime -> string**. For time filtering, store `year_built` as `smallint`/`integer` (not a date) so Cesium custom shaders / `Cesium3DTileStyle` can compare numerically. NULLs become type-min nodata values - style expressions must handle them.
- Create the index the README asks for: `CREATE INDEX ON t USING gist(st_centroid(st_envelope(geom)))`.
- `--max_features_per_tile` (default 1000), `--use_implicit_tiling` (default true), `--add_outlines` (`CESIUM_primitive_outline`), `--keep_projection` (implicit only), `--connection "Host=...;CommandTimeOut=0"` (older `-h/-U/-d/-p` flags are deprecated).
- No mention of Draco/meshopt/KTX2 output in the README (**UNVERIFIED**); plan a post-pass with glTF-Transform (`meshopt`, `quantize`) if tile size matters. `@gltf-transform/extensions` does not list `EXT_mesh_features`/`EXT_structural_metadata` as built-ins as far as verified here (**UNVERIFIED**) - a post-pass must be tested to confirm the metadata extensions survive; `3d-tiles-tools` ships its own glTF-Transform extension implementations for them.

### 4.2 Procedural roof geometry

| Option | Version | Licence | Notes |
|---|---|---|---|
| **PostGIS SFCGAL functions** | PostGIS **3.7.0** (tag commit 2026-10-29) with SFCGAL >= 2.3.0 (tag v2.3.0 exists) | PostGIS GPL-2+, SFCGAL LGPL-2+ (uses CGAL) | `CG_GenerateRoof(geom, roof_type, height, slope_angle, primary_edge_index)` with `FLAT | HIPPED | GABLE | SKILLION` returning a PolyhedralSurface Z; also `CG_GenerateGableRoof`, `CG_GenerateHippedRoof`, `CG_GenerateSkillionRoof`, `CG_GenerateFlatRoof` (all "Availability: 3.7.0 - requires SFCGAL >= 2.3.0"). Since 3.5.0 / SFCGAL 1.5.0: `CG_ExtrudeStraightSkeleton(geom, roof_height, body_height)`, `CG_StraightSkeleton`, `CG_Extrude`, `CG_Tesselate`. Output feeds pg2b3dm directly |
| `straight-skeleton` (npm, StrandedKitty) | 3.0.0 (2026-03-24) | package MIT, but it is a **Wasm build of CGAL's Straight_skeleton_2** - CGAL packages are GPL/LGPL dual with commercial licences; the upstream package licence of that CGAL component was not checked (**UNVERIFIED**) | `SkeletonBuilder.init()` then `buildFromPolygon` / `buildFromGeoJSON`; holes supported; rings must be weakly simple, outer CCW, inner CW, closed |
| `skeleton-builder` (npm) | 1.0.2 (2022) | ISC | Pure TS, less robust, unmaintained |
| CGAL | 6.2.1 (tag commit 2026-09-03) | GPL/LGPL per package | Native C++ |
| polyskel (Python, Botffy) / bpypolyskel | not on npm or PyPI under those names | **UNVERIFIED** | Used by Blender-OSM; not needed given the above |

Note on Docker: whether the stock `postgis/postgis` images already ship PostGIS 3.7 with SFCGAL >= 2.3 is **UNVERIFIED** - check `SELECT postgis_full_version();` and be ready to build a custom image. Server-side use of GPL/LGPL database extensions does not affect our application licence.

### 4.3 Recommended architecture for "Tier 1 generated cities"

**PostGIS-centric geometry + pg2b3dm as tiler, custom TS only where pg2b3dm cannot reach.**

1. **Canonical table** `buildings(id, footprint geometry(Polygon,4326), height real, base_z real, levels smallint, year_built smallint, type text, roof_shape text, source text, confidence real)` fed by the datasets in `03-google-and-buildings.md`.
2. **LOD tables generated in SQL** (materialised, with an integer `lod` column for `--lodcolumn`):
   - **LOD0 "skyline"** - block-level massing: cluster/union footprints per ~z14 cell or city block, simplify, extrude to a height percentile. Very few triangles; visible from far.
   - **LOD1 "district"** - one prism per building: `CG_Extrude(footprint, 0, 0, height)` translated to `base_z` (terrain-sampled).
   - **LOD2 "street"** - LOD1 walls + procedural roof: `CG_GenerateRoof(footprint, roof_type, roof_h, slope)` where `roof_type` comes from OSM `roof:shape` when present, otherwise from rules on type/footprint area/region (flat is the correct default for most Pakistani urban construction; pitched roofs mainly in northern hill areas). OSM `building:part` features replace the parent footprint where they exist.
3. **Tiling:** pg2b3dm 2.28.0, implicit QUADTREE, `-r REPLACE`, `--lodcolumn lod`, `-a id,height,year_built,type,levels,source`, `--shaderscolumn` for type-based base colours. Run per province or per city as separate tilesets and stitch with `3d-tiles-tools mergeJson`; rebuild only changed regions.
4. **Styling and time filtering in Cesium:** attributes arrive as `EXT_structural_metadata` property tables -> `Cesium3DTileStyle` `show: "${year_built} <= 1995"` / colour ramps by height or type.
5. **Validation:** `3d-tiles-validator` 0.6.1 in CI.
6. **Tier 0 landmarks** (section 5) and photogrammetry tilesets (section 3) are separate tilesets; clip generated buildings under them by excluding those building ids at generation time (cleaner than runtime clipping).
7. **When to write the custom TS pipeline:** facade texture atlases / window patterns, instanced street furniture, KTX2 + meshopt output, or if pg2b3dm's LOD refinement proves too coarse. Use `@gltf-transform/core` 4.5.1 for GLB writing and emit implicit subtrees ourselves; keep pg2b3dm's output layout so the viewer does not change.

Why not the others: tyler needs a CityJSON detour and is pre-1.0; 3DCityDB adds a heavyweight schema whose tiler is pg2b3dm anyway; mago is strong for meshes/IFC but its vector extrusion is flat-roof only with unconfirmed attribute support; py3dtiles targets point clouds.

Spike before committing (not yet measured, **UNVERIFIED**): pg2b3dm run time and output size for one Pakistani metro (Lahore or Karachi), behaviour of `--lodcolumn` with REPLACE refinement in CesiumJS 1.148, and whether metadata survives a meshopt post-pass.

---

## 5. Open-licensed 3D models of Pakistani landmarks - honest inventory

Sketchfab's API, Overpass and Wikimedia Commons were unreachable from this session, so everything in this section comes from web-search result snippets and **every row is UNVERIFIED until someone opens the page and reads the licence field**.

| Landmark | Sketchfab (search snippets) | Other marketplaces | Usable today? |
|---|---|---|---|
| Faisal Mosque | "Faisal masjid" by Abdulsalam1, listed as free download, CC Attribution, ~28.9k triangles, facade-level Maya model: <https://sketchfab.com/3d-models/faisal-masjid-0e3b64854ef44cadb8a1142759c9f5f6> | CGTrader (paid, royalty-free), TurboSquid and free3d (editorial-use only) | Possibly (CC BY candidate); quality/accuracy unchecked |
| Mazar-e-Quaid | "Mazar e Quaid" by Abdulsalam1, free download, CC Attribution, ~380k triangles: <https://sketchfab.com/3d-models/mazar-e-quaid-ddc2d4df2df44d30984e2e4cb31e6791> | CGTrader paid; MyMiniFactory print model (licence unclear) | Possibly (CC BY candidate) |
| Minar-e-Pakistan | Model by shazi6391 exists; licence not visible in snippet: <https://sketchfab.com/3d-models/minar-e-pakistan-89d16816c3fe47a0acd342ceb28dbb07> | CGTrader/TurboSquid paid; 3dcadbrowser forbids redistribution | Unknown |
| Badshahi Mosque | none found | CGTrader paid | No open model found |
| Lahore Fort | none found | none found | No open model found |
| Pakistan Monument | none found | paid bundles only (TurboSquid bundle is editorial-use only) | No open model found |
| Wazir Khan Mosque (bonus) | a Sketchfab model exists, licence not checked: <https://sketchfab.com/3d-models/masjid-wazir-khan-mosque-898e5d91049040e4a5fc7b0c97f75d23> | - | Unknown |
| Tarbela Dam, Mangla Dam | none found | none found | No - must be modelled |

- **Licence traps:** "royalty-free" marketplace licences (CGTrader, TurboSquid) generally forbid redistributing the source asset, and serving a GLB/3D Tiles to browsers is redistribution in practice; "editorial use only" is unusable for a product. Only CC0 / CC BY (with visible credit) / CC BY-SA (share-alike on the derived tiles) are safe. Hobby models also tend to be unscaled, ungeoreferenced and heavy - budget for clean-up, decimation, re-texturing and manual placement.
- **OSM Simple 3D Buildings (`building:part`, `roof:shape`, `height`):** no evidence was found either way for these landmarks; coverage could not be queried (**UNVERIFIED**). Expect partial or no `building:part` modelling for most of them. A one-line Overpass query per landmark settles it: `way["building:part"](around:400,<lat>,<lon>);out count;`.
- **Wikimedia Commons:** Commons accepts only STL for 3D; no STL of these landmarks surfaced in search (**UNVERIFIED**). Commons is, however, a good source of CC-licensed reference photos for manual modelling and for texture reference.
- **Google Photorealistic 3D Tiles** cannot be used as a modelling source (see `03-google-and-buildings.md`, ToS restrictions).

**What this means for the plan**

1. Assume **no landmark is production-ready from open sources**. The two CC BY candidates (Faisal Mosque, Mazar-e-Quaid) need a manual licence and quality check before being counted.
2. Best quality path: **our own drone photogrammetry** (section 3) for landmarks where flight permission is obtainable - drone operations near mosques, forts, military-adjacent sites and dams are restricted in Pakistan and need authorisation (regulatory detail not researched here).
3. Otherwise **hand-model** (Blender -> GLB -> placed as a glTF model or small tileset) from Commons photos and OSM footprints: Minar-e-Pakistan, Pakistan Monument, Faisal Mosque and Mazar-e-Quaid are geometrically simple enough for a modeller in days each; Badshahi Mosque and Lahore Fort are larger complexes (weeks).
4. **Dams (Tarbela, Mangla)** are terrain-scale earth/rock-fill structures: represent them through the DEM + imagery plus a simple procedural crest/spillway mesh generated from OSM `waterway=dam` geometry; no off-the-shelf model exists.
5. Add `building:part` data to OSM for the landmarks we model (benefits the generated LOD2 tier and the community).

---

## 6. Consolidated UNVERIFIED list

1. Existence, path and file name of a Pakistan-only Photon JSON/DB extract on `download1.graphhopper.com`, and the dump version string matching Photon 1.3.0.
2. Photon RAM/disk for a Pakistan-only database; `name:ur` coverage in OSM Pakistan.
3. Nominatim 5.3 API details and RAM/disk for a Pakistan import (nominatim.org unreachable).
4. OpenAddresses coverage for Pakistan (assumed negligible).
5. Geofabrik `pakistan-latest.osm.pbf` size; Valhalla and OSRM build time/RAM for it.
6. Exact Docker tag names on GHCR/Docker Hub (`valhalla-scripted:3.9.3`, `osrm-backend:v26.11.0`, `nodeodm:3.6.2`, `geodan/pg2b3dm:2.28.0`, `3dgi/tyler:0.4.1`, `postgis` image with SFCGAL >= 2.3).
7. OSRM v26.x breaking-change list (CHANGELOG retired); GitHub release publication dates for all tools (tag commit dates used instead).
8. Availability of any live/historical traffic feed for Pakistan.
9. ODM GPU acceleration scope beyond SIFT; field names inside `odm_report/stats.json`.
10. Mapillary Terms of Use sections 11-12 (API/bulk download/commercial terms); whether a reconstruction counts as an "adaptation" is a legal judgement.
11. CesiumJS rendering path for Gaussian splats (see `02-cesium.md`).
12. pg2b3dm compression support (Draco/meshopt/KTX2); survival of `EXT_structural_metadata` through a glTF-Transform post-pass; pg2b3dm performance on Pakistani data.
13. mago-3d-tiler attribute/metadata carry-through for vector extrusion.
14. Licence of the CGAL straight-skeleton package wrapped by npm `straight-skeleton`; polyskel/bpypolyskel licences and versions.
15. Every landmark-model row in section 5 (licence, quality, existence), OSM `building:part` coverage of the landmarks, and Wikimedia Commons STL availability.
16. Drone-flight regulation for landmark capture in Pakistan (not researched).
