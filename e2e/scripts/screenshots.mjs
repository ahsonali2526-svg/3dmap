// Captures the screenshots kept with each phase report.
//
//   pnpm --filter @pk3d/e2e stack:up
//   node e2e/scripts/screenshots.mjs docs/phase-reports/screenshots/phase-0
//
// Signs in through the login form as the administrator from e2e/stack.env (or
// E2E_BASE_URL / E2E_ADMIN_EMAIL / E2E_ADMIN_PASSWORD) and photographs the
// real pages of a running stack. Nothing is mocked.
import { existsSync, mkdirSync, readFileSync } from 'node:fs';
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
const outDir = resolve(process.argv[2] ?? 'screenshots');
mkdirSync(outDir, { recursive: true });

const executablePath = process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE;
if (executablePath !== undefined && !existsSync(executablePath)) {
  throw new Error(`PLAYWRIGHT_CHROMIUM_EXECUTABLE does not exist: ${executablePath}`);
}

const browser = await chromium.launch(executablePath === undefined ? {} : { executablePath });
const problems = [];

async function session({ name, colorScheme = 'dark', language = 'en', device, signedIn = true }) {
  const context = await browser.newContext({
    baseURL,
    locale: 'en-US',
    colorScheme,
    ...(device === undefined
      ? { viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 }
      : devices[device]),
  });
  await context.addInitScript((lang) => {
    globalThis.localStorage.setItem('pk3d-lang', lang);
  }, language);
  const page = await context.newPage();
  page.on('console', (message) => {
    // A signed-out visitor's session probe answers 401 and the browser logs it; that is expected.
    if (message.type() !== 'error' || message.text().includes('401 (Unauthorized)')) return;
    problems.push(`${name}: console: ${message.text()}`);
  });
  page.on('pageerror', (error) => problems.push(`${name}: pageerror: ${error.message}`));
  if (signedIn) {
    await page.goto('/login');
    await page.locator('input[type="email"]').fill(admin.email);
    await page.locator('input[type="password"]').fill(admin.password);
    await page.locator('form button[type="submit"]').click();
    await page.waitForURL((url) => !url.pathname.startsWith('/login'));
  }
  return { context, page };
}

async function shot(page, file, scrollTo) {
  await page.waitForLoadState('networkidle');
  await page.evaluate(() => globalThis.document.fonts.ready);
  // The app scrolls inside its own frame, so a "full page" capture would show
  // the same as the viewport; bring the part of interest into view instead.
  if (scrollTo !== undefined) await page.locator(scrollTo).scrollIntoViewIfNeeded();
  await page.screenshot({ path: resolve(outDir, file) });
  console.log(`wrote ${file}`);
}

const shots = [
  { file: '01-login-en.png', path: '/login', signedIn: false },
  { file: '02-shell-desktop.png', path: '/' },
  { file: '03-admin-users.png', path: '/admin/users' },
  { file: '04-audit-log.png', path: '/admin/audit' },
  { file: '05-settings-keys.png', path: '/settings/keys' },
  { file: '06-shell-urdu.png', path: '/', language: 'ur' },
  { file: '07-shell-phone.png', path: '/', device: 'Pixel 7' },
  // Extra views for review: the light theme, and Urdu / phone on data pages.
  { file: '08-login-light.png', path: '/login', signedIn: false, colorScheme: 'light' },
  { file: '09-shell-light.png', path: '/', colorScheme: 'light' },
  { file: '10-admin-users-urdu.png', path: '/admin/users', language: 'ur' },
  { file: '11-audit-log-urdu.png', path: '/admin/audit', language: 'ur' },
  { file: '12-settings-keys-urdu.png', path: '/settings/keys', language: 'ur' },
  { file: '13-admin-users-phone.png', path: '/admin/users', device: 'Pixel 7' },
  { file: '14-audit-log-phone.png', path: '/admin/audit', device: 'Pixel 7' },
  { file: '15-settings-keys-phone.png', path: '/settings/keys', device: 'Pixel 7' },
  {
    file: '16-login-urdu-phone.png',
    path: '/login',
    signedIn: false,
    language: 'ur',
    device: 'Pixel 7',
  },
  { file: '17-settings-keys-light.png', path: '/settings/keys', colorScheme: 'light' },
  // The end of the Users list: the pager below the table (it only exists with
  // more than one page of accounts).
  { file: '20-admin-users-pager.png', path: '/admin/users', scrollTo: 'main nav' },
  {
    file: '21-admin-users-pager-urdu-phone.png',
    path: '/admin/users',
    scrollTo: 'main nav',
    language: 'ur',
    device: 'Pixel 7',
  },
];

try {
  for (const { file, path, scrollTo, ...options } of shots) {
    const { context, page } = await session({ name: file, ...options });
    await page.goto(path);
    await shot(page, file, scrollTo);
    await context.close();
  }
} finally {
  await browser.close();
}

if (problems.length > 0) {
  console.error(problems.join('\n'));
  process.exitCode = 1;
}
