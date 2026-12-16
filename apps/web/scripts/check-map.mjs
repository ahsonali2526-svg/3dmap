#!/usr/bin/env node
// Headless look at the real map: built app (vite preview) + real terrain and
// tiles (scripts/dev-map-server.mjs). Takes screenshots for a person to look
// at and prints facts (WebGL renderer, console errors, failed requests,
// sampled elevations, URL round trip).
//
//   node apps/web/scripts/dev-map-server.mjs &
//   API_PORT=8790 pnpm --filter @pk3d/web exec vite preview &
//   node apps/web/scripts/check-map.mjs [--out data/_check/web] [--base http://localhost:4173]
//
// The session is faked in the browser (route on /api/me) so that no database
// is needed; every map request is real.

/* global window, document -- used inside functions that run in the page */
import { mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { chromium, devices } from '@playwright/test';

function option(name, fallback) {
  const index = process.argv.indexOf(`--${name}`);
  return index === -1 ? fallback : (process.argv[index + 1] ?? fallback);
}
const BASE = option('base', 'http://localhost:4173');
const OUT = resolve(option('out', 'data/_check/web'));
const ONLY = option('only', '');
mkdirSync(OUT, { recursive: true });

// Headless Chromium has no GPU here; WebGL runs on SwiftShader (software).
// These are the flags the e2e suite needs for the map to get a context.
export const WEBGL_ARGS = [
  '--use-angle=swiftshader',
  '--enable-unsafe-swiftshader',
  '--ignore-gpu-blocklist',
];

const ME = {
  user: {
    id: 'check-user',
    email: 'viewer@example.org',
    name: 'Headless Check',
    role: 'viewer',
    emailVerified: true,
    createdAt: '2026-01-01T00:00:00.000Z',
  },
  permissions: [],
  session: { expiresAt: '2099-01-01T00:00:00.000Z' },
};

const report = { base: BASE, cases: [] };

async function open(browser, { name, url, device, locale = 'en-US', language }) {
  const context = await browser.newContext({
    ...(device ?? { viewport: { width: 1440, height: 900 } }),
    locale,
    serviceWorkers: 'block',
  });
  if (language !== undefined) {
    await context.addInitScript((lng) => window.localStorage.setItem('pk3d-lang', lng), language);
  }
  const page = await context.newPage();
  const problems = { console: [], failed: [], badStatus: [] };
  page.on('console', (message) => {
    if (message.type() === 'error') problems.console.push(message.text().slice(0, 300));
  });
  page.on('pageerror', (error) => problems.console.push(`pageerror: ${error.message}`));
  page.on('requestfailed', (request) => {
    const failure = request.failure()?.errorText ?? '';
    if (!failure.includes('ERR_ABORTED')) problems.failed.push(`${request.url()} ${failure}`);
  });
  page.on('response', (response) => {
    if (response.status() >= 400) problems.badStatus.push(`${response.status()} ${response.url()}`);
  });
  const requests = [];
  page.on('request', (request) => requests.push(request.url()));
  await page.route('**/api/me', (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(ME) }),
  );
  await page.goto(`${BASE}${url}`);
  await page
    .locator('[data-testid="map-surface"][data-engine="ready"]')
    .waitFor({ timeout: 60_000 });
  return { name, context, page, problems, requests };
}

/** Wait until the engine reports every tile loaded and has stopped drawing. */
async function settle(page, timeout = 120_000) {
  await page.keyboard.press('Shift+D').catch(() => undefined);
  const debug = page.getByTestId('map-debug');
  if (!(await debug.isVisible().catch(() => false))) await page.keyboard.press('Shift+D');
  await debug.waitFor({ timeout: 10_000 });
  const started = Date.now();
  let quiet = 0;
  while (Date.now() - started < timeout) {
    const tiles = await debug.locator('[data-stat="tiles"]').textContent();
    const frames = await debug.locator('[data-stat="frames/s"]').textContent();
    quiet = tiles === 'loaded' && Number(frames) <= 1 ? quiet + 1 : 0;
    if (quiet >= 3) break;
    await page.waitForTimeout(500);
  }
  const stats = {};
  for (const row of await debug.locator('dd').all()) {
    stats[await row.getAttribute('data-stat')] = await row.textContent();
  }
  await page.keyboard.press('Shift+D');
  await debug.waitFor({ state: 'detached' });
  return { settledMs: Date.now() - started, stats };
}

async function finish(run, extra = () => ({})) {
  const { name, page, problems, context } = run;
  const settled = await settle(page);
  await page.screenshot({ path: `${OUT}/${name}.png` });
  const entry = {
    name,
    url: page.url().replace(BASE, ''),
    ...settled,
    coordinates: await page
      .getByTestId('map-coordinates')
      .textContent()
      .catch(() => null),
    elevation: await page
      .getByTestId('map-elevation')
      .textContent()
      .catch(() => null),
    scaleMeters: await page
      .locator('[data-meters]')
      .getAttribute('data-meters')
      .catch(() => null),
    attribution: await page
      .getByTestId('map-attribution-line')
      .textContent()
      .catch(() => null),
    ...(await extra()),
    consoleErrors: problems.console,
    failedRequests: problems.failed,
    badStatus: problems.badStatus,
  };
  report.cases.push(entry);
  console.log(JSON.stringify(entry));
  await context.close();
}

const CASES = {
  async home(browser) {
    const run = await open(browser, { name: '01-home-pakistan', url: '/' });
    await finish(run);
  },
  async karakoram(browser) {
    // Baltoro glacier towards K2, tilted.
    const run = await open(browser, {
      name: '02-karakoram-k2',
      url: '/#v=76.3,35.62,9500,35,-18',
    });
    await finish(run);
  },
  async karakoramExaggerated(browser) {
    const run = await open(browser, {
      name: '03-karakoram-k2-x2',
      url: '/#v=76.3,35.62,9500,35,-18&x=2',
    });
    await finish(run);
  },
  async indus(browser) {
    // The Indus plain near Sukkur, tilted, streets.
    const run = await open(browser, {
      name: '04-indus-plain-sukkur',
      url: '/#v=68.85,27.55,60000,10,-45',
    });
    await finish(run);
  },
  async streets(browser) {
    const run = await open(browser, {
      name: '05-lahore-streets',
      url: '/#v=74.3436,31.5497,3000&b=streets',
    });
    await finish(run);
  },
  async dark(browser) {
    const run = await open(browser, {
      name: '06-islamabad-dark-tilted',
      url: '/#v=73.02,33.62,6000,20,-35&b=dark',
    });
    await finish(run);
  },
  async globe(browser) {
    const run = await open(browser, {
      name: '07-whole-globe',
      url: '/#v=69,28,22000000',
    });
    await finish(run);
  },
  async satelliteFallback(browser) {
    const run = await open(browser, {
      name: '08-satellite-link-without-key',
      url: '/#v=73.05,33.7,40000&b=satellite',
    });
    await run.page.getByRole('button', { name: 'Map settings' }).click();
    await finish(run, async () => ({
      notice: await run.page.locator('[data-notice]').allTextContents(),
      satelliteRequests: run.requests.filter((url) => url.includes('/api/imagery')).length,
    }));
  },
  async phone(browser) {
    const run = await open(browser, {
      name: '09-phone-portrait',
      url: '/#v=73.09,36.3,30000,0,-40',
      device: { ...devices['Pixel 7'] },
    });
    await finish(run);
  },
  async phoneSheetUrdu(browser) {
    const run = await open(browser, {
      name: '10-phone-urdu-sheet',
      url: '/',
      device: { ...devices['Pixel 7'] },
      language: 'ur',
    });
    await run.page.getByRole('button', { name: 'نقشے کی ترتیبات' }).click();
    await finish(run);
  },
  async retina(browser) {
    const run = await open(browser, {
      name: '11-karachi-streets-2x',
      url: '/#v=67.03,24.85,2500&b=streets',
      device: { viewport: { width: 1280, height: 800 }, deviceScaleFactor: 2 },
    });
    await finish(run, () => ({
      retinaTiles: run.requests.filter((url) => url.includes('@2x')).length,
      plainTiles: run.requests.filter((url) => /streets\/\d+\/\d+\/\d+\.png/.test(url)).length,
    }));
  },
};

CASES.interaction = async (browser) => {
  const start = '#v=74.3436,31.5497,9000,20,-40';
  const run = await open(browser, { name: '12-interaction', url: `/${start}` });
  const { page } = run;
  const hash = () => new URL(page.url()).hash;
  const steps = {};
  const until = async (label, test) => {
    const began = Date.now();
    while (Date.now() - began < 30_000) {
      if (test(hash())) return (steps[label] = hash());
      await page.waitForTimeout(200);
    }
    steps[label] = `TIMEOUT at ${hash()}`;
    process.exitCode = 1;
  };
  await settle(page);
  steps.restoredExactly = hash() === start;

  await page.getByRole('button', { name: 'Zoom in' }).click();
  await until('zoomIn', (h) => h !== start);
  const afterZoom = hash();
  await page.getByRole('button', { name: /^Compass/ }).click();
  await until('compassNorth', (h) => h !== afterZoom && /^#v=[^,]+,[^,]+,[^,]+,0,/.test(h));
  await page.getByRole('button', { name: 'Look straight down (2D)' }).click();
  await until('flat2d', (h) => /^#v=[^,]+,[^,]+,[^,&]+$/.test(h));
  const flat = hash();

  // Drag the map with the mouse: the camera must move.
  const box = await page.getByRole('application').boundingBox();
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2 + 150, box.y + box.height / 2 + 60, { steps: 8 });
  await page.mouse.up();
  await until('mouseDrag', (h) => h !== flat);
  steps.pointerReadout = await page.locator('[data-source]').getAttribute('data-source');

  const lengthBefore = await page.evaluate(() => window.history.length);
  await page.getByRole('button', { name: 'Map settings' }).click();
  await page.locator('[data-basemap="dark"] label').click();
  await until('basemapDark', (h) => h.endsWith('&b=dark'));
  steps.basemapPushedHistory =
    (await page.evaluate(() => window.history.length)) === lengthBefore + 1;
  await page.goBack();
  await until('backUndoesBasemap', (h) => !h.includes('b=dark'));
  steps.terrainCheckedAfterBack = await page
    .waitForFunction(
      () => document.querySelector('[data-basemap="terrain"] input')?.checked === true,
      undefined,
      { timeout: 5000 },
    )
    .then(
      () => true,
      () => false,
    );
  await page.goForward();
  await until('forwardRedoes', (h) => h.endsWith('&b=dark'));

  await page.getByRole('button', { name: 'Show all of Pakistan' }).click();
  await until('home', (h) => /^#v=[^,]+,[^,]+,\d{7}/.test(h));
  await finish(run, () => steps);
};

CASES.loginHasNoEngine = async (browser) => {
  const context = await browser.newContext({ serviceWorkers: 'block' });
  const page = await context.newPage();
  const requests = [];
  page.on('request', (request) => requests.push(request.url()));
  await page.route('**/api/me', (route) =>
    route.fulfill({
      status: 401,
      contentType: 'application/json',
      body: JSON.stringify({ code: 'unauthenticated', message: 'No session' }),
    }),
  );
  await page.goto(`${BASE}/#v=74.3436,31.5497,9000`);
  await page.getByRole('heading', { name: 'Sign in' }).waitFor();
  await page.waitForLoadState('networkidle');
  const entry = {
    name: '13-login-page',
    url: page.url().replace(BASE, ''),
    engineRequests: requests.filter((url) => /cesium/i.test(url)).length,
    scriptBytes: await page.evaluate(() =>
      performance
        .getEntriesByType('resource')
        .filter((r) => r.name.endsWith('.js'))
        .reduce((sum, r) => sum + r.decodedBodySize, 0),
    ),
  };
  console.log(JSON.stringify(entry));
  await context.close();
};

const browser = await chromium.launch({ args: WEBGL_ARGS });
try {
  for (const [key, run] of Object.entries(CASES)) {
    if (ONLY !== '' && !ONLY.split(',').includes(key)) continue;
    try {
      await run(browser);
    } catch (error) {
      console.log(JSON.stringify({ name: key, error: String(error).slice(0, 500) }));
      process.exitCode = 1;
    }
  }
} finally {
  await browser.close();
}
