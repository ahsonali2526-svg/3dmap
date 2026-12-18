// Phase 1 load and rendering measurements, from the real app in a real browser.
//
//   PK3D_DATA_DIR="$PWD/data" pnpm --filter @pk3d/e2e stack:up
//   node e2e/scripts/phase1-performance.mjs <output.json>
//
// IMPORTANT: headless Chromium here draws WebGL in software (SwiftShader), so
// frame times and "time to first frame" are far worse than on any real GPU and
// are only useful to compare one build with another on the same machine.
// Request counts, bytes, bundle sizes and JavaScript heap do carry over.
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from '@playwright/test';

const here = fileURLToPath(new URL('.', import.meta.url));
const env = Object.fromEntries(
  readFileSync(resolve(here, '../stack.env'), 'utf8')
    .split('\n')
    .map((line) => /^([A-Z0-9_]+)=(.*)$/.exec(line.trim()))
    .filter((match) => match !== null)
    .map((match) => [match[1], match[2]]),
);
const baseURL = process.env.E2E_BASE_URL ?? env.PUBLIC_URL;
const outFile = resolve(process.argv[2] ?? 'phase1-performance.json');
const NAVIGATION_SECONDS = Number(process.env.NAVIGATION_SECONDS ?? 120);

const browser = await chromium.launch({
  args: [
    '--use-angle=swiftshader',
    '--enable-unsafe-swiftshader',
    '--ignore-gpu-blocklist',
    '--enable-precise-memory-info',
  ],
});
const report = { baseURL, date: new Date().toISOString(), viewport: '1440x900 @1x' };

/** Count responses by kind, with the bytes that crossed the network (compressed size, headers included). */
async function meter(page) {
  const client = await page.context().newCDPSession(page);
  await client.send('Network.enable');
  const urls = new Map();
  let totals = {};
  const kindOf = (url) => {
    const path = new URL(url).pathname;
    if (path.startsWith('/terrain/'))
      return path.endsWith('.terrain') ? 'terrain tiles' : 'terrain metadata';
    if (path.startsWith('/tiles/relief/')) return 'relief tiles';
    if (path.startsWith('/tiles/basemap/')) return 'basemap tiles';
    if (path.startsWith('/api/')) return 'api';
    if (path.startsWith('/cesiumStatic/')) return 'cesium workers and assets';
    if (/cesium/i.test(path)) return 'cesium engine script';
    if (path.endsWith('.js')) return 'app scripts';
    if (path.endsWith('.css')) return 'styles';
    if (/\.woff2?$/.test(path)) return 'fonts';
    return 'other';
  };
  client.on('Network.requestWillBeSent', (event) => urls.set(event.requestId, event.request.url));
  client.on('Network.loadingFinished', (event) => {
    const url = urls.get(event.requestId);
    if (url === undefined || url.startsWith('data:') || url.startsWith('blob:')) return;
    const kind = kindOf(url);
    const entry = (totals[kind] ??= { requests: 0, bytes: 0 });
    entry.requests += 1;
    entry.bytes += event.encodedDataLength;
  });
  return {
    client,
    take() {
      const taken = totals;
      totals = {};
      const all = Object.values(taken).reduce(
        (sum, entry) => ({
          requests: sum.requests + entry.requests,
          bytes: sum.bytes + entry.bytes,
        }),
        { requests: 0, bytes: 0 },
      );
      return { ...taken, total: all };
    },
  };
}

async function debugStat(page, name) {
  return page.locator(`[data-testid="map-debug"] [data-stat="${name}"]`).textContent();
}

async function waitLoaded(page, timeoutMs = 300_000) {
  const started = Date.now();
  let quiet = 0;
  while (quiet < 3) {
    if (Date.now() - started > timeoutMs) throw new Error('tiles did not finish loading');
    await page.waitForTimeout(500);
    quiet = (await debugStat(page, 'tiles')) === 'loaded' ? quiet + 1 : 0;
  }
  return Date.now() - started - 1500;
}

const context = await browser.newContext({
  baseURL,
  locale: 'en-US',
  viewport: { width: 1440, height: 900 },
  deviceScaleFactor: 1,
});
await context.addInitScript(() => {
  globalThis.__longTasks = [];
  try {
    new PerformanceObserver((list) => {
      for (const entry of list.getEntries()) {
        globalThis.__longTasks.push({
          start: Math.round(entry.startTime),
          ms: Math.round(entry.duration),
        });
      }
    }).observe({ type: 'longtask', buffered: true });
  } catch {
    // Not supported: the report says so by having no entries.
  }
});
const page = await context.newPage();
const network = await meter(page);

// ---------------------------------------------------------------- login route
await page.goto('/login');
await page.waitForLoadState('networkidle');
const loginUrls = await page.evaluate(() =>
  globalThis.performance.getEntriesByType('resource').map((entry) => entry.name),
);
report.login = {
  transfers: network.take(),
  cesiumRequests: loginUrls.filter((url) => /cesium/i.test(url)),
};

// ------------------------------------------------- sign in, first globe frame
await page.locator('input[type="email"]').fill(process.env.E2E_ADMIN_EMAIL ?? env.ADMIN_EMAIL);
await page
  .locator('input[type="password"]')
  .fill(process.env.E2E_ADMIN_PASSWORD ?? env.ADMIN_PASSWORD);
await page.locator('form button[type="submit"]').click();
await page.waitForURL((url) => !url.pathname.startsWith('/login'));
await page
  .locator('[data-testid="map-surface"][data-engine="ready"]')
  .waitFor({ timeout: 120_000 });
network.take();

// A cold load of the map itself, as a returning signed-in user without a cache would get it.
await network.client.send('Network.clearBrowserCache');
const coldStart = Date.now();
await page.goto('/?debug=1');
await page
  .locator('[data-testid="map-surface"][data-engine="ready"]')
  .waitFor({ timeout: 120_000 });
const engineReadyMs = Date.now() - coldStart;
await page.getByTestId('map-debug').waitFor();
await waitLoaded(page);
const homeLoadedMs = Date.now() - coldStart - 1500;
report.homeView = {
  note: 'cold browser cache, signed in, link "/"',
  msToEngineReady: engineReadyMs,
  msToAllTilesLoaded: homeLoadedMs,
  navigationTiming: await page.evaluate(() => {
    const [entry] = globalThis.performance.getEntriesByType('navigation');
    const paint = globalThis.performance
      .getEntriesByType('paint')
      .map((p) => [p.name, Math.round(p.startTime)]);
    return {
      domContentLoaded: Math.round(entry.domContentLoadedEventEnd),
      load: Math.round(entry.loadEventEnd),
      paint,
    };
  }),
  transfers: network.take(),
  quality: await debugStat(page, 'quality'),
  canvas: await debugStat(page, 'canvas'),
  renderer: await debugStat(page, 'gpu'),
};

// ------------------------------------------------------ Karakoram fly-in
// The map link is the app's public way to move the camera, so the fly-in is a
// chain of links from the whole country down to the Baltoro glacier.
const flyIn = [
  '#v=74.5,33.5,1500000,0,-90',
  '#v=75.6,34.9,600000,10,-60',
  '#v=76.2,35.3,250000,15,-40',
  '#v=76.36,35.42,90000,20,-28',
  '#v=76.36559,35.41528,40000,20,-24',
  '#v=76.36559,35.41528,20333,20,-22',
  '#v=76.45,35.62,9000,20,-18',
];
const flyStart = Date.now();
const steps = [];
for (const link of flyIn) {
  const before = Date.now();
  await page.goto(`/?debug=1${link}&b=terrain`);
  await waitLoaded(page);
  steps.push({ link, msToLoaded: Date.now() - before - 1500, transfers: network.take().total });
}
report.karakoramFlyIn = {
  note: 'warm app, 7 links from 1,500 km above Pakistan to 9 km over the Baltoro glacier, each waited until loaded',
  msTotal: Date.now() - flyStart,
  steps,
  total: steps.reduce(
    (sum, step) => ({
      requests: sum.requests + step.transfers.requests,
      bytes: sum.bytes + step.transfers.bytes,
    }),
    { requests: 0, bytes: 0 },
  ),
};

// ------------------------------------------- 2 minutes of scripted navigation
async function memory() {
  const { metrics } = await network.client.send('Performance.getMetrics');
  const value = (name) => metrics.find((metric) => metric.name === name)?.value ?? null;
  return {
    jsHeapUsedMB: Math.round((value('JSHeapUsedSize') ?? 0) / 1e5) / 10,
    jsHeapTotalMB: Math.round((value('JSHeapTotalSize') ?? 0) / 1e5) / 10,
    domNodes: value('Nodes'),
    performanceMemoryUsedMB: await page.evaluate(() => {
      const info = globalThis.performance.memory;
      return info === undefined ? null : Math.round(info.usedJSHeapSize / 1e5) / 10;
    }),
  };
}
await network.client.send('Performance.enable');
report.memoryBeforeNavigation = await memory();

const places = [
  '#v=74.3436,31.5497,30000,0,-60&b=streets',
  '#v=76.36559,35.41528,20333,20,-22&b=terrain',
  '#v=73.0551,33.7077,9000,0,-35&b=dark',
  '#v=68.8574,27.7052,60000,20,-30&b=terrain',
  '#v=67.01,24.86,15000,0,-50&b=streets',
  '#v=74.5892,35.6,60000,170,-18&b=terrain',
];
const frameSamples = [];
const box = await page.getByTestId('map-surface').boundingBox();
const cx = box.x + box.width / 2;
const cy = box.y + box.height / 2;
const navigationStart = Date.now();
const until = navigationStart + NAVIGATION_SECONDS * 1000;
let round = 0;
const sample = async () => {
  const ms = await debugStat(page, 'frame ms');
  const moving = await debugStat(page, 'motion');
  if (ms !== 'idle' && moving === 'moving') frameSamples.push(Number(ms));
};
while (Date.now() < until) {
  await page.goto(`/?debug=1${places[round % places.length]}`);
  round += 1;
  await page.mouse.move(cx, cy);
  // Drag with the mouse (pan), wheel in and out (zoom), keys (turn, tilt, move).
  await page.mouse.down();
  for (let step = 1; step <= 20; step += 1) {
    await page.mouse.move(cx - step * 12, cy + step * 4);
    await page.waitForTimeout(50);
    if (step % 5 === 0) await sample();
  }
  await page.mouse.up();
  for (let step = 0; step < 6; step += 1) {
    await page.mouse.wheel(0, -240);
    await page.waitForTimeout(250);
    await sample();
  }
  await page.getByRole('application').focus();
  for (const key of [
    'Shift+ArrowLeft',
    'Shift+ArrowLeft',
    'Shift+ArrowUp',
    'ArrowRight',
    'ArrowUp',
    'Minus',
    'Minus',
  ]) {
    await page.keyboard.press(key);
    await page.waitForTimeout(350);
    await sample();
  }
  for (let step = 0; step < 6; step += 1) {
    await page.mouse.wheel(0, 240);
    await page.waitForTimeout(250);
    await sample();
  }
  await page.waitForTimeout(1500);
}
frameSamples.sort((a, b) => a - b);
const percentile = (p) =>
  frameSamples.length === 0
    ? null
    : frameSamples[Math.min(frameSamples.length - 1, Math.floor(p * frameSamples.length))];
report.navigation = {
  seconds: Math.round((Date.now() - navigationStart) / 1000),
  placesVisited: round,
  transfers: network.take(),
  frameIntervalWhileMovingMs: {
    note: 'SOFTWARE WebGL (SwiftShader): relative figure only, not what a GPU gives',
    samples: frameSamples.length,
    median: percentile(0.5),
    p90: percentile(0.9),
    worst: frameSamples[frameSamples.length - 1] ?? null,
  },
  qualityAtEnd: await debugStat(page, 'quality'),
  canvasAtEnd: await debugStat(page, 'canvas'),
  noticesAtEnd: await page
    .getByRole('region', { name: 'Map notices' })
    .innerText()
    .catch(() => ''),
};
report.memoryAfterNavigation = await memory();
await network.client.send('HeapProfiler.collectGarbage');
report.memoryAfterNavigationAndGC = await memory();

// Long tasks of the last page only (each link loads the same document: the list survives hash changes).
const longTasks = await page.evaluate(() => globalThis.__longTasks);
longTasks.sort((a, b) => b.ms - a.ms);
report.longTasks = {
  note: 'main-thread tasks over 50 ms since the last full page load; software WebGL makes every drawn frame a long task here',
  count: longTasks.length,
  over200ms: longTasks.filter((task) => task.ms > 200).length,
  over1000ms: longTasks.filter((task) => task.ms > 1000).length,
  longest: longTasks.slice(0, 8),
  totalMs: longTasks.reduce((sum, task) => sum + task.ms, 0),
};

await browser.close();
writeFileSync(outFile, `${JSON.stringify(report, null, 2)}\n`);
console.log(JSON.stringify(report, null, 2));
