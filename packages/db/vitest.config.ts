import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    environment: 'node',
    include: ['src/**/*.test.ts', 'test/**/*.test.ts'],
    // Database tests create and migrate a scratch database per file.
    testTimeout: 30_000,
    hookTimeout: 60_000,
  },
});
