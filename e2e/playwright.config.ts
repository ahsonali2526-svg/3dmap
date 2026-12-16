import { existsSync } from 'node:fs';
import { defineConfig, devices } from '@playwright/test';
import { BASE_URL } from './tests/support/env';

const isCI = process.env['CI'] !== undefined && process.env['CI'] !== '';

/**
 * The tests run against an already running stack (see e2e/README.md):
 *   pnpm --filter @pk3d/e2e stack:up     built images behind Caddy, seeded
 *   pnpm e2e
 * BASE_URL comes from E2E_BASE_URL, or from PUBLIC_URL in e2e/stack.env.
 * No `webServer` is configured on purpose: starting Docker images is not
 * something a test runner should do behind the developer's back.
 */

/**
 * Normally Playwright finds its own browser build. Set
 * PLAYWRIGHT_CHROMIUM_EXECUTABLE to use a specific binary (for machines where
 * the bundled build is not installed and cannot be downloaded).
 */
const executablePath = process.env['PLAYWRIGHT_CHROMIUM_EXECUTABLE'];
if (executablePath !== undefined && !existsSync(executablePath)) {
  throw new Error(`PLAYWRIGHT_CHROMIUM_EXECUTABLE does not exist: ${executablePath}`);
}
/**
 * The map needs WebGL. Headless Chromium on a machine without a GPU (CI, this
 * container) draws it in software (SwiftShader); these flags make sure a
 * context is granted there. Verified on 2026-12-15 with Chromium 1243: the
 * renderer reports "ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device ...))".
 * Software rendering is slow (4 to 10 frames a second on the map), so map
 * tests must wait for states, never for durations.
 */
const args = ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'];
const launchOptions = executablePath === undefined ? { args } : { args, executablePath };

export default defineConfig({
  testDir: './tests',
  outputDir: './test-results',
  fullyParallel: true,
  forbidOnly: isCI,
  retries: isCI ? 2 : 0,
  // One worker in CI, as the Playwright docs recommend for stability.
  ...(isCI ? { workers: 1 } : {}),
  reporter: isCI
    ? [['github'], ['list'], ['html', { open: 'never', outputFolder: 'playwright-report' }]]
    : [['list'], ['html', { open: 'never', outputFolder: 'playwright-report' }]],
  timeout: 60_000,
  expect: { timeout: 10_000 },
  use: {
    baseURL: BASE_URL,
    // The app follows the browser language; the tests assert English text.
    locale: 'en-US',
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    video: 'retain-on-failure',
  },
  projects: [
    // Signs in once and saves the sessions the other projects reuse.
    {
      name: 'setup',
      testMatch: /.*\.setup\.ts/,
      use: { ...devices['Desktop Chrome'], launchOptions },
    },
    {
      name: 'chromium',
      dependencies: ['setup'],
      use: { ...devices['Desktop Chrome'], launchOptions },
    },
    {
      // A small phone (360 x 740 CSS px, touch, mobile user agent).
      name: 'phone',
      dependencies: ['setup'],
      use: { ...devices['Galaxy S9+'], viewport: { width: 360, height: 740 }, launchOptions },
    },
  ],
});
