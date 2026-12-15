import { existsSync } from 'node:fs';
import { defineConfig, devices } from '@playwright/test';

const isCI = process.env['CI'] !== undefined && process.env['CI'] !== '';

/**
 * Where the app under test is served. Defaults to the Vite dev server; CI and
 * `compose` runs set E2E_BASE_URL to the reverse proxy.
 */
const baseURL = process.env['E2E_BASE_URL'] ?? 'http://localhost:5173';

/**
 * Normally Playwright finds its own browser build. Set
 * PLAYWRIGHT_CHROMIUM_EXECUTABLE to use a specific binary (for machines where
 * the bundled build is not installed and cannot be downloaded).
 */
const executablePath = process.env['PLAYWRIGHT_CHROMIUM_EXECUTABLE'];
if (executablePath !== undefined && !existsSync(executablePath)) {
  throw new Error(`PLAYWRIGHT_CHROMIUM_EXECUTABLE does not exist: ${executablePath}`);
}

export default defineConfig({
  testDir: './tests',
  outputDir: './test-results',
  fullyParallel: true,
  forbidOnly: isCI,
  retries: isCI ? 2 : 0,
  // One worker in CI, as the Playwright docs recommend for stability.
  ...(isCI ? { workers: 1 } : {}),
  reporter: isCI
    ? [['github'], ['html', { open: 'never', outputFolder: 'playwright-report' }]]
    : [['list'], ['html', { open: 'never', outputFolder: 'playwright-report' }]],
  timeout: 60_000,
  expect: { timeout: 10_000 },
  use: {
    baseURL,
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    video: 'retain-on-failure',
  },
  projects: [
    {
      name: 'chromium',
      use: {
        ...devices['Desktop Chrome'],
        launchOptions: {
          ...(executablePath === undefined ? {} : { executablePath }),
        },
      },
    },
  ],
});
