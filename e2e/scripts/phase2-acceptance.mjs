// Phase 2 acceptance pictures: place search, fly-to, place names and the
// layers panel, taken from the real app against the running stack.
//
//   PK3D_DATA_DIR="$PWD/data" pnpm --filter @pk3d/e2e stack:up
//   node e2e/scripts/phase2-acceptance.mjs docs/phase-reports/screenshots/phase-2 [--only <regex>]
//
// Same method as phase1-acceptance.mjs: signs in through the login form,
// opens map links, waits for the app's own statistics (Shift+D) to say every
// tile in view is loaded, then photographs the page. Nothing is mocked.
// Readings go to `readings.json` in the output directory.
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
    'phase-2',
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

const DESKTOP = { viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 };
const PHONE = devices['Pixel 7'];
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

async function open(name, hash, { language = 'en', profile = DESKTOP } = {}) {
  const context = await browser.newContext({
    baseURL,
    locale: 'en-US',
    colorScheme: 'dark',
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
  page.on('response', (response) => {
    if (response.status() >= 400 && !response.url().includes('/api/imagery/satellite/')) {
      problems.push(`${name}: HTTP ${response.status()} ${response.url()}`);
    }
  });
  const labelRequests = [];
  page.on('response', (response) => {
    const url = new URL(response.url());
    if (url.pathname === '/api/places/labels') labelRequests.push(response);
  });
  await page.goto(`/${hash}`);
  await page
    .locator('[data-testid="map-surface"][data-engine="ready"]')
    .waitFor({ state: 'visible', timeout: 120_000 });
  return { context, page, labelRequests };
}

async function settle(page, timeoutMs = 300_000) {
  const debug = page.getByTestId('map-debug');
  // Shift+D is ignored while a text box has focus (after picking a search result, for one).
  await page.evaluate(() => {
    const active = globalThis.document.activeElement;
    if (active instanceof globalThis.HTMLElement) active.blur();
  });
  if (!(await debug.isVisible())) await page.keyboard.press('Shift+D');
  await debug.waitFor({ state: 'visible' });
  const started = Date.now();
  let quiet = 0;
  while (quiet < 4) {
    await page.waitForTimeout(500);
    const tiles = await debug.locator('[data-stat="tiles"]').textContent();
    const frames = Number(await debug.locator('[data-stat="frames/s"]').textContent());
    if (Date.now() - started > timeoutMs) throw new Error(`the map did not settle: ${tiles}`);
    quiet = tiles === 'loaded' && frames <= 1 ? quiet + 1 : 0;
  }
  await page.keyboard.press('Shift+D');
  await debug.waitFor({ state: 'detached' });
  await page.evaluate(() => globalThis.document.fonts.ready);
}

/** Labels are fetched after the camera stops; wait for the last answer, then for drawing to stop. */
async function settleLabels(page, labelRequests) {
  const started = Date.now();
  while (labelRequests.length === 0 && Date.now() - started < 60_000) {
    await page.waitForTimeout(250);
  }
  await page.waitForTimeout(1_000);
  await settle(page);
}

async function shot(page, file) {
  // Software WebGL at twice the pixels can take many seconds for one frame.
  await page.screenshot({ path: resolve(outDir, file), timeout: 120_000 });
  console.log(`wrote ${file}`);
}

const jobs = [];
function job(name, run) {
  jobs.push({ name, run });
}

const settingsButton = (page) => page.getByRole('button', { name: 'Map settings', exact: true });

// How long search and labels take through the whole stack (Caddy, API,
// PostgreSQL), from inside the signed-in page. Median of 7 after one warm-up.
job('p2-00-api-timing', async () => {
  const { context, page } = await open('p2-00', '#v=69.5,30,3000000&b=terrain');
  const paths = {
    'search Lahore': '/api/search?q=Lahore',
    'search lah (prefix)': '/api/search?q=lah',
    'search Rawalpindi near Islamabad': '/api/search?q=Rawalpindi&lon=73.05&lat=33.68',
    'search کراچی': `/api/search?q=${encodeURIComponent('کراچی')}`,
    'search K2': '/api/search?q=K2',
    'search typo Peshwar': '/api/search?q=Peshwar',
    'search nothing (qxzvw)': '/api/search?q=qxzvw',
    'labels Pakistan rank<=3': '/api/places/labels?bbox=60,23,78,37.5&maxRank=3',
    'labels Lahore 60 km rank<=8': '/api/places/labels?bbox=73.9,31.3,74.7,31.8&maxRank=8',
  };
  const timing = await page.evaluate(async (entries) => {
    const out = {};
    for (const [name, path] of entries) {
      const times = [];
      let body = null;
      for (let i = 0; i < 8; i += 1) {
        const start = performance.now();
        const response = await fetch(path, { credentials: 'same-origin', cache: 'no-store' });
        body = await response.json();
        if (i > 0) times.push(performance.now() - start);
      }
      times.sort((a, b) => a - b);
      out[name] = {
        medianMs: Math.round(times[Math.floor(times.length / 2)]),
        maxMs: Math.round(times.at(-1)),
        count: (body.results ?? body.labels ?? []).length,
        first: (body.results ?? body.labels ?? [])
          .slice(0, 3)
          .map((entry) => `${entry.nameEn ?? entry.name} (${entry.kind})`),
      };
    }
    return out;
  }, Object.entries(paths));
  results['p2-00'] = timing;
  console.log(JSON.stringify(timing, null, 2));
  await context.close();
});

job('p2-01-search-lahore-results', async () => {
  const { context, page } = await open('p2-01', '#v=69.5,30,3000000&b=terrain');
  await settle(page);
  await page.getByTestId('map-search-input').fill('Lahore');
  const list = page.getByTestId('map-search-results');
  await list.getByRole('option').first().waitFor();
  await page.waitForTimeout(500);
  results['p2-01'] = { options: await list.getByRole('option').allInnerTexts() };
  await shot(page, 'p2-01-search-lahore-results.png');

  await list.getByRole('option').filter({ hasText: 'Lahore' }).first().click();
  await page.waitForFunction(() => /#v=74\.3/.test(globalThis.location.hash), null, {
    timeout: 60_000,
  });
  await settle(page);
  results['p2-02'] = { link: new URL(page.url()).hash };
  await shot(page, 'p2-02-flew-to-lahore.png');
  await context.close();
});

job('p2-03-search-urdu', async () => {
  const { context, page } = await open('p2-03', '#v=69.5,30,3000000&b=terrain', {
    language: 'ur',
  });
  await settle(page);
  await page.getByTestId('map-search-input').fill('کراچی');
  const options = page.getByTestId('map-search-results').getByRole('option');
  await options.first().waitFor();
  await page.waitForTimeout(500);
  results['p2-03'] = { options: await options.allInnerTexts() };
  await shot(page, 'p2-03-search-urdu-karachi.png');
  await context.close();
});

job('p2-04-search-position', async () => {
  const { context, page } = await open('p2-04', '#v=69.5,30,3000000&b=terrain');
  await settle(page);
  await page.getByTestId('map-search-input').fill('35.8817, 76.5133');
  const option = page.getByTestId('map-search-results').getByRole('option').first();
  await option.waitFor();
  await shot(page, 'p2-04-search-position.png');
  await option.click();
  await page.waitForFunction(() => /#v=76\.5/.test(globalThis.location.hash), null, {
    timeout: 60_000,
  });
  await settle(page);
  results['p2-04'] = { link: new URL(page.url()).hash };
  await shot(page, 'p2-04b-flew-to-k2.png');
  await context.close();
});

function labels(file, hash, options = {}) {
  job(file, async () => {
    const { context, page, labelRequests } = await open(file, hash, options);
    await settleLabels(page, labelRequests);
    const last = labelRequests.at(-1);
    const body = last === undefined ? null : await last.json().catch(() => null);
    results[file] = {
      link: hash,
      labelRequests: labelRequests.length,
      labelsInLastAnswer: body?.labels?.length ?? null,
      lastQuery: last === undefined ? null : new URL(last.url()).search,
    };
    await shot(page, `${file}.png`);
    await context.close();
  });
}

labels('p2-05-place-names-pakistan', '#v=69.5,30,2400000&b=terrain&l=places');
labels('p2-06-place-names-pakistan-urdu', '#v=69.5,30,2400000&b=terrain&l=places', {
  language: 'ur',
});
labels('p2-07-place-names-punjab-streets', '#v=73.2,32.2,420000&b=streets&l=places');
labels('p2-08-place-names-islamabad-dark', '#v=73.06,33.66,45000&b=dark&l=places');
labels('p2-09-place-names-karakoram', '#v=76.0,35.3,95000,20,-35&b=terrain&l=places');
labels('p2-10-place-names-small-town-urdu', '#v=72.35,32.93,30000&b=streets&l=places', {
  language: 'ur',
});

job('p2-11-layers-panel', async () => {
  const { context, page, labelRequests } = await open(
    'p2-11',
    '#v=71.5,30.5,1400000&b=terrain&l=places',
  );
  await settleLabels(page, labelRequests);
  await settingsButton(page).click();
  const panel = page.locator('[data-layer="places"]');
  await panel.waitFor();
  await panel.scrollIntoViewIfNeeded();
  await page.waitForTimeout(500);
  results['p2-11'] = {
    places: await panel.innerText(),
    boundaries: await page.locator('[data-layer="boundaries"]').innerText(),
    credits: await page.getByTestId('map-attribution-line').innerText(),
  };
  await shot(page, 'p2-11-layers-panel.png');
  await context.close();
});

job('p2-12-phone-layers', async () => {
  const { context, page, labelRequests } = await open(
    'p2-12',
    '#v=74.31,31.55,60000&b=streets&l=places',
    { profile: PHONE },
  );
  await settleLabels(page, labelRequests);
  await shot(page, 'p2-12-phone-lahore-names.png');
  await page.locator('button[aria-expanded][aria-pressed]').first().tap();
  const panel = page.locator('[data-layer="places"]');
  await panel.waitFor();
  await panel.scrollIntoViewIfNeeded();
  await page.waitForTimeout(500);
  await shot(page, 'p2-12b-phone-layers-panel.png');
  await context.close();
});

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
