import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    environment: 'node',
    include: ['src/**/*.test.ts', 'test/**/*.test.ts'],
    // Starts a throwaway PostgreSQL + PostGIS when TEST_DATABASE_URL is not set.
    globalSetup: ['test/global-setup.ts'],
    // Database tests create and migrate a scratch database per file.
    testTimeout: 30_000,
    hookTimeout: 120_000,
  },
});
