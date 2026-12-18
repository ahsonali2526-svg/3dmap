// Phase 1 acceptance pictures and readings, taken from the real app.
//
//   PK3D_DATA_DIR="$PWD/data" pnpm --filter @pk3d/e2e stack:up
//   node e2e/scripts/phase1-acceptance.mjs docs/phase-reports/screenshots/phase-1 [--only <regex>]
//
// Signs in through the login form, opens map links (the app's own URL state),
// waits until every tile in view has loaded (the app's Shift+D statistics),
// reads the elevation readout and photographs the page. Nothing is mocked and
// no engine internals are touched. Readings and problems are written to
// `readings.json` in the output directory (merged across `--only` runs).
//
// Headless Chromium draws WebGL in software here, so nothing in this script
// says anything about speed on a real device.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium, devices } from '@playwright/test';

const here = fileURLToPath(new URL('.', import.meta.url));

function stackEnv() {
  const values = {};
  for (const line of readFileSync(resolve(here, '../stack.env'), 'utf8').split('\n')) {
    const match = /^([A-Z0-9_]+)=(.*)$/.exec(line.trim());
    if (match !== null) values[match[1]] = match[2];
  }
  return values;
}

const env = stackEnv();
const baseURL = process.env.E2E_BASE_URL ?? env.PUBLIC_URL;
const admin = {
  email: process.env.E2E_ADMIN_EMAIL ?? env.ADMIN_EMAIL,
  password: process.env.E2E_ADMIN_PASSWORD ?? env.ADMIN_PASSWORD,
};
const args = process.argv.slice(2);
const onlyAt = args.indexOf('--only');
const only = onlyAt === -1 ? null : new RegExp(args[onlyAt + 1]);
const outDir = resolve(
  args.find((value, index) => !value.startsWith('--') && (onlyAt === -1 || index !== onlyAt + 1)) ??
    'phase-1',
);
mkdirSync(outDir, { recursive: true });

const executablePath = process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE;
const browser = await chromium.launch({
  args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'],
  ...(executablePath === undefined ? {} : { executablePath }),
});

const readingsFile = resolve(outDir, 'readings.json');
const results = existsSync(readingsFile) ? JSON.parse(readFileSync(readingsFile, 'utf8')) : {};
const problems = [];

// ------------------------------------------------------------------ helpers

const DESKTOP = { viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 };
let storageState;

async function signIn() {
  const context = await browser.newContext({ baseURL, locale: 'en-US' });
  const page = await context.newPage();
  await page.goto('/login');
  await page.locator('input[type="email"]').fill(admin.email);
  await page.locator('input[type="password"]').fill(admin.password);
  await page.locator('form button[type="submit"]').click();
  await page.waitForURL((url) => !url.pathname.startsWith('/login'));
  storageState = await context.storageState();
  await context.close();
}

async function open(name, hash, { language = 'en', profile = DESKTOP, colorScheme = 'dark' } = {}) {
  const context = await browser.newContext({
    baseURL,
    locale: 'en-US',
    colorScheme,
    storageState,
    ...profile,
  });
  await context.addInitScript((lang) => {
    globalThis.localStorage.setItem('pk3d-lang', lang);
  }, language);
  const page = await context.newPage();
  page.on('console', (message) => {
    if (message.type() === 'error') problems.push(`${name}: console: ${message.text()}`);
  });
  page.on('pageerror', (error) => problems.push(`${name}: pageerror: ${error.message}`));
  page.on('requestfailed', (request) => {
    problems.push(
      `${name}: request failed: ${request.url()} ${request.failure()?.errorText ?? ''}`,
    );
  });
  page.on('response', (response) => {
    if (response.status() >= 400 && !response.url().includes('/api/imagery/satellite/')) {
      problems.push(`${name}: HTTP ${response.status()} ${response.url()}`);
    }
  });
  await page.goto(`/${hash}`);
  await page
    .locator('[data-testid="map-surface"][data-engine="ready"]')
    .waitFor({ state: 'visible', timeout: 120_000 });
  return { context, page };
}

/** Wait until every tile in view is loaded and drawing has stopped, then hide the statistics. */
async function settle(page, timeoutMs = 300_000) {
  const debug = page.getByTestId('map-debug');
  if (!(await debug.isVisible())) await page.keyboard.press('Shift+D');
  await debug.waitFor({ state: 'visible' });
  const started = Date.now();
  let quiet = 0;
  while (quiet < 4) {
    await page.waitForTimeout(500);
    const tiles = await debug.locator('[data-stat="tiles"]').textContent();
    const frames = Number(await debug.locator('[data-stat="frames/s"]').textContent());
    if (Date.now() - started > timeoutMs) {
      throw new Error(
        `the map did not settle: tiles "${tiles}", ${frames} frames/s, ${await debug.innerText()}`.replaceAll(
          '\n',
          ' | ',
        ),
      );
    }
    quiet = tiles === 'loaded' && frames <= 1 ? quiet + 1 : 0;
  }
  const stats = {
    quality: await debug.locator('[data-stat="quality"]').textContent(),
    canvas: await debug.locator('[data-stat="canvas"]').textContent(),
  };
  await page.keyboard.press('Shift+D');
  await debug.waitFor({ state: 'detached' });
  await page.evaluate(() => globalThis.document.fonts.ready);
  return stats;
}

async function elevationText(page) {
  const readout = page.getByTestId('map-elevation');
  const started = Date.now();
  for (;;) {
    const text = (await readout.textContent().catch(() => '')) ?? '';
    if (/\d/.test(text) || /No elevation/.test(text)) return text;
    if (Date.now() - started > 60_000) return text;
    await page.waitForTimeout(250);
  }
}

function metersOf(text) {
  const match = /(-?[\d,]+(?:\.\d+)?)/.exec(text.replace('−', '-'));
  return match === null ? null : Number(match[1].replaceAll(',', ''));
}

async function shot(page, file) {
  await page.screenshot({ path: resolve(outDir, file) });
  console.log(`wrote ${file}`);
}

/** Notices on screen (for example "Detail reduced"): reported, because they are in the picture. */
async function noticesOf(page) {
  return page
    .getByRole('region', { name: 'Map notices' })
    .innerText()
    .catch(() => '');
}

/**
 * A map link whose camera looks at `target` from `range` metres away.
 * Flat-earth arithmetic: good to a fraction of a percent at these distances.
 */
function lookAt({ lon, lat, alt }, heading, pitch, range, extra = '') {
  const h = (heading * Math.PI) / 180;
  const p = (-pitch * Math.PI) / 180;
  const back = range * Math.cos(p);
  const north = -back * Math.cos(h);
  const east = -back * Math.sin(h);
  const cameraLat = lat + north / 111_320;
  const cameraLon = lon + east / (111_320 * Math.cos((lat * Math.PI) / 180));
  const height = alt + range * Math.sin(p);
  return `#v=${cameraLon.toFixed(5)},${cameraLat.toFixed(5)},${height.toFixed(0)},${heading},${pitch}${extra}`;
}

const jobs = [];
function job(name, run) {
  jobs.push({ name, run });
}

/** One picture of one link. */
function view(file, hash, options = {}) {
  job(file, async () => {
    const { context, page } = await open(file, hash, options);
    const stats = await settle(page);
    if (options.before !== undefined) await options.before(page);
    const elevation = await elevationText(page);
    await shot(page, `${file}.png`);
    results[file] = {
      link: hash,
      centre: await page
        .getByTestId('map-coordinates')
        .textContent()
        .catch(() => null),
      elevation,
      ...stats,
      notices: await noticesOf(page),
    };
    await context.close();
  });
}

// ------------------------------------------------------------- a. Karakoram

const K2 = { lon: 76.5133, lat: 35.8825, alt: 8611 };
const CONCORDIA = { lon: 76.513, lat: 35.744, alt: 4600 };
const RAKAPOSHI = { lon: 74.4892, lat: 36.1425, alt: 7788 };
const HUNZA = { lon: 74.62, lat: 36.3, alt: 2400 };
const NANGA_PARBAT = { lon: 74.5892, lat: 35.2375, alt: 8126 };

for (const x of [1, 2]) {
  const suffix = `-x${x}`;
  const extra = `&b=terrain${x === 1 ? '' : `&x=${x}`}`;
  const scaled = (place) => ({ ...place, alt: place.alt * x });
  // Up the Baltoro glacier from the south-west towards Concordia and K2.
  view(
    `a1-k2-baltoro${suffix}`,
    lookAt(scaled(CONCORDIA), 20, -22, 42_000 * (x === 1 ? 1 : 1.25), extra),
  );
  view(
    `a2-k2-summit${suffix}`,
    lookAt(scaled({ ...K2, alt: 7000 }), 350, -18, 26_000 * (x === 1 ? 1 : 1.3), extra),
  );
  // Hunza valley looking south to Rakaposhi's north face.
  view(
    `a3-hunza-rakaposhi${suffix}`,
    lookAt(scaled({ ...HUNZA, lat: 36.25 }), 200, -14, 34_000 * (x === 1 ? 1 : 1.3), extra),
  );
  // Nanga Parbat from the north (the Raikot face above the Indus).
  view(
    `a4-nanga-parbat${suffix}`,
    lookAt(scaled({ ...NANGA_PARBAT, alt: 5000 }), 170, -18, 48_000 * (x === 1 ? 1 : 1.3), extra),
  );
}

/**
 * Peak heights as a user reads them: look straight down at the published
 * summit position, read "Centre of the screen", then move the mouse over a
 * grid around it and keep the highest "Under the pointer" reading (a 30 m
 * model's highest cell is rarely exactly at the published coordinates).
 */
const PEAKS = [
  { id: 'k2', name: 'K2', published: 8611, ...K2 },
  { id: 'nanga-parbat', name: 'Nanga Parbat', published: 8126, ...NANGA_PARBAT },
  { id: 'rakaposhi', name: 'Rakaposhi', published: 7788, ...RAKAPOSHI },
];
for (const peak of PEAKS) {
  job(`a5-peak-${peak.id}`, async () => {
    const file = `a5-peak-${peak.id}`;
    const { context, page } = await open(
      file,
      `#v=${peak.lon},${peak.lat},${peak.published + 6000}&b=terrain`,
    );
    await settle(page);
    const atPublished = await elevationText(page);
    const box = await page.getByTestId('map-surface').boundingBox();
    let best = { meters: -Infinity, text: '', coordinates: '' };
    // A coarse grid over the middle 70 % of the map (about 2 km around the
    // published position), then two finer grids around the highest reading:
    // an 8,000 m summit is a few model cells wide, and a coarse grid misses it.
    const STEPS = 9;
    let centre = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
    let span = { x: box.width * 0.7, y: box.height * 0.7 };
    for (let pass = 0; pass < 3; pass += 1) {
      for (let row = 0; row < STEPS; row += 1) {
        for (let column = 0; column < STEPS; column += 1) {
          const x = centre.x + span.x * (column / (STEPS - 1) - 0.5);
          const y = centre.y + span.y * (row / (STEPS - 1) - 0.5);
          await page.mouse.move(x, y);
          await page.waitForTimeout(350);
          const text = await elevationText(page);
          const meters = metersOf(text);
          if (meters !== null && meters > best.meters) {
            best = {
              meters,
              text,
              coordinates: await page.getByTestId('map-coordinates').textContent(),
              x,
              y,
            };
          }
        }
      }
      centre = { x: best.x, y: best.y };
      span = { x: (span.x / (STEPS - 1)) * 2, y: (span.y / (STEPS - 1)) * 2 };
    }
    await page.mouse.move(best.x, best.y);
    await page.waitForTimeout(800);
    await shot(page, `${file}.png`);
    results[file] = {
      peak: peak.name,
      publishedMeters: peak.published,
      atPublishedPosition: atPublished,
      highestNearby: best.text,
      highestNearbyAt: best.coordinates,
      shortfallMeters: peak.published - best.meters,
    };
    await context.close();
  });
}

// ----------------------------------------------------------- b. Indus plain

const SUKKUR = { lon: 68.8574, lat: 27.7052, alt: 65 };
const MULTAN = { lon: 71.5249, lat: 30.1575, alt: 120 };
const DELTA = { lon: 67.75, lat: 24.3, alt: 0 };

view('b1-sukkur-indus-tilted', lookAt(SUKKUR, 20, -28, 60_000, '&b=terrain'));
view('b2-sukkur-indus-close', lookAt(SUKKUR, 340, -35, 14_000, '&b=terrain'));
view('b3-sukkur-indus-x4', lookAt(SUKKUR, 20, -25, 40_000, '&b=terrain&x=4'));
view('b4-multan-plains-tilted', lookAt(MULTAN, 0, -25, 70_000, '&b=terrain'));
view('b5-multan-plains-low', lookAt(MULTAN, 45, -12, 25_000, '&b=terrain'));
view('b6-indus-delta-tilted', lookAt(DELTA, 20, -35, 110_000, '&b=terrain'));
view('b7-indus-delta-down', `#v=${DELTA.lon},${DELTA.lat},160000&b=terrain`);
view('b8-indus-plain-streets', lookAt(SUKKUR, 20, -28, 60_000, '&b=streets'));

/** Elevation at the centre of a straight-down view over each place. */
const PLAIN_POINTS = [
  { id: 'sukkur', name: 'Sukkur (city centre)', lon: 68.8574, lat: 27.7052, expected: '~65 m' },
  { id: 'multan', name: 'Multan (city centre)', lon: 71.5249, lat: 30.1575, expected: '~120 m' },
  { id: 'lahore', name: 'Lahore (city centre)', lon: 74.3436, lat: 31.5497, expected: '~215 m' },
  {
    id: 'karachi-clifton',
    name: 'Karachi coast (Clifton beach)',
    lon: 67.0281,
    lat: 24.7907,
    expected: '0-10 m',
  },
  { id: 'karachi-centre', name: 'Karachi (Saddar)', lon: 67.03, lat: 24.86, expected: '~10-20 m' },
  {
    id: 'arabian-sea',
    name: 'Arabian Sea, 30 km off Karachi',
    lon: 66.9,
    lat: 24.55,
    expected: '0 m',
  },
  {
    id: 'islamabad',
    name: 'Islamabad (Zero Point)',
    lon: 73.0651,
    lat: 33.6938,
    expected: '~540 m',
  },
  { id: 'k2-base-camp', name: 'K2 base camp', lon: 76.513, lat: 35.835, expected: '~5,100 m' },
];
job('b9-plain-elevations', async () => {
  const readings = [];
  for (const point of PLAIN_POINTS) {
    const { context, page } = await open(
      `b9-${point.id}`,
      `#v=${point.lon},${point.lat},6000&b=terrain`,
    );
    await settle(page);
    readings.push({ ...point, reading: await elevationText(page) });
    await context.close();
  }
  results['b9-plain-elevations'] = readings;
});

// ------------------------------------------------- c. globe, cities, states

const LAHORE = { lon: 74.3436, lat: 31.5497, alt: 215 };
const LAHORE_FORT = { lon: 74.3142, lat: 31.588, alt: 215 };
const ISLAMABAD = { lon: 73.0551, lat: 33.7077, alt: 560 }; // Blue Area

view('c01-globe', '#v=69.3,28,19000000&b=terrain');
view('c02-globe-streets', '#v=69.3,28,19000000&b=streets');
view('c03-home', '');
view('c04-home-streets', '#b=streets');
view('c05-home-dark', '#b=dark');
view('c06-lahore-streets-city', `#v=${LAHORE.lon},${LAHORE.lat},18000&b=streets`);
view('c07-lahore-streets-street', `#v=${LAHORE_FORT.lon},${LAHORE_FORT.lat},1100&b=streets`);
view('c08-lahore-streets-tilted', lookAt(LAHORE_FORT, 30, -35, 1800, '&b=streets'));
view('c09-lahore-dark-street', `#v=${LAHORE_FORT.lon},${LAHORE_FORT.lat},1100&b=dark`);
view('c10-islamabad-streets-street', `#v=${ISLAMABAD.lon},${ISLAMABAD.lat},1700&b=streets`);
view('c11-islamabad-dark-street', `#v=${ISLAMABAD.lon},${ISLAMABAD.lat},1700&b=dark`);
view('c12-islamabad-dark-tilted', lookAt(ISLAMABAD, 0, -30, 9000, '&b=dark'));
view(
  'c13-islamabad-terrain-margalla',
  lookAt({ ...ISLAMABAD, lat: 33.74 }, 0, -20, 16_000, '&b=terrain'),
);

// Terrain and Dark side by side: the same link in two half-width windows, joined.
job('c14-terrain-dark-side-by-side', async () => {
  const half = { viewport: { width: 720, height: 900 }, deviceScaleFactor: 2 };
  const link = lookAt({ lon: 73.05, lat: 33.9, alt: 800 }, 10, -32, 160_000);
  const pictures = [];
  for (const basemap of ['terrain', 'dark']) {
    const { context, page } = await open(`c14-${basemap}`, `${link}&b=${basemap}`, {
      profile: half,
    });
    await settle(page);
    pictures.push((await page.screenshot()).toString('base64'));
    await context.close();
  }
  const context = await browser.newContext({
    viewport: { width: 1442, height: 900 },
    deviceScaleFactor: 2,
  });
  const page = await context.newPage();
  await page.setContent(
    `<body style="margin:0;display:flex;gap:2px;background:#000">${pictures
      .map((data) => `<img style="width:720px;height:900px" src="data:image/png;base64,${data}">`)
      .join('')}</body>`,
  );
  await shot(page, 'c14-terrain-dark-side-by-side.png');
  results['c14-terrain-dark-side-by-side'] = { link };
  await context.close();
});

/** The basemap thumbnails are real tiles: wait until each has arrived (or 20 s have passed). */
async function waitForThumbnails(page) {
  await page
    .waitForFunction(
      () =>
        [...globalThis.document.querySelectorAll('[data-basemap] img')].every(
          (image) => image.complete && image.naturalWidth > 0,
        ),
      undefined,
      { timeout: 20_000 },
    )
    .catch(() => problems.push('basemap thumbnails did not load within 20 s'));
  await page.waitForTimeout(400);
}

const openSettings = async (page, label = 'Map settings') => {
  await page.getByRole('button', { name: label }).click();
  await page.locator('[data-basemap="satellite"]').waitFor();
  await waitForThumbnails(page);
};

view('c15-settings-satellite-add-a-key', '', {
  before: async (page) => {
    await openSettings(page);
    results['c15-satellite-text'] = await page.locator('[data-basemap="satellite"]').innerText();
  },
});
job('c16-satellite-link-falls-back', async () => {
  // A link that asks for Satellite on a server without a key.
  const { context, page } = await open('c16', '#v=73.05,33.7,40000&b=satellite');
  await settle(page);
  await shot(page, 'c16-satellite-link-falls-back.png');
  results['c16-satellite-link-falls-back'] = { notices: await noticesOf(page), url: page.url() };
  await context.close();
});
view('c17-urdu-map', '', { language: 'ur' });
view('c18-urdu-settings', lookAt(CONCORDIA, 20, -22, 42_000, '&b=terrain'), {
  language: 'ur',
  before: async (page) => {
    await page.locator('button[aria-expanded][aria-pressed]').first().click();
    await waitForThumbnails(page);
    results['c18-dir'] = await page.evaluate(() => globalThis.document.documentElement.dir);
  },
});
view('c19-urdu-streets-lahore', `#v=${LAHORE_FORT.lon},${LAHORE_FORT.lat},1100&b=streets`, {
  language: 'ur',
});
for (const basemap of ['terrain', 'streets']) {
  view(`c20-attribution-${basemap}`, `#v=71.5,30.2,900000&b=${basemap}`, {
    before: async (page) => {
      results[`c20-attribution-line-${basemap}`] = await page
        .getByTestId('map-attribution-line')
        .innerText();
      await page.getByRole('button', { name: 'Show all credits' }).click();
      await page.waitForTimeout(300);
      results[`c20-attribution-full-${basemap}`] = await page
        .getByRole('contentinfo', { name: 'Map data credits' })
        .or(page.locator('[aria-label="Map data credits"]'))
        .first()
        .innerText();
    },
  });
}
view('c21-light-theme-home', '', { colorScheme: 'light' });

// ----------------------------------------------------------------- d. phones

/** Everything a person could press must be inside the window, and the page must not scroll sideways. */
async function layoutOf(page) {
  return page.evaluate(() => {
    const { innerWidth, innerHeight, document } = globalThis;
    const outside = [];
    for (const element of document.querySelectorAll('button, a[href], input, [role="slider"]')) {
      const box = element.getBoundingClientRect();
      if (box.width === 0 || box.height === 0) continue;
      if (
        box.left < -0.5 ||
        box.top < -0.5 ||
        box.right > innerWidth + 0.5 ||
        box.bottom > innerHeight + 0.5
      ) {
        outside.push(
          `${element.getAttribute('aria-label') ?? element.textContent?.trim().slice(0, 30)} [${Math.round(box.left)},${Math.round(box.top)},${Math.round(box.right)},${Math.round(box.bottom)}]`,
        );
      }
    }
    const small = [];
    for (const element of document.querySelectorAll('[data-testid="map-surface"] button')) {
      const box = element.getBoundingClientRect();
      if (box.width === 0) continue;
      if (box.width < 40 || box.height < 40) {
        small.push(
          `${element.getAttribute('aria-label')?.slice(0, 30) ?? element.textContent?.trim().slice(0, 30)} ${Math.round(box.width)}x${Math.round(box.height)}`,
        );
      }
    }
    return {
      window: `${innerWidth}x${innerHeight}`,
      devicePixelRatio: globalThis.devicePixelRatio,
      scrollsSideways: document.documentElement.scrollWidth > innerWidth,
      outside,
      smallerThan40px: small,
    };
  });
}

function viewOf(url) {
  const params = new URLSearchParams(new URL(url).hash.replace(/^#/, ''));
  const [lon, lat, height, heading = 0, pitch = -90] = (params.get('v') ?? '')
    .split(',')
    .map(Number);
  return { lon, lat, height, heading, pitch };
}

/** Touch gestures through the DevTools protocol: real touch events, as a finger would make them. */
async function gestures(page, report) {
  const client = await page.context().newCDPSession(page);
  const box = await page.getByTestId('map-surface').boundingBox();
  const cx = box.x + box.width / 2;
  const cy = box.y + box.height / 2;
  const touch = (type, points) =>
    client.send('Input.dispatchTouchEvent', {
      type,
      touchPoints: points.map(([x, y], id) => ({ x, y, id, radiusX: 4, radiusY: 4, force: 1 })),
    });
  const waitForChange = async (before, changed) => {
    const started = Date.now();
    for (;;) {
      await page.waitForTimeout(300);
      const now = viewOf(page.url());
      if (changed(before, now)) return now;
      if (Date.now() - started > 20_000) return now;
    }
  };
  await page.waitForTimeout(600);

  // One finger: drag the map 120 px to the left.
  let before = viewOf(page.url());
  await touch('touchStart', [[cx, cy]]);
  for (let step = 1; step <= 12; step += 1) {
    await touch('touchMove', [[cx - step * 10, cy]]);
    await page.waitForTimeout(40);
  }
  await touch('touchEnd', []);
  let after = await waitForChange(before, (a, b) => Math.abs(a.lon - b.lon) > 1e-4);
  report.drag = { before, after, moved: after.lon > before.lon };

  // Two fingers moving apart: zoom in.
  before = viewOf(page.url());
  await touch('touchStart', [
    [cx - 30, cy],
    [cx + 30, cy],
  ]);
  for (let step = 1; step <= 12; step += 1) {
    await touch('touchMove', [
      [cx - 30 - step * 8, cy],
      [cx + 30 + step * 8, cy],
    ]);
    await page.waitForTimeout(40);
  }
  await touch('touchEnd', []);
  after = await waitForChange(before, (a, b) => b.height < a.height * 0.9);
  report.pinchOut = {
    before: before.height,
    after: after.height,
    zoomedIn: after.height < before.height * 0.9,
  };

  // Two fingers moving up together: tilt.
  before = viewOf(page.url());
  await touch('touchStart', [
    [cx - 40, cy + 100],
    [cx + 40, cy + 100],
  ]);
  for (let step = 1; step <= 12; step += 1) {
    await touch('touchMove', [
      [cx - 40, cy + 100 - step * 12],
      [cx + 40, cy + 100 - step * 12],
    ]);
    await page.waitForTimeout(40);
  }
  await touch('touchEnd', []);
  after = await waitForChange(before, (a, b) => Math.abs(a.pitch - b.pitch) > 2);
  report.twoFingerDragUp = {
    before: before.pitch,
    after: after.pitch,
    tilted: Math.abs(after.pitch - before.pitch) > 2,
  };

  // A tap: the readout should say "Last tap".
  await touch('touchStart', [[cx + 20, cy - 40]]);
  await touch('touchEnd', []);
  await page.waitForTimeout(800);
  report.tap = {
    source: await page
      .getByRole('group', { name: 'Position and elevation' })
      .getAttribute('data-source'),
    elevation: await elevationText(page),
  };
}

for (const [id, device] of [
  ['pixel7', 'Pixel 7'],
  ['iphone14', 'iPhone 14'],
]) {
  // The device profile as Playwright defines it (viewport, pixel ratio, touch, user agent), drawn by Chromium.
  const profile = { ...devices[device] };
  delete profile.defaultBrowserType;
  job(`d-${id}`, async () => {
    const report = {
      device,
      profile: { viewport: profile.viewport, deviceScaleFactor: profile.deviceScaleFactor },
    };
    {
      const { context, page } = await open(`d-${id}-home`, '', { profile });
      report.homeStats = await settle(page);
      await shot(page, `d-${id}-1-home.png`);
      report.homeLayout = await layoutOf(page);
      report.homeNotices = await noticesOf(page);
      await page.getByRole('button', { name: 'Map settings' }).tap();
      await waitForThumbnails(page);
      await shot(page, `d-${id}-2-settings-panel.png`);
      report.panelLayout = await layoutOf(page);
      // Choose Streets in the bottom panel, with a finger.
      await page.locator('[data-basemap="streets"] label').tap();
      await page.waitForURL(/b=streets/);
      await page.getByRole('button', { name: 'Close map settings' }).tap();
      await settle(page);
      await shot(page, `d-${id}-3-streets-after-panel.png`);
      await context.close();
    }
    {
      const { context, page } = await open(
        `d-${id}-karakoram`,
        lookAt(CONCORDIA, 20, -22, 42_000, '&b=terrain'),
        { profile },
      );
      await settle(page);
      await shot(page, `d-${id}-4-karakoram.png`);
      report.karakoramLayout = await layoutOf(page);
      await context.close();
    }
    {
      const { context, page } = await open(
        `d-${id}-gestures`,
        '#v=74.3436,31.5497,60000&b=streets',
        { profile },
      );
      await settle(page);
      await gestures(page, report);
      await settle(page);
      await shot(page, `d-${id}-5-after-gestures.png`);
      await context.close();
    }
    {
      const { context, page } = await open(
        `d-${id}-urdu`,
        `#v=${LAHORE.lon},${LAHORE.lat},18000&b=streets`,
        { profile, language: 'ur' },
      );
      await settle(page);
      await page.locator('button[aria-expanded][aria-pressed]').first().tap();
      await waitForThumbnails(page);
      await shot(page, `d-${id}-6-urdu-panel.png`);
      report.urduLayout = await layoutOf(page);
      await context.close();
    }
    {
      const landscape = {
        ...profile,
        viewport: { width: profile.viewport.height, height: profile.viewport.width },
      };
      const { context, page } = await open(
        `d-${id}-landscape`,
        lookAt(NANGA_PARBAT, 170, -18, 60_000, '&b=terrain'),
        { profile: landscape },
      );
      await settle(page);
      await shot(page, `d-${id}-7-landscape.png`);
      report.landscapeLayout = await layoutOf(page);
      await context.close();
    }
    results[`d-${id}`] = report;
  });
}

// --------------------------------------------------------------------- run

await signIn();
let failed = 0;
for (const { name, run } of jobs) {
  if (only !== null && !only.test(name)) continue;
  const started = Date.now();
  try {
    await run();
    console.log(`ok   ${name} (${((Date.now() - started) / 1000).toFixed(0)} s)`);
  } catch (error) {
    failed += 1;
    console.error(
      `FAIL ${name}: ${error instanceof Error ? error.message.split('\n')[0] : String(error)}`,
    );
    for (const context of browser.contexts()) await context.close();
  }
  writeFileSync(readingsFile, `${JSON.stringify(results, null, 2)}\n`);
}
await browser.close();

if (problems.length > 0) {
  console.error(
    `\n${problems.length} problem(s):\n${[...new Set(problems)].slice(0, 60).join('\n')}`,
  );
}
process.exitCode = failed > 0 || problems.length > 0 ? 1 : 0;
