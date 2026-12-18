# Terrain pipeline

Builds the project's own terrain from open data and writes it as static files:

| Output                                             | Path (git-ignored)                   | Served at             |
| -------------------------------------------------- | ------------------------------------ | --------------------- |
| Terrain mesh for CesiumJS (quantized-mesh)         | `data/terrain/tiles/mesh/`           | `/terrain`            |
| "Terrain" basemap (shaded relief + elevation tint) | `data/terrain/tiles/relief/`         | `/terrain-relief`     |
| Geoid grid for the browser                         | `data/terrain/tiles/mesh/geoid.json` | `/terrain/geoid.json` |
| Check results and screenshots                      | `data/terrain/_check/`               | not served            |

Nothing is requested from a third-party server at run time. Everything is
downloaded once by the scripts here, recorded in `SOURCES.md`, and self-hosted.

## Run it

```bash
pipeline/terrain/run_all.sh
```

That creates a Python virtual environment in `data/terrain/.venv` from
`requirements.txt` (Python 3.12 or newer; built with 3.13.18) and runs every step.
Each step skips what is already finished, so after a container restart or Ctrl-C
run the same command again. Steps can also be run one at a time:

| Step | Script               | What it does                                                                                |
| ---- | -------------------- | ------------------------------------------------------------------------------------------- |
| 1    | `01_fetch_glo30.py`  | Downloads the Copernicus GLO-30 tiles; checks size and MD5 (S3 ETag); logs absent sea tiles |
| 2    | `02_fetch_aux.py`    | Geoid grids, Natural Earth land and lakes, low-resolution world elevation                   |
| 2b   | `02b_fetch_wbm.py`   | GLO-30 water body masks (sea, lakes, rivers) for the basemap                                |
| 3    | `03_build_base.py`   | Derived rasters in `data/terrain/work/`                                                     |
| -    | `pytest tests`       | Vertical datum proof and encoder tests                                                      |
| 4    | `04_build_mesh.py`   | Quantized-mesh tiles and `layer.json`                                                       |
| 4b   | `04b_geoid_json.py`  | `geoid.json`                                                                                |
| 5    | `05_build_relief.py` | Shaded-relief tiles and `tilejson.json`                                                     |
| 6    | `06_validate.py`     | Decodes random tiles and compares heights with the source DEM                               |
| 7    | `07_check_cesium.sh` | Loads the tiles in a real CesiumJS page (headless Chromium) and saves screenshots           |

Resumability: downloads go to `*.part` and are renamed only after verification;
tiles are built in blocks, each finished block is appended to
`data/terrain/work/mesh_done.txt` or `relief_done.txt`, and a re-run skips those
blocks. `layer.json` is written from that log, so it never lists a tile that is
not on disk. To rebuild from scratch delete `data/terrain/tiles/` and the two
`*_done.txt` files.

## Sources

| Data                                             | Used for                                          |
| ------------------------------------------------ | ------------------------------------------------- |
| Copernicus DEM GLO-30 (1 arc-second, about 30 m) | All terrain inside 60-79 E, 23-39 N               |
| GLO-30 water body mask                           | Sea, lakes and rivers in the basemap, same extent |
| EGM2008 geoid grid, 2.5 arc-minute (PROJ-data)   | Vertical datum conversion                         |
| Terrain Tiles on AWS (Terrarium), zoom 6         | Low-resolution relief for the rest of the world   |
| Natural Earth 1:10m land, lakes, minor islands   | Land/sea outside the GLO-30 extent                |

Licences, URLs, retrieval dates and checksums are in `SOURCES.md` (the scripts
append the rows). The attribution the app must show for the terrain and the
Terrain basemap is the Copernicus notice for adapted data, followed by the
licence's liability statement and the credit for the world backdrop (mesh
levels 0-6 and relief zoom 0-6 outside the GLO-30 extent):

> produced using Copernicus WorldDEM-30 © DLR e.V. 2010-2014 and © Airbus Defence
> and Space GmbH 2014-2018 provided under COPERNICUS by the European Union and
> ESA; all rights reserved. The organisations in charge of the Copernicus
> programme by law or by delegation do not incur any liability for any use of
> the Copernicus WorldDEM-30. World backdrop: Terrain Tiles (Mapzen/Tilezen:
> ETOPO1, GMTED2010, SRTM courtesy of NOAA and the U.S. Geological Survey);
> made with Natural Earth.

The same text (`TERRAIN_ATTRIBUTION` in `config.py`) is the `attribution` of
both `layer.json` and `tilejson.json`, so the app shows it once on every
basemap. The liability sentence is quoted from two redistributors of the data
that agree word for word; the licence PDF could not be fetched from the build
machine (see `SOURCES.md`).

### Extent

GLO-30 is fetched for one-degree cells 60-78 E and 23-38 N: 304 cells, of which
291 exist and 13 are open sea (listed in `data/terrain/src/glo30/missing.txt` and
treated as 0 m). Pakistan spans about 60.9-77.8 E and 23.7-37.1 N, so there is at
least 0.7 degrees of full-resolution terrain beyond the border on every side
(the research note's 257-tile box left only 0.1 degrees east of the Siachen
area). In the outer 0.25 degrees of the extent GLO-30 is blended linearly into
the low-resolution world data, so the terrain never ends in a cliff.

### What is provisional

- **The world outside the extent is a backdrop, not survey data.** It comes
  from zoom-6 Terrarium tiles (about 2.4 km per pixel). Antarctica is bedrock
  clamped at sea level, not the ice surface, and nothing south of 85 S is real.
- **GLO-30 is a surface model**: it includes buildings and tree canopy, and it
  smooths sharp summits. K2 reads 8570.6 m against the published 8611 m,
  Nanga Parbat 8104.3 m against 8126 m.
- **No water mask** in the mesh tiles (`globe.showWaterEffect` has nothing to
  work with). Water is drawn in the basemap only.

## Vertical datum

GLO-30 heights are orthometric (EGM2008). CesiumJS needs heights above the
WGS84 ellipsoid. The mesh therefore stores

    h_ellipsoidal = H_GLO30 + N_EGM2008(lon, lat)

with N interpolated bilinearly from `us_nga_egm08_25.tif`. Over Pakistan N runs
from about -25 m (Karakoram) to -45 m (coast): without it the terrain would sit
that much too high relative to anything placed with GNSS heights.

`tests/test_datum.py` proves it. For each point it takes the raw GLO-30 pixel,
asks PROJ (pyproj, `EPSG:4326+3855` to `EPSG:4979`, which picks the operation
and the sign itself) for N, cross-checks N against the independent EGM96 model,
and requires the pipeline's output to equal pixel + N within 2 cm:

| Point               | GLO-30 H (m) | N ours (m) | N PROJ (m) | N EGM96 (m) | h ellipsoidal (m) |
| ------------------- | ------------ | ---------- | ---------- | ----------- | ----------------- |
| K2 summit           | 8570.56      | -25.690    | -25.690    | -22.429     | 8544.87           |
| Nanga Parbat summit | 8104.31      | -27.928    | -27.928    | -30.045     | 8076.38           |
| Karachi coast (sea) | 0.00         | -44.252    | -44.252    | -43.614     | -44.25            |

Sea level is therefore at about -44 m in Cesium near Karachi. That is correct:
the app must not assume that height 0 is the sea.

**For the app:** `scene.globe.getHeight`, `sampleTerrainMostDetailed` and
picked positions return ellipsoidal heights. To show "elevation above sea
level" subtract N. `/terrain/geoid.json` carries N in centimetres on a 0.1
degree grid over 59-80 E, 22-40 N (`region`) and a 1 degree world grid
(`world`); bilinear interpolation of the region grid reproduces the full grid
to 0.17 m (tested).

## Terrain mesh

- Format `quantized-mesh-1.0`, geographic tiling (EPSG:4326, two root tiles),
  TMS layout `{z}/{x}/{y}.terrain` (y counted from the south), `layer.json` with
  `available` ranges, extension `octvertexnormals` (needed for sun lighting).
- **Coverage.** Levels 0-6: the whole world. Levels 7-11: every tile that
  touches 60-79 E, 23-39 N. Levels 12-13: 60.8-77.9 E, 23.6-37.3 N. Where a
  level is not available CesiumJS reads `available` and upsamples the deepest
  tile it has, so the globe renders everywhere and no request is made for a
  missing tile (checked: zero 404s in the browser run).
- **Builder.** Our own (`04_build_mesh.py` + `qmesh.py`), on `pydelatin` and
  `scipy`. `ctb-quantized-mesh` was not used: it ships GDAL 2.4, cannot apply
  the geoid grid, does not cover the world at low zoom and cuts every tile
  independently. `quantized-mesh-encoder` was not used either: it casts
  longitude and latitude to float32, which moves a level-13 vertex by up to a
  metre.
- **Mesh quality.** Each tile is simplified from 65 x 65 samples to a tolerance
  of one third of the level's geometric error (3.1 m at level 13), measured from
  the tangent plane so that flat tiles still follow the Earth's curvature. Every
  one of the 65 x 65 samples is within that tolerance of the mesh (tested).
  Edge vertices are chosen from the edge's own height profile, so neighbouring
  tiles of the same level share vertices and heights: no cracks. Edge normals
  come from the shared height lattice, so there are no lighting seams; interior
  normals come from the mesh.
- **Level sources.** Level 13 samples GLO-30 at native resolution (sample
  spacing 1.24 arc-seconds); each coarser level uses the next coarser average
  (the COG overviews, then our own 16/32/64 arc-second averages).

### gzip

Tiles are stored **gzip-compressed on disk under the plain `.terrain` name**.
The server must send `Content-Encoding: gzip` for them and must not compress
them a second time. `layer.json` and `geoid.json` are plain JSON. Caddy (not
yet wired into `infra/caddy/Caddyfile`; this block is a starting point and has
not been run):

```
handle_path /terrain/* {
	root * /srv/terrain
	@mesh path *.terrain
	header @mesh Content-Encoding gzip
	header @mesh Content-Type application/vnd.quantized-mesh
	header Cache-Control "public, max-age=86400"
	file_server
}
handle_path /terrain-relief/* {
	root * /srv/terrain-relief
	header Cache-Control "public, max-age=86400"
	file_server
}
```

`serve.py` does exactly this for local checks (`python serve.py --port 8791`).
The tile URL template in `layer.json` is `{z}/{x}/{y}.terrain?v={version}`.

### Client contract

```ts
const terrain = await CesiumTerrainProvider.fromUrl('/terrain', { requestVertexNormals: true });
```

## Terrain basemap (shaded relief)

- XYZ, Web Mercator, 256 px WebP, `/terrain-relief/{z}/{x}/{y}.webp`,
  `tilejson.json` beside the tiles.
- Levels 0-6 cover the world. Levels 7-11 exist for every tile that touches
  60-79 E, 23-39 N (`regionBounds`), and nowhere else. Level 11 is about 66 m
  per pixel at 30 N.
- The client must not ask for levels above 6 outside `regionBounds`. With
  CesiumJS use two layers from the same URL (this is what the check page does):

```ts
const url = '/terrain-relief/{z}/{x}/{y}.webp';
layers.addImageryProvider(new UrlTemplateImageryProvider({ url, maximumLevel: 6 }));
layers.addImageryProvider(
  new UrlTemplateImageryProvider({
    url,
    maximumLevel: 12,
    rectangle: Rectangle.fromDegrees(60, 23, 79, 39),
  }),
);
```

- Cartography: colour by height above sea level (pale sage lowlands, cream and
  sand to 1000 m, rock browns to 4000 m, grey scree, snow and ice from about
  5000 m); three-direction hillshade lit from the north-west with slightly cool
  shadows; relief exaggeration falls from 10x at world scale to 1.2x at level
  12, so the Indus plain stays calm and the Karakoram stays readable. Water is
  one flat neutral blue.
- The hillshade is baked into the image. With `scene.globe.enableLighting` on,
  slopes are shaded twice (the check screenshots show this combination); for
  this basemap the app may prefer lighting off or a weaker `lambertDiffuseMultiplier`.
- The default is zoom 12 (33 m per pixel at 31 N, the resolution of the source):
  50,176 tiles of the 75,925. A deeper level would only enlarge the same data.
- `tilejson.json` advertises a level only when every block of it is in the done
  log. A level that was started and interrupted is not advertised (the app
  would ask for its tiles everywhere and get 404s); run the same command again
  to finish it. `05_build_relief.py --tilejson-only` rewrites the file alone.

## Validation

`06_validate.py` picks random tiles on every level, plus the tiles holding
named summits and cities, and for each: checks gzip, decodes the header and
mesh with a decoder written from the specification, checks triangle winding,
exact coverage, edge lists, bounding sphere and normals, and compares heights
with the raw GLO-30 pixels plus PROJ's undulation (a code path that shares
nothing with the builder). It also compares `layer.json` with the files on
disk. Results: `data/terrain/_check/validate.json`.

`07_check_cesium.sh` starts `serve.py`, opens `check/index.html` in headless
Chromium with CesiumJS 1.148.1, flies to 12 views (globe, Pakistan, Karakoram,
Nanga Parbat, Indus plain, Islamabad, Karachi, three places outside the built
extent), waits for all tiles, saves a screenshot of each, samples terrain
heights through Cesium and fails on any console error, HTTP error, terrain or
render error. Results: `data/terrain/_check/cesium-check.json` and `*.png`.

## Results of the build on 2026-12-15

Machine: 4 CPUs, 15 GB RAM, `--workers 3`. Peak memory about 1 GB per worker.

| Step                         | Time                               | Output                                                                |
| ---------------------------- | ---------------------------------- | --------------------------------------------------------------------- |
| 1 GLO-30 download            | 2 min                              | 291 files, 11.81 GB, sizes and MD5 match S3; 13 sea cells absent      |
| 2, 2b auxiliary downloads    | minutes (not logged)               | geoid 80 MB, Natural Earth 16 MB, world elevation 228 MB, water masks |
| 3 derived rasters            | minutes (not logged)               | `data/terrain/work/*.npy`, 0.8 GB                                     |
| tests (`pytest tests`)       | 46 s                               | 23 passed                                                             |
| 4 mesh, levels 0-13 complete | 18 min                             | 721,578 tiles, 7.07 GB of tile bytes (8.4 GB on disk)                 |
| 5 relief, levels 0-12        | about 20 min + 12 min for level 12 | 75,925 tiles, 413 MB (589 MB on disk)                                 |
| 6 validation                 | 4 to 13 min                        | 0 failures                                                            |
| 7 CesiumJS check             | 5 min                              | 12 screenshots, 0 failures                                            |

The 18 minutes for the mesh are one uninterrupted run of the final code
(`data/terrain/build_mesh.log`). Nothing is left to build: levels 12 and 13 are
complete for 60.8-77.9 E, 23.6-37.3 N, not only for the check areas.

Mesh tiles per level: 0-6 the whole world (2, 8, 32, 128, 512, 2048, 8192);
level 7: 512; 8: 1536; 9: 3840; 10: 12,288; 11: 46,080; 12: 134,400;
13: 512,000. `layer.json` lists exactly the tiles on disk (checked per level).

Validation (`data/terrain/_check/validate.json`, 60 random tiles per level
plus 8 named places):

- Level 13 mesh vertices against raw GLO-30 + PROJ undulation: 37,053 vertices,
  mean -0.001 m, 95 % within 0.03 m, worst 0.11 m.
- Level 13 mesh surface at random points inside triangles: 8,398 points, median
  0.66 m, 95 % within 2.5 m, worst 10.1 m (tolerance of the simplification is
  3.1 m from the 65 x 65 samples; the rest is terrain between samples).
- Neighbouring tiles: 1,500 shared edges checked over all levels, no differing
  vertex, no height mismatch.
- Coarser levels differ from the 30 m pixels by design (they are averages):
  95 % within 8 m at level 12, 20 m at level 11, 46 m at level 10.

CesiumJS 1.148.1 in headless Chromium (`data/terrain/_check/cesium-check.json`):
no console error, no failed request, no terrain or render error in any of the
12 views, including three outside the built extent; vertex normals present.
`sampleTerrainMostDetailed` against the independent expectation: K2 -4.3 m,
Nanga Parbat +1.1 m, Tirich Mir -0.9 m, Islamabad +0.1 m, Lahore -0.9 m,
Karachi +2.4 m, Sukkur -0.7 m, Quetta +0.9 m (all resolved at level 13).
The Karakoram screenshot is `data/terrain/_check/03-karakoram-baltoro-k2.png`.

The Cesium logo in the screenshots is the library's default credit; the check
page uses no ion token and requests nothing from Cesium ion.

### Not done

- The Caddy block above has not been run; the tiles are not yet wired into
  `infra/`.
- No water mask and no metadata extension in the mesh tiles.
- Headless Chromium renders with software WebGL, so the load times in
  `cesium-check.json` say nothing about a laptop or a phone.
