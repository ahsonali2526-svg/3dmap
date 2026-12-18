import type { Page } from '@playwright/test';
import { api, horizontalOverflow, startInLanguage } from './support/app';
import { ADMIN_STATE } from './support/env';
import {
  PLACES,
  basemap,
  expect,
  mapConfig,
  mapPixels,
  openMap,
  readElevation,
  requireData,
  settle,
  surface,
  test,
  viewOf,
} from './support/map';
import { text } from './support/translations';

/**
 * The map itself, in a real browser against the running stack: real terrain
 * and tiles (the small test fixture in CI, the full data when the stack is
 * started with it), software WebGL. Every test also fails on a console error,
 * a Content-Security-Policy violation or a failed request (support/map.ts).
 *
 * What the tests cannot tell: whether it is smooth on a laptop GPU or a real
 * phone. Software rendering says nothing about speed.
 */
test.use({ storageState: ADMIN_STATE });
// Software rendering: a globe takes tens of seconds to finish loading.
test.describe.configure({ timeout: 240_000 });

const settingsButton = (page: Page, language: 'en' | 'ur' = 'en') =>
  page.getByRole('button', { name: text(language, 'map.controls.settings'), exact: true });

test('the globe is drawn: the canvas shows a picture, not a blank', async ({ page }) => {
  await openMap(page, '#v=69,30,9000000');
  const config = await mapConfig(page);
  requireData(
    config.basemaps.some((entry) => entry.available),
    'this stack has no basemap built, so there is no picture to check',
  );
  await settle(page);

  await expect(page.locator('[data-testid="map-surface"] canvas')).toBeVisible();
  const pixels = await mapPixels(page);
  // A blank or single-colour canvas has one colour; land, sea, relief and the sky give many.
  expect(pixels.distinctColours, JSON.stringify(pixels)).toBeGreaterThanOrEqual(12);
  expect(pixels.variedShare, JSON.stringify(pixels)).toBeGreaterThan(0.3);

  // The credits of what is drawn are on screen.
  const terrainRelief = basemap(config, 'terrain');
  if (terrainRelief.available) {
    await expect(page.getByTestId('map-attribution-line')).toContainText('Copernicus');
  }
});

test('switching the basemap asks for the other tiles and credits them', async ({ page }) => {
  const requested: string[] = [];
  page.on('request', (request) => requested.push(new URL(request.url()).pathname));

  await openMap(page, '#v=67.01,24.86,400000');
  const config = await mapConfig(page);
  const relief = basemap(config, 'terrain');
  const streets = basemap(config, 'streets');
  requireData(
    relief.available && streets.available,
    'needs Terrain and Streets built on this stack',
  );
  await settle(page);

  expect(requested.some((path) => path.startsWith('/tiles/relief/'))).toBe(true);
  expect(requested.some((path) => path.startsWith('/tiles/basemap/'))).toBe(false);
  const before = await mapPixels(page);

  await settingsButton(page).click();
  await page.locator('[data-basemap="streets"] label').click();
  await expect(page).toHaveURL(/[#&]b=streets(&|$)/);
  await expect(page.locator('[data-basemap="streets"] input')).toBeChecked();
  await expect
    .poll(
      () =>
        requested.filter((path) => /^\/tiles\/basemap\/[^/]+\/streets\/\d+\/\d+\/\d+/.test(path))
          .length,
    )
    .toBeGreaterThan(0);
  await expect(page.getByTestId('map-attribution-line')).toContainText('OpenStreetMap');

  // Tiles are served from our own origin, publicly cacheable, at the versioned address.
  const tilePath = requested.find((path) => /\/streets\/\d+\/\d+\/\d+/.test(path)) ?? '';
  const tile = await page.request.get(tilePath);
  expect(tile.status()).toBe(200);
  // The picture format is the one the address names (the server offers WebP and PNG).
  expect(tile.headers()['content-type']).toBe(
    tilePath.endsWith('.webp') ? 'image/webp' : 'image/png',
  );
  expect(tile.headers()['cache-control']).toContain('immutable');
  expect(tile.headers()['access-control-allow-origin']).toBeUndefined();

  await page.keyboard.press('Escape');
  await settle(page);
  const after = await mapPixels(page);
  expect(after.distinctColours).toBeGreaterThanOrEqual(3);
  expect(JSON.stringify(after)).not.toBe(JSON.stringify(before));
});

test('Satellite says "Add a key to enable", cannot be chosen, and no imagery is requested', async ({
  page,
  problems,
}) => {
  const requested: string[] = [];
  page.on('request', (request) => requested.push(new URL(request.url()).pathname));

  // A shared link that asks for Satellite.
  await openMap(page, '#v=73.05,33.7,400000&b=satellite');
  const config = await mapConfig(page);
  const satellite = basemap(config, 'satellite');
  test.skip(
    satellite.available,
    'this stack has a satellite key; the keyless state cannot be shown',
  );
  expect(satellite.reason).toBe('missing_key');

  // Something else is drawn instead, and the person is told.
  const fallback = config.basemaps.find((entry) => entry.available);
  if (fallback !== undefined) {
    await expect(page.locator('[data-notice]').first()).toContainText(
      text('en', 'map.notices.fallbackTitle').replace(
        '{{requested}}',
        text('en', 'map.basemaps.satellite'),
      ),
    );
  }

  await settingsButton(page).click();
  const option = page.locator('[data-basemap="satellite"]');
  await expect(option).toHaveAttribute('data-available', 'false');
  await expect(option.locator('input')).toBeDisabled();
  const link = option.getByRole('link');
  await expect(link).toContainText('Add a key to enable');
  await expect(link).toHaveAttribute('href', '/settings/keys');

  // The proxy itself refuses, with the reason, and the page never called it.
  problems.expect('/api/imagery/satellite/');
  const direct = await api(page, 'GET', '/api/imagery/satellite/5/22/13');
  expect(direct.status).toBe(503);
  expect(direct.body).toMatchObject({ code: 'feature_disabled', reason: 'missing_key' });
  expect(requested.filter((path) => path.startsWith('/api/imagery/'))).toEqual([
    '/api/imagery/satellite/5/22/13',
  ]);
});

test('the exaggeration slider changes the terrain setting, the link, and survives a reload', async ({
  page,
}) => {
  await openMap(page, '#v=76.3,35.62,60000,35,-30');
  const config = await mapConfig(page);
  requireData(config.terrain.available, 'no terrain on this stack: the slider is disabled');

  await settingsButton(page).click();
  const slider = page.getByRole('slider', { name: text('en', 'map.panel.exaggeration') });
  const value = page.getByTestId('map-exaggeration-value');
  await expect(slider).toHaveAttribute('aria-valuenow', '1');
  await expect(value).toHaveText('1×');
  expect(viewOf(page.url()).exaggeration).toBeNull();

  await slider.focus();
  // Five steps of 0.1 from 1. Each press is confirmed before the next: while
  // software rendering keeps the page busy, two presses can land inside one
  // update of the slider and count as one.
  for (const expected of ['1.1', '1.2', '1.3', '1.4', '1.5']) {
    await page.keyboard.press('ArrowRight');
    await expect(slider).toHaveAttribute('aria-valuenow', expected);
  }
  const now = 1.5;
  await expect(value).toHaveText(`${now.toFixed(1).replace(/\.0$/, '')}×`);
  await expect.poll(() => viewOf(page.url()).exaggeration).toBe(now);

  await page.reload();
  await expect(page.locator('[data-testid="map-surface"][data-engine="ready"]')).toBeVisible({
    timeout: 90_000,
  });
  await settingsButton(page).click();
  await expect(
    page.getByRole('slider', { name: text('en', 'map.panel.exaggeration') }),
  ).toHaveAttribute('aria-valuenow', String(now));
});

test('coordinates and elevation: K2 base camp is high, Karachi is at the coast', async ({
  page,
}) => {
  const k2 = PLACES.k2BaseCamp;
  await openMap(page, `#v=${k2.lon},${k2.lat},30000`);
  const config = await mapConfig(page);
  requireData(
    config.terrain.available && config.terrain.maxZoom >= 10,
    'needs terrain built to level 10 or deeper at the two places',
  );

  const readout = page.getByRole('group', { name: text('en', 'map.readout.label') });
  await expect(readout).toHaveAttribute('data-source', 'center');
  await expect(page.getByTestId('map-coordinates')).toContainText('35.83');
  await expect(page.getByTestId('map-coordinates')).toContainText('76.51');
  const high = await readElevation(page);
  expect(high.meters, high.text).toBeGreaterThanOrEqual(k2.minMeters);
  expect(high.meters, high.text).toBeLessThanOrEqual(k2.maxMeters);
  // With the geoid grid the figure is above sea level, and says so.
  if (config.terrain.geoidUrl !== undefined) expect(high.text).toContain('above sea level');

  const karachi = PLACES.karachi;
  await openMap(page, `#v=${karachi.lon},${karachi.lat},30000`);
  await expect(page.getByTestId('map-coordinates')).toContainText('24.86');
  const low = await readElevation(page);
  expect(low.meters, low.text).toBeGreaterThanOrEqual(karachi.minMeters);
  expect(low.meters, low.text).toBeLessThanOrEqual(karachi.maxMeters);
  expect(high.meters - low.meters).toBeGreaterThan(4_000);
});

test('a copied link reopens the same view in a fresh browser', async ({
  page,
  browser,
  context,
}) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  const start = '#v=74.3436,31.5497,90000,20,-40';
  await openMap(page, start);
  const config = await mapConfig(page);
  expect(viewOf(page.url())).toMatchObject({ lon: 74.3436, lat: 31.5497, height: 90000 });

  // Move: zoom in with the button, pan and turn with the keyboard.
  await page.getByRole('button', { name: text('en', 'map.controls.zoomIn') }).click();
  await expect.poll(() => viewOf(page.url()).height).toBeLessThan(89_000);
  await page.getByRole('application').focus();
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('Shift+ArrowLeft');
  await expect.poll(() => viewOf(page.url()).heading).not.toBe(20);
  const dark = basemap(config, 'dark');
  await settingsButton(page).click();
  if (dark.available) {
    await page.locator('[data-basemap="dark"] label').click();
    await expect(page).toHaveURL(/[#&]b=dark(&|$)/);
  }
  // Wait until the link has stopped changing (the camera has come to rest).
  let last = '';
  await expect
    .poll(
      () => {
        const same = page.url() === last;
        last = page.url();
        return same;
      },
      { intervals: [700], timeout: 30_000 },
    )
    .toBe(true);

  await page.getByRole('button', { name: text('en', 'map.panel.copyLink') }).click();
  await expect(page.getByText(text('en', 'map.panel.linkCopied'), { exact: true })).toBeVisible();
  const link = await page.evaluate(() => navigator.clipboard.readText());
  expect(link).toBe(page.url());
  const sent = viewOf(link);

  const other = await browser.newContext({
    storageState: ADMIN_STATE,
    viewport: page.viewportSize(),
    locale: 'en-US',
  });
  try {
    const reopened = await other.newPage();
    await reopened.goto(link);
    await expect(reopened.locator('[data-testid="map-surface"][data-engine="ready"]')).toBeVisible({
      timeout: 90_000,
    });
    await settle(reopened);
    const got = viewOf(reopened.url());
    expect(Math.abs(got.lon - sent.lon)).toBeLessThan(0.001);
    expect(Math.abs(got.lat - sent.lat)).toBeLessThan(0.001);
    expect(Math.abs(got.height - sent.height) / sent.height).toBeLessThan(0.01);
    expect(Math.abs(got.heading - sent.heading)).toBeLessThan(0.5);
    expect(Math.abs(got.pitch - sent.pitch)).toBeLessThan(0.5);
    expect(got.basemap).toBe(sent.basemap);
    if (dark.available) {
      await reopened
        .getByRole('button', { name: text('en', 'map.controls.settings'), exact: true })
        .click();
      await expect(reopened.locator('[data-basemap="dark"] input')).toBeChecked();
    }
  } finally {
    await other.close();
  }
});

test('Back and Forward undo and redo a basemap change', async ({ page }) => {
  await openMap(page, '#v=74.3436,31.5497,200000');
  const config = await mapConfig(page);
  requireData(
    basemap(config, 'terrain').available && basemap(config, 'dark').available,
    'needs Terrain and Dark built on this stack',
  );
  await settingsButton(page).click();
  await expect(page.locator('[data-basemap="terrain"] input')).toBeChecked();

  await page.locator('[data-basemap="dark"] label').click();
  await expect(page).toHaveURL(/[#&]b=dark(&|$)/);

  await page.goBack();
  await expect(page).not.toHaveURL(/b=dark/);
  await expect(page.locator('[data-basemap="terrain"] input')).toBeChecked();
  await expect(page.locator('[data-testid="map-surface"][data-engine="ready"]')).toBeVisible();

  await page.goForward();
  await expect(page).toHaveURL(/[#&]b=dark(&|$)/);
  await expect(page.locator('[data-basemap="dark"] input')).toBeChecked();
});

test('in Urdu the map controls are mirrored and named in Urdu', async ({ page }) => {
  // Where the controls sit in English.
  await openMap(page, '#v=69,30,3000000');
  const width = page.viewportSize()?.width ?? 0;
  const centre = async (name: string) => {
    const box = await page.getByRole('button', { name, exact: true }).boundingBox();
    if (box === null) throw new Error(`no "${name}" button`);
    return box.x + box.width / 2;
  };
  const englishZoom = await centre(text('en', 'map.controls.zoomIn'));
  const englishSettings = await centre(text('en', 'map.controls.settings'));

  // The address is the same, so reload: the language is read when the app starts.
  await startInLanguage(page, 'ur');
  await page.reload();
  await expect(page.locator('[data-testid="map-surface"][data-engine="ready"]')).toBeVisible({
    timeout: 90_000,
  });
  await expect(page.locator('html')).toHaveAttribute('dir', 'rtl');
  await expect(page.locator('html')).toHaveAttribute('lang', 'ur');
  const urduZoom = await centre(text('ur', 'map.controls.zoomIn'));
  const urduSettings = await centre(text('ur', 'map.controls.settings'));
  // Mirrored: the same distance from the opposite edge (a few pixels of tolerance).
  expect(Math.abs(urduZoom - (width - englishZoom))).toBeLessThan(4);
  expect(Math.abs(urduSettings - (width - englishSettings))).toBeLessThan(4);

  await settingsButton(page, 'ur').click();
  const panel = page
    .getByRole('dialog')
    .or(page.getByRole('region', { name: text('ur', 'map.panel.title') }));
  await expect(panel.first()).toBeVisible();
  await expect(page.getByText(text('ur', 'map.panel.basemap'), { exact: true })).toBeVisible();
  await expect(
    page.getByRole('slider', { name: text('ur', 'map.panel.exaggeration') }),
  ).toBeVisible();
  await expect(page.locator('[data-basemap="satellite"]')).toContainText(
    text('ur', 'map.basemaps.satellite'),
  );
  expect(await horizontalOverflow(page)).toBe(0);
});

for (const language of ['en', 'ur'] as const) {
  test(`the map fits the screen in ${language}: nothing sticks out, with the settings closed and open`, async ({
    page,
  }) => {
    await startInLanguage(page, language);
    await openMap(page, '#v=73.09,36.3,300000,0,-40');
    await expect(page.locator('html')).toHaveAttribute('lang', language);
    await page.evaluate(() => document.fonts.ready);
    const viewport = page.viewportSize() ?? { width: 0, height: 0 };

    const check = async (label: string) => {
      expect(await horizontalOverflow(page), `${label}: sideways overflow`).toBe(0);
      const mapBox = await surface(page).boundingBox();
      expect(mapBox?.width, `${label}: map width`).toBeLessThanOrEqual(viewport.width);
      // Every control is fully on screen.
      for (const button of await surface(page).getByRole('button').all()) {
        if (!(await button.isVisible())) continue;
        const box = await button.boundingBox();
        if (box === null) continue;
        const name = (await button.getAttribute('aria-label')) ?? (await button.innerText());
        expect(box.x, `${label}: "${name}" left edge`).toBeGreaterThanOrEqual(-0.5);
        expect(box.x + box.width, `${label}: "${name}" right edge`).toBeLessThanOrEqual(
          viewport.width + 0.5,
        );
        // The settings sheet scrolls inside itself on a short screen, so only
        // the controls on the map itself must also fit vertically.
        if (label === 'settings closed') {
          expect(box.y + box.height, `${label}: "${name}" bottom edge`).toBeLessThanOrEqual(
            viewport.height + 0.5,
          );
        }
      }
    };

    await check('settings closed');
    await settingsButton(page, language).click();
    await expect(page.getByRole('slider')).toBeVisible();
    await check('settings open');
  });
}

test('the map stops drawing when nothing moves', async ({ page }) => {
  // Straight down over Lahore from 60 km: at this position the map used to
  // draw about three frames a second for ever (Cesium's own check of the
  // camera heading nudged the camera each time; see #keepCameraStillWhenRead
  // in the engine). On a phone that is a battery drained by an idle map.
  await openMap(page, '#v=74.3436,31.5497,60000');
  await settle(page);

  await page.keyboard.press('Shift+D');
  const debug = page.getByTestId('map-debug');
  await expect(debug).toBeVisible();
  const frames: number[] = [];
  for (let second = 0; second < 6; second += 1) {
    await page.waitForTimeout(1000);
    frames.push(Number(await debug.locator('[data-stat="frames/s"]').textContent()));
  }
  // Opening the statistics may cost a frame; after that there must be none.
  expect(frames.slice(2)).toEqual([0, 0, 0, 0]);
});

test('with "reduce motion" the Home button jumps instead of flying, and Back returns', async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  // Street level over Lahore: from here Home is the largest camera move there is.
  await openMap(page, '#v=74.3436,31.5497,3000');
  await settle(page);

  // Every scale the scale bar shows from now on. A flight passes through all
  // the scales in between; a jump shows the first and the last only.
  await page.evaluate(() => {
    const seen: number[] = [];
    (window as unknown as { __pk3dScales: number[] }).__pk3dScales = seen;
    const read = (): void => {
      const meters = Number(document.querySelector('[data-meters]')?.getAttribute('data-meters'));
      if (Number.isFinite(meters) && meters > 0 && seen[seen.length - 1] !== meters) {
        seen.push(meters);
      }
    };
    read();
    new MutationObserver(read).observe(document.body, {
      subtree: true,
      childList: true,
      attributes: true,
      characterData: true,
    });
  });

  await page.getByRole('button', { name: text('en', 'map.controls.home') }).click();
  await expect.poll(() => viewOf(page.url()).height, { timeout: 60_000 }).toBeGreaterThan(1e6);
  await settle(page);

  const scales = await page.evaluate(
    () => (window as unknown as { __pk3dScales: number[] }).__pk3dScales,
  );
  const first = scales[0] ?? 0;
  const last = scales[scales.length - 1] ?? 0;
  expect(first).toBeGreaterThan(0);
  expect(last / first, JSON.stringify(scales)).toBeGreaterThan(100);
  const inBetween = scales.filter((meters) => meters > first * 4 && meters < last / 4);
  expect(inBetween, `scales seen on the way: ${JSON.stringify(scales)}`).toEqual([]);

  // The arrival is one step in the history: Back is the street again.
  await page.goBack();
  await expect.poll(() => viewOf(page.url()).height).toBeLessThan(3_100);
});

test('a link that looks at the sky still has working controls: keys and the 2D button bring the map back', async ({
  page,
}) => {
  // A valid link: 2 km above Lahore, pitched 10 degrees above the horizon.
  await openMap(page, '#v=74.3436,31.5497,2000,0,10');
  await settle(page);
  // No ground at the centre of the screen: no scale bar.
  await expect(page.locator('[data-meters]')).toHaveCount(0);

  // Shift + Down tilts the camera down where it stands.
  await page.getByRole('application').focus();
  await page.keyboard.press('Shift+ArrowDown');
  await expect.poll(() => viewOf(page.url()).pitch, { timeout: 30_000 }).toBeLessThan(5);
  // An arrow key slides the map although there is nothing to grab at the centre.
  const before = viewOf(page.url());
  await page.keyboard.press('ArrowRight');
  await expect
    .poll(() => Math.abs(viewOf(page.url()).lon - before.lon), { timeout: 30_000 })
    .toBeGreaterThan(0.001);

  // The 2D button is the obvious way out; it must not be dead.
  await page.getByRole('button', { name: text('en', 'map.controls.flat') }).click();
  await expect.poll(() => viewOf(page.url()).pitch, { timeout: 60_000 }).toBeLessThan(-89);
  await expect(page.locator('[data-meters]')).toHaveCount(1);
  // Still where it was, at the height it had.
  const after = viewOf(page.url());
  expect(Math.abs(after.lat - 31.5497)).toBeLessThan(0.05);
  expect(after.height).toBeGreaterThan(1_500);
  expect(after.height).toBeLessThan(2_500);
});

test('in full screen, messages are shown inside the map: copying the link says so', async ({
  page,
  context,
}) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await openMap(page, '#v=74.3436,31.5497,200000');
  const fullscreen = page.getByRole('button', {
    name: text('en', 'map.controls.fullscreen'),
    exact: true,
  });
  test.skip(!(await fullscreen.isVisible()), 'this browser offers no element full screen');

  await fullscreen.click();
  await expect
    .poll(() =>
      page.evaluate(
        () => document.fullscreenElement?.getAttribute('data-testid') ?? 'not full screen',
      ),
    )
    .toBe('map-surface');

  await settingsButton(page).click();
  await page.getByRole('button', { name: text('en', 'map.panel.copyLink') }).click();
  // The browser draws only the full screen element: the message has to be in it.
  const message = surface(page).getByText(text('en', 'map.panel.linkCopied'), { exact: true });
  await expect(message).toBeVisible();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(page.url());

  await page.evaluate(() => document.exitFullscreen());
  await expect.poll(() => page.evaluate(() => document.fullscreenElement === null)).toBe(true);
});

test('the OpenStreetMap and OpenMapTiles credits are links to their licence pages', async ({
  page,
}) => {
  await openMap(page, '#v=67.01,24.86,400000&b=streets');
  const config = await mapConfig(page);
  requireData(basemap(config, 'streets').available, 'needs Streets built on this stack');

  const line = page.getByTestId('map-attribution-line');
  const osm = line.getByRole('link', { name: '© OpenStreetMap contributors' });
  await expect(osm).toHaveAttribute('href', 'https://www.openstreetmap.org/copyright');
  await expect(osm).toHaveAttribute('rel', /noopener/);
  await expect(line.getByRole('link', { name: '© OpenMapTiles' })).toHaveAttribute(
    'href',
    'https://openmaptiles.org/',
  );
  // The terrain credit carries both statements the Copernicus licence asks for.
  await page.getByRole('button', { name: text('en', 'map.attribution.show') }).click();
  const credits = page.getByRole('group', { name: text('en', 'map.attribution.label') });
  if (config.terrain.available) {
    await expect(credits).toContainText('produced using Copernicus WorldDEM-30');
    await expect(credits).toContainText('do not incur any liability');
    // The world backdrop of the mesh is credited on every basemap, not only on Terrain.
    await expect(credits).toContainText('Terrain Tiles');
  }
});

test('basemap tiles exist only under the version the server publishes', async ({ page }) => {
  await openMap(page, '#v=67.01,24.86,400000');
  const config = await mapConfig(page);
  const streets = basemap(config, 'streets');
  requireData(streets.available, 'needs Streets built on this stack');

  const manifest = (await (await page.request.get('/tiles/basemap/manifest.json')).json()) as {
    version: string;
    tiles: string;
  };
  // The fingerprint of the styles and data; the address the API hands out is built from it.
  expect(manifest.version).toMatch(/^[0-9a-f]{12}$/);
  expect(streets.urlTemplate).toBe(`/tiles/basemap/${manifest.version}/streets/{z}/{x}/{y}.webp`);
  // The manifest describes the same address form.
  expect(
    manifest.tiles
      .replace('{version}', manifest.version)
      .replace('{style}', 'streets')
      .replace('{scale}', ''),
  ).toBe(streets.urlTemplate);

  const current = await page.request.get(`/tiles/basemap/${manifest.version}/streets/1/1/0.webp`);
  expect(current.status()).toBe(200);
  expect(current.headers()['cache-control']).toBe('public, max-age=2592000, immutable');

  // Any other version: not drawn, not stored, not cacheable. Asked twice, it is
  // a miss both times (a stored 404 would be a way to fill the cache with junk).
  for (const version of ['0123456789ab', 'ffffffffffff']) {
    for (let attempt = 0; attempt < 2; attempt += 1) {
      const junk = await page.request.get(`/tiles/basemap/${version}/streets/1/1/0.webp`);
      expect(junk.status()).toBe(404);
      expect(junk.headers()['cache-control']).toBe('no-store');
      expect(junk.headers()['x-tile-cache']).toBe('MISS');
    }
  }
  // Free text, as the address allowed before, is not a version at all.
  for (const version of ['dev', 'region261207-b76acf23', 'rand15086']) {
    const refused = await page.request.get(`/tiles/basemap/${version}/streets/1/1/0.webp`);
    expect(refused.status()).toBe(404);
  }
});
