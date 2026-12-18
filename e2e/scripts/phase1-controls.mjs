// Phase 1 controls check: every map control is used through the real page and
// the result is read from the map link in the address bar.
//
//   PK3D_DATA_DIR="$PWD/data" pnpm --filter @pk3d/e2e stack:up
//   node e2e/scripts/phase1-controls.mjs
//
// Prints PASS or FAIL per control. Uses the test administrator of e2e/stack.env.
import { chromium } from '@playwright/test';
const browser = await chromium.launch({
  args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'],
});
const context = await browser.newContext({
  baseURL: 'http://localhost:8080',
  locale: 'en-US',
  viewport: { width: 1440, height: 900 },
});
const page = await context.newPage();
await page.goto('/login');
await page.locator('input[type="email"]').fill('admin@e2e.example.org');
await page.locator('input[type="password"]').fill('e2e-only-Admin-Passw0rd');
await page.locator('form button[type="submit"]').click();
await page.waitForURL((url) => !url.pathname.startsWith('/login'));
await page.goto('/#v=74.3436,31.5497,60000&b=streets');
await page.locator('[data-testid="map-surface"][data-engine="ready"]').waitFor({ timeout: 120000 });
const view = () => {
  const p = new URLSearchParams(new URL(page.url()).hash.slice(1));
  const [lon, lat, h, hd = 0, pi = -90] = (p.get('v') ?? '').split(',').map(Number);
  return { lon, lat, h, hd, pi };
};
const until = async (label, test) => {
  const before = view();
  const t0 = Date.now();
  for (;;) {
    await page.waitForTimeout(400);
    const now = view();
    if (test(before, now)) {
      console.log('PASS', label, JSON.stringify(before), '->', JSON.stringify(now));
      return;
    }
    if (Date.now() - t0 > 40000) {
      console.log('FAIL', label, JSON.stringify(before), '->', JSON.stringify(now));
      return;
    }
  }
};
await page.waitForTimeout(8000);
const step = async (label, act, test) => {
  const p = until(label, test);
  await act();
  await p;
  await page.waitForTimeout(2500);
};
const box = await page.getByTestId('map-surface').boundingBox();
const cx = box.x + box.width / 2,
  cy = box.y + box.height / 2;
await step(
  'zoom in button',
  () => page.getByRole('button', { name: 'Zoom in' }).click(),
  (a, b) => b.h < a.h * 0.9,
);
await step(
  'zoom out button',
  () => page.getByRole('button', { name: 'Zoom out' }).click(),
  (a, b) => b.h > a.h * 1.1,
);
await step(
  'mouse wheel zooms in',
  async () => {
    await page.mouse.move(cx, cy);
    for (let i = 0; i < 4; i++) {
      await page.mouse.wheel(0, -300);
      await page.waitForTimeout(200);
    }
  },
  (a, b) => b.h < a.h * 0.9,
);
await step(
  'mouse drag pans',
  async () => {
    await page.mouse.move(cx, cy);
    await page.mouse.down();
    for (let i = 1; i <= 10; i++) {
      await page.mouse.move(cx - i * 15, cy);
      await page.waitForTimeout(60);
    }
    await page.mouse.up();
  },
  (a, b) => b.lon > a.lon + 1e-4,
);
await step(
  '3D button tilts',
  () => page.getByRole('button', { name: 'Tilt the view (3D)' }).click(),
  (a, b) => b.pi > -80,
);
await step(
  'ctrl+drag / keys turn (Shift+ArrowLeft)',
  async () => {
    await page.getByRole('application').focus();
    for (let i = 0; i < 3; i++) {
      await page.keyboard.press('Shift+ArrowLeft');
      await page.waitForTimeout(400);
    }
  },
  (a, b) => Math.abs(b.hd - a.hd) > 2,
);
await step(
  'compass faces north',
  () => page.getByRole('button', { name: /^Compass/ }).click(),
  (a, b) => Math.abs(b.hd) < 0.5 || Math.abs(b.hd - 360) < 0.5,
);
await step(
  '2D button looks straight down',
  () => page.getByRole('button', { name: 'Look straight down (2D)' }).click(),
  (a, b) => b.pi < -89,
);
await step(
  'home button',
  () => page.getByRole('button', { name: 'Show all of Pakistan' }).click(),
  (a, b) => b.h > 1_000_000,
);
await page.getByRole('button', { name: 'Full screen' }).click();
await page.waitForTimeout(1500);
console.log(
  (await page.evaluate(() => globalThis.document.fullscreenElement !== null)) ? 'PASS' : 'FAIL',
  'fullscreen button',
);
await browser.close();
