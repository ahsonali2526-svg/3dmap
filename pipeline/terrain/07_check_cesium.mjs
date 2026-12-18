/* global window, Cesium */
// Step 7: load the tiles in a real CesiumJS page (headless Chromium) and prove they work.
// Usage: node pipeline/terrain/07_check_cesium.mjs   (starts serve.py itself)
// Writes screenshots and cesium-check.json to data/terrain/_check/. Exits non-zero on failure.
import { spawn } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(here, '../..');
const data = process.env.PK3D_TERRAIN_DATA ?? path.join(repo, 'data/terrain');
const out = path.join(data, '_check');
const port = 8791;
const require = createRequire(path.join(repo, 'e2e/package.json'));
const { chromium } = require('@playwright/test');

// name, lon, lat, camera height (m), heading, pitch, query
const VIEWS = [
  ['01-globe', 69, 30, 14_000_000, 0, -90, ''],
  ['02-pakistan', 69.5, 30.3, 2_300_000, 0, -90, ''],
  ['03-karakoram-baltoro-k2', 76.1, 35.42, 9500, 35, -14, ''],
  ['04-karakoram-hunza', 74.55, 36.05, 9000, 20, -16, ''],
  ['05-nanga-parbat', 74.2, 35.55, 9000, 130, -14, ''],
  ['06-indus-plain-sukkur', 68.85, 27.55, 6000, 10, -30, '?ex=1'],
  ['07-islamabad-murree', 72.9, 33.55, 7000, 40, -20, ''],
  ['08-karachi-coast', 66.95, 24.6, 9000, 20, -28, ''],
  ['09-outside-alps', 8.0, 45.2, 60_000, 0, -35, ''],
  ['10-outside-andes-low', -70.0, -33.0, 25_000, 90, -25, ''],
  ['11-margin-edge-east', 79.2, 33.0, 80_000, 270, -30, ''],
  ['12-mesh-only-k2', 76.1, 35.42, 9500, 35, -14, '?relief=0'],
];
// lon, lat, expected ellipsoidal height (m) or null, tolerance
const SAMPLES = JSON.parse(process.env.PK3D_SAMPLES ?? '[]');

mkdirSync(out, { recursive: true });
const server = spawn(
  path.join(data, '.venv/bin/python'),
  [path.join(here, 'serve.py'), '--port', String(port)],
  {
    stdio: ['ignore', 'pipe', 'inherit'],
  },
);
await new Promise((resolve) => server.stdout.once('data', resolve));

const result = { cesium: null, views: [], samples: [], failures: [] };
const browser = await chromium.launch({
  args: [
    '--use-gl=angle',
    '--use-angle=swiftshader',
    '--enable-unsafe-swiftshader',
    '--ignore-gpu-blocklist',
  ],
});
try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  const consoleErrors = [];
  const badResponses = [];
  page.on('console', (m) => m.type() === 'error' && consoleErrors.push(m.text()));
  page.on('pageerror', (e) => consoleErrors.push(String(e)));
  page.on('response', (r) => r.status() >= 400 && badResponses.push(`${r.status()} ${r.url()}`));
  let currentQuery = null;
  for (const [name, lon, lat, height, heading, pitch, query] of VIEWS) {
    if (query !== currentQuery) {
      await page.goto(`http://127.0.0.1:${port}/${query}`);
      await page.waitForFunction(
        () => window.__check?.ready || window.__check?.errors.length > 0,
        null,
        { timeout: 60_000 },
      );
      currentQuery = query;
    }
    await page.evaluate(
      ([a, b, c, d, e]) => window.__check.view(a, b, c, d, e),
      [lon, lat, height, heading, pitch],
    );
    await page.waitForTimeout(1500);
    const t0 = Date.now();
    await page.waitForFunction(() => window.__check.loaded(), null, {
      timeout: 240_000,
      polling: 500,
    });
    await page.waitForTimeout(1000);
    await page.screenshot({ path: path.join(out, `${name}.png`), timeout: 180_000 });
    const errors = await page.evaluate(() => window.__check.errors.splice(0));
    result.views.push({ name, loadMs: Date.now() - t0, errors });
    if (errors.length) result.failures.push(`${name}: ${errors.join('; ')}`);
    console.log(`${name}: loaded in ${Date.now() - t0} ms, errors: ${errors.length}`);
  }
  result.cesium = await page.evaluate(() => Cesium.VERSION);
  result.hasVertexNormals = await page.evaluate(() => window.__check.hasNormals);
  if (!result.hasVertexNormals) result.failures.push('provider reports no vertex normals');
  if (SAMPLES.length) {
    const heights = await page.evaluate(
      (pts) => window.__check.sample(pts),
      SAMPLES.map((s) => [s.lon, s.lat]),
    );
    const levels = await page.evaluate(
      (pts) => pts.map(([a, b]) => window.__check.maxLevelAt(a, b)),
      SAMPLES.map((s) => [s.lon, s.lat]),
    );
    SAMPLES.forEach((s, i) => {
      const row = {
        ...s,
        cesium: heights[i],
        level: levels[i],
        diff: heights[i] === null ? null : heights[i] - s.expected,
      };
      result.samples.push(row);
      if (heights[i] === null || Math.abs(row.diff) > s.tolerance)
        result.failures.push(`sample ${s.name}: ${JSON.stringify(row)}`);
    });
  }
  result.consoleErrors = consoleErrors;
  result.badResponses = badResponses;
  if (consoleErrors.length)
    result.failures.push(`console errors: ${consoleErrors.slice(0, 5).join(' | ')}`);
  if (badResponses.length)
    result.failures.push(`HTTP errors: ${badResponses.slice(0, 5).join(' | ')}`);
} finally {
  await browser.close();
  server.kill();
}
writeFileSync(path.join(out, 'cesium-check.json'), JSON.stringify(result, null, 2));
console.log(JSON.stringify({ ...result, views: undefined }, null, 2));
process.exit(result.failures.length ? 1 : 0);
