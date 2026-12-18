#!/usr/bin/env node
// Builds the committed TEST FIXTURE under e2e/fixtures/mapdata/ from the real
// map data in data/ (which must have been built by pipeline/terrain and
// pipeline/osm). It is a tiny cut-out: enough for the end-to-end tests to draw
// a globe, read an elevation at two places and switch basemaps in CI, where
// the real data (tens of gigabytes) does not exist. It is NOT map data for any
// other purpose.
//
//   node e2e/fixtures/build.mjs
//
// Re-run it only when the pipelines' output formats change. Needs the pmtiles
// CLI that pipeline/osm downloads (data/osm/tools/pmtiles/pmtiles), or PMTILES=<path>.
//
// What is cut:
//   terrain mesh   levels 0-1 for the whole world, then one tile per level
//                  down to level 10 above each place in PLACES
//   relief         levels 0-2 (whole world, 21 tiles)
//   geoid.json     as built
//   OSM tiles      world archive cut to zoom 0-2; detail archive cut to one
//                  small box in Karachi at zoom 8-9
//   fonts          only the glyph ranges in FONT_RANGES (the rest are generated
//                  as empty ranges by e2e/scripts/prepare-mapdata.mjs)

import { execFileSync } from 'node:child_process';
import {
  cpSync,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO = resolve(fileURLToPath(new URL('../..', import.meta.url)));
const DATA = join(REPO, 'data');
const OUT = join(REPO, 'e2e/fixtures/mapdata');
const PMTILES = process.env.PMTILES ?? join(DATA, 'osm/tools/pmtiles/pmtiles');

/** Places the end-to-end tests read an elevation at (e2e/tests/map.spec.ts uses the same ones). */
const PLACES = [
  { name: 'K2 base camp', lon: 76.513, lat: 35.835 },
  { name: 'Karachi', lon: 67.01, lat: 24.86 },
];
const MESH_WORLD_MAX = 1;
const MESH_PLACE_MAX = 10;
const RELIEF_MAX = 2;
const OSM_WORLD_MAX = 2;
const OSM_DETAIL_BBOX = '67.00,24.85,67.02,24.87';
const OSM_DETAIL_MAX = 9;
const FONT_RANGES = {
  latin: ['0-255', '8192-8447'],
  arabic: ['0-255', '1536-1791', '64256-64511', '65024-65279'],
};
const NOTE =
  'TEST FIXTURE for the end-to-end tests (e2e/fixtures). A tiny cut-out of the real tiles; not for any other use.';

function copy(from, to) {
  mkdirSync(dirname(to), { recursive: true });
  cpSync(from, to);
}
function need(path) {
  if (!existsSync(path)) {
    console.error(`missing ${path}: build the real data first (pipeline/terrain, pipeline/osm)`);
    process.exit(1);
  }
  return path;
}

rmSync(OUT, { recursive: true, force: true });

// ---- terrain mesh (geographic tiling: 2 x 1 tiles at level 0, y from the south) ----
const meshIn = join(DATA, 'terrain/tiles/mesh');
const meshOut = join(OUT, 'terrain/tiles/mesh');
const layer = JSON.parse(readFileSync(need(join(meshIn, 'layer.json')), 'utf8'));
const available = [];
for (let z = 0; z <= MESH_PLACE_MAX; z += 1) {
  const columns = 2 ** (z + 1);
  const rows = 2 ** z;
  const tiles = [];
  if (z <= MESH_WORLD_MAX) {
    for (let x = 0; x < columns; x += 1) for (let y = 0; y < rows; y += 1) tiles.push([x, y]);
    available.push([{ startX: 0, startY: 0, endX: columns - 1, endY: rows - 1 }]);
  } else {
    for (const place of PLACES) {
      tiles.push([
        Math.floor(((place.lon + 180) / 360) * columns),
        Math.floor(((place.lat + 90) / 180) * rows),
      ]);
    }
    available.push(tiles.map(([x, y]) => ({ startX: x, startY: y, endX: x, endY: y })));
  }
  for (const [x, y] of tiles) {
    const name = `${z}/${x}/${y}.terrain`;
    copy(need(join(meshIn, name)), join(meshOut, name));
  }
}
writeFileSync(
  join(meshOut, 'layer.json'),
  JSON.stringify({
    ...layer,
    name: 'pk3d-terrain-fixture',
    description: `${NOTE} Real terrain only above ${PLACES.map((place) => place.name).join(' and ')} (to level ${MESH_PLACE_MAX}); elsewhere a level-${MESH_WORLD_MAX} world.`,
    maxzoom: MESH_PLACE_MAX,
    available,
    fixture: true,
  }),
);
copy(need(join(meshIn, 'geoid.json')), join(meshOut, 'geoid.json'));

// ---- relief (Web Mercator XYZ) ----
const reliefIn = join(DATA, 'terrain/tiles/relief');
const reliefOut = join(OUT, 'terrain/tiles/relief');
const relief = JSON.parse(readFileSync(need(join(reliefIn, 'tilejson.json')), 'utf8'));
for (let z = 0; z <= RELIEF_MAX; z += 1) {
  for (let x = 0; x < 2 ** z; x += 1) {
    for (let y = 0; y < 2 ** z; y += 1) {
      const name = `${z}/${x}/${y}.${relief.format}`;
      copy(need(join(reliefIn, name)), join(reliefOut, name));
    }
  }
}
const reliefRest = { ...relief };
delete reliefRest.worldMaxzoom;
delete reliefRest.regionBounds;
writeFileSync(
  join(reliefOut, 'tilejson.json'),
  JSON.stringify(
    {
      ...reliefRest,
      name: 'pk3d-terrain-relief-fixture',
      description: NOTE,
      maxzoom: RELIEF_MAX,
      fixture: true,
    },
    null,
    1,
  ),
);

// ---- OSM vector tiles, fonts, sprites, manifest ----
const tilesIn = join(DATA, 'tiles');
const tilesOut = join(OUT, 'tiles');
mkdirSync(tilesOut, { recursive: true });
need(PMTILES);
execFileSync(
  PMTILES,
  [
    'extract',
    need(join(tilesIn, 'pk-osm-world.pmtiles')),
    join(tilesOut, 'pk-osm-world.pmtiles'),
    `--maxzoom=${OSM_WORLD_MAX}`,
    '--quiet',
  ],
  { stdio: 'inherit' },
);
execFileSync(
  PMTILES,
  [
    'extract',
    need(join(tilesIn, 'pk-osm-detail.pmtiles')),
    join(tilesOut, 'pk-osm-detail.pmtiles'),
    `--bbox=${OSM_DETAIL_BBOX}`,
    `--maxzoom=${OSM_DETAIL_MAX}`,
    '--quiet',
  ],
  { stdio: 'inherit' },
);
cpSync(need(join(tilesIn, 'sprites')), join(tilesOut, 'sprites'), { recursive: true });
for (const stack of readdirSync(need(join(tilesIn, 'fonts')))) {
  const from = join(tilesIn, 'fonts', stack);
  if (!statSync(from).isDirectory()) {
    copy(from, join(tilesOut, 'fonts', stack)); // the licence text
    continue;
  }
  const ranges = stack.includes('Arabic') ? FONT_RANGES.arabic : FONT_RANGES.latin;
  for (const range of ranges)
    copy(need(join(from, `${range}.pbf`)), join(tilesOut, 'fonts', stack, `${range}.pbf`));
}
const manifest = JSON.parse(readFileSync(need(join(tilesIn, 'basemap-manifest.json')), 'utf8'));
writeFileSync(
  join(tilesOut, 'basemap-manifest.json'),
  JSON.stringify(
    {
      ...manifest,
      // A placeholder: the version is the fingerprint of the styles and of this
      // data (infra/tiles/fingerprint.mjs), written by scripts/prepare-mapdata.mjs.
      version: '000000000000',
      fixture: true,
      note: `${NOTE} Vector data: world to zoom ${OSM_WORLD_MAX}, plus one box in Karachi (${OSM_DETAIL_BBOX}) at zoom 8-${OSM_DETAIL_MAX}; deeper zooms are drawn from those. "version" here is a placeholder: e2e/scripts/prepare-mapdata.mjs writes the real fingerprint when it assembles the data directory.`,
    },
    null,
    2,
  ),
);

writeFileSync(
  join(OUT, 'README.md'),
  `# Map data TEST FIXTURE

${NOTE}

Generated by \`node e2e/fixtures/build.mjs\` from the real data under \`data/\`;
do not edit by hand. Sources and licences are the same as the real data: see
\`SOURCES.md\` (Copernicus GLO-30, EGM2008, Terrain Tiles, Natural Earth,
OpenStreetMap / OpenMapTiles, Noto fonts under the SIL OFL).

The two \`tiles/pk-osm-*.pmtiles\` files are vector tiles made from
OpenStreetMap data, so they are a Derivative Database under the Open Database
License 1.0 and are made available under that licence
(https://opendatacommons.org/licenses/odbl/1-0/), © OpenStreetMap contributors.
The method that produced them is \`pipeline/osm\` in this repository.

Before use, \`node e2e/scripts/prepare-mapdata.mjs\` copies this directory to
\`e2e/.mapdata/\` and adds empty glyph ranges for the fonts (the renderer fails
on a missing range file; committing 1,500 empty files would be noise).
`,
);

let bytes = 0;
let files = 0;
(function walk(directory) {
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) walk(path);
    else {
      files += 1;
      bytes += statSync(path).size;
    }
  }
})(OUT);
console.log(`fixture written to ${OUT}: ${files} files, ${(bytes / 1_048_576).toFixed(2)} MiB`);
