# Phase 2 report: data pipeline, layers, search and fly-to

Status: **in progress, not accepted.** Search, fly-to, place names and the
layers panel work on the real data and are shown below. The administrative
boundaries layer is built and tested in code but could not be loaded on the
build machine, because its source files could not be downloaded here. Four
open items in section 7 stand between this and acceptance.

Run on 2026-12-18 against the production Compose stack (`pk3d-e2e`, the
same images as `compose.prod.yaml`) with the real data in `data/`. The
browser is headless Chromium with software WebGL, so speed figures for
drawing are not representative of a real machine; server timings are.

## 1. What Phase 2 adds

| Part | Where | State |
| --- | --- | --- |
| Gazetteer pipeline: OSM places, peaks, passes, rivers, lakes, glaciers, stations, airports | `pipeline/places` | Built: 173,742 records, version `0ff24efee458` |
| Boundary pipeline: geoBoundaries gbOpen ADM0 to ADM3, pinned by sha256, marked provisional | `pipeline/boundaries` | Code and tests done; data **not built** (download blocked, section 6) |
| Geodata tables and loader (PostGIS, `pg_trgm`) | `packages/db` migration 0004, `geodata.ts` | Done; loads on API start when the manifest changes |
| Search API: names in English, Urdu and local script, typo tolerant, near the view first | `/api/search`, `packages/db/src/search.ts` | Done |
| Place-name labels API (most important places in the view) | `/api/places/labels` | Done |
| Search box with typed positions (decimal and degrees-minutes-seconds), fly-to and a marker | `apps/web/src/features/map/search` | Done |
| Place-name layer, drawn as canvas text so Urdu joins correctly | `apps/web/src/engine/layers/places*.ts` | Done, with the overlap fix in section 4 |
| Boundary outlines layer with the dataset name and "provisional" on the map | `apps/web/src/engine/layers/boundaries*.ts` | Code done; nothing to show without data |
| Layers panel: on and off, opacity, a small key for each layer, data source and record count, how to build missing data | `layers-control.tsx` | Done |

## 2. Tests

| Check | Result |
| --- | --- |
| `pnpm lint` (ESLint and Prettier) | Pass |
| `pnpm typecheck` | Pass, 6 of 6 packages |
| `pnpm test` | Pass: shared 80, worker 8, db 65, api 220, web 290: **663 tests** |
| Pipeline tests | places 8, boundaries 4, terrain 24, osm 8: all pass |
| Browser tests on the real data, `tests/admin-users.spec.ts` and `tests/search-layers.spec.ts`, desktop and phone | **15 passed, 0 failed** |
| Full browser suite on the real data (the Phase 1 run) | 96 passed, 1 failed; the failure was a test timing problem, fixed and rerun above |

New tests in this phase's fixes: the typo ordering test in
`packages/db/test/search.test.ts`, five tests for the label overlap rule in
`places.test.ts`, and a test for the text isolation helper in
`apps/web/src/lib/utils.test.ts`.

## 3. Pictures and what they show

All pictures are in `screenshots/phase-2/`, taken by
`e2e/scripts/phase2-acceptance.mjs` through the real login form, with
nothing mocked. Readings are in `screenshots/phase-2/readings.json`.

| Picture | What it shows | Result |
| --- | --- | --- |
| `p2-01-search-lahore-results` | Typing "Lahore" lists Lahore first (City, population 11,126,285) with its Urdu name, then Lahore Cant, Nawan Lahore, Lahore Junction | Works |
| `p2-02-flew-to-lahore` | Picking Lahore flies there, drops a marker and puts the place in the link | Works |
| `p2-03-search-urdu-karachi` | In Urdu, typing کراچی lists Karachi first, with Urdu kind names | Works |
| `p2-04-search-position`, `p2-04b-flew-to-k2` | A typed position (35.8817, 76.5133) is offered without asking the server and flies to K2 | Works |
| `p2-05`, `p2-06` | Country view with place names, in English and Urdu | Works; see open items 1 and 2 |
| `p2-07-place-names-punjab-streets` | Punjab on the Streets basemap | Names no longer pile up; see open item 3 |
| `p2-08-place-names-islamabad-dark` | Islamabad on the Dark basemap | Works |
| `p2-09-place-names-karakoram` | Tilted Karakoram view: peaks, glaciers and rivers styled apart, K2 and Broad Peak named | Works |
| `p2-10-place-names-small-town-urdu` | Talagang (small town) in Urdu, 20 names in view | Works; names with no Urdu form fall back to the English one |
| `p2-11-layers-panel` | Layers panel: place names with source and 173,742 records, the key, and boundaries "not built" with the command to build them | Works |
| `p2-12`, `p2-12b` | Phone: Lahore names and the layers panel | Works; see open item 3 |

## 4. Defects found and fixed in this run

1. **Place names piled up into an unreadable block.** The first Punjab
   picture showed hundreds of names drawn on top of each other. The layer now
   projects each name to the screen and hides any name that would cover a
   more important one, keeping a 4 pixel gap (`declutter` in `places.ts`). It
   reruns as the camera moves and after each load. Seen fixed in `p2-05`,
   `p2-07` and `p2-12`.
2. **Typos missed big places.** "Peshwar" returned towns in India
   (Gopeshwar and others) and no Peshawar. Search now uses strict word
   similarity and ranks by match type, then importance, then similarity, so
   "Peshwar" gives Peshawar, then Peshawar Cantonment. Checked on the real
   database and covered by a test.
3. **Latin text inside Urdu sentences came out scrambled** (for example the
   dataset name and record count in the layers panel on a phone). Such text
   is now wrapped in Unicode isolation marks.
4. **Search pictures timed out.** Photographing the whole globe at twice the
   pixels with software WebGL took longer than 30 seconds, so the search
   pictures now start from a closer view. After picking a result the search
   box keeps focus, so the picture script now clears focus before using the
   Shift+D statistics shortcut. These were test script problems, not app
   problems.

## 5. Search and label speed (through Caddy, API and PostgreSQL)

Median of 7 requests after one warm-up, from inside the signed-in page:

| Request | Median | First results |
| --- | --- | --- |
| Lahore | 13 ms | Lahore (city), Lahore Cant, Nawan Lahore |
| lah (prefix) | 46 ms | Lah (hamlet), Lahore (city), Lahar |
| Rawalpindi, near Islamabad | 15 ms | Rawalpindi, Rawalpindi Cantonment |
| کراچی | 13 ms | Karachi, New Karachi |
| K2 | 191 ms | K2 (peak), K2 Glacier |
| Peshwar (typo) | 25 ms | Peshawar, Peshawar Cantonment, Gopeshwar |
| qxzvw (nothing) | 16 ms | none |
| Labels, whole country, rank 3 or less | 47 ms | 400 names |
| Labels, Lahore area, rank 8 or less | 21 ms | 400 names |

"K2" is slow because two-letter queries cannot use the trigram index well.

## 6. Data

The gazetteer has 173,742 records: village 93,687, hamlet 50,988, peak
3,870, locality 3,766, station 3,623, neighbourhood 3,563, river 3,012, pass
2,864, town 2,676, suburb 2,018, lake 1,690, glacier 935, city 431, airport
336, quarter 247, park 36. The pipeline strips stray direction marks from
names and drops elevations that are not whole numbers of zero or more rather than
guessing them.

The extract covers 59 to 80 E and 22 to 39 N, which includes parts of India,
Afghanistan, Iran and China. Without a country boundary the data cannot tell
which places are in Pakistan (open item 2).

Boundaries: `pipeline/boundaries/build.sh` downloads geoBoundaries gbOpen
from GitHub, where the files are Git LFS objects. The build machine's network
refused the LFS storage and the geoBoundaries and HDX sites, so nothing was
loaded. On a machine with normal internet access the script works as is, or
the four `geoBoundaries-PAK-ADM{0..3}.geojson` files can be copied into
`data/boundaries/src/`; each is checked against its pinned sha256. This is
the provisional dataset until you name the official one.

## 7. Open items before Phase 2 can be accepted

1. **Islamabad is hidden at country zoom.** The overlap rule keeps the
   bigger city, and Rawalpindi (2.1 million) is bigger than Islamabad (1.0
   million) in the OSM data, so the capital loses. Planned fix: rank national
   and provincial capitals (OSM `capital` tag) above other cities in the
   pipeline.
2. **Neighbouring countries' places are labelled and searchable.** The
   country view names Delhi, Kabul, Herat and Jaipur as boldly as Pakistani
   cities, and Delhi is the first label returned. Planned fix: once the
   boundaries are loaded, mark each place as inside or outside Pakistan,
   prefer inside places in search and show outside ones smaller.
3. **Our names repeat the basemap's own names.** The Streets and Dark
   basemaps already have names drawn in, so with place names on, Lahore,
   Muridke and others appear twice (`p2-07`, `p2-12`). Planned fix: serve
   label-free versions of those two basemaps and use them while the place
   names layer is on.
4. **Boundaries layer not shown.** Needs the data from section 6.
5. "lah" puts the hamlet "Lah" above Lahore because an exact match ranks
   first. This is intended for full names but feels wrong for a prefix;
   to review with the capitals change.
6. Legends: each layer has a small key in the panel; a fuller legend can
   come with the Phase 4 live layers.

## 8. Summary

Works, seen in this run: search in English and Urdu, typo tolerance, typed
positions, fly-to with a marker and a shareable link, place names in both
languages on all three basemaps and on a phone, no more overlapping names,
the layers panel with sources and record counts, and 663 passing unit and
integration tests plus 15 passing browser tests on the real data.

Does not work yet: the boundaries layer (data not downloadable here), the
capital losing to Rawalpindi at country zoom, neighbouring countries' places
mixed in, and names doubled over the basemap's own names.
