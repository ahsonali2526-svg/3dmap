import { fileURLToPath } from 'node:url';
import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { loadEnv } from 'vite';
import { VitePWA } from 'vite-plugin-pwa';
import { defineConfig } from 'vitest/config';

const REPO_ROOT = fileURLToPath(new URL('../..', import.meta.url));

/** Browser chrome colour of the dark (default) theme. Keep in sync with src/stores/ui-prefs.ts. */
const PWA_REGISTER_STUB = fileURLToPath(
  new URL('./src/test/pwa-register-stub.ts', import.meta.url),
);

const THEME_COLOR_DARK = '#0b141c';

export default defineConfig(({ mode }) => {
  // The one ".env" lives at the repo root (see .env.example). Server-only
  // variables are read here for the dev proxy; only VITE_* reach the browser.
  const env = loadEnv(mode, REPO_ROOT, '');
  const apiPort = env['API_PORT'] ?? '3000';
  const apiTarget = `http://localhost:${apiPort}`;
  const isTest = mode === 'test';

  return {
    envDir: REPO_ROOT,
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
                navigateFallback: '/index.html',
                navigateFallbackDenylist: [/^\/(api|ws|tiles|terrain|3dtiles|collab)(\/|$)/],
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
      proxy: {
        '/api': { target: apiTarget, changeOrigin: false },
        '/ws': { target: apiTarget, ws: true, changeOrigin: false },
      },
    },
    preview: {
      port: 4173,
      strictPort: true,
      proxy: {
        '/api': { target: apiTarget, changeOrigin: false },
        '/ws': { target: apiTarget, ws: true, changeOrigin: false },
      },
    },
    build: {
      sourcemap: true,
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
