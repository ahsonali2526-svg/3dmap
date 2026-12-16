import { expect, test as base, type Page, type Request } from '@playwright/test';
import { api } from './app';

/** Places with a known elevation. e2e/fixtures/build.mjs cuts real terrain for exactly these. */
export const PLACES = {
  /** The Godwin-Austen glacier at K2 base camp: about 5,100 m above sea level. */
  k2BaseCamp: { lon: 76.513, lat: 35.835, minMeters: 4_600, maxMeters: 5_700 },
  /** Central Karachi, on the coast: a few metres to a few tens of metres. */
  karachi: { lon: 67.01, lat: 24.86, minMeters: -10, maxMeters: 80 },
} as const;

export interface BasemapInfo {
  id: string;
  available: boolean;
  reason?: string;
  urlTemplate: string;
  attribution: string;
}
export interface MapConfig {
  terrain: { available: boolean; url: string; maxZoom: number; geoidUrl?: string };
  basemaps: BasemapInfo[];
}

/** What this deployment says it has (the tests adapt to it instead of assuming). */
export async function mapConfig(page: Page): Promise<MapConfig> {
  const result = await api(page, 'GET', '/api/map/config');
  expect(result.status, JSON.stringify(result.body)).toBe(200);
  return result.body as MapConfig;
}

export function basemap(config: MapConfig, id: string): BasemapInfo {
  const found = config.basemaps.find((entry) => entry.id === id);
  if (found === undefined) throw new Error(`the server lists no "${id}" basemap`);
  return found;
}

/**
 * A test needs map data that this stack may not have built.
 * Normally such a test is skipped, with the reason shown in the report. With
 * E2E_REQUIRE_MAP_DATA=1 (set in CI, where the fixture must always load) the
 * same condition is a failure, so a broken tile service cannot hide behind a skip.
 */
export function requireData(available: boolean, reason: string): void {
  if (process.env['E2E_REQUIRE_MAP_DATA'] === '1') {
    expect(available, `E2E_REQUIRE_MAP_DATA=1, but: ${reason}`).toBe(true);
    return;
  }
  base.skip(!available, reason);
}

export const surface = (page: Page) => page.getByTestId('map-surface');

/** Open the map at a link and wait until the 3D engine runs. */
export async function openMap(page: Page, hash = ''): Promise<void> {
  await page.goto(`/${hash}`);
  await expect(page.locator('[data-testid="map-surface"][data-engine="ready"]')).toBeVisible({
    timeout: 90_000,
  });
}

/**
 * Wait until every tile in view has loaded and the engine has stopped drawing.
 * Uses the app's own statistics overlay (Shift+D). Software rendering in CI is
 * slow, so this waits for the state, never for a fixed time.
 */
export async function settle(page: Page, timeoutMs = 120_000): Promise<void> {
  const debug = page.getByTestId('map-debug');
  if (!(await debug.isVisible())) await page.keyboard.press('Shift+D');
  await expect(debug).toBeVisible();
  let quiet = 0;
  await expect
    .poll(
      async () => {
        const tiles = await debug.locator('[data-stat="tiles"]').textContent();
        const frames = Number(await debug.locator('[data-stat="frames/s"]').textContent());
        quiet = tiles === 'loaded' && frames <= 1 ? quiet + 1 : 0;
        return quiet;
      },
      { timeout: timeoutMs, intervals: [500] },
    )
    .toBeGreaterThanOrEqual(3);
  await page.keyboard.press('Shift+D');
  await expect(debug).toHaveCount(0);
}

export interface View {
  lon: number;
  lat: number;
  height: number;
  heading: number;
  pitch: number;
  basemap: string | null;
  exaggeration: number | null;
}

/** The view in a map link: `#v=lon,lat,height[,heading,pitch,roll]&b=basemap&x=exaggeration`. */
export function viewOf(url: string): View {
  const params = new URLSearchParams(new URL(url).hash.replace(/^#/, ''));
  const numbers = (params.get('v') ?? '').split(',').map(Number);
  const [lon, lat, height, heading = 0, pitch = -90] = numbers;
  if (
    lon === undefined ||
    lat === undefined ||
    height === undefined ||
    numbers.some(Number.isNaN)
  ) {
    throw new Error(`no view in ${url}`);
  }
  const exaggeration = params.get('x');
  return {
    lon,
    lat,
    height,
    heading,
    pitch,
    basemap: params.get('b'),
    exaggeration: exaggeration === null ? null : Number(exaggeration),
  };
}

export interface PixelStats {
  samples: number;
  /** Different colours among the samples (each channel rounded to 16 steps). */
  distinctColours: number;
  /** Share of samples that differ visibly from the most common colour. */
  variedShare: number;
}

/**
 * Sample the map as a person sees it: a screenshot of the map area, decoded in
 * the page and read on a regular grid. (Reading the WebGL canvas directly
 * returns nothing outside a frame, so the screenshot is the honest source.)
 */
export async function mapPixels(page: Page): Promise<PixelStats> {
  const png = await surface(page).screenshot({ animations: 'disabled' });
  return page.evaluate(async (base64) => {
    const bytes = Uint8Array.from(atob(base64), (character) => character.charCodeAt(0));
    const bitmap = await createImageBitmap(new Blob([bytes], { type: 'image/png' }));
    const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
    const context = canvas.getContext('2d');
    if (context === null) throw new Error('no 2D context');
    context.drawImage(bitmap, 0, 0);
    const { data, width, height } = context.getImageData(0, 0, bitmap.width, bitmap.height);
    const counts = new Map<string, number>();
    const GRID = 24;
    let samples = 0;
    // The middle 60 % of the map area: away from the controls drawn over its edges.
    for (let row = 0; row < GRID; row += 1) {
      for (let column = 0; column < GRID; column += 1) {
        const x = Math.floor(width * (0.2 + (0.6 * (column + 0.5)) / GRID));
        const y = Math.floor(height * (0.2 + (0.6 * (row + 0.5)) / GRID));
        const offset = (y * width + x) * 4;
        const key = [data[offset], data[offset + 1], data[offset + 2]]
          .map((channel) => (channel ?? 0) >> 4)
          .join(',');
        counts.set(key, (counts.get(key) ?? 0) + 1);
        samples += 1;
      }
    }
    const mostCommon = Math.max(...counts.values());
    return {
      samples,
      distinctColours: counts.size,
      variedShare: (samples - mostCommon) / samples,
    };
  }, png.toString('base64'));
}

/** The elevation the readout shows, in metres, once it shows one. */
export async function readElevation(page: Page): Promise<{ meters: number; text: string }> {
  const readout = page.getByTestId('map-elevation');
  let text = '';
  await expect
    .poll(
      async () => {
        text = (await readout.textContent()) ?? '';
        return /-?\d/.test(text);
      },
      { timeout: 90_000 },
    )
    .toBe(true);
  const match = /(-?[\d,]+(?:\.\d+)?)/.exec(text.replace('−', '-'));
  if (match?.[1] === undefined) throw new Error(`no number in "${text}"`);
  return { meters: Number(match[1].replaceAll(',', '')), text };
}

export interface Problems {
  consoleErrors: string[];
  cspViolations: string[];
  failedRequests: string[];
  badResponses: string[];
  /** Declare a failure the test causes on purpose (a URL fragment). */
  expect: (urlPart: string) => void;
}

/**
 * `test` for map pages: every test fails if the browser logged an error,
 * reported a Content-Security-Policy violation, or a request failed or came
 * back 4xx/5xx, unless the test declared it with `problems.expect(...)`.
 */
export const test = base.extend<{ problems: Problems }>({
  problems: [
    async ({ page }, use) => {
      const expected: string[] = [];
      const problems: Problems = {
        consoleErrors: [],
        cspViolations: [],
        failedRequests: [],
        badResponses: [],
        expect: (urlPart) => expected.push(urlPart),
      };
      const isExpected = (text: string) => expected.some((part) => text.includes(part));

      await page.exposeBinding('__pk3dReportCsp', (_source, detail: string) => {
        problems.cspViolations.push(detail);
      });
      await page.addInitScript(() => {
        document.addEventListener('securitypolicyviolation', (event) => {
          const report = (window as unknown as { __pk3dReportCsp?: (detail: string) => void })
            .__pk3dReportCsp;
          report?.(
            `${event.violatedDirective} blocked ${event.blockedURI} (${event.sourceFile}:${event.lineNumber})`,
          );
        });
      });
      page.on('console', (message) => {
        if (message.type() !== 'error') return;
        const text = `${message.text()} [${message.location().url}]`;
        if (/Content Security Policy/i.test(text)) problems.cspViolations.push(text);
        else if (!isExpected(text)) problems.consoleErrors.push(text.slice(0, 400));
      });
      page.on('pageerror', (error) => problems.consoleErrors.push(`uncaught: ${error.message}`));
      page.on('requestfailed', (request: Request) => {
        const reason = request.failure()?.errorText ?? '';
        // Tiles the map no longer needs are cancelled by the engine; leaving the page cancels the rest.
        if (reason.includes('ERR_ABORTED') || isExpected(request.url())) return;
        problems.failedRequests.push(`${request.url()} ${reason}`);
      });
      page.on('response', (response) => {
        if (response.status() < 400 || isExpected(response.url())) return;
        problems.badResponses.push(`${response.status()} ${response.url()}`);
      });

      await use(problems);

      expect.soft(problems.cspViolations, 'Content-Security-Policy violations').toEqual([]);
      expect.soft(problems.consoleErrors, 'browser console errors').toEqual([]);
      expect.soft(problems.failedRequests, 'failed requests').toEqual([]);
      expect.soft(problems.badResponses, 'responses with an error status').toEqual([]);
    },
    { auto: true },
  ],
});

export { expect };
