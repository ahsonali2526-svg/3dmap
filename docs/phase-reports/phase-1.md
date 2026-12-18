# Phase 1 release test

Date: 2026-12-16. Tester: release-test agent. Scope: the map core only (globe,
terrain, four basemaps, controls, readouts, links). No data layers, search, 3D
buildings, live feeds or time slider exist, and none was tested.

Machine: Linux, 4 CPUs, 15 GB RAM, no GPU. Node v22.23.5, pnpm 12.29.0, Docker
29.9.3, behind a TLS-inspecting proxy with an outbound allowlist. No provider
keys.

**Result: the Phase 1 checks pass on this machine after the fixes in section 7.
Eight defects were found and fixed (one of them, dim names on Dark, only
partly), and the affected checks were run again. One weakness is a limit of the
design and is carried forward: place names change size where the engine changes
detail. Two things this machine cannot tell are still open: whether the map is
smooth on a real laptop GPU and on a real phone, and how Satellite looks with a
real provider key.**

Everything below was run in this session; the result next to each command is
what was seen. A previous tester's run was cut off by a machine restart. Nothing
of it was reused except three helper scripts (`e2e/scripts/phase1-*.mjs`,
`probe-imagery-zoom.mjs`), which were read, corrected (section 7) and run again
from the start.

## 1. Install, lint, typecheck, tests, build

Starting state: the previous stack was still up (Docker had restarted its
containers); it was removed with `pnpm --filter @pk3d/e2e stack:down`.
`node_modules`, every `dist` and every `.turbo` directory were deleted first.

First run:

| Command                                                    | Result                                                                                                                             |
| ---------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------- |
| `flock /tmp/pk3d-pnpm.lock pnpm install --frozen-lockfile` | Pass. 841 packages from the local store, 6 s                                                                                       |
| `pnpm lint`                                                | **Fail**: 4 ESLint errors and 3 Prettier warnings, all in leftover helper scripts under `e2e/scripts` (defect 1)                   |
| `pnpm typecheck --force`                                   | Pass, 6 of 6 tasks                                                                                                                 |
| `pnpm test --force`                                        | Pass: shared 67, db 41, worker 8, web 217, api 179 (the db, api and worker tests start their own PostgreSQL and Valkey containers) |
| `pnpm build --force`                                       | Pass, 3 of 3 tasks. Vite warns that the Cesium chunk is over 1,200 kB                                                              |

Final run, after all fixes (`pnpm lint`, `pnpm typecheck --force`,
`pnpm test --force`, `pnpm build --force`):

| Command                                                    | Result                                             |
| ---------------------------------------------------------- | -------------------------------------------------- |
| `pnpm lint`                                                | Pass (40 s)                                        |
| `pnpm typecheck --force`                                   | Pass, 6 of 6                                       |
| `pnpm test --force`                                        | Pass: shared 67, db 41, worker 8, web 217, api 179 |
| `pnpm build --force`                                       | Pass, 3 of 3                                       |
| `data/terrain/.venv/bin/python -m pytest -q tests` (in `pipeline/terrain`) | 16 passed                          |
| `python3 -m unittest discover -s pipeline/osm/tests`       | 6 passed                                           |
| `node infra/tiles/styles/build.mjs --check`                | Pass                                               |

## 2. Production stack and end-to-end tests

| Command                                                                                                                                                                   | Result                                                                                                                                                       |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `EXTRA_CA_FILE=/root/.ccr/ca-bundle.crt docker compose --project-directory . -p pk3d-e2e --env-file e2e/stack.env -f compose.prod.yaml -f infra/compose/compose.build-ca.yaml build` | Pass, 4 images. The CA overlay is needed on this machine only (proxy). Most layers came from the build cache: this was not a cold build         |
| `pnpm --filter @pk3d/e2e stack:up` (the small committed test data)                                                                                                        | Pass: 7 services healthy, administrator seeded, 21 s                                                                                                         |
| `E2E_REQUIRE_MAP_DATA=1 pnpm e2e --trace off`, first run                                                                                                                  | **75 passed, 2 failed** (defect 2: the test expected PNG basemap tiles; the app had been switched to WebP)                                                   |
| `PK3D_DATA_DIR="$PWD/data" pnpm --filter @pk3d/e2e stack:up`, then `E2E_REQUIRE_MAP_DATA=1 pnpm e2e --trace off` (the real tiles), after fixing the test                  | 77 passed (5.6 min)                                                                                                                                          |
| Final run on the test data, after all fixes: `stack:down`, `stack:up`, `E2E_REQUIRE_MAP_DATA=1 pnpm e2e --trace off`                                                      | **79 passed** (3.7 min; two more than before because of the new test in defect 5, desktop and phone)                                                         |
| Final run on the real tiles, after all fixes                                                                                                                              | **79 passed** (5.3 min)                                                                                                                                               |

`E2E_REQUIRE_MAP_DATA=1` makes a test fail, instead of being skipped, when the
stack lacks the map data it needs. No test was skipped in any run.

## 3. How the acceptance pictures were taken

`node e2e/scripts/phase1-acceptance.mjs docs/phase-reports/screenshots/phase-1`
against the production stack with the real tiles. It signs in through the login
form, opens map links (the app's own link format), waits until the app's own
statistics panel (Shift+D) says every tile in view is loaded and drawing has
stopped, hides the panel, reads the on-screen readout and photographs the page.
Nothing is mocked and no engine internals are touched. Desktop pictures are
1440 x 900 at device scale factor 2; phone pictures use Playwright's "Pixel 7"
and "iPhone 14" profiles unchanged (both drawn by Chromium: this is not Safari).

Every picture was opened and looked at. They are stored as WebP (quality 92,
converted from the PNG the script writes, to keep the repository small) in
[`screenshots/phase-1/`](screenshots/phase-1/); the readings are in
[`readings.json`](screenshots/phase-1/readings.json).

One thing to know when reading them: on this machine the app's speed governor
steps the map down to its "medium" tier (desktop) or "low" tier (phone), because
software drawing is slow. The pictures therefore show 1.5 device pixels per CSS
pixel, not 2 or 3. A real GPU that holds its frame rate would draw sharper.

## 4. Acceptance checks

### a. "The Karakoram looks right"

Pictures: `a1-k2-baltoro-x1/x2`, `a2-k2-summit-x1/x2`, `a3-hunza-rakaposhi-x1/x2`,
`a4-nanga-parbat-x1/x2` (Terrain basemap, exaggeration 1 and 2), `a5-peak-*`.

What is seen: the Baltoro glacier with its medial moraines running to Concordia,
the Godwin-Austen glacier and K2 above it; Rakaposhi's north face above the
Hunza valley; the Nanga Parbat massif standing alone above the Indus. Snow line,
valley floors and ridges are where they should be. No holes, spikes, cracks
between tiles or steps. At exaggeration 2 the mesh stays closed.

Peak heights, read from the app's own readout. The published summit position was
opened straight down; then the pointer was moved over a grid around it, three
times finer each pass, keeping the highest "Under the pointer" reading.

| Peak         | Published | App, at the published position | App, highest nearby | Raw GLO-30, highest cell within 3 km | App below published |
| ------------ | --------- | ------------------------------ | ------------------- | ------------------------------------ | ------------------- |
| K2           | 8,611 m   | 8,518 m                        | 8,566 m             | 8,570.6 m                            | 45 m                |
| Nanga Parbat | 8,126 m   | 8,011 m                        | 8,095 m             | 8,104.3 m                            | 31 m                |
| Rakaposhi    | 7,788 m   | 7,631 m                        | 7,645 m             | 7,649.2 m                            | 143 m               |

The raw column was read from the source rasters under `data/terrain/src/glo30`
with rasterio. The app is within 4 to 9 m of the highest cell of its source; the
rest of the shortfall is the source's: a 30 m radar surface model rounds off
sharp summits, Rakaposhi's most of all. No correction is applied and none is
claimed.

Datum: the readout says "m above sea level" (Urdu: "سطحِ سمندر سے ... میٹر بلند").
The terrain mesh stores heights above the WGS 84 ellipsoid, as the 3D engine
needs; the readout subtracts the EGM2008 geoid height from `geoid.json`
(`apps/web/src/features/map/lib/geoid.ts`). If that file cannot be loaded, the
readout says "m above the ellipsoid" instead of passing one off as the other.
With exaggeration on, the readout still gives the true height (Sukkur reads
63 m at exaggeration 4).

Weakness: the Terrain picture goes to zoom 12 (about 33 m a pixel here), which
is the resolution of the elevation data it is painted from. Closer than about
10 km it is soft (`a5-peak-k2`, `a3-hunza-rakaposhi-x1`): the shape of the
ground is sharp, its colouring is not. (Corrected in the review round, section
10, P1-02: the first version of this report said the picture stopped at zoom 11
and that zoom 12 was not built. Zoom 12 had been built before the test and was
being served. Measured with `node e2e/scripts/probe-imagery-zoom.mjs 2 terrain`:
the close views ask for zoom 12 tiles and enlarge them, the ideal zoom for
those views being 13.7 to 15.5. The softness is the 30 m source, not a missing
level and not the engine's choice of level; a deeper level would only enlarge
the same data.)

### b. "The Indus plain looks right"

Pictures: `b1` to `b3` (Sukkur and the Indus, one at exaggeration 4), `b4`, `b5`
(Punjab plains at Multan), `b6`, `b7` (the delta), `b8` (Streets).

What is seen: the Indus and its old channels, the Sukkur barrage canals fanning
out, the Rohri hills as the only relief; a flat plain at Multan to the horizon;
the delta's creeks and the coast. No terracing, no banding, no seams between
tiles, no spikes or holes, also at exaggeration 4.

Elevation at the centre of a straight-down view from 6 km (`b9` in
`readings.json`):

| Place                          | Expected     | App     |
| ------------------------------ | ------------ | ------- |
| Sukkur, city centre            | about 65 m   | 70 m    |
| Multan, city centre            | about 120 m  | 126 m   |
| Lahore, city centre            | about 215 m  | 222 m   |
| Karachi coast, Clifton beach   | 0 to 10 m    | 0 m     |
| Karachi, Saddar                | 10 to 20 m   | 12 m    |
| Arabian Sea, 30 km off Karachi | 0 m          | 0 m     |
| Islamabad, Zero Point          | about 540 m  | 544 m   |
| K2 base camp                   | about 5,100 m | 4,972 m |

City readings are a few metres high because GLO-30 is a surface model: it
measures roofs and trees, not the street. The K2 base camp point is on the
glacier below the camp.

### c. Globe, home view, street level, states

| Check                                  | Pictures                                                        | Verdict                                                                                                                                                                                                                 |
| -------------------------------------- | --------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Whole globe                            | `c01-globe`, `c02-globe-streets`                                | Good. Round globe on a dark sky, relief and country names readable                                                                                                                                                      |
| Pakistan home view                     | `c03-home`, `c04-home-streets`, `c05-home-dark`, `c21-light-theme-home` | Terrain: good. Streets and Dark: names in the northern third (Afghanistan, Kabul, Islamabad) are drawn twice the size of the rest, and soft (open item 1)                                                       |
| Country scale, Streets                 | `c20-attribution-streets`                                       | Good: road classes, shields, English and Urdu names, borders                                                                                                                                                            |
| Lahore, Streets                        | `c06` (city), `c07` (street level), `c08` (tilted)              | Good at city scale. At street level every lane, the fort and Badshahi mosque are drawn; names are small because the last zoom level is shown below its designed size. Faint grey smudges from the lit terrain surface   |
| Lahore, Dark                           | `c09-lahore-dark-street`                                        | Usable, but low in contrast at the closest zoom. Minor names were brightened (defect 6); small names are still hard to read                                                                                             |
| Islamabad, Streets and Dark            | `c10`, `c11`, `c12` (tilted), `c13` (Terrain, Margalla hills)   | Good: sector grid, avenues, names readable                                                                                                                                                                              |
| Terrain and Dark side by side          | `c14-terrain-dark-side-by-side`                                 | Same view in both. On Dark the names in the hills lie on the slopes and are stretched (open item 1)                                                                                                                     |
| Satellite without a key                | `c15-settings-satellite-add-a-key`, `c16-satellite-link-falls-back` | The tile is locked and says "Add a key to enable", linked to the keys page. A link that asks for Satellite shows Terrain with the notice "Satellite is not available here". No imagery is requested, nothing is faked |
| Urdu, right to left                    | `c17`, `c18`, `c19`                                             | Page direction is `rtl`; controls, panel, scale bar and readout are mirrored; Nastaliq headings and Naskh text are joined correctly; no missing glyphs                                                                  |
| Attribution                            | `c20-attribution-terrain`, `c20-attribution-streets`            | Always on screen, one line, expands to the full text: Copernicus notice, OpenMapTiles, OpenStreetMap contributors, Natural Earth, Terrain Tiles sources, CesiumJS                                                       |

Borders are drawn as OpenStreetMap and Natural Earth have them (Line of Control
dashed). They were not reviewed against the Survey of Pakistan's depiction.

### d. Phones

Pixel 7 (412 x 839) and iPhone 14 (390 x 664) profiles, pictures `d-pixel7-*`
and `d-iphone14-*`.

| Check                          | Result                                                                                                                                                                             |
| ------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Sideways scrolling             | None, in English and Urdu, portrait and landscape                                                                                                                                  |
| Controls                       | All on screen and at least 40 px in both directions. Two text links are shorter than 40 px: the coordinates line (20 px) and "Show all credits" (24 px)                                              |
| Bottom panel                   | Opens from the bottom, scrolls inside itself; Streets was chosen in it with a tap and the map changed                                                                              |
| One-finger drag                | Map moved (longitude 74.34 to 74.46 and 74.49)                                                                                                                                     |
| Pinch out                      | Zoomed in (60 km to 44 km and 40 km)                                                                                                                                               |
| Two fingers up                 | Tilted (-90 to -75 and -71 degrees)                                                                                                                                                |
| Tap                            | Readout switches to "Last tap" with position and elevation                                                                                                                         |
| Landscape                      | Fits. On the 390 px high window the fullscreen button touched the credits line (defect 7, fixed)                                                                                   |
| Stops drawing when left alone  | **It did not** on either phone over Lahore: about 3 frames a second for ever (defect 5, fixed)                                                                                     |

The gestures are real touch events sent through the browser's DevTools protocol.
This says the handlers work; it does not say how the map feels under a thumb.

### Controls, one by one

`node e2e/scripts/phase1-controls.mjs` (written in this run) uses each control
on the real page at 1440 x 900 and reads the result from the map link in the
address bar. All ten passed on the final build:

| Control                       | Seen                                               |
| ----------------------------- | -------------------------------------------------- |
| Zoom in button                | 60.0 km to 30.1 km                                 |
| Zoom out button               | 30.1 km to 60.0 km                                 |
| Mouse wheel                   | 60.0 km to 19.3 km                                 |
| Mouse drag                    | map panned (longitude 74.3436 to 74.3460)          |
| 3D button                     | pitch -90 to -35 degrees, same point kept in view  |
| Shift + Left arrow, 3 times   | heading 0 to 315 degrees                           |
| Compass                       | heading back to 0                                  |
| 2D button                     | pitch back to -90                                  |
| Home button                   | all of Pakistan (2,246 km up)                      |
| Fullscreen button             | the map became the fullscreen element              |

The end-to-end tests cover the exaggeration slider, basemap switching, links
(copy, reopen in a fresh browser, Back and Forward) and the readouts.

### e. "Smooth on a laptop"

**Not answered here.** Headless Chromium on this machine draws WebGL in software
(SwiftShader): 2 to 4 frames a second. No frame rate measured here says anything
about a laptop GPU or a phone. What does carry over is below
(`node e2e/scripts/phase1-performance.mjs`, 1440 x 900 at scale 1, real tiles,
full numbers in [`performance.json`](screenshots/phase-1/performance.json)).

| Measure                                              | Value                                                                                                                                         |
| ---------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------- |
| Login page                                           | 9 requests, 426 kB. **No Cesium request** (checked against the browser's resource list)                                                       |
| Scripts, gzip                                        | App shell 313 kB (1,022 kB raw); map page 21 kB; Cesium engine 1,059 kB (3,982 kB raw), loaded only when the map opens; error reporter 157 kB, loaded only when a DSN is set |
| Home view, cold cache                                | 180 requests, 3.5 MB: Cesium script 1.08 MB, Cesium workers 0.99 MB, terrain description 0.43 MB, 26 terrain tiles 0.29 MB, 128 relief tiles 0.73 MB |
| Time to the engine being ready (first globe frame)   | 1.5 s after navigation. Software drawing; first contentful paint 0.2 s                                                                        |
| Time until every tile of the home view is drawn      | 23 s. Software drawing: not representative                                                                                                    |
| Karakoram fly-in (7 links, 1,500 km down to 9 km)    | 679 requests, 11.3 MB                                                                                                                         |
| 2.5 minutes of scripted panning, zooming and turning | 1,131 tile requests, 6.7 MB. Only two places were visited: each step waits on software frames                                                 |
| JavaScript heap after that                           | 43 MB used (42 MB after a forced collection), 38 MB before. Texture memory on the graphics side is not measured by this                       |
| Frame interval while moving                          | Median 386 ms, 90th percentile 425 ms, 17 samples. **Software drawing: a relative figure only**                                               |
| Long tasks (over 50 ms)                              | 632, of them 620 over 200 ms and 64 over 1 s. Under software drawing every frame is a long task, so this says nothing about a GPU             |

What would hurt on a real device, from these numbers and from reading the code:

1. The first visit to the map downloads about 2.1 MB of Cesium (script and
   workers) before anything is drawn. On a slow phone connection that is
   several seconds. Afterwards the browser's HTTP cache holds it: the engine
   script for a year (hashed file name, `immutable`), the workers and assets
   under `/cesiumStatic` with `no-cache`, so each visit asks the server
   whether they changed and gets a short "not modified" answer. The service
   worker deliberately does not hold Cesium (corrected in the review round:
   this line said it did).
2. The app shell script is 313 kB gzipped and is needed even for the login
   page. Splitting the admin pages out would shrink it.
3. `layer.json`, the terrain description, is 0.43 MB on the wire because it
   lists 721,578 tiles. It is fetched once per visit.
4. A tilted city view on Streets asks for 180 to 310 basemap tiles
   (`probe-imagery-zoom.mjs`). Each is drawn on the server on first request
   (median 51 ms as measured by the tiles agent) and cached after that. An
   empty cache and several users at once will feel slow. Since the review
   round `/tiles/basemap` is rate-limited per client address (section 10,
   SEC-1).
5. The idle redraw loop (defect 5) would have drained phone batteries. It is
   fixed, and a test now guards it.
6. The speed governor has only ever been seen stepping down under software
   drawing. Whether its thresholds are right on a mid-range phone is unknown.

## 5. Zoom levels the basemap is drawn at

`node e2e/scripts/probe-imagery-zoom.mjs 2 streets`: the zoom a flat web map
would use for each view, and the zooms the 3D engine asked for.

| View                        | Ideal zoom | Highest zoom asked for | Tiles |
| --------------------------- | ---------- | ---------------------- | ----- |
| Whole globe                 | 3.2        | 3                      | 48    |
| Pakistan                    | 6.2        | 6                      | 110   |
| Punjab                      | 8.7        | 9                      | 150   |
| Lahore, city                | 13.2       | 13                     | 132   |
| Lahore, streets             | 17.5       | 18                     | 248   |
| Lahore, tilted              | 16.4       | 17                     | 314   |
| Islamabad, tilted from 9 km | 14.1       | 14                     | 184   |

The engine picks the right zoom for most of the screen. It picks per terrain
tile, though, so two neighbouring pieces of ground can be one zoom apart, and
the names painted into them then differ in size by a factor of two (open item
1).

## 6. Built extent of the map data

No build was started by the test run or by the review round. (The Terrain
picture row was wrong in the first version of this report and is corrected
here: zoom 12 was complete before the test, see section 10, P1-02.)

| Data             | Extent                                                                                                                                                  | Size            |
| ---------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------- |
| Terrain mesh     | Levels 0 to 6: whole world (provisional low-resolution backdrop). Levels 7 to 11: 60 to 79 E, 23 to 39 N. Levels 12 and 13: 60.8 to 77.9 E, 23.6 to 37.3 N | 721,578 tiles, 8.4 GB |
| Terrain picture  | Zoom 0 to 6 world, zoom 7 to 12 for 60 to 79 E, 23 to 39 N (zoom 12: 50,176 tiles)                                                                      | 75,925 tiles, 589 MB  |
| Streets and Dark | Zoom 0 to 7 world, zoom 8 to 14 for 59 to 80 E, 22 to 39 N, drawn up to zoom 18. OpenStreetMap data of 2026-12-07                                       | 1.2 GB          |

## 7. Defects found, and what was done

1. **`pnpm lint` failed.** Leftover helper scripts in `e2e/scripts` had unused
   variables and were not formatted. `_diag.mjs` (a scratch file) was deleted,
   the others corrected. Re-run: pass.
2. **Two end-to-end tests failed.** The app had been switched to WebP basemap
   tiles (a third of the bytes of PNG) without updating the test, which
   expected `image/png`. The test now expects the format the address names.
   README, DEPLOYMENT and `pipeline/osm/README.md` said `.png`; corrected.
3. **The acceptance script ignored its output directory** when run without
   `--only` and wrote into `./phase-1`. Fixed.
4. **The peak search missed summits.** An 11 x 11 grid over 2 km steps 300 m at
   a time; K2 read 8,518 m. The script now refines around the highest reading
   twice; K2 reads 8,566 m, 4 m under the highest cell of the source.
5. **The map never stopped drawing at some camera positions.** Found on both
   phone profiles looking straight down on Lahore from 60 km: 3 frames a
   second without end, nothing moving, no requests. Cause, traced in the
   running build: before every frame Cesium checks whether the camera turned,
   for an event its own entity clustering subscribes to. The check reads
   `camera.heading`, and that read moves the camera into a local frame and
   back; at some positions the round trip shifts the direction by one unit in
   the last place every time, Cesium sees a camera that moved and draws
   again. Fix in `apps/web/src/engine/cesium-engine.ts`: the check is wrapped
   so that it leaves the camera's vectors exactly as they were
   (`#keepCameraStillWhenRead`), and the engine's own per-frame and on-demand
   reads no longer disturb the camera either. After the fix the same view
   reports 0 frames a second once loaded, and the phone acceptance run fell
   from over 10 minutes a device to under 3. New end-to-end test: "the map
   stops drawing when nothing moves". It passes on the fixed build on desktop
   and phone; it was not run against the old build in the test window size, so
   it is a guard for this camera position, not a proof for every position. The
   wrapper uses a Cesium method that is not public API (`_updateCameraChanged`);
   if a Cesium release renames it the wrapper does nothing and the test is the
   alarm.
6. **Small names on Dark were too dim.** Road, place-of-interest, suburb,
   village and state names were brightened in `infra/tiles/styles/build.mjs`;
   `dark.json` regenerated; the manifest version moved from
   `region261207-d258c68f` to `region261207-b76acf23`. Better, not solved (see
   the table in 4c). The claim made here at first, that the new version alone
   meant no old tile is served, was wrong for a renderer that had not been
   restarted (the standalone development tile service was such a one); the
   version is now a fingerprint that the renderer itself must hold (section
   10, P1-01).
7. **Phone held sideways: the fullscreen button touched the credits line** in a
   390 px high window. It is now hidden when the window is 420 px high or
   less. (Safari on iPhone does not offer fullscreen at all, so there the
   button never existed.) Retaken: `d-iphone14-7-landscape`.
8. **The settings panel told users that heights are "above the WGS84
   ellipsoid"** while the readout says "above sea level". The sentence is the
   description field of the terrain tileset. It now says what the user needs:
   "Detailed terrain (Copernicus GLO-30, about 30 m) covers 60-79 E, 23-39 N.
   The rest of the world is a low-resolution backdrop." Changed in
   `pipeline/terrain/04_build_mesh.py` and in the built `layer.json` (one
   field; no tile was rebuilt). It is still English in the Urdu interface,
   because it is the server operator's own text.

Files changed by this run: `apps/web/src/engine/cesium-engine.ts`,
`apps/web/src/features/map/components/nav-controls.tsx`,
`e2e/tests/map.spec.ts`, `e2e/scripts/*` (three corrected, one deleted, `phase1-controls.mjs` added),
`infra/tiles/styles/build.mjs`, `infra/tiles/styles/dark.json`,
`pipeline/terrain/04_build_mesh.py`, `pipeline/osm/README.md`, `README.md`,
`docs/DEPLOYMENT.md`, this report and its pictures. Outside the repository's
tracked files: `data/terrain/tiles/mesh/layer.json` (description) and
`data/tiles/basemap-manifest.json` (version). Nothing was committed.

## 8. Open items

1. **Name sizes on Streets and Dark.** Names are painted into raster tiles
   that lie on the ground. Where the engine draws neighbouring ground at
   different detail, names differ in size by a factor of two across a visible
   line. This shows in the first thing a user sees after choosing Streets: the
   home view of Pakistan, north of about 33.75 N. On slopes seen from an angle
   names are stretched, and far names in tilted views are small. The cure is
   names drawn as separate labels that face the viewer, on a basemap without
   names; that is a Phase 2 piece of work, not a setting.
2. **Speed on real devices: untested.** See 4e.
3. **Satellite: never seen.** No key was available. The four provider adapters
   are tested against a stand-in server only.
4. The Terrain basemap has no names or borders and is soft closer than about
   10 km: its deepest level, zoom 12, is the resolution of the source data.
5. Dark is low in contrast at the closest zoom.
6. Faint smudges on Streets at street level: the terrain is a surface model,
   so buildings are small bumps, and the lit surface shows them.
7. Two text links on phones are shorter than a comfortable touch target.
8. (Closed in the review round, SEC-1.) No rate limit on `/tiles/basemap`;
   any version string was accepted as a cache key.
9. Google's and Mapbox's licence conditions for the Satellite proxy are
   unresolved (see README). Since the review round both stay off, even with a
   key, until the operator sets `SATELLITE_ALLOW_UNVERIFIED=true` (LIC-5).
10. The CI workflow has still not run on GitHub.
11. Boundaries are not reviewed against the Survey of Pakistan's depiction.
12. The app shell script (313 kB gzipped) is loaded for the login page.

## 9. Summary

Works (seen in this run):

- Clean install, lint, typecheck, 512 unit and integration tests, build.
- Production images build; the stack starts healthy on the test data and on
  the real tiles; end-to-end tests pass on both (see section 2).
- 3D globe from the whole Earth to street level; rotate, tilt, zoom by mouse,
  keys and touch; 2D/3D button; home; compass; fullscreen.
- Terrain: Karakoram and Indus plain look right; no seams, holes, spikes or
  terracing; exaggeration 1 to 4 seen.
- Elevation readout above sea level (EGM2008), within 4 to 9 m of the source
  data at three summits and plausible at eight lowland points; honest label if
  the geoid is missing.
- Basemaps: Terrain, Streets, Dark from self-hosted open data; Satellite
  locked with "Add a key to enable"; nothing fetched from third-party servers.
- Scale bar, coordinates, "under the pointer", "centre of the screen" and
  "last tap" readouts.
- Links reopen the same view and basemap; a link to an unavailable basemap
  falls back and says so.
- English and Urdu (right to left), light and dark theme.
- Attribution always visible and complete.
- Phone layouts: no overflow, bottom panel, gestures; the map goes idle when
  nothing moves.
- Login page loads no Cesium.

Does not work, or deferred:

- Name sizes jump by a factor of two across detail boundaries on Streets and
  Dark, visibly in the Streets home view (open item 1).
- Smoothness on a laptop GPU and on real phones: not tested, cannot be tested
  here.
- Satellite with a real key: not tested.
- Terrain picture zoom 12; names and borders on Terrain.
- Dark contrast at the closest zoom.
- Rate limit and cache-key check for basemap tiles.
- Data layers, search, 3D buildings, live feeds, time slider: Phase 2 and
  later, by design. The `MapEngine` interface and layer registry are in place
  for them and were not exercised beyond their unit tests.

The stack was taken down at the end of the run
(`pnpm --filter @pk3d/e2e stack:down`). Left as found: the standalone tile
service `pk3d-tiles` on port 8090 and three stopped `pk3d-test-*` containers,
none of which this run started.

## 10. Review findings

Two independent reviewers read Phase 1 after the test above and reported 22
findings. Each was checked against the code before anything was changed. All 22
were real (DOC-1 is the same finding as P1-02). The fixes were made in two
sittings (the first was cut off; the second checked what it had left, finished
it and ran everything below).

| Id | Severity | Verdict | What changed |
| --- | --- | --- | --- |
| P1-01 | medium | fixed | The basemap version is now the fingerprint of the styles, renderer config, sprites, fonts and vector tiles (`infra/tiles/fingerprint.mjs`, 12 hex digits). The renderer serves a style only under the fingerprint of the files it has loaded and restarts itself when they change (`start-renderer.sh`); nginx asks it for exactly the version in the address and no longer stores 404s. A renderer with old styles or data therefore answers 404 for the new version instead of drawing the old picture under it. `06-manifest.sh`, the API's manifest check, the test fixture and DEPLOYMENT section 6 follow. Test: `bash infra/tiles/test.sh` (style edit while running), e2e "basemap tiles exist only under the version the server publishes" |
| P1-02, DOC-1 | medium, low | fixed | Sections 4a, 4e, 6, 7 and 8 of this report, README, DEPLOYMENT and `pipeline/terrain/README.md` corrected: relief zoom 0-12, 75,925 tiles, 589 MB. Close-range softness measured again: zoom 12 is what is drawn; the cause is the 30 m source (section 4a). The service-worker sentence corrected. The manifest's `tiles` template now says `.webp`, as the API hands out (e2e compares the two). Pictures and performance figures retaken on the current tiles |
| P1-03 | medium | fixed | `flyTo` jumps (duration 0) when the system asks for reduced motion (`flightDuration` in `view-math.ts`). Unit tests; e2e with emulated reduced motion: Home from street level shows no scale in between, and Back returns |
| P1-04 | medium | fixed | `tilejson.json` advertises the highest level whose every block (and every level below it) is in the done log; a partly built level is named in the build output and not advertised. Written atomically. `--tilejson-only` added. Tests in `tests/test_pipeline_state.py` |
| P1-05 | low | fixed | Step 3 rasters, manifests, `geoid.json` and `tilejson.json` are written to a temporary name, synced and renamed. The two Python environments are marked installed only after pip succeeds, by the checksum of `requirements.txt`. Tests: an interrupted write leaves no file that looks finished |
| P1-06 | low | fixed | A SOURCES.md row is written only when something was downloaded in that run (or when no row for that source and checksum exists yet); the key no longer contains the date. `02-osm.sh` needs no network when the extract exists. Tests in `pipeline/terrain/tests` and `pipeline/osm/tests/test_sources.py` |
| P1-07 | low | fixed | 13 `.pyc` files removed from the index (`git rm --cached`, staged, not committed); `__pycache__/`, `*.py[cod]`, `.pytest_cache/` ignored |
| P1-08 | low | fixed | The toast viewport moves into the fullscreen element while there is one (`toaster.tsx`). Unit test; e2e: "Link copied" is visible inside the fullscreen map |
| P1-09 | low | fixed | With sky at the screen centre the controls act on the camera where it stands: tilt and compass turn it in place, arrow keys slide it over the ground below, zoom changes its height above that ground. Link pitch is still accepted up to +90 (old links keep working); the controls now bring such a view back. Unit tests (`lookPitch`); e2e with the link from the finding |
| P1-10 | low | fixed | `endDiscreteMove()` is called when the Home flight ends or is interrupted: a move that changed nothing drops its pending history entry. Unit tests in `url-sync.test.ts` |
| P1-11 | low | fixed, not run on GitHub | New CI job `pipeline`: `build.mjs --check`, the OSM unit tests, `test_qmesh.py` and `test_pipeline_state.py`; the e2e job also runs `infra/tiles/test.sh`. The workflow passes actionlint; it has still never run on GitHub (no remote) |
| SEC-1 | medium | fixed | Only the current fingerprint exists: any other version is 404 with `no-store`, not drawn, not stored (version must be 12 hex digits; free text is refused by the address pattern). Rate limits per client address in nginx, 429 with `Retry-After`: all tile requests 300/s (burst 1,500), tiles that must be drawn 40/s (burst 600, 300 at once); configurable. Tests: `infra/tiles/test.sh`, e2e |
| SEC-2 | medium | fixed | Tile budget in Valkey (`providers/satellite/budget.ts`): per user per day, all users per day, all users per month, atomic. Defaults inside the provider's free allowance (month 90 % of it, day month/15, user day/4); `IMAGERY_TILES_PER_*` override; 0 is a kill switch. Answers 429 with the reason; counters on `/settings/keys`. Unit and integration tests. Not run against a real provider (no key) |
| LIC-1 | medium | fixed | The map config carries `attributionLinks` (text + https URL); the credits line and list render "© OpenStreetMap contributors" (to openstreetmap.org/copyright), "© OpenMapTiles" and "Natural Earth" as links with `rel="noopener noreferrer"`; plain text is kept for exports. Contract, API, component and e2e tests |
| LIC-2 | low | fixed, wording to be compared with the licence PDF | The liability sentence is in the terrain credit (mesh `layer.json`, relief `tilejson.json`, so in the app's credits list) and in SOURCES.md. Wording taken from two redistributors that agree word for word; the licence PDF could not be fetched from this machine |
| LIC-3 | low | fixed | Mesh `layer.json` and relief `tilejson.json` carry one shared credit including the world backdrop (Terrain Tiles sources, Natural Earth), so it shows on every basemap. Built files rewritten with `--layer-only` / `--tilejson-only`; no tile rebuilt |
| LIC-4 | low | fixed | SOURCES.md: introduction rewritten for Phase 1, font section covers the six map-label fonts, new row and section for CesiumJS 1.148.1 and the assets inside it; Cesium's `LICENSE.md` now ships at `/cesiumStatic/LICENSE.md` |
| LIC-5 | low | fixed | `google` and `mapbox` stay off with a key (`terms_not_met`; basemap reason `provider_terms`) unless `SATELLITE_ALLOW_UNVERIFIED=true`; `/settings/keys` shows the adapter's verification text. Tests in shared, API and web |
| SEC-3 | low | fixed | The tile cache runs as user 101, read-only root, all capabilities dropped, tmpfs for its scratch directories; a one-shot `tiles-cache-owner` gives it the cache volume. The dev `caddy` image is pinned by digest. Checked by `infra/tiles/test.sh` and on the running production stack |
| SEC-4 | low | fixed | Google `createSession` runs under its own 10 s limit, with `redirect: 'error'`, and a failure is remembered for 30 s; a caller that aborts no longer fails the others. Unit tests against a stand-in; not run against Google (no key) |

Also changed while doing this: 5 files reformatted and 2 lint errors fixed that
the first sitting had left; `e2e/scripts/probe-imagery-zoom.mjs` can count
relief tiles (`... 2 terrain`).

Files outside the repository's tracked tree that were rewritten:
`data/tiles/basemap-manifest.json` (version `87b0b58bfe5b`),
`data/terrain/tiles/mesh/layer.json` and
`data/terrain/tiles/relief/tilejson.json` (attribution). Nothing was committed.

### Checks after the review fixes

Everything from a clean state (`node_modules`, `dist`, `.turbo` deleted).

| Command | Result |
| --- | --- |
| `flock /tmp/pk3d-pnpm.lock pnpm install --frozen-lockfile` | Pass, 841 packages |
| `pnpm lint` | Pass |
| `pnpm typecheck --force` | Pass, 6 of 6 |
| `pnpm test --force` | Pass: shared 77, db 41, worker 8, web 234, api 204 (564) |
| `pnpm build --force` | Pass, 3 of 3 |
| `data/terrain/.venv/bin/python -m pytest -q tests` (in `pipeline/terrain`) | 23 passed |
| `python3 -m unittest discover -s pipeline/osm/tests` | 8 passed |
| `node infra/tiles/styles/build.mjs --check` | Pass |
| `bash infra/tiles/test.sh` | all 23 checks passed |
| Image build with the CA overlay (command as in section 2) | Pass, 4 images |
| `stack:up` on the test data, `E2E_REQUIRE_MAP_DATA=1 pnpm e2e --trace off` | **89 passed** (5.1 min), none skipped |
| `PK3D_DATA_DIR="$PWD/data"` `stack:up`, same e2e command, real tiles | **89 passed** (7.9 min), none skipped |
| `docker compose -f compose.yaml config --quiet`, same for `compose.prod.yaml` | Pass |

Relief zoom asked for on the Terrain basemap
(`node e2e/scripts/probe-imagery-zoom.mjs 2 terrain`, real tiles):

| View | Ideal zoom | Highest zoom asked for |
| --- | --- | --- |
| Pakistan | 6.2 | 6 |
| Punjab | 8.7 | 9 |
| Lahore, city | 13.2 | 12 |
| Islamabad, tilted from 9 km | 14.1 | 12 |
| K2, straight down from 20 km | 13.7 | 12 |
| K2, straight down from 12 km | 15.5 | 12 |
| Hunza, tilted from 6 km | 14.5 | 12 |
