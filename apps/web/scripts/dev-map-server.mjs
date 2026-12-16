#!/usr/bin/env node
// Local stand-in for the map-data side of the stack, for development and for
// the headless check (scripts/check-map.mjs). NOT for production: there Caddy
// serves /terrain and /tiles, and the API serves /api/map/config.
//
//   node apps/web/scripts/dev-map-server.mjs [--port 8790] [--tiles http://127.0.0.1:8090]
//
//   /api/map/config    built from what is really on disk under data/ and from
//                      the tile service's manifest; nothing is invented
//   /terrain/...       data/terrain/tiles/mesh  (quantized-mesh, gzip on disk)
//   /tiles/relief/...  data/terrain/tiles/relief
//   /tiles/basemap/... proxied to the OSM tile service (infra/compose/compose.tiles.yaml)
//
// Vite's dev and preview servers proxy /terrain and /tiles here
// (DEV_MAP_DATA_URL, default http://localhost:8790). To have them proxy /api
// here too, start Vite with API_PORT set to this port; only /api/map/config is
// answered, every other /api path is 404.

import { createReadStream, existsSync, readFileSync, statSync } from 'node:fs';
import { createServer, request as httpRequest } from 'node:http';
import { extname, join, normalize, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO = resolve(fileURLToPath(new URL('../../..', import.meta.url)));
const MESH = join(REPO, 'data/terrain/tiles/mesh');
const RELIEF = join(REPO, 'data/terrain/tiles/relief');

function option(name, fallback) {
  const index = process.argv.indexOf(`--${name}`);
  return index === -1 ? fallback : (process.argv[index + 1] ?? fallback);
}
const PORT = Number(option('port', '8790'));
const TILE_SERVICE = option('tiles', 'http://127.0.0.1:8090');

// A box that frames Pakistan for the "home" view. It is a camera target, not a boundary.
const PAKISTAN_VIEW = [60.5, 23.4, 77.9, 37.2];

const TYPES = {
  '.json': 'application/json',
  '.webp': 'image/webp',
  '.png': 'image/png',
  '.terrain': 'application/vnd.quantized-mesh',
};

function readJson(path) {
  try {
    return JSON.parse(readFileSync(path, 'utf8'));
  } catch {
    return null;
  }
}

async function basemapManifest() {
  try {
    const response = await fetch(`${TILE_SERVICE}/tiles/basemap/manifest.json`, {
      signal: AbortSignal.timeout(3000),
    });
    return response.ok ? await response.json() : null;
  } catch {
    return null;
  }
}

async function mapConfig() {
  const layer = readJson(join(MESH, 'layer.json'));
  const relief = readJson(join(RELIEF, 'tilejson.json'));
  const manifest = await basemapManifest();

  const osm = (style) => {
    const built = manifest !== null && manifest.styles?.includes(style);
    const base = built
      ? manifest.tiles.replace('{version}', manifest.version).replace('{style}', style)
      : `/tiles/basemap/unbuilt/${style}/{z}/{x}/{y}{scale}.png`;
    return {
      id: style,
      available: built,
      ...(built ? {} : { reason: 'not_built' }),
      urlTemplate: base.replace('{scale}', ''),
      retinaUrlTemplate: base.replace('{scale}', '@2x'),
      minZoom: built ? manifest.minzoom : 0,
      maxZoom: built ? manifest.maxzoom : 18,
      attribution: built ? `${manifest.attribution.text}. ${manifest.attribution.lowZoomNote}` : '',
      tileSize: 256,
    };
  };

  return {
    terrain: {
      url: '/terrain',
      attribution: layer?.attribution ?? '',
      maxZoom: layer?.maxzoom ?? 0,
      available: layer !== null,
      coverageNote:
        layer === null
          ? ''
          : 'Detailed terrain (Copernicus GLO-30, about 30 m) covers 60-79 E, 23-39 N. The rest of the world is a provisional low-resolution backdrop.',
      ...(existsSync(join(MESH, 'geoid.json')) ? { geoidUrl: '/terrain/geoid.json' } : {}),
    },
    basemaps: [
      {
        id: 'terrain',
        available: relief !== null,
        ...(relief === null ? { reason: 'not_built' } : {}),
        urlTemplate: '/tiles/relief/{z}/{x}/{y}.webp',
        minZoom: relief?.minzoom ?? 0,
        maxZoom: relief?.maxzoom ?? 11,
        attribution: relief?.attribution ?? '',
        tileSize: 256,
        ...(relief?.worldMaxzoom !== undefined && Array.isArray(relief.regionBounds)
          ? { worldMaxZoom: relief.worldMaxzoom, detailBounds: relief.regionBounds }
          : {}),
      },
      {
        // No provider key exists in development, and none is faked.
        id: 'satellite',
        available: false,
        reason: 'missing_key',
        urlTemplate: '/api/imagery/satellite/{z}/{x}/{y}',
        minZoom: 0,
        maxZoom: 19,
        attribution: '',
        tileSize: 256,
      },
      osm('streets'),
      osm('dark'),
    ],
    bounds: { pakistan: PAKISTAN_VIEW },
  };
}

function send(res, status, body, headers = {}) {
  const data = typeof body === 'string' ? body : JSON.stringify(body);
  res.writeHead(status, {
    'Content-Type': 'application/json',
    'Content-Length': Buffer.byteLength(data),
    'Cache-Control': 'no-store',
    ...headers,
  });
  res.end(data);
}

function notFound(res) {
  send(res, 404, { code: 'not_found', message: 'Not found' });
}

function sendFile(res, root, relative) {
  const path = normalize(join(root, relative));
  if (!path.startsWith(root + sep)) return notFound(res);
  let stat;
  try {
    stat = statSync(path);
  } catch {
    return notFound(res);
  }
  if (!stat.isFile()) return notFound(res);
  const extension = extname(path);
  res.writeHead(200, {
    'Content-Type': TYPES[extension] ?? 'application/octet-stream',
    'Content-Length': stat.size,
    // The terrain tiles are stored gzip-compressed; they must not be compressed again.
    ...(extension === '.terrain' ? { 'Content-Encoding': 'gzip' } : {}),
    'Cache-Control': 'public, max-age=3600',
  });
  createReadStream(path).pipe(res);
}

function proxy(req, res, target) {
  const url = new URL(req.url, target);
  const upstream = httpRequest(
    url,
    { method: req.method, headers: { ...req.headers, host: url.host } },
    (answer) => {
      res.writeHead(answer.statusCode ?? 502, answer.headers);
      answer.pipe(res);
    },
  );
  upstream.on('error', () => {
    if (!res.headersSent)
      send(res, 502, { code: 'upstream_error', message: 'Tile service unreachable' });
    else res.destroy();
  });
  req.pipe(upstream);
}

const server = createServer((req, res) => {
  const path = decodeURIComponent((req.url ?? '/').split('?')[0]);
  if (req.method !== 'GET' && req.method !== 'HEAD') return notFound(res);

  if (path === '/api/map/config') {
    mapConfig().then(
      (config) => send(res, 200, config),
      (error) => send(res, 500, { code: 'internal_error', message: String(error) }),
    );
    return;
  }
  if (path.startsWith('/terrain/')) return sendFile(res, MESH, path.slice('/terrain/'.length));
  if (path.startsWith('/tiles/relief/')) {
    return sendFile(res, RELIEF, path.slice('/tiles/relief/'.length));
  }
  if (path.startsWith('/tiles/basemap/')) return proxy(req, res, TILE_SERVICE);
  return notFound(res);
});

server.listen(PORT, '127.0.0.1', () => {
  console.log(
    `map data on http://127.0.0.1:${PORT}  (terrain: ${existsSync(MESH)}, relief: ${existsSync(RELIEF)}, tiles: ${TILE_SERVICE})`,
  );
});
