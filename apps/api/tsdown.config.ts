import { defineConfig } from 'tsdown';

/**
 * Bundles the app and the workspace packages it imports (they export TypeScript
 * source) into dist/. Third-party packages stay external and are loaded from
 * node_modules at run time.
 */
export default defineConfig({
  entry: ['src/index.ts'],
  format: 'esm',
  platform: 'node',
  target: 'node22',
  outDir: 'dist',
  clean: true,
  sourcemap: true,
  dts: false,
  deps: { alwaysBundle: [/^@pk3d\//] },
});
