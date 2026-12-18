import { fileURLToPath } from 'node:url';
import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { loadEnv } from 'vite';
import { VitePWA } from 'vite-plugin-pwa';
import { viteStaticCopy } from 'vite-plugin-static-copy';
import { defineConfig } from 'vitest/config';
import { thirdPartyNotices } from './scripts/third-party-notices';

const REPO_ROOT = fileURLToPath(new URL('../..', import.meta.url));

/** Browser chrome colour of the dark (default) theme. Keep in sync with src/stores/ui-prefs.ts. */
const PWA_REGISTER_STUB = fileURLToPath(
  new URL('./src/test/pwa-register-stub.ts', import.meta.url),
);

const THEME_COLOR_DARK = '#0b141c';

/**
 * CesiumJS loads its web workers, star map and a few data files over HTTP at
 * run time; they cannot be bundled into the JS. They are copied from the
 * package into `dist/cesiumStatic/` and Cesium is told where they are through
 * the global `CESIUM_BASE_URL` (docs/research/02, section 2).
 * `Widgets/` is left out on purpose: it is the stylesheet and icons of
 * Cesium's own controls, and this app draws its own.
 */
const CESIUM_BUILD = 'node_modules/cesium/Build/Cesium';
/** Leading path segments of CESIUM_BUILD that static-copy must drop. */
const CESIUM_STRIP = CESIUM_BUILD.split('/').length;
const CESIUM_BASE_URL = '/cesiumStatic';
const CESIUM_RUNTIME_DIRS = ['Workers', 'ThirdParty', 'Assets'] as const;
/**
 * Assets Cesium ships that this app never asks for: the default Natural Earth
 * imagery (the globe has no default imagery), the moon (hidden), the water
 * normals (the terrain has no water mask) and the Maki icons (no pin builder).
 * Leaving them out keeps their licences out of the shipped files too.
 */
const CESIUM_UNUSED_ASSETS = [
  'Assets/Textures/NaturalEarthII/**',
  'Assets/Textures/moonSmall.jpg',
  'Assets/Textures/waterNormals.jpg',
  'Assets/Textures/waterNormalsSmall.jpg',
  'Assets/Textures/maki/**',
] as const;

export default defineConfig(({ mode }) => {
  // The one ".env" lives at the repo root (see .env.example). Server-only
  // variables are read here for the dev proxy; only VITE_* reach the browser.
  const env = loadEnv(mode, REPO_ROOT, '');
  const apiPort = env['API_PORT'] ?? '3000';
  const apiTarget = `http://localhost:${apiPort}`;
  // In production Caddy serves /terrain and /tiles next to the app. For
  // `pnpm dev` and `vite preview`, point this at whatever serves them locally
  // (apps/web/scripts/dev-map-server.mjs by default).
  const mapDataTarget = env['DEV_MAP_DATA_URL'] ?? 'http://localhost:8790';
  const proxy = {
    '/api': { target: apiTarget, changeOrigin: false },
    '/ws': { target: apiTarget, ws: true, changeOrigin: false },
    '/terrain': { target: mapDataTarget, changeOrigin: false },
    '/tiles': { target: mapDataTarget, changeOrigin: false },
  };
  const isTest = mode === 'test';

  return {
    envDir: REPO_ROOT,
    define: { CESIUM_BASE_URL: JSON.stringify(CESIUM_BASE_URL) },
    resolve: {
      tsconfigPaths: true,
      // The service worker does not exist under Vitest.
      alias: isTest ? { 'virtual:pwa-register/react': PWA_REGISTER_STUB } : [],
    },
    plugins: [
      react(),
      tailwindcss(),
      ...(isTest
        ? []
        : [
            thirdPartyNotices(),
            viteStaticCopy({
              // static-copy 4 keeps the directory structure of `src` relative to
              // the project root unless told otherwise; `rename.stripBase` drops
              // the leading "node_modules/cesium/Build/Cesium" segments so the
              // result is dist/cesiumStatic/{Workers,ThirdParty,Assets}/...
              targets: [
                ...CESIUM_RUNTIME_DIRS.map((dir) => ({
                  src: [
                    `${CESIUM_BUILD}/${dir}/**/*`,
                    ...CESIUM_UNUSED_ASSETS.map((path) => `!${CESIUM_BUILD}/${path}`),
                  ],
                  dest: CESIUM_BASE_URL.slice(1),
                  rename: { stripBase: CESIUM_STRIP },
                })),
                // Apache 2.0 and the notices of the third-party code and assets
                // inside those folders travel with them (SOURCES.md).
                {
                  src: 'node_modules/cesium/LICENSE.md',
                  dest: CESIUM_BASE_URL.slice(1),
                  rename: { stripBase: 2 },
                },
              ],
            }),
            VitePWA({
              registerType: 'prompt',
              injectRegister: false,
              includeAssets: ['favicon.svg', 'apple-touch-icon.png'],
              manifest: {
                id: '/',
                name: 'Pakistan 3D Map',
                short_name: 'Pakistan 3D',
                description: 'Live 3D map of Pakistan.',
                lang: 'en',
                dir: 'ltr',
                start_url: '/',
                scope: '/',
                display: 'standalone',
                orientation: 'any',
                theme_color: THEME_COLOR_DARK,
                background_color: THEME_COLOR_DARK,
                categories: ['navigation', 'utilities'],
                icons: [
                  { src: 'icons/icon-192.png', sizes: '192x192', type: 'image/png' },
                  { src: 'icons/icon-512.png', sizes: '512x512', type: 'image/png' },
                  {
                    src: 'icons/icon-maskable-512.png',
                    sizes: '512x512',
                    type: 'image/png',
                    purpose: 'maskable',
                  },
                  { src: 'favicon.svg', sizes: 'any', type: 'image/svg+xml' },
                ],
              },
              workbox: {
                // App shell only. Tiles, terrain and API responses get their own
                // runtime strategies when those layers exist (Phase 1+).
                globPatterns: [
                  // (Icons come from the manifest and `includeAssets` above.)
                  '**/*.{js,css,html}',
                  // Only the Latin and Arabic-script subsets; rarer subsets load on demand.
                  'assets/*-{latin,arabic}-wght-normal-*.woff2',
                ],
                // The map engine is several megabytes and is only needed on the
                // map: it is fetched on demand and kept by the HTTP cache (its
                // file name is content-hashed), not pre-cached with the shell.
                globIgnores: ['cesiumStatic/**', 'assets/cesium-engine-*.js'],
                navigateFallback: '/index.html',
                navigateFallbackDenylist: [
                  /^\/(api|ws|tiles|terrain|3dtiles|collab|cesiumStatic|licenses)(\/|$)/,
                ],
                cleanupOutdatedCaches: true,
                clientsClaim: false,
                skipWaiting: false,
              },
            }),
          ]),
    ],
    server: {
      port: 5173,
      strictPort: true,
      proxy,
    },
    preview: {
      port: 4173,
      strictPort: true,
      proxy,
    },
    build: {
      sourcemap: true,
      // CesiumJS 1.148 ships ES2022 syntax.
      target: 'es2022',
      // The engine chunk is large by nature and is loaded only by the map.
      chunkSizeWarningLimit: 1200,
    },
    test: {
      environment: 'jsdom',
      include: ['src/**/*.test.{ts,tsx}', 'tests/**/*.test.ts'],
      setupFiles: ['./src/test/setup.ts'],
      css: false,
      restoreMocks: true,
    },
  };
});
