#!/usr/bin/env node
// Builds streets.json and dark.json, the two MapLibre styles the tile server
// rasterises. Both are original work for this project (no third-party style
// was copied) and share one layer list; only the palette differs.
//
//   node infra/tiles/styles/build.mjs          writes the two files next to this script
//   node infra/tiles/styles/build.mjs --check  fails if the files on disk are out of date
//
// Vector tile schema: OpenMapTiles (https://openmaptiles.org/schema/), built
// by Planetiler from OpenStreetMap, so every map that uses these styles must
// show "© OpenMapTiles © OpenStreetMap contributors".

import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));

// The area that has OSM detail, and the first zoom of the detail tile set.
// Must equal EXTRACT_BBOX and WORLD_MAXZOOM + 1 in pipeline/osm/config.sh
// (pipeline/osm/06-manifest.sh refuses to continue if they differ).
const DETAIL_BBOX = [59, 22, 80, 39];
const DETAIL_MINZOOM = 8;

const ATTRIBUTION =
  '<a href="https://openmaptiles.org/">© OpenMapTiles</a> <a href="https://www.openstreetmap.org/copyright">© OpenStreetMap contributors</a>';

const palettes = {
  streets: {
    name: 'PK3D Streets',
    background: '#f3f1ea',
    water: '#a6cfe8',
    waterIntermittent: '#c5dfee',
    waterway: '#8bbfe0',
    wood: '#cfe3bf',
    grass: '#dbeacb',
    farmland: '#eef0df',
    ice: '#fbfdff',
    iceOutline: '#cfe2ee',
    sand: '#f1e9cf',
    rock: '#e3e0d8',
    wetland: '#cfe5dc',
    residential: '#e9e5dc',
    industrial: '#e6e0e6',
    institution: '#efe6dc',
    cemetery: '#d5e3cc',
    military: '#ead9d6',
    park: '#c3e2b1',
    parkOutline: '#8fbe7a',
    aerodrome: '#e4e2ea',
    runway: '#c9c6d4',
    building: '#e1dcd3',
    buildingOutline: '#cdc6ba',
    road: {
      motorway: ['#f29a3f', '#c8701a'],
      trunk: ['#f8bf62', '#cf9638'],
      primary: ['#fde08a', '#d4b354'],
      secondary: ['#ffffff', '#bdb8ad'],
      tertiary: ['#ffffff', '#c6c1b7'],
      minor: ['#ffffff', '#d2cdc3'],
      service: ['#ffffff', '#d8d3ca'],
    },
    roadLowZoom: {
      motorway: '#de7a1e',
      trunk: '#efb364',
      primary: '#e6cf8c',
      secondary: '#cdc8be',
    },
    tunnelFade: 0.55,
    track: '#b59b78',
    path: '#c98f7a',
    construction: '#c9c5bb',
    rail: '#77788a',
    railDash: '#f3f1ea',
    transit: '#9a9bb0',
    ferry: '#5d9fca',
    pier: '#eeebe3',
    country: '#7d5f9c',
    countryCasing: 'rgba(125,95,156,0.16)',
    state: '#9a8fae',
    label: {
      halo: 'rgba(255,255,255,0.92)',
      country: '#3b3350',
      state: '#7a7190',
      city: '#22232b',
      town: '#33343d',
      village: '#4a4b55',
      suburb: '#6b6470',
      water: '#2f6f9f',
      waterHalo: 'rgba(214,234,246,0.9)',
      road: '#4b4c57',
      peak: '#6b5237',
      park: '#3d7a2f',
      poi: '#5c5d6a',
      airport: '#4f4a7a',
    },
    shieldText: { motorway: '#ffffff', trunk: '#ffffff', other: '#3a3b46' },
    peakIcon: 'peak',
    dotIcon: 'dot',
    capitalIcon: 'capital',
    airportIcon: 'airport',
    shieldOther: 'shield-road',
  },
  dark: {
    name: 'PK3D Dark',
    background: '#171b22',
    water: '#0b1420',
    waterIntermittent: '#101a27',
    waterway: '#0f1d2e',
    wood: '#182119',
    grass: '#1a221c',
    farmland: '#191d22',
    ice: '#222a35',
    iceOutline: '#2c3644',
    sand: '#1d1f22',
    rock: '#1c1f25',
    wetland: '#152024',
    residential: '#1c2029',
    industrial: '#1d202b',
    institution: '#1d2029',
    cemetery: '#19211c',
    military: '#211d22',
    park: '#16231a',
    parkOutline: '#27402c',
    aerodrome: '#1e222c',
    runway: '#30364a',
    building: '#222733',
    buildingOutline: '#2b3140',
    road: {
      motorway: ['#626a7d', '#0f1218'],
      trunk: ['#525969', '#0f1218'],
      primary: ['#414756', '#10131a'],
      secondary: ['#363b48', '#11141b'],
      tertiary: ['#30343f', '#12151c'],
      minor: ['#2a2e38', '#13161d'],
      service: ['#262a33', '#14171e'],
    },
    roadLowZoom: {
      motorway: '#6a7286',
      trunk: '#525969',
      primary: '#3d4350',
      secondary: '#323742',
    },
    tunnelFade: 0.5,
    track: '#343842',
    path: '#353943',
    construction: '#2a2e37',
    rail: '#4a4f5f',
    railDash: '#171b22',
    transit: '#3d4250',
    ferry: '#1f3a55',
    pier: '#1c2029',
    country: '#6f778b',
    countryCasing: 'rgba(111,119,139,0.12)',
    state: '#4d5464',
    label: {
      halo: 'rgba(13,16,22,0.9)',
      country: '#c3c9d6',
      state: '#8a92a4',
      city: '#d7dbe4',
      town: '#b3b9c6',
      village: '#a2a8b6',
      suburb: '#939aa9',
      water: '#4f6f92',
      waterHalo: 'rgba(8,14,22,0.9)',
      road: '#a4aab8',
      peak: '#9a8f7c',
      park: '#5d8263',
      poi: '#99a0af',
      airport: '#8f96b8',
    },
    shieldText: { motorway: '#dfe3ea', trunk: '#dfe3ea', other: '#c5cad5' },
    peakIcon: 'peak-dark',
    dotIcon: 'dot-dark',
    capitalIcon: 'capital-dark',
    airportIcon: 'airport-dark',
    shieldOther: 'shield-road-dark',
    shieldSuffix: '-dark',
  },
};

// ---------------------------------------------------------------------------
// Label text.
//
// OpenMapTiles gives each named feature: name (as mapped), name:en, name:ur
// (because the build asks for those two languages), name:latin and
// name:nonlatin. English comes first; Urdu goes on a second line when OSM has
// it. "Has it" means name:ur, or a local name written in Arabic script
// (name:nonlatin whose first letter is in U+0600..U+077F). Other scripts in
// name:nonlatin (Devanagari, Chinese, Tibetan) are left out on purpose: the
// renderer cannot shape them and we do not ship fonts for them.
// ---------------------------------------------------------------------------
const latin = ['coalesce', ['get', 'name:en'], ['get', 'name:latin']];
const arabicScript = (expr) => ['all', ['>=', expr, '؀'], ['<', expr, 'ހ']];
const urdu = [
  'coalesce',
  ['get', 'name:ur'],
  ['case', arabicScript(['coalesce', ['get', 'name:nonlatin'], '']), ['get', 'name:nonlatin'], ''],
];
const hasLatin = ['!=', ['coalesce', latin, ''], ''];
const hasUrdu = ['!=', urdu, ''];
/** English, with Urdu on a second line when present; the mapped name when neither exists. */
const bilingual = [
  'case',
  ['all', hasLatin, hasUrdu],
  ['format', latin, {}, '\n', {}, urdu, { 'font-scale': 1.05 }],
  hasLatin,
  latin,
  hasUrdu,
  urdu,
  ['coalesce', ['get', 'name'], ''],
];
/** One line only (roads, rivers: text that follows a line). */
const singleLine = ['coalesce', ['get', 'name:en'], ['get', 'name:latin'], ['get', 'name'], ''];

const FONT = {
  regular: ['Noto Sans Regular', 'Noto Sans Arabic Regular'],
  medium: ['Noto Sans Medium', 'Noto Sans Arabic Regular'],
  bold: ['Noto Sans SemiBold', 'Noto Sans Arabic SemiBold'],
  italic: ['Noto Sans Italic', 'Noto Sans Arabic Regular'],
};

const exp = (base, ...stops) => ['interpolate', ['exponential', base], ['zoom'], ...stops];
const lin = (...stops) => ['interpolate', ['linear'], ['zoom'], ...stops];

function build(id) {
  const p = palettes[id];
  const sfx = p.shieldSuffix ?? '';
  const layers = [];
  const add = (layer) => layers.push(layer);

  add({ id: 'background', type: 'background', paint: { 'background-color': p.background } });

  // --- land cover and land use ------------------------------------------------
  const cover = (cls, color, extra = {}) =>
    add({
      id: `landcover-${cls}`,
      type: 'fill',
      'source-layer': 'landcover',
      filter: ['==', ['get', 'class'], cls],
      paint: { 'fill-color': color, 'fill-antialias': false, ...extra },
    });
  cover('farmland', p.farmland, { 'fill-opacity': lin(8, 0, 10, 0.7) });
  cover('sand', p.sand, { 'fill-opacity': 0.8 });
  cover('rock', p.rock, { 'fill-opacity': 0.7 });
  cover('grass', p.grass, { 'fill-opacity': lin(5, 0.5, 10, 0.8) });
  cover('wood', p.wood, { 'fill-opacity': lin(4, 0.55, 9, 0.8) });
  cover('wetland', p.wetland, { 'fill-opacity': 0.8 });
  add({
    id: 'landcover-ice',
    type: 'fill',
    'source-layer': 'landcover',
    filter: ['==', ['get', 'class'], 'ice'],
    paint: { 'fill-color': p.ice, 'fill-outline-color': p.iceOutline },
  });

  add({
    id: 'landuse-residential',
    type: 'fill',
    'source-layer': 'landuse',
    filter: ['in', ['get', 'class'], ['literal', ['residential', 'suburb', 'neighbourhood']]],
    paint: { 'fill-color': p.residential, 'fill-opacity': lin(6, 0.9, 12, 0.7, 15, 0.35) },
  });
  const use = (name, classes, color, minzoom = 10) =>
    add({
      id: `landuse-${name}`,
      type: 'fill',
      'source-layer': 'landuse',
      minzoom,
      filter: ['in', ['get', 'class'], ['literal', classes]],
      paint: { 'fill-color': color, 'fill-opacity': 0.75 },
    });
  use('industrial', ['industrial', 'commercial', 'retail', 'railway', 'quarry'], p.industrial);
  use(
    'institution',
    ['school', 'university', 'college', 'kindergarten', 'hospital', 'library'],
    p.institution,
    12,
  );
  use('military', ['military'], p.military);
  use('cemetery', ['cemetery'], p.cemetery, 12);
  use('green', ['stadium', 'pitch', 'playground', 'track', 'garden'], p.park, 12);

  add({
    id: 'park-fill',
    type: 'fill',
    'source-layer': 'park',
    filter: ['==', ['geometry-type'], 'Polygon'],
    paint: { 'fill-color': p.park, 'fill-opacity': lin(5, 0.25, 9, 0.35, 13, 0.6) },
  });
  add({
    id: 'park-outline',
    type: 'line',
    'source-layer': 'park',
    minzoom: 7,
    filter: ['==', ['geometry-type'], 'Polygon'],
    paint: {
      'line-color': p.parkOutline,
      'line-opacity': 0.55,
      'line-width': lin(7, 0.6, 12, 1.2),
      'line-dasharray': [3, 2],
    },
  });

  // --- water --------------------------------------------------------------------
  add({
    id: 'water',
    type: 'fill',
    'source-layer': 'water',
    filter: ['all', ['!=', ['get', 'intermittent'], 1], ['!=', ['get', 'brunnel'], 'tunnel']],
    paint: { 'fill-color': p.water },
  });
  add({
    id: 'water-intermittent',
    type: 'fill',
    'source-layer': 'water',
    filter: ['==', ['get', 'intermittent'], 1],
    paint: { 'fill-color': p.waterIntermittent, 'fill-opacity': 0.7 },
  });
  // Rivers and canals. Canals matter in the Indus plain, so they keep a solid
  // line a little thinner than a river; seasonal streams (nullahs) are dashed.
  const waterway = (name, filter, width, extra = {}, minzoom = 0) =>
    add({
      id: `waterway-${name}`,
      type: 'line',
      'source-layer': 'waterway',
      minzoom,
      filter: ['all', ['!=', ['get', 'brunnel'], 'tunnel'], ...filter],
      layout: { 'line-cap': 'round', 'line-join': 'round' },
      paint: { 'line-color': p.waterway, 'line-width': width, ...extra },
    });
  waterway(
    'river',
    [
      ['==', ['get', 'class'], 'river'],
      ['!=', ['get', 'intermittent'], 1],
    ],
    exp(1.3, 6, 0.7, 10, 1.6, 14, 3.5, 18, 9),
  );
  waterway(
    'river-seasonal',
    [
      ['==', ['get', 'class'], 'river'],
      ['==', ['get', 'intermittent'], 1],
    ],
    exp(1.3, 8, 0.6, 14, 2.2, 18, 6),
    { 'line-dasharray': [3, 2] },
    8,
  );
  waterway(
    'canal',
    [['==', ['get', 'class'], 'canal']],
    exp(1.3, 8, 0.5, 11, 1.1, 14, 2.6, 18, 8),
    {},
    8,
  );
  waterway(
    'stream',
    [
      ['in', ['get', 'class'], ['literal', ['stream', 'drain', 'ditch']]],
      ['!=', ['get', 'intermittent'], 1],
    ],
    exp(1.3, 11, 0.4, 14, 1, 18, 4),
    {},
    11,
  );
  waterway(
    'stream-seasonal',
    [
      ['in', ['get', 'class'], ['literal', ['stream', 'drain', 'ditch']]],
      ['==', ['get', 'intermittent'], 1],
    ],
    exp(1.3, 12, 0.4, 14, 0.9, 18, 3),
    { 'line-dasharray': [4, 3] },
    12,
  );

  // --- airports -------------------------------------------------------------------
  add({
    id: 'aeroway-area',
    type: 'fill',
    'source-layer': 'aeroway',
    minzoom: 10,
    filter: [
      'all',
      ['==', ['geometry-type'], 'Polygon'],
      ['in', ['get', 'class'], ['literal', ['aerodrome', 'apron', 'helipad']]],
    ],
    paint: { 'fill-color': p.aerodrome, 'fill-opacity': 0.8 },
  });
  add({
    id: 'aeroway-taxiway',
    type: 'line',
    'source-layer': 'aeroway',
    minzoom: 11,
    filter: ['all', ['==', ['geometry-type'], 'LineString'], ['==', ['get', 'class'], 'taxiway']],
    paint: { 'line-color': p.runway, 'line-width': exp(1.5, 11, 0.6, 14, 2, 18, 16) },
  });
  add({
    id: 'aeroway-runway',
    type: 'line',
    'source-layer': 'aeroway',
    minzoom: 10,
    filter: ['all', ['==', ['geometry-type'], 'LineString'], ['==', ['get', 'class'], 'runway']],
    paint: { 'line-color': p.runway, 'line-width': exp(1.5, 10, 1, 13, 5, 18, 60) },
  });

  // --- buildings ------------------------------------------------------------------
  add({
    id: 'building',
    type: 'fill',
    'source-layer': 'building',
    minzoom: 13,
    paint: {
      'fill-color': p.building,
      'fill-outline-color': p.buildingOutline,
      'fill-opacity': lin(13, 0.4, 15, 0.95),
    },
  });

  // --- roads and railways -----------------------------------------------------------
  // Width tables: [zoom, px] pairs, the same in both styles.
  const W = {
    motorway: [5, 0.9, 8, 1.9, 10, 2.6, 12, 3.6, 14, 6.5, 16, 13, 18, 30],
    trunk: [5, 0.4, 6, 0.55, 8, 1.2, 10, 2, 12, 3.1, 14, 5.8, 16, 12, 18, 28],
    primary: [7, 0.45, 9, 0.9, 10, 1.5, 12, 2.6, 14, 5, 16, 11, 18, 26],
    secondary: [9, 0.6, 11, 1.2, 13, 2.4, 14, 3.8, 16, 9, 18, 22],
    tertiary: [10, 0.5, 12, 1, 14, 3, 16, 8, 18, 20],
    minor: [12, 0.4, 13, 0.9, 14, 1.8, 16, 6, 18, 16],
    service: [13, 0.3, 14, 0.8, 16, 3, 18, 9],
  };
  const casing = (stops, grow) =>
    stops.map((v, i) => (i % 2 ? v + (v < 1.2 ? grow * 0.6 : grow) : v));
  const classFilter = {
    motorway: ['==', ['get', 'class'], 'motorway'],
    trunk: ['==', ['get', 'class'], 'trunk'],
    primary: ['==', ['get', 'class'], 'primary'],
    secondary: ['==', ['get', 'class'], 'secondary'],
    tertiary: ['==', ['get', 'class'], 'tertiary'],
    minor: ['in', ['get', 'class'], ['literal', ['minor', 'busway', 'raceway']]],
    service: ['==', ['get', 'class'], 'service'],
  };
  const minzoomOf = {
    motorway: 4,
    trunk: 5,
    primary: 7,
    secondary: 9,
    tertiary: 10,
    minor: 12,
    service: 13,
  };
  const order = ['service', 'minor', 'tertiary', 'secondary', 'primary', 'trunk', 'motorway'];
  const brunnelFilter = {
    tunnel: ['==', ['get', 'brunnel'], 'tunnel'],
    ground: ['!', ['in', ['get', 'brunnel'], ['literal', ['tunnel', 'bridge']]]],
    bridge: ['==', ['get', 'brunnel'], 'bridge'],
  };
  // Slip roads (ramp = 1) are drawn at 60 % of the width of their class.
  const withRamp = (stops) =>
    stops.map((v, i) =>
      i % 2 ? ['case', ['==', ['get', 'ramp'], 1], +(v * 0.6).toFixed(2), v] : v,
    );

  const roadGroup = (level) => {
    const bf = brunnelFilter[level];
    const fade = level === 'tunnel' ? p.tunnelFade : 1;
    // Footpaths and tracks sit under the carriageways.
    add({
      id: `${level}-path`,
      type: 'line',
      'source-layer': 'transportation',
      minzoom: 14,
      filter: ['all', bf, ['==', ['get', 'class'], 'path']],
      layout: { 'line-cap': 'butt', 'line-join': 'round' },
      paint: {
        'line-color': p.path,
        'line-opacity': 0.8 * fade,
        'line-width': exp(1.4, 14, 0.7, 18, 3),
        'line-dasharray': [2, 1.5],
      },
    });
    add({
      id: `${level}-track`,
      type: 'line',
      'source-layer': 'transportation',
      minzoom: 12,
      filter: ['all', bf, ['==', ['get', 'class'], 'track']],
      layout: { 'line-cap': 'butt', 'line-join': 'round' },
      paint: {
        'line-color': p.track,
        'line-opacity': 0.85 * fade,
        'line-width': exp(1.4, 12, 0.5, 14, 1, 18, 4),
        'line-dasharray': [4, 2],
      },
    });
    add({
      id: `${level}-construction`,
      type: 'line',
      'source-layer': 'transportation',
      minzoom: 11,
      filter: ['all', bf, ['in', '_construction', ['get', 'class']]],
      layout: { 'line-cap': 'butt', 'line-join': 'round' },
      paint: {
        'line-color': p.construction,
        'line-opacity': fade,
        'line-width': exp(1.4, 11, 0.8, 14, 2.5, 18, 14),
        'line-dasharray': [2, 2],
      },
    });
    // All casings first, then all fills, so junctions merge cleanly.
    for (const cls of order) {
      const [, edge] = p.road[cls];
      add({
        id: `${level}-${cls}-casing`,
        type: 'line',
        'source-layer': 'transportation',
        // Thin roads get their edge one zoom after they first appear.
        minzoom: Math.max(
          minzoomOf[cls] + (['motorway', 'trunk', 'primary'].includes(cls) ? 0 : 1),
          7,
        ),
        filter: ['all', bf, classFilter[cls]],
        layout: { 'line-cap': level === 'ground' ? 'round' : 'butt', 'line-join': 'round' },
        paint: {
          'line-color': edge,
          'line-opacity': fade,
          'line-width': exp(1.4, ...withRamp(casing(W[cls], level === 'bridge' ? 2.4 : 1.8))),
          ...(level === 'tunnel' ? { 'line-dasharray': [0.6, 0.4] } : {}),
        },
      });
    }
    for (const cls of order) {
      const [fill] = p.road[cls];
      const low = p.roadLowZoom[cls];
      add({
        id: `${level}-${cls}`,
        type: 'line',
        'source-layer': 'transportation',
        minzoom: minzoomOf[cls],
        filter: ['all', bf, classFilter[cls]],
        layout: { 'line-cap': 'round', 'line-join': 'round' },
        paint: {
          // Before the casing appears a thin line needs a stronger colour to read.
          'line-color': low ? lin(7, low, 9.5, fill) : fill,
          'line-opacity': fade,
          'line-width': exp(1.4, ...withRamp(W[cls])),
        },
      });
    }
    // Railways: a solid line with a dashed inlay (the usual map convention).
    add({
      id: `${level}-rail`,
      type: 'line',
      'source-layer': 'transportation',
      minzoom: 7,
      filter: ['all', bf, ['==', ['get', 'class'], 'rail'], ['!', ['has', 'service']]],
      paint: {
        'line-color': p.rail,
        'line-opacity': fade,
        'line-width': exp(1.3, 7, 0.7, 11, 1.4, 14, 2.6, 18, 6),
      },
    });
    add({
      id: `${level}-rail-dash`,
      type: 'line',
      'source-layer': 'transportation',
      minzoom: 11,
      filter: ['all', bf, ['==', ['get', 'class'], 'rail'], ['!', ['has', 'service']]],
      paint: {
        'line-color': p.railDash,
        'line-opacity': fade,
        'line-width': exp(1.3, 11, 0.6, 14, 1.4, 18, 4),
        'line-dasharray': [4, 4],
      },
    });
    add({
      id: `${level}-rail-siding`,
      type: 'line',
      'source-layer': 'transportation',
      minzoom: 13,
      filter: ['all', bf, ['==', ['get', 'class'], 'rail'], ['has', 'service']],
      paint: {
        'line-color': p.rail,
        'line-opacity': 0.7 * fade,
        'line-width': exp(1.3, 13, 0.6, 18, 3),
      },
    });
    add({
      id: `${level}-transit`,
      type: 'line',
      'source-layer': 'transportation',
      minzoom: 11,
      filter: ['all', bf, ['==', ['get', 'class'], 'transit']],
      paint: {
        'line-color': p.transit,
        'line-opacity': fade,
        'line-width': exp(1.3, 11, 0.8, 14, 1.8, 18, 5),
      },
    });
  };

  add({
    id: 'pier',
    type: 'line',
    'source-layer': 'transportation',
    minzoom: 13,
    filter: ['all', ['==', ['geometry-type'], 'LineString'], ['==', ['get', 'class'], 'pier']],
    paint: { 'line-color': p.pier, 'line-width': exp(1.4, 13, 1, 18, 10) },
  });
  add({
    id: 'ferry',
    type: 'line',
    'source-layer': 'transportation',
    minzoom: 8,
    filter: ['==', ['get', 'class'], 'ferry'],
    paint: { 'line-color': p.ferry, 'line-width': 1, 'line-dasharray': [4, 3] },
  });
  roadGroup('tunnel');
  roadGroup('ground');
  roadGroup('bridge');

  // --- boundaries --------------------------------------------------------------------
  // Lines are drawn as mapped in OSM / Natural Earth (de facto control, with
  // disputed stretches dashed). No country is filled, and the Line of Control
  // is not drawn as a settled border.
  const notMaritime = ['!=', ['get', 'maritime'], 1];
  add({
    id: 'boundary-state',
    type: 'line',
    'source-layer': 'boundary',
    minzoom: 4,
    filter: ['all', ['in', ['get', 'admin_level'], ['literal', [3, 4]]], notMaritime],
    layout: { 'line-join': 'round' },
    paint: {
      'line-color': p.state,
      'line-width': lin(4, 0.6, 8, 1, 12, 1.6),
      'line-dasharray': [4, 2, 1, 2],
      'line-opacity': 0.9,
    },
  });
  add({
    id: 'boundary-country-casing',
    type: 'line',
    'source-layer': 'boundary',
    minzoom: 3,
    filter: ['all', ['==', ['get', 'admin_level'], 2], notMaritime, ['!=', ['get', 'disputed'], 1]],
    layout: { 'line-join': 'round', 'line-cap': 'round' },
    paint: { 'line-color': p.countryCasing, 'line-width': lin(3, 3, 8, 6, 12, 9) },
  });
  add({
    id: 'boundary-country',
    type: 'line',
    'source-layer': 'boundary',
    filter: ['all', ['==', ['get', 'admin_level'], 2], notMaritime, ['!=', ['get', 'disputed'], 1]],
    layout: { 'line-join': 'round', 'line-cap': 'round' },
    paint: { 'line-color': p.country, 'line-width': lin(0, 0.5, 4, 1, 8, 1.6, 12, 2.2) },
  });
  add({
    id: 'boundary-disputed',
    type: 'line',
    'source-layer': 'boundary',
    filter: ['all', ['==', ['get', 'admin_level'], 2], notMaritime, ['==', ['get', 'disputed'], 1]],
    layout: { 'line-join': 'round' },
    paint: {
      'line-color': p.country,
      'line-width': lin(0, 0.5, 4, 1, 8, 1.4, 12, 2),
      'line-dasharray': [3, 2.5],
    },
  });

  // --- labels --------------------------------------------------------------------------
  const text = (color, halo = p.label.halo, width = 1.4) => ({
    'text-color': color,
    'text-halo-color': halo,
    'text-halo-width': width,
  });

  add({
    id: 'waterway-name',
    type: 'symbol',
    'source-layer': 'waterway',
    minzoom: 10,
    filter: [
      'all',
      ['==', ['geometry-type'], 'LineString'],
      ['in', ['get', 'class'], ['literal', ['river', 'canal']]],
    ],
    layout: {
      'symbol-placement': 'line',
      'symbol-spacing': 400,
      'text-field': singleLine,
      'text-font': FONT.italic,
      'text-size': lin(10, 10.5, 14, 12.5),
      'text-letter-spacing': 0.08,
      'text-max-angle': 30,
    },
    paint: text(p.label.water, p.label.waterHalo, 1.2),
  });
  for (const along of [false, true]) {
    add({
      id: `water-name-lake${along ? '-line' : ''}`,
      type: 'symbol',
      'source-layer': 'water_name',
      filter: [
        'all',
        ['==', ['geometry-type'], along ? 'LineString' : 'Point'],
        ['!', ['in', ['get', 'class'], ['literal', ['ocean', 'sea']]]],
      ],
      layout: {
        'text-field': along ? singleLine : bilingual,
        'text-font': FONT.italic,
        'text-size': lin(6, 10, 12, 12.5),
        'text-max-width': 6,
        'text-letter-spacing': 0.05,
        'symbol-placement': along ? 'line' : 'point',
      },
      paint: text(p.label.water, p.label.waterHalo, 1.2),
    });
  }
  add({
    id: 'water-name-sea',
    type: 'symbol',
    'source-layer': 'water_name',
    filter: [
      'all',
      ['==', ['geometry-type'], 'Point'],
      ['in', ['get', 'class'], ['literal', ['ocean', 'sea']]],
    ],
    layout: {
      'text-field': bilingual,
      'text-font': FONT.italic,
      'text-size': [
        'interpolate',
        ['linear'],
        ['zoom'],
        1,
        ['match', ['get', 'class'], 'ocean', 12, 10],
        6,
        ['match', ['get', 'class'], 'ocean', 18, 14],
      ],
      'text-max-width': 6,
      'text-letter-spacing': 0.16,
    },
    paint: text(p.label.water, p.label.waterHalo, 1),
  });

  // Road names and route numbers. Pakistan's motorways (M-2), national highways
  // (N-5) and expressways (E-35) get a coloured plate; other numbered roads a
  // neutral one.
  add({
    id: 'road-name',
    type: 'symbol',
    'source-layer': 'transportation_name',
    minzoom: 12,
    filter: [
      'all',
      ['==', ['geometry-type'], 'LineString'],
      ['!', ['in', ['get', 'class'], ['literal', ['path', 'track', 'rail', 'transit', 'ferry']]]],
    ],
    layout: {
      'symbol-placement': 'line',
      'symbol-spacing': 350,
      'text-field': singleLine,
      'text-font': FONT.regular,
      'text-size': [
        'interpolate',
        ['linear'],
        ['zoom'],
        12,
        ['match', ['get', 'class'], ['motorway', 'trunk', 'primary'], 10.5, 9.5],
        16,
        ['match', ['get', 'class'], ['motorway', 'trunk', 'primary'], 13, 11.5],
      ],
      'text-max-angle': 30,
      'text-letter-spacing': 0.02,
      'text-rotation-alignment': 'map',
    },
    paint: text(p.label.road, p.label.halo, 1.3),
  });
  const shield = (name, filter, icon, color, minzoom) =>
    add({
      id: `road-shield-${name}`,
      type: 'symbol',
      'source-layer': 'transportation_name',
      minzoom,
      filter: [
        'all',
        ['==', ['geometry-type'], 'LineString'],
        ['has', 'ref'],
        ['<=', ['get', 'ref_length'], 6],
        ...filter,
      ],
      layout: {
        'symbol-placement': 'line',
        'symbol-spacing': lin(7, 220, 12, 380, 16, 520),
        'text-field': ['get', 'ref'],
        'text-font': FONT.bold,
        'text-size': 10,
        'text-rotation-alignment': 'viewport',
        'text-pitch-alignment': 'viewport',
        'icon-image': icon,
        'icon-text-fit': 'both',
        'icon-text-fit-padding': [2.5, 5, 2, 5],
        'icon-rotation-alignment': 'viewport',
        'text-max-angle': 38,
        'symbol-avoid-edges': true,
      },
      paint: { 'text-color': color },
    });
  shield(
    'other',
    [['in', ['get', 'class'], ['literal', ['primary', 'secondary', 'tertiary']]]],
    p.shieldOther,
    p.shieldText.other,
    10,
  );
  shield(
    'trunk',
    [['==', ['get', 'class'], 'trunk']],
    `shield-national${sfx}`,
    p.shieldText.trunk,
    8,
  );
  shield(
    'motorway',
    [['==', ['get', 'class'], 'motorway']],
    `shield-motorway${sfx}`,
    p.shieldText.motorway,
    7,
  );

  add({
    id: 'park-name',
    type: 'symbol',
    'source-layer': 'park',
    minzoom: 8,
    filter: [
      'all',
      ['==', ['geometry-type'], 'Point'],
      ['has', 'name'],
      ['<=', ['coalesce', ['get', 'rank'], 9], 3],
    ],
    layout: {
      'text-field': latinOr(),
      'text-font': FONT.italic,
      'text-size': lin(8, 10, 14, 12),
      'text-max-width': 7,
    },
    paint: text(p.label.park),
  });
  add({
    id: 'peak',
    type: 'symbol',
    'source-layer': 'mountain_peak',
    minzoom: 7,
    filter: [
      'all',
      ['in', ['get', 'class'], ['literal', ['peak', 'volcano']]],
      ['<=', ['get', 'rank'], ['step', ['zoom'], 1, 9, 2, 11, 4, 13, 10]],
    ],
    layout: {
      'icon-image': p.peakIcon,
      'icon-size': lin(7, 0.75, 12, 1),
      'text-field': [
        'case',
        ['has', 'ele'],
        [
          'format',
          latinOr(),
          {},
          '\n',
          {},
          ['concat', ['to-string', ['get', 'ele']], ' m'],
          { 'font-scale': 0.88 },
        ],
        latinOr(),
      ],
      'text-font': FONT.italic,
      'text-size': lin(7, 10, 12, 11.5),
      'text-anchor': 'top',
      'text-offset': [0, 0.55],
      'text-max-width': 7,
      'text-optional': false,
    },
    paint: text(p.label.peak),
  });
  add({
    id: 'airport',
    type: 'symbol',
    'source-layer': 'aerodrome_label',
    minzoom: 8,
    filter: ['any', ['has', 'iata'], ['>=', ['zoom'], 11]],
    layout: {
      'icon-image': p.airportIcon,
      'icon-size': lin(8, 0.8, 13, 1),
      'text-field': ['step', ['zoom'], ['coalesce', ['get', 'iata'], ''], 10, latinOr()],
      'text-font': FONT.medium,
      'text-size': lin(8, 9.5, 13, 11.5),
      'text-anchor': 'top',
      'text-offset': [0, 0.8],
      'text-max-width': 8,
      'text-optional': true,
    },
    paint: text(p.label.airport),
  });
  add({
    id: 'poi',
    type: 'symbol',
    'source-layer': 'poi',
    minzoom: 15,
    filter: [
      'all',
      ['has', 'name'],
      ['<=', ['get', 'rank'], ['step', ['zoom'], 6, 16, 14, 17, 40]],
    ],
    layout: {
      'icon-image': p.dotIcon,
      'icon-size': 0.6,
      'text-field': latinOr(),
      'text-font': FONT.regular,
      'text-size': 10.5,
      'text-anchor': 'top',
      'text-offset': [0, 0.45],
      'text-max-width': 7,
      'text-padding': 6,
    },
    paint: text(p.label.poi),
  });

  // Places: small to large, so that the large ones win collisions (drawn last).
  const place = (name, filter, layout, color, minzoom, maxzoom) =>
    add({
      id: `place-${name}`,
      type: 'symbol',
      'source-layer': 'place',
      minzoom,
      ...(maxzoom ? { maxzoom } : {}),
      filter,
      layout: {
        'text-field': bilingual,
        'text-max-width': 7.5,
        'text-line-height': 1.25,
        ...layout,
      },
      paint: text(color, p.label.halo, 1.5),
    });
  const cls = (...c) => ['in', ['get', 'class'], ['literal', c]];
  place(
    'neighbourhood',
    cls('suburb', 'quarter', 'neighbourhood'),
    {
      'text-font': FONT.regular,
      'text-size': lin(11, 9.5, 15, 12),
      'text-transform': 'uppercase',
      'text-letter-spacing': 0.08,
      'text-padding': 4,
    },
    p.label.suburb,
    11,
  );
  place(
    'village',
    cls('village', 'hamlet', 'isolated_dwelling', 'island'),
    { 'text-font': FONT.regular, 'text-size': lin(10, 10, 15, 12.5), 'text-padding': 3 },
    p.label.village,
    10,
  );
  place(
    'town',
    cls('town'),
    {
      'text-font': FONT.medium,
      'text-size': lin(7, 10, 11, 12, 15, 15),
      'icon-image': ['step', ['zoom'], p.dotIcon, 11, ''],
      'icon-size': 0.7,
      'text-anchor': ['step', ['zoom'], 'left', 11, 'center'],
      'text-offset': ['step', ['zoom'], ['literal', [0.5, 0]], 11, ['literal', [0, 0]]],
      'text-justify': 'auto',
      'icon-optional': false,
      'text-padding': 3,
      'symbol-sort-key': ['coalesce', ['get', 'rank'], 20],
    },
    p.label.town,
    7,
  );
  place(
    'state',
    [
      'all',
      cls('state', 'province'),
      ['<=', ['coalesce', ['get', 'rank'], 9], ['step', ['zoom'], 2, 5, 4, 6, 9]],
    ],
    {
      'text-font': FONT.medium,
      'text-size': lin(4, 9.5, 8, 13),
      'text-transform': 'uppercase',
      'text-letter-spacing': 0.14,
      'text-padding': 6,
    },
    p.label.state,
    4,
    9,
  );
  place(
    'city',
    [
      'all',
      cls('city'),
      ['<=', ['coalesce', ['get', 'rank'], 20], ['step', ['zoom'], 2, 4, 4, 5, 6, 6, 9, 7, 30]],
    ],
    {
      'text-font': FONT.bold,
      'text-size': [
        'interpolate',
        ['linear'],
        ['zoom'],
        3,
        ['case', ['<=', ['coalesce', ['get', 'rank'], 20], 3], 11.5, 10],
        8,
        ['case', ['<=', ['coalesce', ['get', 'rank'], 20], 5], 16, 13],
        14,
        ['case', ['<=', ['coalesce', ['get', 'rank'], 20], 5], 22, 18],
      ],
      'icon-image': [
        'step',
        ['zoom'],
        ['case', ['==', ['get', 'capital'], 2], p.capitalIcon, p.dotIcon],
        10,
        '',
      ],
      'icon-size': ['case', ['==', ['get', 'capital'], 2], 0.95, 0.85],
      'text-anchor': ['step', ['zoom'], 'left', 10, 'center'],
      'text-offset': ['step', ['zoom'], ['literal', [0.5, 0]], 10, ['literal', [0, 0]]],
      'text-justify': 'auto',
      'text-padding': 3,
      // National capitals are placed first, then cities by importance.
      'symbol-sort-key': [
        '+',
        ['coalesce', ['get', 'rank'], 20],
        ['case', ['==', ['get', 'capital'], 2], -10, 0],
      ],
    },
    p.label.city,
    3,
  );
  place(
    'country',
    [
      'all',
      cls('country'),
      [
        'any',
        ['==', ['get', 'iso_a2'], 'PK'],
        ['<=', ['coalesce', ['get', 'rank'], 9], ['step', ['zoom'], 2, 2, 3, 3, 4, 4, 6]],
      ],
    ],
    {
      'text-font': FONT.bold,
      'text-size': [
        'interpolate',
        ['linear'],
        ['zoom'],
        1,
        ['case', ['<=', ['get', 'rank'], 2], 11.5, 10],
        6,
        ['case', ['<=', ['get', 'rank'], 2], 19, 15],
      ],
      'text-letter-spacing': 0.06,
      'text-padding': 6,
      'text-max-width': 6.5,
      // Pakistan is placed first, then countries by importance.
      'symbol-sort-key': [
        'case',
        ['==', ['get', 'iso_a2'], 'PK'],
        -1,
        ['coalesce', ['get', 'rank'], 9],
      ],
    },
    p.label.country,
    0,
    8,
  );
  // --- two tile sets, one picture ----------------------------------------------
  // "world" holds zoom 0-7 for the whole planet, "detail" zoom 8-14 for the
  // region around Pakistan (DETAIL_BBOX). From zoom 8 up:
  //   - outside the region the world tiles keep being drawn, enlarged, without
  //     labels (there is nothing more detailed to show there);
  //   - inside it a mask in the background colour covers them and the detail
  //     layers are drawn on top.
  // Labels never come from both sets at once, so no name is drawn twice.
  const isLabel = (l) => l.type === 'symbol';
  const [background, ...rest] = layers;
  const minzoom = (l) => l.minzoom ?? 0;
  const world = (l) => ({ ...l, id: `world-${l.id}`, source: 'world' });
  const detail = (l) => ({
    ...l,
    id: `detail-${l.id}`,
    source: 'detail',
    minzoom: Math.max(minzoom(l), DETAIL_MINZOOM),
  });
  const [w, s, e, n] = DETAIL_BBOX;
  const all = [
    background,
    ...rest.filter((l) => !isLabel(l) && minzoom(l) < DETAIL_MINZOOM).map(world),
    {
      id: 'detail-mask',
      type: 'fill',
      source: 'detail-area',
      minzoom: DETAIL_MINZOOM,
      paint: { 'fill-color': p.background, 'fill-antialias': false },
    },
    ...rest.filter((l) => !isLabel(l)).map(detail),
    ...rest
      .filter((l) => isLabel(l) && minzoom(l) < DETAIL_MINZOOM)
      .map((l) => ({ ...world(l), maxzoom: Math.min(l.maxzoom ?? 24, DETAIL_MINZOOM) })),
    ...rest.filter((l) => isLabel(l) && (l.maxzoom ?? 24) > DETAIL_MINZOOM).map(detail),
  ];

  return {
    version: 8,
    name: p.name,
    metadata: {
      'pk3d:licence':
        'Style © the Pakistan 3D Map project. Tile schema © OpenMapTiles (CC-BY 4.0). Data © OpenStreetMap contributors (ODbL).',
      'pk3d:generated-by': 'infra/tiles/styles/build.mjs',
      'pk3d:detail-bbox': DETAIL_BBOX.join(','),
      'pk3d:detail-minzoom': DETAIL_MINZOOM,
    },
    sources: {
      world: { type: 'vector', url: 'pmtiles://{pk-osm-world}', attribution: ATTRIBUTION },
      detail: { type: 'vector', url: 'pmtiles://{pk-osm-detail}', attribution: ATTRIBUTION },
      'detail-area': {
        type: 'geojson',
        data: {
          type: 'Feature',
          properties: {},
          geometry: {
            type: 'Polygon',
            coordinates: [
              [
                [w, s],
                [e, s],
                [e, n],
                [w, n],
                [w, s],
              ],
            ],
          },
        },
      },
    },
    sprite: 'pk3d',
    glyphs: '{fontstack}/{range}.pbf',
    layers: all,
  };
}

/** Single-language label for minor features: English or Latin, else the mapped name. */
function latinOr() {
  return ['coalesce', ['get', 'name:en'], ['get', 'name:latin'], ['get', 'name'], ''];
}

const check = process.argv.includes('--check');
let stale = false;
for (const id of Object.keys(palettes)) {
  const file = join(here, `${id}.json`);
  const json = `${JSON.stringify(build(id), null, 2)}\n`;
  if (check) {
    let current = '';
    try {
      current = readFileSync(file, 'utf8');
    } catch {
      /* missing counts as stale */
    }
    if (current !== json) {
      console.error(`${id}.json is out of date: run node infra/tiles/styles/build.mjs`);
      stale = true;
    }
  } else {
    writeFileSync(file, json);
    console.log(`${id}.json: ${build(id).layers.length} layers`);
  }
}
if (stale) process.exit(1);
