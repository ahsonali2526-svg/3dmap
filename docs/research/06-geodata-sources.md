# 06 — Geodata sources and the self-hosting pipeline

Research date: 2026-12-15. Docs research only; no application code.

## How to read this file

Every fact carries a source tag:

- **[SHELL]** — checked directly from this session's shell (S3 bucket listings, `npm view`, PyPI JSON, `raw.githubusercontent.com`). Highest confidence.
- **[GH]** — read from a GitHub page through the fetch tool.
- **[SEARCH]** — taken from a web-search extract of the named primary page. The page itself could not be opened: in this session the fetch tool and the shell can only reach GitHub, npm/PyPI and `*.amazonaws.com`. Treat as "probably right, re-read the page before signing a contract".
- **UNVERIFIED** — could not be confirmed. Do not build on it without checking.
- **ESTIMATE** — my own arithmetic, with the inputs shown.

Hosts that were unreachable and must be opened by a human (or allowed in the network settings) to close the open items: `dataspace.copernicus.eu`, `mapterhorn.com`, `download.geofabrik.de` (connection reset), `www.geoboundaries.org`, `media.githubusercontent.com` (Git LFS), `data.humdata.org`, `pbs.gov.pk`, `data.worldpop.org`, `s2maps.eu`, `gibs.earthdata.nasa.gov`, `query.wikidata.org`, and all vendor pricing pages.

## Decisions this research supports

| Topic | Recommendation | Main open risk |
|---|---|---|
| Terrain source | Copernicus GLO-30 from `s3://copernicus-dem-30m` (257 tiles, 10.43 GB for the Pakistan bbox) | It is a surface model (DSM), not bare earth |
| Terrain format | Pre-built quantized-mesh, geographic tiling scheme, zoom 0–13, served to `CesiumTerrainProvider.fromUrl` | No open builder writes water masks; the main builder is old |
| Vertical datum | Convert EGM2008 → WGS84 ellipsoidal heights with GDAL + `us_nga_egm08_25.tif` before tiling | Exact GDAL command must be tested on one tile |
| OSM | Geofabrik Pakistan extract, ODbL | File size and timestamp not confirmed from here |
| Boundaries | Keep both geoBoundaries and COD-AB loadable; the user names the official set later | Neither has a division level; disputed-area geometry not inspected |
| Population | PBS census tables for totals; WorldPop R2025A 100 m for the grid | 1951–1998 provincial totals not confirmed |
| Climate | Köppen: Beck et al. 2023 (CC BY 4.0). Normals: CHELSA V2.1 (CC0) or TerraClimate (CC0). Not WorldClim | — |
| Imagery | Paid: Esri or MapTiler or Mapbox, proxied with a server-side key. Free base: Sentinel-2 cloudless **2016** only | Caching terms of all vendors not confirmed |
| Infrastructure dates | Global Dam Watch v1.0 (CC BY 4.0) + Wikidata (CC0) + OSM `start_date` | No single complete open dataset; motorway dates need manual curation |

---

## 1. Terrain

### 1.1 Copernicus GLO-30 on AWS Open Data

| Item | Value | Source |
|---|---|---|
| Bucket | `s3://copernicus-dem-30m`, region `eu-central-1`, public, no requester-pays flag listed | [SHELL] `awslabs/open-data-registry/datasets/copernicus-dem.yaml` |
| HTTPS base | `https://copernicus-dem-30m.s3.amazonaws.com/` | [SHELL] |
| STAC | `https://copernicus-dem-30m-stac.s3.amazonaws.com/` | [SHELL] registry yaml |
| Managed by | Sinergise. "Data … comes from Copernicus DEM 2021 release", source dataset `COP-DEM_GLO-30-DGED` | [SHELL] registry yaml, bucket `readme.html` |
| Update frequency | "None, except GLO-30 Public can be updated if the public tile list changes" | [SHELL] |
| Object date of the test tile | `Last-Modified: Mon, 09 May 2022` | [SHELL] |
| Tile index files | `tileList.txt` (26,450 tiles), `blacklist.txt` (25 withheld tiles), `grid.zip`, `readme.html` | [SHELL] |

**Tile naming** [SHELL, bucket readme]:

```
Copernicus_DSM_COG_[res]_[northing]_[easting]_DEM/Copernicus_DSM_COG_[res]_[northing]_[easting]_DEM.tif
  res      = 10 for GLO-30 (arc seconds, not metres); 30 for GLO-90
  northing = N33_00 / S50_00   (whole degrees, decimal part always 00)
  easting  = E073_00 / W125_00
```

Confirmed live tile: `https://copernicus-dem-30m.s3.amazonaws.com/Copernicus_DSM_COG_10_N33_00_E073_00_DEM/Copernicus_DSM_COG_10_N33_00_E073_00_DEM.tif` → HTTP 200, 42,735,028 bytes [SHELL].

Each tile folder also has `AUXFILES/` with `EDM` (editing mask), `FLM` (filling mask), `HEM` (height error), `WBM` (water body mask) GeoTIFFs and an `ACM.kml` [SHELL]. The `WBM` raster is the natural input for a water mask or for our own water polygons.

**Format** [SHELL, bucket readme]: Cloud-Optimized GeoTIFF, float, DEFLATE with `PREDICTOR=3`, internal tile 1024 × 1024, overviews by averaging. Height 3600 px per tile. Width depends on latitude: 3600 px for latitudes 0–50°, so **all Pakistan tiles are 3600 × 3600** (1 arc-second). One shared row and column was removed from the original 3601 × 3601 tiles.

**Coverage of the Pakistan bbox (60.8–77.9 E, 23.6–37.2 N)** [SHELL]:

- 270 one-degree cells (N23–N37 × E060–E077). **257 exist; total size of the 257 DEM files is 10.43 GB.**
- The 13 missing cells are all open Arabian Sea (N23 E060–E066, N24 E060–E065). The readme says "ocean areas do not have tiles, there one can assume height values equal to zero".
- **No tile in the bbox is on the withheld list.** `blacklist.txt` holds 25 tiles, all within N38–N41, E044–E049 (Armenia/Azerbaijan area).
- Conflict to be aware of: the Copernicus changelog reportedly lists a December 2023 release (2023_1) that opened Armenia, Azerbaijan and Moldova [SEARCH], while the AWS bucket still withholds those tiles [SHELL]. Irrelevant for Pakistan.

**Product facts**:

- It is a **DSM**: heights include buildings and tree canopy [SHELL, registry yaml]. Forest edges and dense city blocks appear as raised ground. There is no free global bare-earth model at 30 m with a comparably open licence that I verified (FABDEM is non-commercial: UNVERIFIED, not researched).
- Vertical datum **EGM2008 (EPSG:3855)**, horizontal WGS84 [SEARCH, Earth Engine catalogue entry for `COPERNICUS/DEM/GLO30`].
- Releases listed on the Copernicus page: 2019_1, 2020_1, 2021_1, 2023_1, 2024_1 (2024_1 added Spain infill) [SEARCH]. The AWS copy is the 2021 release [SHELL]. A newer release would have to come from the Copernicus Data Space Ecosystem (account needed): UNVERIFIED whether it changes anything over Pakistan.
- "Datasets will be maintained until 2026" [SEARCH]. What happens after 2026: UNVERIFIED.

**Voids** — The product is delivered void-filled (the `FLM` mask records which pixels were filled and from what source, and `EDM` which were edited) — existence of the masks is [SHELL]; that the fill is complete everywhere is UNVERIFIED. Steep Karakoram/Hindu Kush slopes are where radar DEMs are infilled from other sources, so quality there is lower. Pipeline rule: run `gdalinfo -stats` per tile, treat NoData and absent ocean tiles as 0 m (which then becomes the geoid height after datum conversion, see 1.3), and fill any remaining NoData with `gdal_fillnodata` before tiling, because `ctb-tile` does not handle nulls (1.4).

**Licence and attribution**

- "GLO-30 Public and GLO-90 are available on a free basis for the general public under the terms and conditions of the Licence" published on the Copernicus DEM page [SHELL, registry yaml and bucket readme]. Licence PDF: `https://documentation.dataspace.copernicus.eu/APIs/SentinelHub/Data/DEM/resources/license/License-COPDEM-30.pdf` [SEARCH].
- The licence grants non-exclusive rights "worldwide and without limitation in time" starting with reproduction [SEARCH]. Mapterhorn's catalogue summarises it as "COPERNICUS full, free and open license" [SHELL, `mapterhorn/source-catalog/glo30/metadata.json`]. **The exact wording on commercial use and redistribution of derived tiles was not read: UNVERIFIED.** It is widely redistributed commercially, but read the PDF once.
- Required notice when distributing or communicating the data [SEARCH]:
  > © DLR e.V. 2010-2014 and © Airbus Defence and Space GmbH 2014-2018 provided under COPERNICUS by the European Union and ESA; all rights reserved.
- Required notice for adapted or modified data (our terrain tiles are this case) [SEARCH]:
  > produced using Copernicus WorldDEM-30 © DLR e.V. 2010-2014 and © Airbus Defence and Space GmbH 2014-2018 provided under COPERNICUS by the European Union and ESA; all rights reserved.
- The licence also requires a sentence stating that the organisations in charge of the Copernicus programme are not liable for any use of the data. The exact sentence was cut off in the extract: UNVERIFIED wording.

### 1.2 Ways to serve terrain to CesiumJS

`02-cesium.md` already fixes the client contract: `CesiumTerrainProvider.fromUrl("/terrain")`, `layer.json`, `GeographicTilingScheme`, extensions `octvertexnormals`, `watermask`, `metadata`.

| Option | What it is | Status | Fit |
|---|---|---|---|
| **A. Pre-built quantized-mesh with Cesium Terrain Builder (`ctb-tile`)** | C++ tool; `ahuarte47/cesium-terrain-builder` branch `master-quantized-mesh` adds `-f Mesh`. Docker: `tumgis/ctb-quantized-mesh` or `ghcr.io/tum-gis/ctb-quantized-mesh` (amd64 + arm64). Apache-2.0. | Works but old: last image news 2023-08-06; `latest` image is Debian + **GDAL 2.4.0** [SHELL, repo README]. No versioned releases. | **Recommended baseline.** Native Cesium path, vertex normals for lighting, no client-side meshing cost. |
| **B. Python: `quantized-mesh-encoder` + `pydelatin`/`pymartini`** | Encoder only; you write the tiling loop. `quantized-mesh-encoder` 0.5.0 (2025-06-24, MIT); `pydelatin` 0.4.0 (2026-10-09); `pymartini` 0.6.0 (2026-10-12) [SHELL, PyPI]. Not on npm (404) [SHELL]. | Maintained (2026 releases of the meshers). | Good fallback, or to add what CTB lacks (water mask, `metadata` extension). More work: tiling, `layer.json`, edge stitching are ours. |
| **C. Raster DEM tiles (Terrarium / Terrain-RGB) + client meshing** | `@macrostrat/cesium-martini` 1.6.0 (ISC, npm modified 2026-01-19) meshes raster tiles in the browser with RTIN [SHELL]. | Maintained, small project, "no formal testing framework" per README. | Smallest pipeline (plain GDAL), one tileset also usable by MapLibre. Costs CPU on phones, no vertex normals. |
| **D. Mapterhorn** | Ready-made global Terrarium tiles built from GLO-30 (z0–12) plus national lidar. | Active (NLnet-funded). | Cheapest to adopt for option C. Geoid heights; no Pakistan-specific high-res source seen. |
| E. Cesium ion / World Terrain | Hosted. | — | Out of scope (ion-free decision in `02-cesium.md`). |
| F. `Cesium3DTilesTerrainProvider` | Experimental, terrain as 3D Tiles (noted in `02-cesium.md`). | No open builder found: UNVERIFIED. | Not now. |

**Option A details** — `ctb-tile` options on the `master-quantized-mesh` branch [GH]:

| Flag | Meaning |
|---|---|
| `-f Mesh` | Output quantized-mesh ("Chunked LOD mesh") instead of heightmap `Terrain` |
| `-C`, `--cesium-friendly` | Force creation of missing root tiles so CesiumJS accepts the set |
| `-N`, `--vertex-normals` | Write oct-encoded per-vertex normals (Mesh only) → `octvertexnormals` |
| `-l`, `--layer` | Write only `layer.json` |
| `-g`, `--mesh-qfactor <f>` | Multiplier on the geometric error used when simplifying (default 1.0; larger = coarser) |
| `-s`, `-e` | Start zoom (highest) and end zoom (lowest) |
| `-c`, `-m`, `-R` | Thread count, warp memory limit, resume without overwriting |
| `-p` | Profile, `geodetic` (default; what `CesiumTerrainProvider` needs) or `mercator` |

Commands from the tum-gis README [GH]:

```
gdalbuildvrt tiles.vrt *.tif
ctb-tile -f Mesh -C -N -o terrain tiles.vrt        # tiles
ctb-tile -f Mesh -C -N -l -o terrain tiles.vrt     # layer.json
```

Gotchas:

- **No water mask.** "At the moment all tiles are flagged as being of type 'land'" [GH]. So `globe.showWaterEffect` will not work from these tiles. Plan our own water polygons (from OSM or the `WBM` rasters), or generate masks in option B.
- **No `metadata` extension** flag was found in the option list [GH]: tile availability must come from `layer.json` `available` ranges. UNVERIFIED whether the branch writes them fully.
- **NoData is not handled**; nulls must be filled beforehand [GH, upstream README].
- **Integer overflow on large extents at low zooms** ("ERROR 1: Integer overflow : nSrcXSize=41494…") [SHELL, tum-gis README]. Workaround in the README: build the low zooms from a downsampled copy (`gdal_translate -outsize`), the high zooms from the full VRT. Pakistan's VRT is about 61,560 × 48,960 px, so expect this.
- Input should be reprojected to EPSG:4326 [GH]. GLO-30 already is.
- The image ships GDAL 2.4.0, which is too old for PROJ geoid GeoTIFF grids. Do the datum conversion (1.3) with a current GDAL (3.13.4 on PyPI, 2026-12-11 [SHELL]) in a separate step, and give CTB plain GeoTIFFs.
- Tile files are gzip-compressed on disk by default in CTB builds: UNVERIFIED for this fork. The server must send `Content-Encoding: gzip` if so, or tiles fail to parse. Check the first bytes (`1f 8b`) after the first build.

**Option C details** — `@macrostrat/cesium-martini` 1.6.0, checked in the published tarball [SHELL]:

- Exports: `MartiniTerrainProvider`, `MapboxTerrainProvider` (default), `DefaultHeightmapResource`, `MapboxTerrainResource`, `StretchedTilingScheme`, `WorkerFarmTerrainDecoder`, `rgbTerrainToGrid`.
- Provider options seen in the build: `resource`, `decoder`, `maxWorkers`, `minZoomLevel`, `fillPoles`, `minimumErrorLevel` (default 0.1), `detailScalar`, `ellipsoid`, `tilingScheme`. Resource options: `url`, `skipZoomLevels`, `skipOddLevels`, `tileSize`, `maxZoom`.
- The built-in decoder is **Mapbox Terrain-RGB** (`r*6553.6 + g*25.6 + b*0.1 - 10000`). There is no Terrarium string in the build; `rgbTerrainToGrid(png, decodeRgb)` accepts a custom decode function, so Terrarium (`r*256 + g + b/256 - 32768`) needs a custom decoder. The Terrarium formula is from memory of the Tilezen spec: UNVERIFIED here.
- **Gotcha:** it lists `cesium ^1.137.0` under `dependencies`, not `peerDependencies`. With our `cesium` 1.148.1 [SHELL] the ranges overlap, but force a single copy (`overrides`/`dedupe`) or two Cesium builds end up in the bundle.
- It also depends on a git fork of `@mapbox/martini` (`git+https://github.com/davenquinn/martini.git`), which needs git access at install time in CI.

**Option D — Mapterhorn** [SHELL repo README, GH, SEARCH]:

- Tile URL `https://tiles.mapterhorn.com/{z}/{x}/{y}.webp`, `encoding: terrarium`, `tileSize: 512` [SHELL, repo README].
- Planet archive `https://download.mapterhorn.com/planet.pmtiles`; zoom ≤ 12 lives in the planet file, higher zooms in per-region zoom-6 bundles [SEARCH, Protomaps blog and community write-ups]. Global size reported around 350 GB by a third party [SEARCH].
- Base layer is Copernicus GLO-30 for z0–12 [SEARCH]; the catalogue entry `glo30` names AWS Open Data and OpenTopography as the access route, `access_year` 2025 [SHELL].
- Code BSD-3-Clause; data "various open-data sources", list at `mapterhorn.com/attribution` [SHELL]. **Licence terms of the hosted tiles and usage limits of `tiles.mapterhorn.com`: UNVERIFIED** (site unreachable). Over Pakistan the only source seen is GLO-30, so the Copernicus notice applies in any case.
- **Vertical datum of the tiles: UNVERIFIED.** Nothing found says the pipeline converts to ellipsoidal heights; assume geoid (EGM2008) heights, which is what MapLibre users expect and wrong for Cesium by the geoid undulation.
- A Pakistan extract with `pmtiles extract … --bbox=60.8,23.6,77.9,37.2` (go-pmtiles) should work on the planet file: UNVERIFIED (not run; `pmtiles` JS reader is 4.5.0 on npm [SHELL]).

**Legacy alternative:** AWS Terrain Tiles (Tilezen Joerd), `https://elevation-tiles-prod.s3.amazonaws.com/terrarium/{z}/{x}/{y}.png`, 256 px. Still online (HTTP 200) but the sample object dates from 2017-11-18 [SHELL]; mixed-source licence list at `tilezen/joerd/docs/attribution.md`. Mapterhorn positions itself as its replacement [SHELL, Mapterhorn README]. Not recommended.

### 1.3 Vertical datum: EGM2008 geoid → WGS84 ellipsoid

- Cesium terrain heights are metres above the **WGS84 ellipsoid**; quantized-mesh heights are ellipsoidal, and geoid-referenced sources must be converted first [SEARCH, Cesium community answers and the quantized-mesh notes]. `02-cesium.md` should be read with this in mind: every height we place (buildings, labels, 3D Tiles) must use the same reference as the terrain.
- GLO-30 heights are orthometric, EGM2008 (EPSG:3855) [SEARCH].
- Relation: `h_ellipsoid = H_EGM2008 + N`, where N is the geoid undulation. Over Pakistan N is negative and tens of metres in size, so unconverted terrain sits tens of metres too high relative to anything positioned with GNSS/ellipsoidal heights. Exact range over Pakistan: UNVERIFIED (compute from the grid).
- Grid: **`us_nga_egm08_25.tif`** in PROJ-data — EGM2008, 2.5-arc-minute, GeoTIFF converted from GTX, **Public Domain**, "transforms physical heights to WGS84 ellipsoidal heights" [SHELL, `OSGeo/PROJ-data/us_nga/us_nga_README.txt`]. Fetch with `projsync --file us_nga_egm08_25.tif` or from the PROJ CDN, or set `PROJ_NETWORK=ON`: command names UNVERIFIED here.
- Conversion (to be tested on one tile before the full run; the form is the documented one but I did not execute it):

  ```
  gdalwarp -s_srs EPSG:4326+3855 -t_srs EPSG:4979 -r bilinear \
           -of COG -co COMPRESS=DEFLATE -co PREDICTOR=3 in.tif out_ellipsoid.tif
  ```

  PROJ operation EPSG:9704 is the `vgridshift` on this grid [SEARCH, epsg.io].
- Known traps [SEARCH, gdal-dev threads]: if the grid file is missing, GDAL silently applies **no** vertical shift or errors with "Cannot open egm08_25.gtx"; one user saw `gdalwarp` output unchanged while `gdaltransform` worked. **Acceptance test:** pick a known point, compare input and output pixel values, and require a difference equal to N (non-zero).
- Ocean: absent tiles mean 0 m orthometric. After conversion sea level is at N metres ellipsoidal, not 0. Build the sea as a constant-0 raster *before* the datum shift so it is shifted too; otherwise the coast shows a step.
- Alternative if we choose not to convert (option C/D with geoid tiles): offset everything else by −N instead. Not recommended; it breaks interoperability with any other 3D Tiles.

### 1.4 Size and build-time estimates (Pakistan bbox)

Resolution logic: in Cesium's geographic scheme a level-z tile spans 180/2^z degrees and carries about 65 samples per side.

| Level | Tile span | Sample spacing | Tiles in bbox |
|---|---|---|---|
| 10 | 0.1758° | ~306 m | 7,722 |
| 11 | 0.0879° | ~153 m | 30,576 |
| 12 | 0.0439° | ~76 m | 120,900 |
| 13 | 0.0220° | ~38 m | 482,980 |
| **0–13 total** | | | **644,834** |

[ESTIMATE, computed for bbox 60.8–77.9 E, 23.6–37.2 N]

- **Zoom 13 is the right maximum for 30 m data**: 38 m spacing matches the source. Zoom 14 would only interpolate and quadruple the tile count.
- Output size: at an assumed 10–30 kB per mesh tile with normals, **about 6–20 GB for zoom 0–13** [ESTIMATE; the per-tile size is an assumption, not measured]. Clipping to the national boundary plus a buffer instead of the full bbox removes roughly half (Pakistan's land is under half of the bbox).
- Source download: 10.43 GB [SHELL]. Working space for converted COGs: about the same again.
- Build time: **UNVERIFIED** — no published benchmark found. Planning figure: a few hours on a 16-core machine for the full run; measure on a 1° × 1° sample first and scale by tile count.
- Raster alternative (Terrarium, Web Mercator, 512 px): z11 = 33 m/px, z12 = 16.5 m/px at 30° N. Tiles in bbox: z10 2,300; z11 9,009; z12 35,476; **47,616 for z0–12** [ESTIMATE]. At an assumed ~100–200 kB per 512 px WebP tile in mountains this is on the order of 5–10 GB [ESTIMATE, assumption-based].

### 1.5 Terrain recommendation

1. Download the 257 tiles; build a VRT; add a 0 m ocean fill; convert to EPSG:4979 heights with current GDAL; fill NoData.
2. Build quantized-mesh zoom 0–13 with `ctb-tile -f Mesh -C -N` (low zooms from a downsampled copy), write `layer.json`, serve statically with correct `Content-Encoding`.
3. Handle water separately (no water mask from CTB).
4. Keep option B (Python encoder) as the fallback if CTB's age becomes a problem, and option C/D as the quick-start path for early development — with the datum caveat written into the code.

---

## 2. OpenStreetMap — Geofabrik Pakistan extract

| Item | Value | Source |
|---|---|---|
| URL | `https://download.geofabrik.de/asia/pakistan-latest.osm.pbf` (page `…/asia/pakistan.html`, checksum `….osm.pbf.md5`, daily diffs `…/asia/pakistan-updates/`) | URL pattern [SEARCH]; **not confirmed live**: two attempts from the shell ended in "connection reset by peer" after the proxy CONNECT, not a 403 |
| File size | **UNVERIFIED** | Geofabrik page not reachable; search returned only the Asia file (15.3 GB) |
| Update frequency | Daily | [SEARCH] |
| Machine-readable index | `https://download.geofabrik.de/index-v1.json` | [SEARCH] |
| Licence | Open Database License (ODbL) 1.0 — "All OpenStreetMap derived data on the download server is licensed under the Open Database License 1.0" | [SEARCH, Geofabrik] |
| Extract boundary | Geofabrik cuts by its own polygon. Whether it includes AJK and Gilgit-Baltistan: **UNVERIFIED** — check `pakistan.poly` before relying on coverage of the north |

**ODbL implications when merging with other data** [SEARCH, OSMF Community Guidelines on osmfoundation.org]:

- **Attribution:** "© OpenStreetMap contributors" with a link to the licence, visible on the map. Exact OSMF attribution-guideline wording: UNVERIFIED (not re-read).
- **Produced Work:** rendered tiles, images and a 3D scene are a Produced Work. We may license them as we like, but must attribute, and must offer the underlying derived database (or the method to recreate it) on request.
- **Collective Database** (guideline endorsed 2016-06-17): OSM and non-OSM datasets kept side by side stay independent, and share-alike covers only the OSM part, provided each data type in a region is all-OSM or all-non-OSM and the datasets do not reference each other.
- **Horizontal Layers** (endorsed 2014-06-06): layers of different feature types can be mixed freely. If a non-OSM layer of the **same feature type** is used to fill gaps in OSM (their example: restaurants added only where OSM has none), that non-OSM layer must be shared under ODbL.
- **Derivative Database:** conflating, deduplicating or correcting OSM features against another dataset in PostGIS makes a derivative database; if used publicly, it must be offered under ODbL.

Practical rules for our PostGIS schema:

- Keep OSM-derived tables in their own schema with provenance columns; never write PBS, HDX, Copernicus or licensed vendor data into them.
- Buildings: `03-google-and-buildings.md` covers the merge. Any "use dataset X where OSM has no building" logic falls under the Horizontal Layers rule, so dataset X must be ODbL-compatible and the merged layer is shareable on request.
- geoBoundaries ADM0 and ADM3 for Pakistan are themselves ODbL (section 3), so they carry the same duties.
- Never trace or derive OSM-style data from Google, Mapbox, Esri or MapTiler imagery beyond what each licence permits (their terms are separate from ODbL).

---

## 3. Administrative boundaries

### 3.1 geoBoundaries (gbOpen), Pakistan

All rows are from `releaseData/geoBoundariesOpen-meta.csv` on the repository's `main` branch [SHELL]. Build date in the file: **Dec 12, 2023**; source-data update date Jan 19, 2023. Repository releases are listed up to 6.0.0 (2023-09-14) [SEARCH].

| Level | boundaryID | Type | Units | Year represented | Source | Licence |
|---|---|---|---|---|---|---|
| ADM0 | PAK-ADM0-80972501 | country | 1 | 2017 | OpenStreetMap, Wambacher | **ODbL 1.0** |
| ADM1 | PAK-ADM1-70912109 | Province | 7 | 2019 | "geoBoundaries, Wikipedia" (Wikimedia Commons file) | **Public Domain** |
| ADM2 | PAK-ADM2-60131773 | Districts | **126** | 2019 | "geoBoundaries, Wikipedia" | **Public Domain** |
| ADM3 | PAK-ADM3-9618217 | Tehsil | 554 | 2017 | Pathways Data Pvt. Ltd. / PBS census | **ODbL 1.0** |
| ADM4 | — | — | — | — | not present (404) | — |

- API: `https://www.geoboundaries.org/api/current/gbOpen/PAK/ADM1/` (also `ADM0`, `ADM2`, `ADM3`, or `ALL`). Returns JSON with download links for full and simplified geometry [SEARCH]. Blocked from this session (HTTP 403 at the proxy), so field names such as `gjDownloadURL` / `simplifiedGeometryGeoJSON` are UNVERIFIED.
- GitHub paths [SHELL]: `https://github.com/wmgeolab/geoBoundaries/raw/main/releaseData/gbOpen/PAK/ADM1/geoBoundaries-PAK-ADM1.geojson`, `…_simplified.geojson`, `…-metaData.json`, `…-all.zip`. The files are **Git LFS** objects: `raw.githubusercontent.com` returns a 3-line LFS pointer, and the real bytes come from `media.githubusercontent.com`. A build script must follow the `github.com/.../raw/...` redirect or use the API URLs. The metadata CSV pins static links to commit `4004e96`.
- gbHumanitarian and gbAuthoritative have **no Pakistan row** in their metadata CSVs [SHELL] — only gbOpen exists for PAK.
- **Gotchas:** the ADM2 layer has only 126 districts and is drawn from a Wikipedia map, so it is coarse and does not match the current district list (COD-AB has 160; the 2023 census used more). The four levels come from three different sources, so they do **not nest cleanly** (ADM0 from OSM will not share edges with ADM1 from Wikipedia). Licences differ by level.

### 3.2 OCHA HDX COD-AB Pakistan (`cod-ab-pak`)

All [SEARCH] (HDX page and library mirrors of its metadata); the page itself was unreachable.

| Item | Value |
|---|---|
| Page | `https://data.humdata.org/dataset/cod-ab-pak` |
| Levels | Admin 0–3. Admin 1: **7** "Province or Territory". Admin 2: **160** districts. Admin 3: **577** tehsils |
| Licence | **Creative Commons Attribution for Intergovernmental Organisations (CC BY-IGO)** |
| Source / contributors | Listed as World Food Programme (SDI) in one mirror; P-codes trace to a district dataset from the Pakistan census organisation; QA by OCHA; vetting and services by ITOS |
| Dates | Dataset date range 2022-09-09 to 2024-09-27; "reviewed for accuracy and necessary changes in September 2024"; noted as "requires improvements"; expected update frequency yearly |
| Kashmir | A line-type code is documented as "Approximate 'Line of Control' in Jammu and Kashmir" |
| Related | An edge-matched variant (COD-EM) exists for cartography; it "does not replace the authoritative COD-AB". Population companion: `cod-ps-pak` |

Exact file names, the current version date, and the full caveat text: UNVERIFIED.

### 3.3 Divisions

**Neither dataset has a division level** (the tier between province and district). geoBoundaries goes Province → District → Tehsil [SHELL]; COD-AB goes Province/Territory → District → Tehsil [SEARCH]. Whether COD-AB carries a division *attribute* column on districts: UNVERIFIED.

To get divisions we must dissolve districts using a district-to-division lookup. Sources for the lookup: the PBS 2023 census tables, which are organised province → division → district (structure UNVERIFIED from here), or OSM (`admin_level` scheme for Pakistan per the OSM wiki: UNVERIFIED, not checked). Division boundaries have changed often, so the lookup needs an as-of date.

### 3.4 Disputed areas — what each dataset shows

Stated factually; the user will name the official dataset later. I could **not open either geometry** (LFS and HDX hosts unreachable), so the items below are limited to what the metadata shows.

| Area | geoBoundaries gbOpen | COD-AB |
|---|---|---|
| Azad Jammu & Kashmir, Gilgit-Baltistan | ADM1 has 7 units, which is consistent with 4 provinces + Islamabad Capital Territory + AJK + GB. **Unit names not read: UNVERIFIED.** ADM0 is the OSM/Wambacher country polygon, i.e. OSM's on-the-ground-control convention; whether that polygon includes AJK/GB: UNVERIFIED | Admin 1 has 7 "Province or Territory" units, same reading. Names UNVERIFIED |
| Line of Control | Not represented as a distinct line type (polygon-only product): UNVERIFIED | Carried as a separate, explicitly "approximate" line type |
| Indian-administered Jammu & Kashmir / Ladakh | Expected to be outside the PAK polygon (de facto convention): UNVERIFIED | Expected outside, following UN practice of showing Jammu and Kashmir status as not agreed: UNVERIFIED |
| Siachen / Aksai Chin / Shaksgam | UNVERIFIED | UNVERIFIED |
| Sir Creek | UNVERIFIED (difference would be a few km of coastline) | UNVERIFIED |
| Junagadh / Manavadar | Not expected in either (neither follows the Survey of Pakistan 2020 political map): UNVERIFIED | Same |

Neither dataset follows the official Survey of Pakistan political map (August 2020), which shows all of Jammu & Kashmir, Sir Creek and Junagadh as Pakistani territory or claims. If the user requires that depiction, the ADM0 outline has to come from an official Pakistani source and the international-boundary layer must be a separate, swappable layer. **Design consequence:** store the country outline, the Line of Control and the claim areas as independent layers with a `source` and `depiction` attribute, not baked into the province polygons. Also note that vendor basemaps and imagery labels (Google, Esri, Mapbox, MapTiler) each apply their own boundary depiction, which may vary with the viewer's country (Google's `region` parameter is noted in `03-google-and-buildings.md`).

---

## 4. Population

### 4.1 Census totals

National totals, censuses of Pakistan (present-day territory; 1951 and 1961 figures are the West Pakistan part):

| Census | Population | Status |
|---|---|---|
| 1951 | **33,740,167** | [SEARCH] PBS yearbook table gives 33.74 million; exact figure from a Wikipedia table citing PBS. Another official series (State Bank handbook) prints 33.82 million — conflict noted |
| 1961 | **42,880,378** | [SEARCH] same sources (42.88 million in PBS table) |
| 1972 | **65,309,340** | [SEARCH] (65.31 million) |
| 1981 | **84,253,644** | [SEARCH] (84.25 million) |
| 1998 | **132,352,279** | [SEARCH] (132.35 million) |
| 2017 | **207,684,626** (final) | [SEARCH] Final results approved by the Council of Common Interests in April 2021: 207.68 million, against 207.77 million provisional (Aug 2017). Exact provisional figure 207,774,520: UNVERIFIED |
| 2023 | **241,499,431** | [SEARCH] PBS: "241.49 million"; exact figure from PBS-based reporting. A Wikipedia table prints 241,492,917 — conflict, prefer the PBS file |

The user's expectations hold: about 33.7 million in 1951 and about 241.5 million in 2023.

**Territory covered:**

- 2017 and 2023 headline totals **exclude Azad Jammu & Kashmir and Gilgit-Baltistan** [SEARCH: stated for both]. They cover Punjab, Sindh, Khyber Pakhtunkhwa (with the former FATA merged in), Balochistan and Islamabad Capital Territory.
- Figures including AJK and GB appear in secondary sources: 213.2 million for 2017 and 247,541,947 for 2023 [SEARCH, Wikipedia]. That these are exactly "headline + AJK + GB": UNVERIFIED.
- 1951–1998: the series is for the four provinces, FATA and Islamabad; whether AJK/GB are excluded in each of those censuses is the standard convention but **UNVERIFIED** here.
- Any choropleth that shows AJK/GB polygons next to these totals needs an explicit "not included in census total" state.

**Provincial totals**, millions [SEARCH, PBS Provincial Census Report 2023 – Sindh, comparative table]:

| | 2017 | 2023 |
|---|---|---|
| Punjab | 109.98 | 127.68 |
| Sindh | 47.85 | 55.69 |
| Khyber Pakhtunkhwa | 35.50 | 40.85 |
| Balochistan | 12.34 | 14.89 |
| Islamabad (ICT) | 2.01 | 2.36 |
| Sum | 207.68 | 241.47 (rounding; headline 241.50) |

Shares reported by PBS: Punjab 60.9% in 1951 → 52.9% in 2023; Sindh 17.9% → 23.1%; Balochistan 3.5% → 6.2% [SEARCH, PBS National Census Report 2023]. Average annual growth 2017–2023: 2.55% [SEARCH].

**Provincial totals for 1951, 1961, 1972, 1981, 1998: UNVERIFIED.** A search for the full table did not return it. It is in the PBS National Census Report 2023 (a "population since 1951" table) and in the PBS Statistical Yearbook population chapter; someone with access to pbs.gov.pk must transcribe it. Note that province boundaries changed (FATA merged into KP in 2018; Islamabad was carved out before 1981), so the series needs a stated territorial basis.

### 4.2 Where to download

| What | Where | Source |
|---|---|---|
| 2023 detailed results, Excel | `https://www.pbs.gov.pk/result-excel/` — Table 1 "Area, population by sex, sex ratio, population density, urban proportion, household size and annual growth rate", national, province-wise and district-wise | [SEARCH] |
| 2023 detailed results, PDF | `https://www.pbs.gov.pk/node/1744` | [SEARCH] |
| 2023 National / Provincial / District Census Reports | `https://www.pbs.gov.pk/wp-content/uploads/2020/07/National-Census-Report-2023.pdf`; provincial e.g. `…/sites/default/files/population/2023/reports/Provincial%20Census%20Report%202023-Punjab.pdf`; district e.g. `…/District%20Census%20Report%202023-Islamabad.pdf`; Key Findings `…/population/2023/Key_Findings_Report.pdf` | [SEARCH] |
| 2017 final results | Table 1 national: `https://www.pbs.gov.pk/sites/default/files/population/2017/tables/pakistan/Table01n.pdf`; district-wise per province, e.g. `…/population/2017/punjab_district_wise.pdf` (2017 and 1998 by district); index `…/population/2017/contents_final.pdf`; archive page `https://www.pbs.gov.pk/censusarchive/` | [SEARCH] |
| HDX population COD | `https://data.humdata.org/dataset/cod-ps-pak` — source PBS; files include a 2017 statistics spreadsheet, admin 0–2 CSVs (Oct 2022) and admin 0–3 JSON (Jun 2023). P-coded to match COD-AB. **Whether it holds 2023 census counts, and its licence: UNVERIFIED** | [SEARCH] |
| R package with 2017 tables | `PakPC2017` on CRAN | [SEARCH] |

Gotchas: the 2017 tables are PDF only (need extraction and checking); the PBS site has moved content between `/sites/default/files/…`, `/node/…` and `/wp-content/uploads/…` paths, so pin downloaded copies with checksums in our repo's data manifest. PBS data licence / reuse terms: **UNVERIFIED** — no licence statement was found; treat as "official statistics, cite PBS" and ask if redistribution of the raw tables matters.

### 4.3 WorldPop gridded population

| Item | Value | Source |
|---|---|---|
| Latest product | **Global2, release R2025A v1** — annual 2015–2030, constrained to settlement, adjusted to national totals | [SEARCH, WorldPop release statement and Earth Engine catalogue] |
| Resolution | 100 m (3 arc-second) and 1 km | [SEARCH] |
| Status | Described by WorldPop as an **alpha** release that "may change over the coming year" | [SEARCH] |
| Licence | **CC BY 4.0** | [SEARCH] |
| DOI | 10.5258/SOTON/WP00839 | [SEARCH] |
| Listing | `https://hub.worldpop.org/geodata/listing?id=135` (individual countries, 100 m, R2025A v1) | [SEARCH] |
| Directory | Age/sex: `https://data.worldpop.org/GIS/AgeSex_structures/Global_2015_2030/R2025A/<year>/PAK/v1/100m/constrained/` (file pattern e.g. `pak_T_Under_18_2025_CN_100m_R2025A_v1.tif`). Totals: expected at `https://data.worldpop.org/GIS/Population/Global_2015_2030/R2025A/<year>/PAK/v1/100m/constrained/` — **exact total-population file name UNVERIFIED** | [SEARCH] |
| Older, stable | 2000–2020 unconstrained and 2020 constrained (UN-adjusted) | UNVERIFIED paths, not researched |

Gotchas: gridded values are modelled, so they will not sum to PBS district totals; WorldPop's Pakistan extent and its treatment of AJK/GB follow its own boundary mask (UNVERIFIED); for years before 2015 (the history slider) there is no R2025A layer — use census totals by district instead of a grid.

---

## 5. Climate

### 5.1 Köppen-Geiger

| Item | Value | Source |
|---|---|---|
| Dataset | Beck et al. (2023), "High-resolution (1 km) Köppen-Geiger maps for 1901–2099 based on constrained CMIP6 projections", *Scientific Data* 10, 724. This is **Version 2** of the Beck maps | [SEARCH] |
| Licence | **CC BY 4.0** ("The data and code are released under the CC BY 4.0 license") | [SEARCH, authors' page] |
| Download | figshare record 21789074, archive `koppen_geiger_tif.zip` (contains `legend.txt` mapping values to class symbols and colours); also `www.gloh2o.org/koppen` | [SEARCH] |
| Content | Historical periods and future scenario periods, at 1 km and coarser, with confidence layers. Exact period list (e.g. 1901–1930 … 1991–2020) and file names: UNVERIFIED | |

Useful for the history slider: the multi-period historical maps give a ready-made climate-zone time series.

### 5.2 Rainfall and temperature normals

| Dataset | Resolution / period | Licence | Commercial use | Source |
|---|---|---|---|---|
| **WorldClim 2.1** | ~1 km, 1970–2000 normals | "Freely available for academic use and other non-commercial use. **Redistribution or commercial use is not allowed without prior permission.**" | **No** | [SEARCH, worldclim.org/about] |
| **CHELSA V2.1 climatologies** | ~1 km, 1981–2010 | **CC0 1.0** per the CHELSA dataset pages (climatologies, monthly, daily) | **Yes**, no attribution legally required (cite anyway) | [SEARCH, chelsa-climate.org]. One Swiss portal lists different wording ("CommercialAllowed-ReferenceNotRequired"), consistent in effect |
| **TerraClimate** | ~4 km (1/24°), monthly 1958 onward | **CC0 / public domain** per the Earth Engine catalogue | **Yes** | [SEARCH]. **Caveat:** it is built on the WorldClim climatology plus CRU/JRA anomalies; the catalogue still labels it CC0. If legal certainty matters, prefer CHELSA |
| **ERA5-Land** | ~9 km (0.1°), hourly/monthly 1950 onward | Copernicus licence, labelled by ECMWF as "CC BY (only attribution requested)". Required credit: "Generated using Copernicus Climate Change Service information [year]" / "contains modified Copernicus Climate Change Service information", plus a no-liability statement | **Yes** | [SEARCH, ECMWF dataset record]. Whether the CDS has formally switched the dataset to CC BY 4.0: UNVERIFIED |

Recommendation: CHELSA V2.1 for the static normals layers (best resolution in mountain terrain and the cleanest licence), ERA5-Land monthly means for any time series or decadal change, Beck 2023 for climate zones. Do not use WorldClim. Download URLs and file names for CHELSA (e.g. bio1/bio12, monthly `tas`/`pr` 1981–2010): UNVERIFIED — take them from `chelsa-climate.org/downloads`.

---

## 6. Satellite imagery and land cover

### 6.1 Commercial imagery with a server-side key

Google 2D satellite tiles are covered in `03-google-and-buildings.md` (A7); the row below repeats the headline only.

| Provider | Endpoint we would use | Free tier | Paid price | Max zoom | Caching / proxy terms | Sources |
|---|---|---|---|---|---|---|
| **Google Map Tiles API, 2D satellite** | `POST https://tile.googleapis.com/v1/createSession` then tile requests with session token (see 03) | 100,000 tile requests/month | $0.60 per 1,000, falling to $0.48 / $0.36 / $0.18 / $0.045 at volume | UNVERIFIED for Pakistan | Governed by Map Tiles API policies; caching beyond HTTP headers not allowed is the usual rule: UNVERIFIED | [SEARCH]; 03 doc |
| **Mapbox Satellite (Raster Tiles API)** | `https://api.mapbox.com/v4/mapbox.satellite/{z}/{x}/{y}.jpg?access_token=…` (pattern seen for `mapbox.terrain-rgb` in the cesium-martini source [SHELL]; satellite tileset id UNVERIFIED). Always served as JPEG | 750,000 tile requests/month | $0.25 per 1,000 (750,001–2,000,000), then $0.20, then $0.15 | UNVERIFIED | Default headers: device cache 12 h, CDN 5 min. A 2021 third-party licence for Mapbox tiles says "may not redistribute Map Tiles, including from a cache or by proxying" and forbids tracing from satellite imagery. **Current Product Terms on proxying and on use outside Mapbox SDKs: UNVERIFIED** | [SEARCH] |
| **Esri World Imagery (ArcGIS Location Platform)** | Basemap tiles with an API key. Classic XYZ form `https://services.arcgisonline.com/arcgis/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}` (note y before x); authenticated host `ibasemaps-api.arcgis.com`: UNVERIFIED. Cesium has `ArcGisMapServerImageryProvider` | 2,000,000 basemap tiles/month | **$0.15 per 1,000 tiles**. Alternative session pricing (added Oct 2025): 1,000 sessions free, then $4 per 1,000 sessions | Service lists 20–24 levels depending on the copy; real resolution in Pakistan varies, and tiles can return "Map data not yet available" at high zoom outside cities. Actual max zoom in Pakistan: UNVERIFIED | Attribution mandatory ("Sources: Esri, Maxar, Earthstar Geographics, and the GIS User Community"). Storage/caching terms: UNVERIFIED. The unauthenticated `arcgisonline.com` endpoint is not a licensed route for a commercial app. Legacy API keys stopped working June 2026 — use the new API-key credentials | [SEARCH, location.arcgis.com pricing, Esri blog, developers.arcgis.com] |
| **MapTiler Satellite** | `https://api.maptiler.com/tiles/satellite-v2/{z}/{x}/{y}.jpg?key=…` (dataset id `satellite-v2`, jpg, min zoom 0, **max zoom 22** as a tileset limit; real resolution in Pakistan UNVERIFIED) | Free plan: about 100,000 requests and 5,000 sessions per month, hard stop, **non-commercial or R&D only** | Flex plan from $25/month (another source says $30), includes 25,000 sessions; overage per 1,000 requests: **UNVERIFIED** | 22 (nominal) | Cloud Terms have an "End-user Device Caching" clause (text not retrieved: UNVERIFIED). MapTiler also sells the satellite dataset for **self-hosting** (MapTiler Data / Server), which is the only option in this table that fits a self-hosted-tiles architecture; price by quote: UNVERIFIED | [SEARCH, docs.maptiler.com, maptiler.com terms and plans] |
| **Azure Maps imagery** | Render API, tileset `microsoft.imagery`: UNVERIFIED. Cesium has `Azure2DImageryProvider` (02 doc) | 1,000 free transactions/month on the pricing page (another Microsoft page says 5,000 transactions = 75,000 tiles) — conflict | Billed per 1,000 transactions; **15 tiles = 1 transaction**. Per-1,000 price for imagery: not shown in the extract ("Contact us" at 500K+): **UNVERIFIED** | UNVERIFIED | UNVERIFIED. Gen1 pricing tier retired 2026-09-15; use Gen2 | [SEARCH, azure.microsoft.com pricing, learn.microsoft.com] |
| **Bing Maps** | — | — | — | — | **Do not use.** Bing Maps for Enterprise: no new customers since 2024-06-30; free/basic accounts retired 2025-06-30; enterprise support ends **2028-06-30**. Successor is Azure Maps | [SEARCH, Microsoft] |

Reading the table:

- Cheapest list price per tile: Esri ($0.15 per 1,000 after 2 M free), then Mapbox ($0.25 → $0.15 after 750 K free), then Google ($0.60 → $0.045 after 100 K free).
- A 3D globe session loads hundreds of imagery tiles; `03-google-and-buildings.md` works the example of 5 M tiles/month. At that volume: Esri ≈ (5,000,000 − 2,000,000)/1,000 × $0.15 = **$450/month**; Mapbox ≈ 1,250 × $0.25 + 3,000 × $0.20 = **$912.50/month** assuming the $0.20 tier runs from 2,000,001 upward (tier boundaries beyond 2 M: UNVERIFIED); Google ≈ $2,940/month at first-tier price.
- "Server-side key" means our backend proxies tile requests and adds the key. **None of the vendors' proxy/caching clauses could be read**, and this is the main contractual blocker: a proxy with a Redis/disk cache is exactly what some terms forbid. Until confirmed, design the proxy as pass-through that honours the upstream `Cache-Control` and does not persist tiles.
- All of these impose their own attribution, and their own depiction of borders in any labelled style. Use unlabelled imagery and draw our own boundaries.

### 6.2 Free: Sentinel-2 cloudless by EOX

| Mosaic year | Licence | Commercial use | Source |
|---|---|---|---|
| **2016** (data 2016 & 2017) | **CC BY 4.0** | **Yes** | [SEARCH, EOX posts and s2maps.eu] |
| 2018 | CC BY-NC-SA 4.0 (EOX writes "CC BY-NS-SA") | No | [SEARCH, EOX 2018 post] |
| 2019 | CC BY-NC-SA 4.0 — per-year statement not seen, same scheme implied: UNVERIFIED | No | [SEARCH] |
| 2020 | CC BY-NC-SA 4.0 | No | [SEARCH, EOX 2020 post] |
| 2021 | CC BY-NC-SA 4.0: UNVERIFIED per-year statement | No | |
| 2022, 2023, 2024 | CC BY-NC-SA 4.0 on the free endpoints: per-year statement UNVERIFIED; EOX states the free WMTS/WMS are "free and open to use for non-commercial applications" | No | [SEARCH, EOX 2022/2023/2024 posts] |

- Latest mosaic: 2024, announced March 2025 [SEARCH]. A 2025 mosaic: UNVERIFIED.
- Commercial licence for 2018+: "EOX Commercial Attribution-RestrictedUse 1.1 License"; the 2024 GeoTIFFs are offered at **6,000 €** on `cloudless.eox.at` [SEARCH]. Scope of that licence (self-hosting, redistribution as tiles): UNVERIFIED.
- Attribution for 2016: "Sentinel-2 cloudless - https://s2maps.eu by EOX IT Services GmbH (Contains modified Copernicus Sentinel data 2016 & 2017)" [SEARCH].
- Resolution: 10 m, so useful to about zoom 13–14; good for country and regional views, not for streets.
- Endpoints: WMTS `https://tiles.maps.eox.at/wmts/1.0.0/WMTSCapabilities.xml`, layer names of the form `s2cloudless-2016_3857` / `s2cloudless-2016`: **UNVERIFIED** (from memory; search did not confirm). For a production app, self-host the 2016 mosaic rather than hot-link EOX's server; original 2016 tiles were published for download [SEARCH, EOX 2017 post] — location and size UNVERIFIED.

**Recommended layering:** self-hosted Sentinel-2 cloudless 2016 (CC BY 4.0) for zoom 0–13 across the whole country at zero marginal cost, and a paid provider only above zoom 13 and only where the user zooms in. That cuts paid tile volume sharply. An alternative free base is building our own cloud-free composite from Sentinel-2 L2A (Copernicus open licence) — more work, but current imagery and no NC clause.

### 6.3 ESA WorldCover (trees and green areas)

| Item | Value | Source |
|---|---|---|
| Bucket | `s3://esa-worldcover`, `eu-central-1`, not requester-pays | [SHELL, registry yaml] |
| Versions | `v100/2020/…` (2020 map, released Oct 2021) and `v200/2021/…` (2021 map, released Oct 2022, improved algorithm) | [SHELL] |
| Latest | 2021 v200. The registry says "UpdateFrequency: Yearly" but only 2020 and 2021 exist in the bucket | [SHELL] |
| Licence | **CC BY 4.0** | [SHELL] |
| Resolution / classes | 10 m, 11 classes, from Sentinel-1 and Sentinel-2 | [SHELL] |
| File pattern | `v200/2021/map/ESA_WorldCover_10m_2021_v200_N33E072_Map.tif` — 3° × 3° tiles named by south-west corner on a 3° grid | [SHELL] |
| Confirmed tile | `https://esa-worldcover.s3.eu-central-1.amazonaws.com/v200/2021/map/ESA_WorldCover_10m_2021_v200_N33E072_Map.tif` → 200, 153,200,236 bytes | [SHELL] |
| Grid index | `esa_worldcover_grid.geojson` / `.fgb` in the bucket root | [SHELL] |
| Citation | DOI 10.5281/zenodo.7254221 (v200), 10.5281/zenodo.5571936 (v100) | [SHELL] |

- Class codes (10 tree cover, 20 shrubland, 30 grassland, 40 cropland, 50 built-up, 60 bare, 70 snow/ice, 80 permanent water, 90 herbaceous wetland, 95 mangroves, 100 moss/lichen): **UNVERIFIED** (from memory; confirm in the product user manual).
- Gotcha from the registry: 2020 and 2021 used different algorithm versions, so differences between them "contain both real land cover changes as well as changes due to the used algorithms" — do not show 2020 → 2021 as change.
- Pakistan needs roughly 6 × 5 = 30 tiles of 3° (bbox 60–78 E, 21–39 N on the 3° grid) [ESTIMATE]; sizes vary from ~37 MB to ~153 MB per tile in the samples listed, so plan for about 2–3 GB.
- Use: place tree instances / green tint where class = tree cover. At 10 m it gives canopy areas, not individual trees.

---

## 7. Infrastructure dates and night lights

### 7.1 Opening years of dams, barrages and motorways

No single open dataset covers all three. Combine:

| Source | Covers | Date field | Licence | Notes | Source |
|---|---|---|---|---|---|
| **Global Dam Watch (GDW) database v1.0** | Dams and reservoirs worldwide (merges GRanD and other sets) | A year-of-completion attribute ("year" listed among attributes; exact field name e.g. `YEAR_`: UNVERIFIED) | **CC BY 4.0** | Lehner et al. 2024, *Scientific Data*. figshare record 25988293. Best open, citable dam set with years | [SEARCH] |
| GRanD v1.3 / v1.4 | Large dams (≥ 0.1 km³ reservoirs) | `YEAR` | **UNVERIFIED** (reported as non-commercial in the past; the licence text was not found) | Superseded for our purpose by GDW, which includes GRanD attributes under CC BY 4.0 | [SEARCH] |
| **Wikidata** | Named dams, barrages, motorways, bridges, airports with an item | **P1619** "date of official opening"; **P571** "inception" (Wikidata guidance: for an official opening use P1619); P729 "service entry": UNVERIFIED | **CC0** (Wikidata's standard licence; not re-checked) | SPARQL endpoint `https://query.wikidata.org/sparql`. Coverage for Pakistan is partial; Wikipedia lists about 1,016 dams in Pakistan as of 2026, most without items. Not queried from here (host unreachable) | [SEARCH] |
| **OpenStreetMap** | Geometry of every dam, barrage (`waterway=dam` / `waterway=weir`), motorway (`highway=motorway`) | `start_date` = date the feature actually started (not predicted); `opening_date` is for planned openings and should become `start_date` once open | ODbL | Tag is sparsely filled in Pakistan (taginfo counts: UNVERIFIED). OSM `wikidata=*` tags give the join key to Wikidata | [SEARCH, OSM wiki] |
| Wikipedia infoboxes | "Opening date" on dam articles (e.g. Satpara Dam Nov 2011) | — | CC BY-SA | Use only as a research aid for a hand-curated table; it is the upstream of many Wikidata values | [SEARCH] |

Sketch of the Wikidata query (to be tested; class QIDs from memory, **UNVERIFIED**):

```sparql
SELECT ?item ?itemLabel ?opened ?inception ?coord WHERE {
  ?item wdt:P17 wd:Q843 ;                 # country: Pakistan
        wdt:P31/wdt:P279* wd:Q12323 .     # instance of dam (use wd:Q34442 road / motorway class for roads)
  OPTIONAL { ?item wdt:P1619 ?opened }
  OPTIONAL { ?item wdt:P571  ?inception }
  OPTIONAL { ?item wdt:P625  ?coord }
  SERVICE wikibase:label { bd:serviceParam wikibase:language "en,ur" }
}
```

Recommendation for the history slider:

1. Geometry from OSM; join to Wikidata by the `wikidata` tag; join dams to GDW by proximity and name.
2. Take the year by priority: curated override → GDW year → Wikidata P1619 → Wikidata P571 → OSM `start_date`.
3. Motorways open **section by section** (e.g. M-2 in 1997, later extensions), and neither Wikidata nor OSM models that reliably. Budget a hand-curated table of motorway sections with opening years, sourced from the National Highway Authority, and store it as our own dataset with citations. Barrages (Sukkur 1932, Kotri, Guddu, Taunsa…) are few enough to curate by hand too; the example years here are from memory and UNVERIFIED.
4. Store `opened_year`, `source`, `source_url`, `confidence` per feature, so gaps are visible rather than silently defaulted.
5. Licence mix: GDW (CC BY) and Wikidata (CC0) values stored in our own table do not trigger ODbL; conflating them *into* the OSM-derived table does (section 2).

### 7.2 Night lights

| Item | Value | Source |
|---|---|---|
| Product | **NASA Black Marble VNP46A4** — annual composite, lunar-BRDF- and atmosphere-corrected night-time radiance, 15 arc-second (~500 m), Collection 2.0, from 2012-01 onward. Monthly: VNP46A3. Daily: VNP46A1/A2 | [SEARCH, NASA LAADS / Earthdata] |
| DOI | 10.5067/VIIRS/VNP46A4.002 | [SEARCH] |
| Access | NASA LAADS DAAC, "Free/Open Access" under NASA's open science data policy; Earthdata login needed to download | [SEARCH] |
| Licence | US-government open data; a formal "CC0"/"public domain" label was not found on the product page — treat as open with requested citation: label UNVERIFIED | [SEARCH] |
| Tile format | HDF5, 10° × 10° tiles on a linear lat/lon grid (tile ids such as h25v06 for Pakistan: UNVERIFIED) | |
| Ready-made tiles | NASA GIBS WMTS, `https://gibs.earthdata.nasa.gov/wmts/epsg3857/best/…/GoogleMapsCompatible_LevelN/{z}/{y}/{x}`; the capabilities document lists exact layer ids. VIIRS Day/Night Band layers exist; a Black Marble annual layer id (e.g. `VIIRS_Black_Marble`): **UNVERIFIED** | [SEARCH] |
| Not on AWS | No `nasa-black-marble` entry in the AWS open-data registry (404) | [SHELL] |

- For the history slider: annual VNP46A4 gives 2012 onward. Before 2012 the only series is DMSP-OLS (1992–2013), which is a different sensor and not directly comparable; a harmonised product would be needed (not researched: UNVERIFIED).
- `02-cesium.md` notes that Cesium's "Earth at Night" sample uses an ion asset, so we need our own raster tiles: reproject VNP46A4 to Web Mercator, colour-map, tile to about zoom 8 (500 m data), and serve through `UrlTemplateImageryProvider` with `nightAlpha`.

---

## 8. Pipeline summary (data in, tiles out)

| Layer | Source | Raw size | Processing | Output |
|---|---|---|---|---|
| Terrain | GLO-30 COGs, 257 tiles | 10.43 GB [SHELL] | VRT → ocean fill → EGM2008→ellipsoid (GDAL ≥ 3.x + `us_nga_egm08_25.tif`) → NoData fill → `ctb-tile -f Mesh -C -N` z0–13 | quantized-mesh + `layer.json`, ~6–20 GB [ESTIMATE] |
| Water | `WBM` aux rasters or OSM water polygons | small | polygonise / import | our own water layer (no water mask in tiles) |
| OSM | Geofabrik PBF, daily | UNVERIFIED | import to PostGIS (own schema), vector tiles | MVT / PMTiles |
| Boundaries | geoBoundaries (LFS) and/or COD-AB | small | import both with `source` column; dissolve districts → divisions from a lookup | PostGIS + MVT |
| Census | PBS tables (PDF/Excel), HDX COD-PS | small | manual/semiautomatic extraction, P-code join | PostGIS tables by year |
| Population grid | WorldPop R2025A 100 m | UNVERIFIED | COG → raster tiles or hex aggregation | imagery tiles / aggregated layer |
| Climate | Beck 2023 Köppen; CHELSA V2.1; ERA5-Land | GBs (global files; clip to bbox) | clip, colour-map, tile | imagery tiles |
| Base imagery | Sentinel-2 cloudless 2016 (CC BY 4.0) | UNVERIFIED | clip, tile z0–13 | self-hosted raster tiles |
| High-zoom imagery | Esri / Mapbox / MapTiler / Google | — | backend proxy with server-side key | pass-through |
| Land cover | WorldCover 2021 v200, ~30 tiles | ~2–3 GB [ESTIMATE] | clip, extract tree class | mask / instancing input |
| Infrastructure | OSM + Wikidata + GDW + curated table | small | joins, manual curation | PostGIS with `opened_year` |
| Night lights | VNP46A4 annual | UNVERIFIED | reproject, colour-map, tile to ~z8 | imagery tiles per year |

Tool versions confirmed here: GDAL 3.13.4 (PyPI, 2026-12-11), `quantized-mesh-encoder` 0.5.0, `pydelatin` 0.4.0, `pymartini` 0.6.0, `rio-rgbify` 0.4.0 (2022, stale), `rio-pmtiles` 1.2.2 (2026-09-14), `pmtiles` (npm) 4.5.0, `@macrostrat/cesium-martini` 1.6.0, `@mapbox/martini` 0.2.0, `delatin` 0.2.0, `cesium` 1.148.1, `maplibre-gl` 6.22.0 [all SHELL]. Versions of tippecanoe, go-pmtiles, osm2pgsql and planetiler: UNVERIFIED (release pages not reachable).

---

## 9. Attribution strings to carry in the app

| Data | Text | Status |
|---|---|---|
| Terrain | "produced using Copernicus WorldDEM-30 © DLR e.V. 2010-2014 and © Airbus Defence and Space GmbH 2014-2018 provided under COPERNICUS by the European Union and ESA; all rights reserved" + liability sentence | [SEARCH]; liability sentence wording UNVERIFIED |
| OSM | "© OpenStreetMap contributors" linked to the copyright page | standard; wording not re-read |
| geoBoundaries | Cite Runfola et al. (2020) and the per-level source; ODbL for ADM0/ADM3 | citation text UNVERIFIED |
| COD-AB | Credit OCHA / source agency under CC BY-IGO | exact credit UNVERIFIED |
| Census | "Pakistan Bureau of Statistics, Population and Housing Census [year]" | our wording |
| WorldPop | CC BY 4.0, cite DOI 10.5258/SOTON/WP00839 | [SEARCH] |
| Köppen | Beck et al. (2023), Scientific Data 10, 724, CC BY 4.0 | [SEARCH] |
| ERA5-Land | "Contains modified Copernicus Climate Change Service information [year]" | [SEARCH] |
| Sentinel-2 cloudless | "Sentinel-2 cloudless - https://s2maps.eu by EOX IT Services GmbH (Contains modified Copernicus Sentinel data 2016 & 2017)" | [SEARCH] |
| WorldCover | "© ESA WorldCover project 2021 / Contains modified Copernicus Sentinel data (2021) processed by ESA WorldCover consortium", CC BY 4.0 | licence [SHELL]; exact string UNVERIFIED |
| GDW | Lehner et al. (2024), CC BY 4.0 | [SEARCH] |
| Black Marble | NASA Black Marble VNP46A4, DOI 10.5067/VIIRS/VNP46A4.002 | [SEARCH] |
| Commercial imagery | Provider's own mandatory attribution and logo | per provider |

---

## 10. UNVERIFIED list (consolidated)

Terrain
- Exact Copernicus DEM licence wording on commercial use and redistribution of derived tiles; exact liability sentence.
- Whether void fill is complete everywhere; behaviour after the stated 2026 maintenance horizon; whether a post-2021 release differs over Pakistan.
- Mapterhorn: licence and usage limits of hosted tiles, vertical datum of the tiles, `pmtiles extract` on the planet file.
- CTB fork: gzip-on-disk behaviour, `layer.json` availability completeness, last commit date.
- Exact `gdalwarp` geoid command (not executed); geoid undulation range over Pakistan.
- Output size per tile and total build time (estimates only).
- Terrarium decode formula; `Cesium3DTilesTerrainProvider` builders.

OSM
- Geofabrik Pakistan file size, timestamp, live URL check, and whether the extract polygon includes AJK/GB.
- Exact OSMF attribution wording.

Boundaries
- Unit names in both ADM1 layers; all disputed-area geometry (AJK, GB, LoC, Siachen, Sir Creek, Junagadh) in both datasets.
- geoBoundaries API response field names; COD-AB current version date, file names, caveat text, division attribute.
- A source for division boundaries / lookup.

Population
- Provincial totals for 1951, 1961, 1972, 1981, 1998.
- Exact 2017 provisional figure; reconciliation of 241,499,431 vs 241,492,917 (2023) and of the "including AJK/GB" figures; AJK/GB exclusion for 1951–1998.
- PBS reuse terms; exact 2023 Excel file URLs; whether HDX COD-PS holds 2023 counts, and its licence.
- WorldPop total-population file name/URL for Pakistan; its boundary mask.

Climate
- Beck 2023 period list and file names; CHELSA file URLs; whether ERA5-Land is formally CC BY 4.0 now; legal weight of TerraClimate's CC0 label given its WorldClim base.

Imagery
- Proxy and caching clauses for Mapbox, Esri, MapTiler, Azure, Google.
- MapTiler overage price and Flex price ($25 vs $30); MapTiler self-hosted satellite price.
- Azure Maps imagery price per 1,000 transactions and free allowance; tileset id.
- Mapbox satellite tileset id and tier boundaries above 2 M; real maximum zoom in Pakistan for every provider.
- Esri authenticated endpoint host.
- EOX: per-year licence statements for 2019, 2021–2024; WMTS layer names; download location and size of the 2016 mosaic; scope of the commercial licence; existence of a 2025 mosaic.
- WorldCover class codes and attribution string.

Infrastructure and night lights
- GRanD licence; GDW year field name.
- Wikidata class QIDs, P729, live query results and coverage; OSM `start_date` usage counts in Pakistan.
- Example barrage/motorway years quoted from memory.
- Black Marble licence label, Pakistan tile ids, GIBS layer id; pre-2012 night-light series.

Tooling
- Current versions of tippecanoe, go-pmtiles, osm2pgsql, planetiler.

---

## 11. Sources

Checked directly
- Copernicus DEM bucket: https://copernicus-dem-30m.s3.amazonaws.com/readme.html , `/tileList.txt`, `/blacklist.txt`
- AWS registry entries: https://github.com/awslabs/open-data-registry/blob/main/datasets/copernicus-dem.yaml , `esa-worldcover-vito.yaml`, `terrain-tiles.yaml`
- ESA WorldCover bucket: https://esa-worldcover.s3.amazonaws.com/
- geoBoundaries metadata: https://github.com/wmgeolab/geoBoundaries/blob/main/releaseData/geoBoundariesOpen-meta.csv
- PROJ grids: https://github.com/OSGeo/PROJ-data/blob/master/us_nga/us_nga_README.txt
- CTB: https://github.com/tum-gis/cesium-terrain-builder-docker , https://github.com/ahuarte47/cesium-terrain-builder/tree/master-quantized-mesh
- https://github.com/kylebarron/quantized-mesh-encoder , https://pypi.org/project/quantized-mesh-encoder/ , https://pypi.org/project/pydelatin/ , https://pypi.org/project/pymartini/
- https://www.npmjs.com/package/@macrostrat/cesium-martini (tarball 1.6.0)
- https://github.com/mapterhorn/mapterhorn (README, `source-catalog/glo30/metadata.json`)

From search extracts
- Copernicus DEM: https://dataspace.copernicus.eu/explore-data/data-collections/copernicus-contributing-missions/collections-description/COP-DEM ; licence PDF https://documentation.dataspace.copernicus.eu/APIs/SentinelHub/Data/DEM/resources/license/License-COPDEM-30.pdf ; https://developers.google.com/earth-engine/datasets/catalog/COPERNICUS_DEM_GLO30
- Mapterhorn: https://protomaps.com/blog/mapterhorn-terrain/ , https://source.coop/mapterhorn/mapterhorn , https://nlnet.nl/project/Mapterhorn/
- Geoid conversion: https://epsg.io/9704 , https://lists.osgeo.org/pipermail/gdal-dev/2021-October/054805.html , https://community.cesium.com/t/best-practices-for-converting-orthometric-heights-to-ellipsoidal-heights-in-cesium/46677
- Geofabrik: https://download.geofabrik.de/technical.html , https://download.geofabrik.de/asia.html
- ODbL guidelines: https://osmfoundation.org/wiki/Community_Guidelines/Collective_Database_Guideline_Guideline , https://osmfoundation.org/wiki/Community_Guidelines/Horizontal_Map_Layers_-_Guideline , https://osmfoundation.org/wiki/Community_Guidelines/Produced_Work_-_Guideline
- HDX: https://data.humdata.org/dataset/cod-ab-pak , https://data.humdata.org/dataset/cod-ps-pak
- PBS: https://www.pbs.gov.pk/result-excel/ , https://www.pbs.gov.pk/node/1744 , https://www.pbs.gov.pk/wp-content/uploads/2020/07/National-Census-Report-2023.pdf , https://www.pbs.gov.pk/censusarchive/ , https://www.pbs.gov.pk/sites/default/files/population/2017/tables/pakistan/Table01n.pdf ; https://www.dawn.com/news/1624375 ; https://en.wikipedia.org/wiki/Census_in_Pakistan , https://en.wikipedia.org/wiki/2023_Pakistani_census
- WorldPop: https://data.worldpop.org/repo/prj/Global_2015_2030/R2025A/doc/Global2_Release_Statement_R2025A_v1.pdf , https://hub.worldpop.org/geodata/listing?id=135 , https://developers.google.com/earth-engine/datasets/catalog/WorldPop_GP_100m_R2025A_v1_pop
- Köppen: https://www.nature.com/articles/s41597-023-02549-6 , https://figshare.com/articles/dataset/21789074 , https://www.gloh2o.org/koppen
- Climate normals: https://worldclim.org/about.html , https://www.chelsa-climate.org/datasets/chelsa_climatologies , https://developers.google.com/earth-engine/datasets/catalog/IDAHO_EPSCOR_TERRACLIMATE , https://www.ecmwf.int/en/forecasts/datasets/era5-land-hourly-data-1950-present
- Imagery: https://www.mapbox.com/pricing/ , https://docs.mapbox.com/api/maps/raster-tiles/ ; https://location.arcgis.com/pricing/ , https://developers.arcgis.com/rest/static-basemap-tiles/ , https://www.esri.com/arcgis-blog/products/platform/announcements/basemap-sessions ; https://www.maptiler.com/cloud/pricing/ , https://www.maptiler.com/terms/cloud/ , https://docs.maptiler.com/schema-raster/satellite/ ; https://azure.microsoft.com/en-us/pricing/details/azure-maps/ , https://learn.microsoft.com/en-us/azure/azure-maps/understanding-azure-maps-transactions ; https://blogs.bing.com/maps/2025-01/What-are-my-options-regarding-Bing-Maps-for-Enterprise-Retirement ; https://developers.google.com/maps/billing-and-pricing/pricing
- EOX: https://s2maps.eu , https://cloudless.eox.at/ , https://eox.at/2025/03/sentinel-2-cloudless-2024/ , https://eox.at/2019/02/sentinel-2-cloudless-2018/
- Dams: https://figshare.com/articles/dataset/Global_Dam_Watch_database_version_1_0/25988293 , https://pmc.ncbi.nlm.nih.gov/articles/PMC11461629
- OSM tagging: https://wiki.openstreetmap.org/wiki/Key:start_date , https://wiki.openstreetmap.org/wiki/Key:opening_date
- Black Marble: https://www.earthdata.nasa.gov/data/projects/black-marble , https://ladsweb.modaps.eosdis.nasa.gov/missions-and-measurements/products/VNP46A4
