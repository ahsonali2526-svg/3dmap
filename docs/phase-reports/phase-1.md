# Phase 1 acceptance report

Date: 2026-12-18. Scope: the map core (globe, terrain, the four basemaps,
controls, readouts, links, Urdu, phones). Search, place names, boundaries and
the layers panel are Phase 2 and are reported in [phase-2.md](phase-2.md).

**This report replaces the earlier version dated 2026-12-16.** That version was
written before the review fixes and had not been checked against a fresh run,
so it was treated as unverified. Everything below was run again on
2026-12-18 on freshly rebuilt data and freshly built images; every number and
picture in this report comes from that run. Where today's result matches the
earlier report, that is now confirmed; where it differs, today's figure is the
one given.

Machine: Linux, 4 CPUs, 15 GB RAM, no GPU. Node 22.23.5, pnpm 12.29.0, Docker
29.10.1, behind a TLS-inspecting proxy with an outbound allowlist. No provider
keys of any kind.

**Result: Phase 1 is accepted on this machine, with the limits listed in
section 8.** The terrain, the three self-hosted basemaps, the controls, the
readouts, links, Urdu and the phone layouts all work and were seen working.
Three things this machine cannot show are still open: smoothness on a real
laptop GPU and a real phone, Satellite with a real key, and the CI workflow
running on GitHub. One visible weakness of the design is carried forward: on
Streets and Dark the names baked into the basemap change size where the engine
changes detail.

Two things in the brief for this run were not as described, and are said here
so nobody relies on them: Chromium for Playwright was **not** preinstalled on
this machine (it was copied from the official `mcr.microsoft.com/playwright:v1.63.0-noble`
image into `/opt/pw-browsers`; `playwright install` was never run), and the
machine restarted once during the run (Docker was restarted by hand; the
interrupted steps were run again from the start).

## 1. Build, lint, typecheck, tests

| Command | Result |
| --- | --- |
| `pnpm lint` | Pass |
| `pnpm typecheck` | Pass, 6 of 6 (after adding `layers` to a contract test fixture, see section 7) |
| `pnpm test` | Pass: shared 80, worker 8, db 65, api 220, web 290: **663 tests** (db, api and worker start their own PostgreSQL and Valkey containers) |
| `pnpm build` | Pass. Vite warns that the Cesium chunk is over 1,200 kB, as expected |
| Terrain pipeline, `python -m pytest -q tests` in `pipeline/terrain` | 24 passed |
| OSM pipeline, `python3 -m unittest discover -s pipeline/osm/tests` | 8 passed |
| Places pipeline, `pytest -q pipeline/places/tests` | 8 passed |
| Boundaries pipeline, `pytest -q pipeline/boundaries/tests` | 4 passed |
| `node infra/tiles/styles/build.mjs --check` | Pass |

The web count includes tests added after the main run for the two fixes in
section 7 (fly-to landing and Urdu text order); the counts in the table are from
the final run.

## 2. Data rebuilt for this run

| Data | Command | Result |
| --- | --- | --- |
| Terrain mesh | `pipeline/terrain/run_all.sh` (step 04 rebuilt level 13 in full) | 612,352 level-13 tiles written in 1,250 s, 0 fallbacks; 721,578 tiles in all, levels 0 to 13; `06_validate`: "validation OK" |
| Terrain check in Cesium | `07_check_cesium` | Globe, Pakistan and Karakoram views loaded with 0 errors (64 s, 71 s, 122 s). The step was cut off by the machine restart after these three views and was not run again; the acceptance run below covers the same ground |
| Terrain picture (relief) | as built | Zoom 0 to 12, 75,925 tiles |
| Streets and Dark | `pipeline/osm/build.sh` | Finished; basemap version (fingerprint) `45b775ddf54b`; OpenStreetMap extract of 2026-12-07 |

Built extent:

| Data | Extent |
| --- | --- |
| Terrain mesh | Levels 0 to 6 whole world (low-resolution backdrop). Levels 7 to 11: 60 to 79 E, 23 to 39 N. Levels 12 and 13: 60.8 to 77.9 E, 23.6 to 37.3 N |
| Terrain picture | Zoom 0 to 6 world; zoom 7 to 12 for 60 to 79 E, 23 to 39 N |
| Streets and Dark | Zoom 0 to 7 world; zoom 8 to 14 for 59 to 80 E, 22 to 39 N, drawn up to zoom 18 |

The full terrain fitted on this machine, so no smaller extent was needed.

## 3. Production stack and browser tests

Images were built with the CA overlay this machine needs
(`compose.prod.yaml` + `infra/compose/compose.build-ca.yaml`; exit 0).

| Run | Result |
| --- | --- |
| Small committed test data, `E2E_REQUIRE_MAP_DATA=1 pnpm e2e --trace off` | 95 passed, 2 failed. Both failures were the new Phase 2 fly-to test landing about 3 km short of K2: a real bug, fixed (section 7). After the fix the search and layers tests passed 9 of 9 on desktop and phone |
| Real data (`PK3D_DATA_DIR="$PWD/data"`), same command | **96 passed, 1 failed** (10.1 min). The failure: "the administrator creates an editor, who can then sign in" timed out waiting 1 s for the user menu to finish closing; the menu was already marked closed but its closing animation had not ended under software drawing. The test helper now waits up to 5 s inside a 30 s retry (section 7). After the fix, `tests/admin-users.spec.ts` and `tests/search-layers.spec.ts` were run again on the real data: **15 passed, 0 failed** (2.5 min). |

`E2E_REQUIRE_MAP_DATA=1` makes a test fail instead of skipping when the stack
lacks the data it needs. No test was skipped.

## 4. Acceptance checks

### How the pictures were taken

`node e2e/scripts/phase1-acceptance.mjs docs/phase-reports/screenshots/phase-1`
against the production stack on the real data. It signs in through the login
form, opens map links, waits until the app's own statistics panel (Shift+D)
says every tile in view is loaded and drawing has stopped, hides the panel,
reads the on-screen readout and takes the picture. Nothing is mocked. Desktop
pictures are 1440 x 900 at scale 2; phones use Playwright's Pixel 7 and
iPhone 14 profiles (both drawn by Chromium, so this is not Safari). The app's
speed governor steps down to its "medium" tier on desktop and "low" on phones
here, because drawing is done in software; a real GPU would draw sharper.

All 55 pictures were converted to WebP (quality 92) and looked at. They are in
[`screenshots/phase-1/`](screenshots/phase-1/); the readings are in
[`readings.json`](screenshots/phase-1/readings.json).

### a. The Karakoram

Pictures `a1` to `a4` (Baltoro and K2, K2 summit, Hunza and Rakaposhi, Nanga
Parbat; exaggeration 1 and 2) and `a5-peak-*`. The Baltoro glacier with its
moraines, K2 above the Godwin-Austen glacier, Rakaposhi above the Hunza valley
and Nanga Parbat above the Indus are where they should be. No holes, spikes,
cracks between tiles or steps, also at exaggeration 2.

Peak heights read from the app's own readout (the script opens the published
summit position, then searches a finer and finer grid around it for the highest
"under the pointer" reading):

| Peak | Published | App at the published position | App, highest nearby | Below published |
| --- | --- | --- | --- | --- |
| K2 | 8,611 m | 8,518 m | 8,566 m | 45 m |
| Nanga Parbat | 8,126 m | 8,011 m | 8,095 m | 31 m |
| Rakaposhi | 7,788 m | 7,631 m | 7,645 m | 143 m |

The shortfall is the source's: a 30 m radar surface model rounds off sharp
summits, Rakaposhi's most of all. No correction is applied or claimed. The
readout gives height above sea level (EGM2008 geoid subtracted from the
ellipsoid heights the engine uses) and says "above the ellipsoid" instead if
the geoid file is missing.

Close to the ground (closer than about 10 km) the Terrain picture is soft: its
deepest zoom, 12, matches the 30 m source. The shape of the ground stays sharp.

### b. The Indus plain

Pictures `b1` to `b8`: Sukkur and the barrage with the Rohri hills (also at
exaggeration 4), the plain at Multan, the delta, and the plain on Streets. Flat
where it should be, no terracing, banding, seams or spikes.

Elevation at the centre of a straight-down view from 6 km (`b9`):

| Place | Expected | App |
| --- | --- | --- |
| Sukkur, city centre | about 65 m | 70 m |
| Multan, city centre | about 120 m | 126 m |
| Lahore, city centre | about 215 m | 222 m |
| Karachi, Clifton beach | 0 to 10 m | 0 m |
| Karachi, Saddar | 10 to 20 m | 12 m |
| Arabian Sea, 30 km off Karachi | 0 m | 0 m |
| Islamabad, Zero Point | about 540 m | 544 m |
| K2 base camp | about 5,100 m | 4,972 m |

City readings are a few metres high because GLO-30 measures roofs and trees.
The base camp point lies on the glacier below the camp.

### c. Globe, basemaps, cities, states, Urdu

| Check | Pictures | Verdict |
| --- | --- | --- |
| Whole globe | `c01`, `c02` | Good |
| Pakistan home view | `c03` Terrain, `c04` Streets, `c05` Dark, `c21` light theme | Terrain good. On Streets and Dark the names in the northern third (Mashhad, Afghanistan, Kabul, Islamabad) are drawn about twice the size of the rest (section 8, item 1) |
| Lahore on Streets | `c06` city, `c07` street level, `c08` tilted | Good. At street level every lane, the Fort, Badshahi mosque and Minar-e-Pakistan are drawn; names are small at the deepest zoom; faint grey smudges where the lit surface model shows buildings as bumps |
| Lahore on Dark | `c09` | Usable; low contrast at the closest zoom |
| Islamabad | `c10`, `c11`, `c12` tilted, `c13` Terrain over the Margalla hills | Good |
| Terrain and Dark side by side | `c14` | Same view in both; on Dark names on slopes are stretched |
| Satellite without a key | `c15`, `c16` | The Satellite tile is locked and says "Add a key to enable". A link that asks for Satellite shows Terrain with the notice "Satellite is not available here. Showing Terrain instead." No imagery is requested and nothing is faked |
| Urdu, right to left | `c17`, `c18`, `c19` | Page direction `rtl`, controls, panel, scale bar and readout mirrored, Urdu text joined correctly |
| Attribution | `c20` | Always on screen, expands to the full credits (Copernicus notice, OpenMapTiles, OpenStreetMap contributors with links, Natural Earth, Terrain Tiles sources, CesiumJS) |

Borders on Streets and Dark are drawn as OpenStreetMap and Natural Earth have
them. They have not been checked against an official depiction. The
administrative boundary layer (Phase 2) is labelled provisional for the same
reason.

### d. Phones

Pixel 7 (412 x 839) and iPhone 14 (390 x 664), pictures `d-pixel7-*` and
`d-iphone14-*`.

| Check | Result |
| --- | --- |
| Sideways scrolling | None, in English and Urdu, portrait and landscape |
| Controls | On screen and at least 40 px, except two text links: the coordinates line (176 x 20 px) and "Show all credits" (24 x 24 px) |
| Bottom panel | Opens from the bottom and scrolls inside itself; choosing Streets with a tap changed the map |
| One-finger drag | Moved the map (longitude 74.34 to 74.46 on Pixel 7, 74.49 on iPhone 14) |
| Pinch out | Zoomed in (60 km to 44 km and 40 km) |
| Two fingers up | Tilted (-90 to -75 and -71 degrees) |
| Tap | Readout switches to "Last tap" with the height (222 m and 220 m at Lahore) |
| Landscape | Fits |

The gestures are real touch events sent through the browser's DevTools
protocol. That shows the handlers work, not how the map feels under a thumb.

The Urdu panel picture (`d-pixel7-6-urdu-panel`) showed a defect: the line
under "مقامات کے نام" read "173,742) OpenStreetMap places and named features :ڈیٹا
(ریکارڈ", with the brackets in the wrong places, because the English dataset
name sat in an Urdu sentence without direction isolation. Fixed after the
picture was taken (section 7); the Phase 2 Urdu pictures show the fixed text.

### e. Controls, one by one

`node e2e/scripts/phase1-controls.mjs`: each control used on the real page,
result read from the map link. 10 of 10 passed.

| Control | Seen |
| --- | --- |
| Zoom in button | 60.0 km to 30.1 km |
| Zoom out button | 30.1 km to 60.0 km |
| Mouse wheel | 60.0 km to 20.2 km |
| Mouse drag | Panned (longitude 74.3436 to 74.3690) |
| 3D button | Pitch -90 to -35 degrees |
| Shift + Left arrow | Heading 0 to 315 degrees |
| Compass | Heading back to 0 |
| 2D button | Pitch back to -90 |
| Home button | All of Pakistan (2,239 km up) |
| Fullscreen button | The map became the fullscreen element |

### f. Smoothness

**Not answered here.** Headless Chromium on this machine draws WebGL in
software (SwiftShader). No frame rate measured here says anything about a
laptop GPU or a phone. What does carry over
(`node e2e/scripts/phase1-performance.mjs`, 1440 x 900 at scale 1, real data;
full figures in [`performance.json`](screenshots/phase-1/performance.json)):

| Measure | Value |
| --- | --- |
| Login page | 9 requests, 440 kB. No Cesium request |
| Home view, cold cache | 184 requests, 3.25 MB: Cesium script 0.90 MB, Cesium workers and assets 1.04 MB, terrain description 0.22 MB, 27 terrain tiles 0.36 MB, 128 relief tiles 0.72 MB |
| Engine ready / all home tiles drawn | 7.9 s / 10.0 s after navigation, software drawing (the earlier report gave 1.5 s / 23 s; both are software figures and say little) |
| Karakoram fly-in, 7 links from 1,500 km to 9 km | 540 requests, 8.2 MB, 45 s |
| 166 s of scripted panning, zooming and turning | 1,232 tile requests, 9.0 MB |
| JavaScript heap | 35.6 MB before, 39.6 MB after, 38.2 MB after a forced collection: no growth to worry about |
| Frame interval while moving | Median 20 ms, 90th percentile 444 ms, 31 samples. Software drawing: relative only |

What would matter on a real device: about 1.9 MB of Cesium is downloaded on the
first visit to the map (then cached); the app shell script is needed even for
the login page; a tilted city view on Streets asks for 180 to 310 basemap
tiles, each drawn on the server the first time and cached after.

### g. Basemap zoom

`node e2e/scripts/probe-imagery-zoom.mjs 2 streets` (the zoom a flat web map
would use for each view, against what the 3D engine asked for):

| View | Ideal zoom | Highest zoom asked for | Tiles |
| --- | --- | --- | --- |
| Whole globe | 3.2 | 3 | 48 |
| Pakistan | 6.2 | 6 | 110 |
| Punjab | 8.7 | 9 | 150 |
| Lahore, city | 13.2 | 13 | 132 |
| Lahore, streets | 17.5 | 18 | 248 |
| Lahore, tilted | 16.4 | 17 | 314 |
| Islamabad, tilted from 9 km | 14.1 | 14 | 184 |

The engine picks the right zoom for most of the screen. It picks per piece of
terrain, though, so neighbouring ground can be one zoom apart (section 8, item 1).

On the Terrain basemap (`... 2 terrain`) the engine asks for zoom 12, the
deepest built, wherever the ideal is deeper: Lahore streets (ideal 17.5),
Islamabad tilted (14.1), K2 from 20 km and 12 km (13.7, 15.5) and Hunza tilted
from 6 km (14.5) all ask for zoom 12. Pakistan (6.2) asks for 6 and Punjab (8.7)
for 9.

## 5. Satellite and its cost

No satellite key was available, so Satellite was never seen with imagery. It
stays locked ("Add a key to enable") and links that ask for it fall back to
Terrain with a notice (section 4c). Keys are entered only on the Provider keys
page and stay on the server.

The suggested provider is Esri World Imagery through ArcGIS Location Platform.
Its price list, read on 2026-12-18 at location.arcgis.com/pricing: basemap
tiles are free up to 2,000,000 a month, then **$0.15 per 1,000 tiles**; basemap
sessions are free up to 1,000 a month, then $4 per 1,000. Nothing is spent
until an administrator enters a key. The server keeps a tile budget per user per
day, for all users per day and per month (defaults inside the free allowance;
0 switches Satellite off). For scale: one tilted city view asks for 180 to 310
tiles (section 4g), so 2,000,000 free tiles is very roughly 7,000 to 11,000
such views a month.

## 6. Review findings

Two independent reviewers read Phase 1 and reported 22 findings. Each was
checked against the code; all 22 were real (DOC-1 is the same finding as
P1-02). The fixes are in commit `38c82d3`, and the checks in sections 1 to 4
were run on code that contains them.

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

One licence point found in this run and not changed: the API image includes the
Sentry command-line tool, which is under the Functional Source License (FSL),
not an open-source licence. It is only used to upload source maps when an
error-reporting DSN is set. It needs a decision before anyone redistributes the
image; it is listed in section 8.

## 7. Defects found in this run, and what was done

1. **Fly-to landed about 3 km short of mountain targets.** Found by the new
   Phase 2 browser test that types a position (35.88, 76.51, K2): the map
   centred on 35.85 N. The camera aimed at the coarse terrain height that was
   loaded before the flight; seen tilted, a target thousands of metres too low
   lands short. Fix in `apps/web/src/engine/cesium-engine.ts`: the exact drawn
   height is sampled while the camera flies; if the aim was off by more than
   30 m or 1 % of the distance and nobody moved the camera meanwhile, a short
   correction flight (0.8 s, none with reduced motion) brings the target to the
   centre. Unit tests for the decision (`view-math.test.ts`); browser test: 9 of
   9 after the fix.
2. **Urdu text order in the layers panel, search results and map credits.**
   English dataset names and build commands inside Urdu sentences pulled the
   brackets to the wrong side (section 4d). They are now wrapped in Unicode
   direction isolates (`isolate()` in `apps/web/src/lib/utils.ts`). Unit tests
   updated.
3. **The user menu sometimes had not finished closing** when a browser test
   went on (software drawing slows the closing animation). The test helper now
   waits longer, with a retry. Not an app defect.
4. **Two typecheck and test failures after the Phase 2 work**: a contract test
   fixture lacked the new `layers` field, and the API's list of documented
   routes lacked the three new ones. Both fixed.

## 8. Open items

1. **Name sizes on Streets and Dark.** Names are painted into the basemap tiles
   that lie on the ground. Where the engine draws neighbouring ground at
   different detail, names differ in size by a factor of two across a line;
   it shows in the Streets home view north of about 33.75 N. On slopes seen at
   an angle names are stretched. Phase 2 adds the "Place names" layer, which
   draws upright names that face the viewer; a basemap without baked-in names
   to go with it is still to do.
2. **Smoothness on real devices: untested** (section 4f).
3. **Satellite with a real key: untested.** Waiting on the choice of provider
   (section 5).
4. Terrain picture is soft closer than about 10 km (the 30 m source).
5. Dark is low in contrast at the closest zoom.
6. Faint smudges on Streets at street level (surface model).
7. Two small text links on phones (coordinates line, "Show all credits").
8. Google's and Mapbox's terms for the Satellite proxy are unresolved; both stay
   off until the operator sets `SATELLITE_ALLOW_UNVERIFIED=true`.
9. The Sentry command-line tool in the API image is FSL-licensed (section 6).
10. The CI workflow has never run on GitHub. It now also runs the places and
    boundaries pipeline tests.
11. Borders have not been checked against an official depiction.
12. The terrain check in Cesium (`07_check_cesium`) was cut off by the restart
    after three views; it was not run again.

## 9. Summary

Works, seen in this run: clean lint, typecheck, 663 unit and integration
tests, 44 pipeline tests and the build; the production stack on the real data;
96 of 97 browser tests (the one failure was a test timing problem, since
fixed); the 3D globe from the whole Earth to street level with all controls;
correct Karakoram and Indus plain; heights within a few metres of the source;
Terrain, Streets and Dark from self-hosted open data; Satellite honestly locked
without a key; links; English and Urdu right to left; phone layouts and touch
gestures; complete attribution.

Does not work yet, or not tested: smoothness on real hardware, Satellite with a
real key, CI on GitHub, the name-size jump on Streets and Dark.

Questions for the owner:

1. **Satellite provider.** Esri World Imagery is suggested ($0.15 per 1,000
   tiles after 2 million free a month; section 5). Once chosen, an administrator
   enters the key on the Provider keys page.
2. **Official boundary dataset.** Until one is named, the boundary layer uses
   geoBoundaries gbOpen, marked provisional on the map.
3. **Email provider for invitations.** Today an administrator creates each
   account with a password; there is no invitation or password-reset email
   until a provider is chosen.
