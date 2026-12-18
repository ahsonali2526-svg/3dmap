// Which basemap zoom does the 3D engine ask for, compared with the zoom a flat
// web map would use for the same view? A basemap with labels painted into its
// tiles looks right only when the two are close: too low and the labels are
// huge and blurred, too high and they are tiny and many tiles are fetched.
//
//   node e2e/scripts/probe-imagery-zoom.mjs [deviceScaleFactor=2] [basemap=streets]
//
// With basemap "terrain" it counts the relief tiles instead and adds close
// mountain views: this is how to see whether the deepest relief level is
// really the one being drawn when the Terrain picture looks soft.
//
// Needs a running stack (see e2e/README.md). Prints, per view, the ideal zoom
// at the screen centre and the zooms of the tiles requested.
import { readFileSync } from 'node:fs';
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
const deviceScaleFactor = Number(process.argv[2] ?? 2);
const basemap = process.argv[3] ?? 'streets';

const VIEWS = [
  ['whole globe', '#v=69.3,28,19000000'],
  ['Pakistan', '#v=69.2,30.3,2300000'],
  ['Punjab', '#v=73,31.5,400000'],
  ['Lahore, city', '#v=74.3436,31.5497,18000'],
  ['Lahore, streets', '#v=74.3142,31.588,1100'],
  ['Lahore, tilted', '#v=74.30758,31.57474,1247,30,-35'],
  ['Islamabad, tilted from 9 km', '#v=73.0551,33.63768,5060,0,-30'],
  ...(basemap === 'terrain'
    ? [
        ['K2, straight down from 20 km', '#v=76.5133,35.8825,20000'],
        ['K2, straight down from 12 km', '#v=76.5133,35.8825,12000'],
        ['Hunza, tilted from 6 km', '#v=74.62,36.3,6000,200,-25'],
      ]
    : []),
];

const browser = await chromium.launch({
  args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'],
});
const context = await browser.newContext({
  baseURL,
  locale: 'en-US',
  viewport: { width: 1440, height: 900 },
  deviceScaleFactor,
});
const page = await context.newPage();
await page.goto('/login');
await page.locator('input[type="email"]').fill(process.env.E2E_ADMIN_EMAIL ?? env.ADMIN_EMAIL);
await page
  .locator('input[type="password"]')
  .fill(process.env.E2E_ADMIN_PASSWORD ?? env.ADMIN_PASSWORD);
await page.locator('form button[type="submit"]').click();
await page.waitForURL((url) => !url.pathname.startsWith('/login'));

let zooms = {};
page.on('request', (request) => {
  const match = /\/tiles\/(?:basemap\/[^/]+\/[^/]+|relief\/[^/]+)\/(\d+)\/\d+\/\d+/.exec(
    request.url(),
  );
  if (match !== null) zooms[match[1]] = (zooms[match[1]] ?? 0) + 1;
});

for (const [name, hash] of VIEWS) {
  zooms = {};
  // A full load each time, so tiles kept from the previous view do not hide requests.
  await page.goto('/login');
  await page.goto(`/?debug=1${hash}&b=${basemap}`);
  await page
    .locator('[data-testid="map-surface"][data-engine="ready"]')
    .waitFor({ timeout: 120_000 });
  const debug = page.getByTestId('map-debug');
  let quiet = 0;
  while (quiet < 4) {
    await page.waitForTimeout(500);
    quiet = (await debug.locator('[data-stat="tiles"]').textContent()) === 'loaded' ? quiet + 1 : 0;
  }
  // The app's own scale bar says how many metres one CSS pixel covers at the centre.
  const scale = await page
    .locator('[role="img"][data-meters]')
    .evaluate((element) => ({
      metres: Number(element.getAttribute('data-meters')),
      width: element.lastElementChild.getBoundingClientRect().width,
    }))
    .catch(() => null);
  const latitude = Number(hash.split(',')[1]);
  const ideal =
    scale === null
      ? null
      : Math.log2(
          (156_543.03 * Math.cos((latitude * Math.PI) / 180)) / (scale.metres / scale.width),
        );
  const total = Object.values(zooms).reduce((sum, count) => sum + count, 0);
  console.log(
    `${name.padEnd(30)} ideal z ${ideal === null ? '?' : ideal.toFixed(1)}  requested ${JSON.stringify(zooms)}  (${total} tiles)  quality ${await debug.locator('[data-stat="quality"]').textContent()} canvas ${await debug.locator('[data-stat="canvas"]').textContent()}`,
  );
}
await browser.close();
