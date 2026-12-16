import { chromium, devices } from '@playwright/test';
const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const { defaultBrowserType: _i, ...profile } = devices['Pixel 7'];
const over = JSON.parse(process.env.OVER ?? '{}');
const context = await browser.newContext({ baseURL: 'http://localhost:8080', locale: 'en-US', ...profile, ...over });
const page = await context.newPage();
await page.goto('/login');
await page.locator('input[type="email"]').fill('admin@e2e.example.org');
await page.locator('input[type="password"]').fill('e2e-only-Admin-Passw0rd');
await page.locator('form button[type="submit"]').click();
await page.waitForURL((url) => !url.pathname.startsWith('/login'));
let requests = [];
page.on('request', (r) => requests.push(r.url().replace('http://localhost:8080', '')));
if (0) page.on('console', (m) => console.log('console', m.type(), m.text().slice(0, 200)));
await page.goto(`/?debug=1${process.argv[2] ?? '#v=74.3436,31.5497,60000&b=streets'}`);
await page.locator('[data-testid="map-surface"][data-engine="ready"]').waitFor({ timeout: 120000 });
for (let i = 0; i < 5; i += 1) {
  await page.waitForTimeout(5000);
  const text = (await page.getByTestId('map-debug').innerText()).replaceAll('\n', ' ').slice(0, 150);
  console.log(i * 5, 's', text, '| requests in last 5 s:', requests.length, requests.slice(0, 3).join(' '));
  requests = [];
}
await page.screenshot({ path: process.argv[3] ?? '/tmp/claude-0/s/083314147142/scratchpad/diag.png' });
await browser.close();
