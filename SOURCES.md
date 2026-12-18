# Sources

Every outside dataset, asset or font that ships with this project or is loaded
into it, with its licence. This file is how the project proves where its data
came from.

## Rules

1. **The pipeline writes this file.** Each data build in `pipeline/` appends its
   own row through `pipeline/lib` when it downloads a source: source, URL,
   licence, retrieval date and the SHA-256 of what was downloaded. Rows for
   data are not written by hand, so the table cannot claim a source that was
   not actually fetched.
2. **Only what is really used is listed.** A source that is planned, evaluated
   or behind a key that has not been added does not appear here.
3. **One row per source per retrieval.** Fetching a source again adds a row;
   older rows stay as the history of what earlier builds were made from.
4. Assets that arrive as npm packages (fonts and the 3D engine) are recorded by package
   name and version; their integrity hash is the one in `pnpm-lock.yaml`.

As of Phase 1 the table holds: the fonts bundled with the web app, the 3D
engine and the third-party assets inside it, and everything the terrain
(`pipeline/terrain`) and basemap (`pipeline/osm`) builds downloaded. Nothing
else is in use: no imagery provider (Satellite is off until a key is added),
no third-party tile server, no live feed. The "Retrieved" column is the day
the bytes were really downloaded; running a build again on files that are
already on disk adds no row.

Two notices that must travel with the data, in full:

- Copernicus DEM GLO-30: "produced using Copernicus WorldDEM-30 © DLR e.V.
  2010-2014 and © Airbus Defence and Space GmbH 2014-2018 provided under
  COPERNICUS by the European Union and ESA; all rights reserved. The
  organisations in charge of the Copernicus programme by law or by delegation
  do not incur any liability for any use of the Copernicus WorldDEM-30." Both
  sentences are in the map's credits and in the description files of the
  terrain mesh and the relief tiles (`layer.json`, `tilejson.json`). The second
  sentence is quoted from two redistributors of the data (Organic Maps'
  `DATA_LICENSE.txt` and the awesome-gee-community-datasets catalogue, which
  agree word for word); the licence PDF itself could not be fetched from the
  build machine, so compare it with the PDF before a public launch.
- OpenStreetMap: "© OpenStreetMap contributors", linked in the map to
  https://www.openstreetmap.org/copyright. The data is under the Open Database
  License 1.0 (https://opendatacommons.org/licenses/odbl/1-0/). The two
  kinds of tiles made from it are treated differently:
  - The vector tiles (`pk-osm-world.pmtiles`, `pk-osm-detail.pmtiles`, and the
    small test cut-outs committed under `e2e/fixtures/mapdata/tiles/`) still
    hold the data in a form it can be read back from, so they are a Derivative
    Database. They are made available under the ODbL 1.0, © OpenStreetMap
    contributors. As section 4.6 of the licence asks, the method that makes
    them is public: `pipeline/osm` in this repository, with the exact planet
    file named in the table below.
  - The picture tiles that the tile server draws from them for the Streets
    and Dark basemaps are a Produced Work. They carry the credit on the map,
    linked to the OpenStreetMap copyright page, and are not themselves under
    the ODbL.

## Table

| Source                                                                                                                                                                                                                                                                                                | Used for                                                                                                             | URL                                                                                                                | Licence                                                                                                                                                                            | Retrieved  | Checksum                                                                                                                                                     |
| ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Noto Nastaliq Urdu (variable), © 2022 The Noto Project Authors, via `@fontsource-variable/noto-nastaliq-urdu@5.3.1`                                                                                                                                                                                   | Urdu headings                                                                                                        | https://github.com/notofonts/nastaliq                                                                              | SIL Open Font License 1.1                                                                                                                                                          | 2026-12-15 | `pnpm-lock.yaml`                                                                                                                                             |
| Noto Naskh Arabic (variable), © 2022 The Noto Project Authors, via `@fontsource-variable/noto-naskh-arabic@5.3.1`                                                                                                                                                                                     | Urdu interface text                                                                                                  | https://github.com/notofonts/arabic                                                                                | SIL Open Font License 1.1                                                                                                                                                          | 2026-12-15 | `pnpm-lock.yaml`                                                                                                                                             |
| Hanken Grotesk (variable), © 2021 The Hanken Grotesk Project Authors, via `@fontsource-variable/hanken-grotesk@5.3.1`                                                                                                                                                                                 | Latin interface text                                                                                                 | https://github.com/marcologous/hanken-grotesk                                                                      | SIL Open Font License 1.1                                                                                                                                                          | 2026-12-15 | `pnpm-lock.yaml`                                                                                                                                             |
| Space Grotesk (variable), © 2020 The Space Grotesk Project Authors, via `@fontsource-variable/space-grotesk@5.3.1`                                                                                                                                                                                    | Latin headings                                                                                                       | https://github.com/floriankarsten/space-grotesk                                                                    | SIL Open Font License 1.1                                                                                                                                                          | 2026-12-15 | `pnpm-lock.yaml`                                                                                                                                             |
| JetBrains Mono (variable), © 2020 The JetBrains Mono Project Authors, via `@fontsource-variable/jetbrains-mono@5.3.1`                                                                                                                                                                                 | Codes, identifiers, coordinates                                                                                      | https://github.com/JetBrains/JetBrainsMono                                                                         | SIL Open Font License 1.1                                                                                                                                                          | 2026-12-15 | `pnpm-lock.yaml`                                                                                                                                             |
| CesiumJS 1.148.1 (`cesium` npm package), © 2011-2026 CesiumJS Contributors, with its bundled third-party code and the assets we ship: star map (sky box images from NASA), IAU2006 tables, approximate terrain heights (other bundled assets are left out)                                            | 3D engine; star background behind the globe                                                                          | https://github.com/CesiumGS/cesium                                                                                 | Apache License 2.0; third-party notices in the package's `LICENSE.md`, shipped as `/cesiumStatic/LICENSE.md`                                                                       | 2026-12-15 | `pnpm-lock.yaml`                                                                                                                                             |
| EGM2008 geoid undulation grid, 2.5 arc-minute (`us_nga_egm08_25.tif`, PROJ-data; origin: US National Geospatial-Intelligence Agency)                                                                                                                                                                  | Converting GLO-30 heights from EGM2008 orthometric to WGS84 ellipsoidal                                              | https://raw.githubusercontent.com/OSGeo/PROJ-data/master/us_nga/us_nga_egm08_25.tif                                | Public domain                                                                                                                                                                      | 2026-12-15 | `sha256=4191d471eefebf24091b56dbc604353cb3b8cf8cc70e448bb9ae56a272bef17a`                                                                                    |
| EGM96 geoid undulation grid, 15 arc-minute (`us_nga_egm96_15.tif`, PROJ-data; origin: NGA)                                                                                                                                                                                                            | Test only: independent cross-check of the EGM2008 datum shift (not in any output)                                    | https://raw.githubusercontent.com/OSGeo/PROJ-data/master/us_nga/us_nga_egm96_15.tif                                | Public domain                                                                                                                                                                      | 2026-12-15 | `sha256=db493027562c9b004d7220fa881f5603adada4e1c5029b933fa7de4547b0e78d`                                                                                    |
| Natural Earth 1:10m physical vectors, `ne_10m_land` (made with Natural Earth)                                                                                                                                                                                                                         | Land/sea mask for the world backdrop of the Terrain basemap and the world terrain base                               | https://raw.githubusercontent.com/nvkelso/natural-earth-vector/master/geojson/ne_10m_land.geojson                  | Public domain                                                                                                                                                                      | 2026-12-15 | `sha256=1ac90796408bc6ad6911d69448485d3c4dbf2190370080368a09976e1c9f7416`                                                                                    |
| Natural Earth 1:10m physical vectors, `ne_10m_lakes` (made with Natural Earth)                                                                                                                                                                                                                        | Land/sea mask for the world backdrop of the Terrain basemap and the world terrain base                               | https://raw.githubusercontent.com/nvkelso/natural-earth-vector/master/geojson/ne_10m_lakes.geojson                 | Public domain                                                                                                                                                                      | 2026-12-15 | `sha256=2d036f53dedec578001c5c30c2959ee7d4eebc1306900fa4367c49929ec8f2d9`                                                                                    |
| Natural Earth 1:10m physical vectors, `ne_10m_minor_islands` (made with Natural Earth)                                                                                                                                                                                                                | Land/sea mask for the world backdrop of the Terrain basemap and the world terrain base                               | https://raw.githubusercontent.com/nvkelso/natural-earth-vector/master/geojson/ne_10m_minor_islands.geojson         | Public domain                                                                                                                                                                      | 2026-12-15 | `sha256=8c933ca7a4760256bdc46408355706e39764b0fa01c160c28888b90b4faec29f`                                                                                    |
| Terrain Tiles on AWS Open Data (Mapzen/Tilezen Joerd), Terrarium PNG, zoom 6, whole world (4096 tiles). Mixed open sources (at this zoom: ETOPO1, GMTED2010, SRTM); attribution list: https://github.com/tilezen/joerd/blob/master/docs/attribution.md                                                | Low-resolution elevation outside the GLO-30 extent: terrain levels 0-6 and the world backdrop of the Terrain basemap | https://elevation-tiles-prod.s3.amazonaws.com/terrarium/                                                           | Open data, attribution required (per-source terms in the attribution list)                                                                                                         | 2026-12-15 | `sha256(manifest of per-tile MD5)=adee4913497b18ca06d7c9b9c6f951f6e25e130a629b50ef670db3e54ff2b4eb`                                                          |
| Copernicus DEM GLO-30 Public (2021 release, COG), 291 one-degree tiles covering 60-79 E, 23-39 N. Attribution: produced using Copernicus WorldDEM-30 © DLR e.V. 2010-2014 and © Airbus Defence and Space GmbH 2014-2018 provided under COPERNICUS by the European Union and ESA; all rights reserved. | Terrain mesh (quantized-mesh) and the Terrain basemap (shaded relief)                                                | https://copernicus-dem-30m.s3.amazonaws.com/                                                                       | Copernicus DEM GLO-30 Public licence (free, attribution required; https://documentation.dataspace.copernicus.eu/APIs/SentinelHub/Data/DEM/resources/license/License-COPDEM-30.pdf) | 2026-12-15 | `sha256(manifest.json of per-file MD5)=0479fd91f8844ed3a34526b58dae101d2dfb0f65a87baff13a6f67dadd3e432c`                                                     |
| Natural Earth 1:10m, 1:50m and 1:110m vector themes (22 shapefiles: countries, boundary lines, states, populated places, ocean, lakes, rivers, glaciers, ice shelves, urban areas, marine names). Made with Natural Earth                                                                             | Streets and Dark basemaps, zoom 0 to 7 (coastline, borders, lakes, ice)                                              | https://naturalearth.s3.amazonaws.com/ (10m_cultural, 10m_physical, 50m__, 110m__; the bucket behind naciscdn.org) | Public domain                                                                                                                                                                      | 2026-12-15 | `sha256 of the 22 zips, concatenated in name order: c61cfe1a7bbc07d1e3874b8b4f5d8d9b76aee2571cc5299bfedf95e531459764`                                        |
| Daylight Map Distribution v1.58 coastlines (water polygons made from OpenStreetMap coastlines with OSMCoastline). © OpenStreetMap contributors                                                                                                                                                        | Sea areas of the Streets and Dark basemaps from zoom 6                                                               | https://daylight-map-distribution.s3.us-west-1.amazonaws.com/release/v1.58/coastlines-v1.58.tgz                    | ODbL 1.0                                                                                                                                                                           | 2026-12-15 | `sha256:4d412ac5042be1908f0f77b594aed22b3966d1f98b25b6e99a5e867bed9e7839`                                                                                    |
| Noto Sans (Regular, Medium, SemiBold, Italic) and Noto Sans Arabic (Regular, SemiBold), © 2022 The Noto Project Authors                                                                                                                                                                               | Map labels (Latin and Urdu), served as glyph ranges from our own tile server                                         | https://github.com/notofonts/notofonts.github.io/tree/main/fonts                                                   | SIL Open Font License 1.1                                                                                                                                                          | 2026-12-15 | `sha256 of the 6 TTF files, concatenated in name order: 98f2c773ae60ad6d5bb5c729461247ed887bdb3944db563cca8545f64ca90c78`                                    |
| Planetiler v0.11.2 with its bundled OpenMapTiles profile (tile schema © OpenMapTiles, CC-BY 4.0: the map must credit OpenMapTiles)                                                                                                                                                                    | Builds the vector tiles; defines their layer schema                                                                  | https://github.com/onthegomap/planetiler/releases/tag/v0.11.2                                                      | Apache-2.0 (code), BSD-3-Clause (profile code), CC-BY 4.0 (schema)                                                                                                                 | 2026-12-15 | `sha256:ef972d7ce4688c182fe05399dbebc877cb23ea38467f91454f61c9d95fb32248`                                                                                    |
| Copernicus DEM GLO-30 Public, water body mask (WBM auxiliary rasters), 291 tiles. Attribution: produced using Copernicus WorldDEM-30 © DLR e.V. 2010-2014 and © Airbus Defence and Space GmbH 2014-2018 provided under COPERNICUS by the European Union and ESA; all rights reserved.                 | Sea, lakes and rivers in the Terrain basemap                                                                         | https://copernicus-dem-30m.s3.amazonaws.com/                                                                       | Copernicus DEM GLO-30 Public licence (free, attribution required)                                                                                                                  | 2026-12-15 | `sha256(wbm/manifest.json of per-file MD5)=dc11afb96f9eaae4c964228882e98ac56e81dbf2477d6333f6782d7be2c9b8bb`                                                 |
| OpenStreetMap planet file planet-261207.osm.pbf (96336880702 bytes), cut to bbox 59,22,80,39 plus the place nodes of countries, states, cities and seas worldwide; extract is 863217993 bytes. © OpenStreetMap contributors                                                                           | Streets and Dark basemaps                                                                                            | https://osm-planet-eu-central-1.s3.eu-central-1.amazonaws.com/planet/pbf/2026/planet-261207.osm.pbf                | ODbL 1.0                                                                                                                                                                           | 2026-12-15 | `planet md5 (published, not re-computed): c82c3e978a93de5f4ad28bd3de2b0d85; extract sha256:63c675ac2673355fffa74fbeb4ecc0e8dc961cb82b5073158d436753fb7b3fc3` |

## Font licence

All fonts are under the SIL Open Font License, version 1.1
(https://openfontlicense.org), and are served from our own origin; nothing is
requested from a font CDN. The licence allows bundling and redistribution with
software, provided the copyright notice and the licence travel with the font
files. None is sold on its own and none has been modified.

- The five interface fonts (Noto Nastaliq Urdu, Noto Naskh Arabic, Hanken
  Grotesk, Space Grotesk, JetBrains Mono) are part of the web app. Their
  licence texts ship with it in `/licenses/THIRD-PARTY-NOTICES.txt`, which
  the build writes from the packages it bundles (every npm package in the
  shipped code, styles and fonts, with its version, licence and licence
  text; `apps/web/scripts/third-party-notices.ts`). The map's credits link to
  that file as "Software licences".
- The six map-label fonts (Noto Sans Regular, Medium, SemiBold and Italic;
  Noto Sans Arabic Regular and SemiBold) are converted to glyph ranges by
  `pipeline/osm` and used only by the tile renderer, which draws them into the
  Streets and Dark tiles. The licence text is beside the glyphs
  (`data/tiles/fonts/OFL.txt`, and `e2e/fixtures/mapdata/tiles/fonts/OFL.txt`
  for the test subset).

## 3D engine and the assets inside it

CesiumJS is copied into the web app at build time: its script, its web workers
and its `Assets` folder (`dist/cesiumStatic/`, about 7 MB), together with the
package's `LICENSE.md` (`dist/cesiumStatic/LICENSE.md`), which holds the
Apache 2.0 text and the notices of the third-party code compiled into the
engine. Of the bundled assets the map draws the star background
(`Assets/Textures/SkyBox`, from NASA imagery) and reads the IAU2006 and
approximate-terrain-height tables. The Natural Earth II picture, the moon and
water textures and the Maki icons are left out of the build, because no
feature of this app asks for them (`CESIUM_UNUSED_ASSETS` in
`apps/web/vite.config.ts`). The row in the table records the
package; no Cesium ion service or default Cesium imagery is used.

## End-to-end test fixture

`e2e/fixtures/mapdata/` (about 3 MB, committed) is a cut-out of the tiles built
from the sources above, made by `e2e/fixtures/build.mjs` on 2026-12-15 so that
the end-to-end tests can draw a map in CI. It adds no source of its own. It
contains: Copernicus DEM GLO-30 terrain above K2 base camp and Karachi and the
world backdrop from Terrain Tiles (mesh and relief), the EGM2008-derived geoid
grid, an OpenStreetMap / Natural Earth vector extract in the OpenMapTiles
schema, and subsets of the Noto Sans and Noto Sans Arabic glyphs (SIL OFL 1.1,
licence text included). The licences and attribution texts in the table above
apply to it unchanged, and the fixture's own description files carry them.
