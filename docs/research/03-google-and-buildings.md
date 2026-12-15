# 03 - Google Map Tiles API and building datasets (research, 2026-12-15)

Scope: (a) Google Maps Platform Map Tiles API (Photorealistic 3D Tiles, 2D satellite tiles); (b) open building datasets for Pakistan and the merge strategy.

## How to read this file

Verification levels used below:

- **[SHELL]** - confirmed today by a live request from the build sandbox (GCS / S3 listing, file header, PyPI, npm, GitHub raw).
- **[SEARCH]** - taken from web-search extracts of the official page named. The page itself could not be opened: `developers.google.com`, `cloud.google.com`, `docs.overturemaps.org`, `sites.research.google` and Azure blob hosts are not reachable from this session (neither shell nor fetch tool). Treat exact wording as paraphrase.
- **UNVERIFIED** - not confirmed from a primary source; do not build on it without checking.

Everything Google-policy-related is [SEARCH] at best. Before any contract or launch decision, a human should open the linked pages.

---

## A. Google Maps Platform - Map Tiles API

### A1. Bottom line for this project

1. **Pakistan very likely has no photorealistic 3D mesh.** Google's coverage table reportedly marks Pakistan's map tiles as 2D only and leaves the "Maps 3D" column empty [SEARCH, not read directly]. No source found names Karachi, Lahore, Islamabad/Rawalpindi or any Pakistani city as covered. Where there is no mesh, the tileset shows satellite imagery draped on terrain, without 3D buildings.
2. **Even where it exists, Google 3D tiles cannot feed our own pipeline.** No caching, no proxying/bulk download, no offline use, no measurement/analysis/object detection, no deriving geometry from the tiles [SEARCH].
3. Consequence: Google 3D Tiles is at most an optional, client-side, view-only layer. Pakistan's 3D buildings have to come from open footprints plus heights (section B).

### A2. Photorealistic 3D Tiles - endpoint and session rules

| Item | Value | Level |
|---|---|---|
| Root tileset | `GET https://tile.googleapis.com/v1/3dtiles/root.json?key=YOUR_API_KEY` | [SEARCH] |
| Format | OGC 3D Tiles, glTF tiles | [SEARCH] |
| Session | Generated automatically by the API. Child URIs returned contain a path plus `session=` parameter but not the key; a custom renderer must append `key=` itself. No `createSession` call is needed for 3D (it is needed for 2D and Street View). | [SEARCH] |
| Session length | "At least three hours" of tile requests per root request; after that a new root request is required (and billed). | [SEARCH] |
| Billing event | Root tileset request only. Renderer tile requests are not charged but are rate limited. | [SEARCH] |
| Console metrics | Root = method `GetRootTileset`; tiles = `GetFile`. Aggregate counts include unbilled tile requests. | [SEARCH] |
| Renderer requirement | Must be able to display copyright attribution. In CesiumJS set `showCreditsOnScreen: true`. | [SEARCH] |
| CesiumJS | `cesium` 1.148.1 on npm (registry modified 2026-12-02) [SHELL]. Helper name `Cesium.createGooglePhotorealistic3DTileset` is UNVERIFIED in this pass (not checked against 1.148 docs). | mixed |
| EEA | Photorealistic 3D Tiles and 2D satellite tiles return HTTP 403 for projects whose billing account has an EEA address. Relevant only if the billing entity is in the EEA. | [SEARCH] |

Sources: https://developers.google.com/maps/documentation/tile/3d-tiles , https://developers.google.com/maps/documentation/tile/create-renderer , https://developers.google.com/maps/documentation/tile/session_tokens , https://developers.google.com/maps/comms/eea/map-tiles

### A3. Pricing (post March 2025 model: per-SKU free monthly cap, no $200 credit)

All figures [SEARCH] from https://developers.google.com/maps/billing-and-pricing/pricing and https://developers.google.com/maps/billing-and-pricing/pricing-categories . USD, global (non-India) price list.

| SKU | Category | Billing unit | Free per month | First paid tier | Lowest listed tier |
|---|---|---|---|---|---|
| Photorealistic 3D Tiles | Enterprise | root tileset request | 1,000 | $6.00 per 1,000 | $2.40 per 1,000 (5,000,000+) |
| 2D Map Tiles (roadmap, satellite, terrain) | Essentials | tile request | 100,000 | $0.60 per 1,000 | $0.045 per 1,000 |
| Street View Tiles | Essentials | tile request | 100,000 | $2.00 per 1,000 | $0.20 per 1,000 |

- Intermediate 3D tiers reported: $5.10, $4.20, $3.30 per 1,000. 2D: $0.48, $0.36, $0.18. **Tier boundaries are UNVERIFIED** (the extracts were inconsistent about where each tier starts).
- That the price unit is "per 1,000 billable events" is the standard for this price list but was not shown in the extract: UNVERIFIED.
- Session-token (`createSession`) and viewport requests are not billed.
- A Cloud Console listing showing $0.60 per 1,000 for 3D is old and should be ignored.

Cost illustration (arithmetic on the rates above, first tier only):

- 3D: one root request per user session of up to 3 hours. 50,000 sessions/month = (50,000 - 1,000) / 1,000 x $6.00 = **$294/month**.
- 2D satellite: billed per tile. A 3D globe session easily loads several hundred tiles. 5,000,000 tiles/month = (5,000,000 - 100,000) / 1,000 x $0.60 = **$2,940/month** if everything were at the first tier (volume tiers would lower it). 2D tile count, not 3D, is the cost risk.

### A4. Quotas

| Quota | Value | Level |
|---|---|---|
| 3D root tileset requests | 10,000 per day per project | [SEARCH] |
| 3D renderer tile requests | 12,000 per minute per project | [SEARCH] |
| 2D tiles | 6,000 per minute per project | [SEARCH] |
| 2D tiles per day | **Conflict.** Release notes: default raised from 15,000 to 100,000 per day on 2026-05-21. Usage-and-billing page still says 15,000. Check the project's Quotas page in Cloud Console. | [SEARCH] |
| Bucket change | 2D and Street View quota buckets were split on 2026-02-10; old combined bucket removed 2026-03-16. | [SEARCH] |

10,000 root requests/day caps 3D at roughly 10,000 new sessions a day unless Google grants an increase. Release notes also mention the 3D quota being "significantly increased" without a figure: UNVERIFIED.

Sources: https://developers.google.com/maps/documentation/tile/usage-and-billing , https://developers.google.com/maps/documentation/tile/release-notes , https://developers.google.com/maps/faq

### A5. Policies and ToS restrictions

All [SEARCH] from https://developers.google.com/maps/documentation/tile/policies unless noted. The Service Specific Terms text was not retrieved.

| Topic | Rule as reported | Effect on us |
|---|---|---|
| Caching / storage | Must not pre-fetch, index, store or cache content except as the agreement expressly allows. Clients must honour `Cache-Control` (`max-age`, `stale-while-revalidate`, `must-revalidate`, `private`) and ETag. Bulk tile download is called out. No fixed "30 days" allowance was found: UNVERIFIED. | No Redis/disk tile cache, no self-hosting of Google tiles. |
| Proxying | No explicit clause found (UNVERIFIED). A caching proxy breaches the caching rule; `private` cache headers imply browser-only caching. | Call Google directly from the browser with an HTTP-referrer-restricted key. |
| Offline | Offline use is excluded. | None possible. |
| Analysis / measurement | Visualization only. Excluded: image analysis, machine interpretation, object detection/identification, geodata extraction or resale. Google blog FAQ (2023): programmatically reading and recording heights, distances, elevations from the 3D imagery is derivative and prohibited; tiles are not survey-grade. | No height extraction, no line-of-sight or flood analytics on Google mesh. |
| Derived geometry | Own 3D objects may be overlaid, provided they are not extracted, traced or derived (by hand or machine) from the tiles. | Our own buildings/markers on top are fine if sourced elsewhere. |
| Attribution | Per-tile copyright in glTF `asset.copyright`; aggregate, sort and display on one line for all tiles in view, plus Google Maps logo/attribution. 2D tiles: display the `copyright` string from the viewport/tile response. | Keep Cesium credits on screen. |
| Screenshots / video | Promotional videos of the built experience are allowed with attribution (Google blog). Print and general screenshot/video export by end users: UNVERIFIED. | Do not ship an "export image/video" feature over Google layers without legal review. |
| Mixing with non-Google maps | The "no use with any map" clause found applies to Street View Tiles under EEA terms. No equivalent global clause was found for 3D/2D tiles: UNVERIFIED. | Check before layering Google tiles under non-Google data. |

Older blog (2023, not the policy itself): https://cloud.google.com/blog/products/maps-platform/commonly-asked-questions-about-our-recently-launched-photorealistic-3d-tiles

### A6. Coverage in Pakistan

- Official list: https://developers.google.com/maps/coverage (country table with "Map Tiles 2D/3D" and "Maps 3D (JavaScript, Android, iOS)" columns). Related: https://developers.google.com/maps/documentation/javascript/3d/coverage and https://developers.google.com/maps/documentation/tile/3d-tiles-overview .
- What search extracts say about the Pakistan (PK) row: map tiles are marked 2D only; the Maps 3D column is empty (a dash). Geocoding, traffic, driving and walking directions are present. Extract was about 161 days old.
- Google's 3D docs: terrain is worldwide; 3D surface mesh exists only in highlighted areas; in regions without mesh (India is the example given) imagery is draped on terrain with no 3D buildings.
- Marketing figure: "over 2,500 cities in 49 countries". No list naming a Pakistani city was found.

**Explicit statement:** no evidence was found that Karachi, Lahore, Islamabad/Rawalpindi or any other Pakistani city has photorealistic 3D mesh coverage, and the official table reportedly shows none. This is [SEARCH], not a direct read of the table, so it remains **UNVERIFIED at primary-source level**.

Five-minute confirmation (needs a Map Tiles API key, costs one root request each): load `root.json` in CesiumJS over Karachi (24.86, 67.01), Lahore (31.55, 74.34), Islamabad (33.69, 73.05) and see whether buildings are mesh or flat imagery. Alternative: Google Earth web, Layers, "3D coverage".

### A7. Google 2D satellite tiles

| Item | Value | Level |
|---|---|---|
| Create session | `POST https://tile.googleapis.com/v1/createSession?key=KEY` with JSON `{"mapType":"satellite","language":"en-US","region":"PK"}` (mapType: `roadmap`, `satellite`, `terrain`) | [SEARCH]; exact body fields UNVERIFIED |
| Tile | `GET https://tile.googleapis.com/v1/2dtiles/{z}/{x}/{y}?session=TOKEN&key=KEY` | [SEARCH] |
| Session validity | Two weeks; `expiry` field in the response is authoritative | [SEARCH] |
| Price | 100,000 free tile requests/month, then $0.60 per 1,000 | [SEARCH] |
| Coverage | "250+ countries and territories"; Pakistan row has map tiles | [SEARCH] |
| Commercial display | It is a paid product intended for display inside customer applications, including third-party renderers, subject to attribution, no caching/offline, visualization only. The exact ToS clause permitting commercial display was not read: UNVERIFIED. | mixed |
| Self-hosting | Not possible (caching rule). Conflicts with the "self-hosted tiles" requirement. | [SEARCH] |

---

## B. Building datasets

### B1. Summary table

| Dataset | Version / date | Pakistan | Height | Licence | Format / access |
|---|---|---|---|---|---|
| Overture Maps buildings | release `2026-11-18.0`, schema v2.0.0 | Yes | Almost none in PK (see B2) | ODbL-1.0 | GeoParquet on S3 |
| Google Open Buildings v3 | inference May 2023; files dated 2023-06 | Yes | No (footprint + confidence) | CC BY 4.0 or ODbL 1.0 (user's choice) | CSV(.gz) with WKT on GCS |
| Google Open Buildings 2.5D Temporal v1 | annual 2016-2023 | Yes | **Yes, raster** | CC BY 4.0 or ODbL 1.0 | GeoTIFF on GCS; Earth Engine |
| Microsoft GlobalMLBuildingFootprints | last update 2026-11-12 | Yes | Height for Pakistan UNVERIFIED | CDLA-Permissive-2.0 | GeoJSONL (.csv.gz) on Azure |

### B2. Overture Maps buildings

**Release** [SHELL]: `https://overturemaps-us-west-2.s3.amazonaws.com/?list-type=2&prefix=release/&delimiter=/` lists only `release/2026-10-21.0/` and `release/2026-11-18.0/`. Older releases are removed from the bucket, so **pin the release and keep our own copy of the extract**. Releases are monthly; a December release may appear within days.

**Paths** [SHELL]:

- `s3://overturemaps-us-west-2/release/2026-11-18.0/theme=buildings/type=building/*.zstd.parquet` - 512 files, 277.6 GB (global)
- `s3://overturemaps-us-west-2/release/2026-11-18.0/theme=buildings/type=building_part/`
- Themes present: addresses, base, buildings, divisions, places, transportation.
- Azure mirror (`overturemapswestus2.blob.core.windows.net/release/...`): UNVERIFIED (host not reachable, not in search extracts).

**Schema of `building`** [SHELL]: `id, names, sources, level, height, min_height, is_underground, num_floors, num_floors_underground, min_floor, subtype, class, facade_color, facade_material, roof_material, roof_shape, roof_direction, roof_orientation, roof_color, roof_height, geometry (WKB), has_parts, version, bbox{xmin,xmax,ymin,ymax}`.
`sources[]` = `{property, dataset, license, record_id, update_time, confidence, between, provider, resource, version}`.

**Sources already merged** [SEARCH, https://docs.overturemaps.org/guides/buildings/ and release notes]: OpenStreetMap, Esri Community Maps, Google Open Buildings, Microsoft ML Buildings. Conflation priority reported: OSM, then Esri Community Maps, then high-precision Google Open Buildings (90% precision threshold per S2 cell), then Microsoft, then lower-precision Google. ML buildings are added only where they do not intersect a higher-priority building; matching uses IoU > 0.5. No overlap between sources. The 90% threshold and order come from 2023-2024 notes; current-release wording UNVERIFIED.

**Measured in Pakistan today** [SHELL, release 2026-11-18.0, bbox samples of about 6 x 6 km; rural 10 x 10 km]:

| Area (bbox W,S,E,N) | Buildings | OSM | Google Open Buildings | Microsoft | With `height` | With `num_floors` |
|---|---|---|---|---|---|---|
| Lahore 74.30,31.50,74.36,31.56 | 50,327 | 2,009 | 32,441 | 15,877 | 39 | 619 |
| Karachi 67.00,24.84,67.06,24.90 | 115,842 | 18,057 | 96,348 | 1,437 | 15 | 3,421 |
| Islamabad 73.02,33.66,73.08,33.72 | 25,593 | 3,034 | 15,764 | 6,795 | 6 | 26 |
| Rural Sindh 68.30,26.00,68.40,26.10 | 16,898 | 1 | 7,519 | 9,378 | 0 | 0 |

Findings:

- **Merging OSM + Google + Microsoft ourselves is redundant.** Overture already contains all three in every sample, de-duplicated, with a stable GERS `id`.
- **Heights are effectively absent in Pakistan** (under 0.1% of buildings; all from OSM). No Google or Microsoft row had a height in any sample. Height must come from elsewhere (B4).
- Provenance in sample rows: OSM `record_id` like `w1214659498@2`, source version `2026-11-01`; Google `record_id` is the plus code, `confidence` populated (for example 0.842), source version `2024-04-16`; Microsoft source version `2026-08-11`, no confidence, no record id. All rows carry `license: ODbL-1.0`.

**Extraction**

- `overturemaps` CLI: PyPI 2.1.2, uploaded 2026-12-11 [SHELL].
  `overturemaps download --bbox=60.87,23.63,77.84,37.10 -f geoparquet --type=building -r 2026-11-18.0 -o pk_buildings.parquet`
  Options [SHELL, `--help`]: `--bbox`, `-f geojson|geojsonseq|geoparquet`, `-t`, `-o`, `-r/--release`, `--stac/--no-stac`. Subcommands: `download`, `gers`, `releases`, `changelog`.
  **Gotcha [SHELL]:** 2.1.2 contacts `stac.overturemaps.org` even with `--no-stac -r <release>` and aborts if that host is blocked. The build/ETL network must allow it, or use DuckDB/pyarrow.
- pyarrow, no STAC needed [SHELL, this is what produced the table above; about 30 s per city bbox]:
  `ds.dataset('overturemaps-us-west-2/release/2026-11-18.0/theme=buildings/type=building/', filesystem=S3FileSystem(anonymous=True, region='us-west-2'))` then filter on `bbox.xmin < E and bbox.xmax > W and bbox.ymin < N and bbox.ymax > S`.
- DuckDB [SEARCH, https://docs.overturemaps.org/getting-data/duckdb/]:
  ```sql
  INSTALL spatial; LOAD spatial; INSTALL httpfs; LOAD httpfs; SET s3_region='us-west-2';
  COPY (
    SELECT id, sources, height, num_floors, class, subtype, geometry
    FROM read_parquet('s3://overturemaps-us-west-2/release/2026-11-18.0/theme=buildings/type=building/*', hive_partitioning=1)
    WHERE bbox.xmin < 77.84 AND bbox.xmax > 60.87 AND bbox.ymin < 37.10 AND bbox.ymax > 23.63
  ) TO 'pk_buildings.parquet';
  ```
- The bbox includes parts of India, Afghanistan, Iran, China. Clip afterwards in PostGIS with the Pakistan boundary (Overture `divisions` theme or equivalent). Which boundary to use for disputed areas is a product decision, not a data one.
- Pakistan building count for the whole country was not measured: UNVERIFIED. Expect tens of millions of rows.

**Licence:** ODbL 1.0 for the buildings theme (because of OSM). Attribution reported: OpenStreetMap contributors, Microsoft, Esri Community Maps contributors, Google Open Buildings; exact current wording UNVERIFIED (https://docs.overturemaps.org/attribution/). ODbL share-alike applies to a derived database we publicly distribute; rendered tiles are generally treated as a produced work needing attribution. Not legal advice.

### B3. Google Open Buildings v3 (polygons)

Bucket listing [SHELL] `gs://open-buildings-data/v3/`:

| Path | Content |
|---|---|
| `polygons_s2_level_4_gzip/<token>_buildings.csv.gz` | 333 files, one per S2 level-4 cell, with header |
| `polygons_s2_level_6_gzip_no_header/<token>_buildings.csv.gz` | level-6 cells, no header |
| `polygons_s2_level_4/` | uncompressed |
| `polygons_single_csv/r=3.2:sl=256M/all_buildings.csv` | one 466 GB file |
| `points_s2_level_4_gzip/`, `points_s2_level_6_gzip_no_header/` | centroids only |
| `score_thresholds_s2_level_4.csv` | per-cell confidence thresholds for 80/85/90% precision |

- HTTPS form: `https://storage.googleapis.com/open-buildings-data/v3/polygons_s2_level_4_gzip/391_buildings.csv.gz` (public, no auth) [SHELL].
- Columns [SHELL, file header]: `latitude,longitude,area_in_meters,confidence,geometry,full_plus_code`; geometry is WKT POLYGON in EPSG:4326.
- Threshold file columns [SHELL]: `s2_token,geometry,confidence_threshold_80%_precision,..._85%...,..._90%...,building_count_80%_precision,...,building_count,num_samples`.
- Level-4 cells whose footprint intersects Pakistan's bbox [SHELL, computed from the threshold file geometries]:

| Token | Lon range | Lat range | Buildings | .csv.gz |
|---|---|---|---|---|
| 38d | 67.4-73.5 | 32.4-38.8 | 13.5 M | 1.32 GB (Islamabad, Peshawar) |
| 38f | 73.5-79.4 | 33.4-39.5 | 4.7 M | 0.46 GB |
| 391 | 73.5-79.4 | 27.7-34.0 | 73.4 M | 7.19 GB (Lahore; mostly India) |
| 393 | 67.4-73.5 | 26.8-33.4 | 35.0 M | 3.38 GB |
| 395 | 67.4-73.5 | 21.0-27.7 | 33.1 M | 3.17 GB |
| 3eb | 61.3-67.4 | 20.1-26.8 | 3.3 M | 0.32 GB (Karachi) |
| 3ed | 61.3-67.4 | 25.6-32.4 | 3.0 M | 0.28 GB (Quetta) |
| 3ef | 55.5-61.3 | 24.3-31.1 | 500 | ~0 |
| 397 | 73.5-79.4 | 21.8-28.3 | 61.0 M | 5.89 GB (bbox overlap only; probably India only) |

  About 16 GB compressed without 397. Counts are per cell, not per country.
- Coverage: 58 M km2 across Africa, South Asia, South-East Asia, Latin America and the Caribbean [SEARCH].
- Licence: CC BY 4.0 **or** ODbL 1.0, user's choice [SEARCH, https://sites.research.google/open-buildings/]. Earth Engine: `GOOGLE/Research/open-buildings/v3/polygons`.
- Gotchas: imagery dates vary and are not per-building; no height; confidence must be thresholded per cell using the threshold file; Overture's copy is tagged source version 2024-04-16 and already applies the precision split.

**Use for us:** not needed as a separate ingest if we take Overture. Download only if we want low-confidence detections Overture dropped, or CC BY terms instead of ODbL.

### B4. Google Open Buildings 2.5D Temporal v1 - the height source

- Bucket [SHELL]: `gs://open-buildings-temporal-data/v1/geotiffs/<s2_token>_<YYYY>_06_30/tile_<id>.tif` and `gs://open-buildings-temporal-data/v1/manifests/<level2_token>_EPSG_<utm>_<YYYY>_06_30.json`.
- Years [SHELL]: 2016, 2017, 2018, 2019, 2020, 2021, 2022, 2023 (folders dated `_06_30`).
- **Pakistan is covered** [SHELL]: folders exist for all eight years for the cells containing Karachi (`3eb34`), Lahore (`39194`) and Islamabad (`38dfc`). Manifests for Pakistan: `39_EPSG_32642`, `39_EPSG_32643`, `3f_EPSG_32641`, `3f_EPSG_32642` (UTM zones 41N-43N).
- Grid [SHELL, manifest]: pixel 0.5 m (`scaleX 0.5`), UTM projection per manifest, tiles 25,000 x 25,000 px (12.5 km). The Islamabad cell for 2023 holds 45 tiles of 42 MB to 1.23 GB each. Download only the cells and years needed; whole-country, all-years is very large (total not measured).
- Effective resolution: 4 m, derived from Sentinel-2 [SEARCH, Earth Engine catalog English page; some translated pages say otherwise].
- Bands [SEARCH]: `building_fractional_count`, `building_height` (metres above terrain, roughly 0-100), `building_presence` (0-1 model confidence, uncalibrated, use for relative thresholding). Band order inside the GeoTIFF: UNVERIFIED (run `gdalinfo` on one tile).
- Earth Engine: `ee.ImageCollection("GOOGLE/Research/open-buildings-temporal/v1")`; image properties include imagery start/end time, inference time, S2 cell token [SEARCH; manifest confirms these properties].
- Licence: CC BY 4.0 or ODbL 1.0, user's choice [SEARCH].
- Sources: https://sites.research.google/gr/open-buildings/temporal , https://developers.google.com/earth-engine/datasets/catalog/GOOGLE_Research_open-buildings-temporal_v1
- Caveats: modelled from 10 m imagery, so heights are estimates suitable for visual extrusion and coarse classes, not engineering. Published accuracy figures were not retrieved: UNVERIFIED. Rasters are not aligned to Overture footprints; sample with a zonal statistic.

### B5. Microsoft GlobalMLBuildingFootprints

All [SHELL] from https://github.com/microsoft/GlobalMLBuildingFootprints README unless marked.

- 1.4 B buildings from Bing imagery 2014-2024 (Maxar, Airbus, IGN France; Vexcel in later updates). Latest update 2026-11-12: 30,108 tiles across 225 regions; buildings under 10 m2 removed; `height` and `confidence` are now `null` when not measured (previously `-1`) - breaking change for parsers that test for `-1`.
- Index: `https://bfppub.blob.core.windows.net/%24web/2026-11-12/dataset-links.csv`. Hosting moved on 2026-07-24 from `minedbuildings.z5.web.core.windows.net` (and in 2024-11 from `minedbuildings.blob.core.windows.net`); old URLs in tutorials are stale. Both Azure hosts are blocked from this sandbox, so the CSV was not opened: its columns (expected `Location, QuadKey, Url, Size, UploadDate`) and the `Pakistan` location label are UNVERIFIED.
- Partitioning: country plus Bing level-9 quadkey; files are `.csv.gz` but contain line-delimited GeoJSON. Properties: `height` (metres, mean of estimated height in the polygon), `confidence` (0-1, footprint detection only).
- Pakistan: 16 M buildings added 2022-11-16; 14 M footprint edits 2023-10-02. Neither entry mentions height estimates. Height coverage layer (`buildings-with-height-coverage.geojson`) could not be opened: **Microsoft height availability in Pakistan is UNVERIFIED**; all Microsoft-sourced Overture rows in our four samples had null height.
- Licence: CDLA-Permissive-2.0.
- Quadkeys for Pakistan: filter the CSV by location, or compute level-9 quadkeys for the bbox (for example with `mercantile`).

**Use for us:** not needed separately; Overture ingests it (source version 2026-08-11 in release 2026-11-18.0).

### B6. Recommended strategy

**Footprints: take Overture as the single source. Do not re-merge.**

1. Extract `building` and `building_part` for the Pakistan bbox from a pinned Overture release; clip to the boundary in PostGIS; keep `id` (GERS), `sources[1].dataset`, `sources[1].confidence`, `height`, `num_floors`, `class`, `subtype`, `has_parts`.
2. Store the extract ourselves. Only two releases stay on S3.
3. Refresh by replacing the whole table per release, keyed on GERS id; use `overturemaps changelog` for diffs if needed.

**Trust order for geometry** (already what Overture applies): OSM, Esri Community Maps, Google Open Buildings high precision, Microsoft, Google low precision. Keep `sources[1].dataset` as a quality flag; consider hiding or fading Google rows with low `confidence` at high zoom after visual QA.

**Heights (the real gap), per building, first available wins:**

1. Overture `height` (OSM-tagged).
2. Overture `num_floors` x assumed storey height (about 3 m; tune) - available for a few thousand buildings per city.
3. Zonal statistic of Open Buildings 2.5D Temporal 2023 `building_height` inside the footprint (median or a high percentile; mask with `building_presence`). This will supply nearly all heights.
4. Microsoft `height`, only if the Pakistan check shows it exists.
5. Default by class/area (for example 3-6 m) so nothing renders flat.

Store `height_m` plus `height_source` so the UI and any analysis can tell measured from estimated.

**Do not** derive heights or footprints from Google Photorealistic 3D Tiles or Google satellite tiles (policy, section A5).

**If we ever must merge manually** (for example to add a local government or survey dataset): insert it above OSM in priority, match by IoU > 0.5 or centroid-in-polygon within the same S2/quadkey cell, drop lower-priority matches, keep unmatched ones.

**Licensing result:** Overture (ODbL) + Open Buildings Temporal (CC BY 4.0 chosen, or ODbL) gives an ODbL-governed building database with attribution to OpenStreetMap contributors, Overture Maps Foundation, Google (Open Buildings), Microsoft and Esri Community Maps contributors.

---

## C. Open items

Blockers / decisions:

1. Google 3D mesh for Pakistan: reported absent; confirm with one keyed request per city (A6).
2. Google tiles cannot be self-hosted, cached, or analysed - incompatible with the self-hosted requirement except as an optional live overlay.
3. `overturemaps` CLI needs `stac.overturemaps.org`; the ETL host must allow it, or use DuckDB/pyarrow against S3.
4. Docs hosts to allow for a re-check: `developers.google.com`, `cloud.google.com`, `docs.overturemaps.org`, `sites.research.google`, `bfppub.blob.core.windows.net`.

UNVERIFIED list:

- Pakistan row of Google's coverage table (seen only through search extracts).
- Price tier boundaries for all Map Tiles SKUs; "per 1,000" unit wording.
- 2D daily quota default (15,000 vs 100,000); any raised 3D quota.
- Service Specific Terms wording: caching durations, proxying, print/screenshot/video export by end users, use with non-Google base maps, explicit commercial-display clause for 2D satellite tiles.
- `createSession` request body fields; CesiumJS helper name `createGooglePhotorealistic3DTileset` in 1.148.
- Overture Azure mirror URL; current-release wording of conflation order and 90% threshold; exact attribution string; total Pakistan building count.
- Open Buildings Temporal: GeoTIFF band order, published height accuracy, total size for Pakistan.
- Microsoft: `dataset-links.csv` columns and Pakistan label, Pakistan height coverage.
