# 01 — Frontend stack research

Research date: **2026-12-15**. Docs research only; no application code.

## How this was verified (read first)

- **Versions, licences, peer dependencies, engines, publish dates**: `npm view <pkg>` against registry.npmjs.org on 2026-12-15. These are primary-source and exact.
- **API names**: read from the published npm tarballs (`.d.ts`, `package.json` `exports`, bundled README) and from files fetched from `raw.githubusercontent.com` (changelogs, migration guides, docs sources).
- **Not reachable from this session** (web-fetch and shell both blocked): `devblogs.microsoft.com`, `tailwindcss.com`, `vite-pwa-org.netlify.app`, `glitchtip.com`, `mediabunny.dev`, `developer.mozilla.org`, `sentry.io`, GitHub release pages / API. For those I used the GitHub-hosted doc sources where they exist (MDN content repo, MDN browser-compat-data, Tailwind docs repo, vite-pwa docs repo, shadcn docs repo). Where only a web-search summary of third-party pages was available, the item is marked **UNVERIFIED**.
- All libraries below are free open source; "pricing" only applies to the hosted services (Sentry, GlitchTip, Tiptap Collab).

---

## 0. Headline decisions and blockers

| # | Finding | Consequence |
|---|---|---|
| B1 | `typescript@latest` is **7.0.2** (native Go compiler, 2026-07-08). Its package `exports` expose only `./lib/version.cjs` plus `./unstable/*` — **there is no stable JS compiler API**. `typescript-eslint@8.76.0` (and its canary) declares peer `typescript >=4.8.4 <6.1.0`. | Type-aware ESLint via typescript-eslint cannot run on TS 7. **Recommended: pin `typescript@~6.0.3`** (2026-04-16, last JS-based line, still has `tsserver` + JS API) for the whole repo, and write a tsconfig that is already TS 7-clean. Alternative: TS 7 `tsc` for type-check/build + `oxlint@1.98.0` with `oxlint-tsgolint@7.0.2009` for linting (not evaluated in depth). |
| B2 | TS 6 deprecates, and TS 7 removes, `baseUrl`, `moduleResolution: node`/`classic`, `target: es5`, `outFile`, etc. TS 6 changes defaults: `strict: true`, `types: []`, `rootDir: .`, `module: esnext`, `noUncheckedSideEffectImports: true`. | shadcn's Vite install doc still tells you to add `"baseUrl": "."` — do **not**; use `"paths": { "@/*": ["./src/*"] }` alone. Set `"types"` explicitly (e.g. `["vite/client"]`, `["node"]`). |
| B3 | `react-router@8.5.4` requires **React >= 19.2.7, Node >= 22.22.0, Vite 7+**, is ESM-only, and **`react-router-dom` no longer exists for v8** (the npm package stops at 7.18.7). | Import from `react-router` and `react-router/dom`. Node 22.22+ (or 24) for dev/CI. |
| B4 | `vitest@5.1.2` needs Node `^22.12.0 || ^24 || >=26`, Vite `^6.4 || ^7 || ^8`; `jsdom@31.3.0` needs Node `^22.22.2 || ^24.15.0 || >=26`; `i18next@27`/`react-i18next@18` need Node >= 22. | **Standardise on Node 24 LTS** (>= 24.15) for frontend tooling and CI. |
| B5 | `@sentry/*@11` changes defaults: span streaming on, and `dataCollection` unset now collects user info, cookies, HTTP bodies. SDK 11 officially supports self-hosted Sentry >= 26.4.2. GlitchTip reportedly only ingests classic transactions and legacy (release-based) sourcemap uploads (**UNVERIFIED**, third-party). | If GlitchTip is the backend: set `traceLifecycle: 'static'`, set `dataCollection` explicitly, no Replay, and test ingestion before committing — or pin `@sentry/react@10.78.1` (dist-tag `v10`). |
| B6 | `mp4-muxer@5.2.2` and `webm-muxer@5.1.4` are **deprecated on npm**: "superseded by Mediabunny". | Use `mediabunny@1.66.7` (MPL-2.0) for WebGL canvas video export. |
| B7 | `pdf-lib@1.17.1` was last published **2021-11-06** (unmaintained). | Use `jspdf@4.2.1` for map-image reports, or the maintained fork `@cantoo/pdf-lib@2.11.1` if editing/merging PDFs is needed. |
| B8 | Scalable y-websocket backend `@y/redis@0.1.6` is **AGPL-3.0 OR PROPRIETARY**. | Use Hocuspocus 4 (MIT) with its Redis + Database extensions instead. |
| B9 | Tailwind 4 targets Safari 16.4+, Chrome 111+, Firefox 128+; Vite 8 default build target is Chrome/Edge 111, Firefox 114, Safari 16.4. | Matches WebGL2/Cesium needs; older Android WebViews are out of scope. |

---

## 1. Version matrix (npm `latest`, 2026-12-15)

### Core

| Package | Version | Published | Licence | Peer deps / engines (exact) |
|---|---|---|---|---|
| react / react-dom | 19.3.1 | 2026-10-14 | MIT | react-dom peer `react ^19.3.1` |
| @types/react / @types/react-dom | 19.3.4 / 19.3.0 | — | MIT | react-dom types peer `@types/react ^19.3.0` |
| typescript | 7.0.2 (`latest`); **6.0.3** (recommended pin) | 2026-07-08 / 2026-04-16 | Apache-2.0 | 7.1.1-rc exists (`rc` tag) |
| vite | 8.4.3 | 2026-12-14 | MIT | Node `^20.19.0 || >=22.12.0`; `previous` tag = 6.4.6 |
| @vitejs/plugin-react | 6.3.1 | 2026-12-02 | MIT | peer `vite ^8.0.0`; optional `@rolldown/plugin-babel ^0.1.7||^0.2||^0.3`, `babel-plugin-react-compiler ^1.0.0` |
| @vitejs/plugin-react-swc | 4.3.3 | — | MIT | peer `vite ^4…^8` |
| zustand | 5.1.0 | 2026-11-06 | MIT | peer `react >=18`, `immer >=9.0.6` (optional), `use-sync-external-store >=1.2.0` |
| @tanstack/react-query (+ devtools) | 5.108.7 | 2026-12-08 | MIT | peer `react ^18 || ^19` |
| react-router | 8.5.4 | 2026-12-09 | MIT | peer `react >=19.2.7`, `react-dom >=19.2.7`; Node `>=22.22.0` |

### Styling / UI

| Package | Version | Published | Licence | Notes |
|---|---|---|---|---|
| tailwindcss | 4.3.5 | 2026-11-06 | MIT | `v3-lts` tag = 3.4.19 |
| @tailwindcss/vite | 4.3.5 | 2026-11-06 | MIT | peer `vite ^5.2.0 || ^6 || ^7 || ^8` |
| shadcn (CLI) | 4.24.1 | 2026-12-04 | MIT | Node `>=20.18.1`; exports `shadcn/tailwind.css` |
| radix-ui (unified) | 1.8.4 | 2026-12-07 | MIT | peer `react ^16.8…^19` |
| @radix-ui/react-direction | 1.2.2 | — | MIT | also re-exported by `radix-ui` |
| tw-animate-css | 1.4.0 | — | MIT | known RTL issue, see §4 |
| class-variance-authority / clsx / tailwind-merge | 0.7.1 / 2.1.1 / 3.7.3 | — | Apache-2.0 / MIT / MIT | shadcn CLI now also has `migrate cn` to the `cn@0.5.2` package |
| lucide-react | 1.92.0 | — | ISC | peer `react ^16.5.1…^19` |

### i18n / fonts

| Package | Version | Published | Licence | Notes |
|---|---|---|---|---|
| i18next | 27.2.13 | 2026-12-15 | MIT | Node `>=22`; peer `typescript ^5 || ^6 || ^7` (optional) |
| react-i18next | 18.0.3 | 2026-11-19 | MIT | peer `i18next >=27.0.1`, `react >=18` |
| i18next-browser-languagedetector | 8.3.1 | — | MIT | |
| i18next-http-backend | 4.1.3 | — | MIT | |
| i18next-icu | 2.7.1 | — | MIT | peer `intl-messageformat >=10.3.3 <13` (current 12.2.1) |
| @fontsource-variable/noto-nastaliq-urdu | 5.3.1 | 2026-12-06 | OFL-1.1 | family `'Noto Nastaliq Urdu Variable'`, wght 400–700 |
| @fontsource/noto-nastaliq-urdu | 5.3.1 | 2026-12-06 | OFL-1.1 | family `'Noto Nastaliq Urdu'`, static 400/500/600/700 |
| @fontsource-variable/noto-naskh-arabic | 5.3.1 | — | OFL-1.1 | family `'Noto Naskh Arabic Variable'`, wght 400–700 |
| @fontsource/noto-naskh-arabic | 5.3.1 | — | OFL-1.1 | family `'Noto Naskh Arabic'` |

### PWA / testing / monitoring

| Package | Version | Published | Licence | Peer deps / engines |
|---|---|---|---|---|
| vite-plugin-pwa | 2.0.0 | 2026-10-03 | MIT | peer `vite ^3.1…^8`, `workbox-build ^7.4.1`, `workbox-window ^7.4.1`, optional `@vite-pwa/assets-generator ^1 || ^2`; Node `>=20.19.0` |
| workbox-* (build, window, routing, strategies, expiration, cacheable-response, range-requests, precaching) | 7.4.1 | 2026-05-04 | MIT | workbox-build Node `>=20` |
| vitest (+ @vitest/ui, coverage-v8, browser, browser-playwright) | 5.1.2 | 2026-11-25 | MIT | peer `vite ^6.4.0 || ^7 || ^8`, `@types/node ^22 || >=24`; Node `^22.12.0 || ^24 || >=26`; all `@vitest/*` must be the identical version |
| jsdom / happy-dom | 31.3.0 / 21.0.4 | 2026-12-13 | MIT | jsdom Node `^22.22.2 || ^24.15.0 || >=26` |
| @testing-library/react | 16.3.3 | — | MIT | peer `react ^18 || ^19`, `@testing-library/dom ^10` |
| @testing-library/jest-dom | 8.0.0 | 2026-11-19 | MIT | peer `vitest >=5 <6`, `@testing-library/dom >=10 <11` |
| @testing-library/user-event | 14.6.15 | — | MIT | |
| msw | 3.0.11 | 2026-12-15 | MIT | peer `typescript >=5.9.x`, `vite >=6`; Node `>=22.12` |
| @playwright/test | 1.66.0 | 2026-12-10 | Apache-2.0 | Node `>=20` |
| @sentry/react, @sentry/browser, @sentry/vite-plugin | 11.27.0 | 2026-12-11 | MIT | @sentry/react peer `react 17.x || 18.x || 19.x`, `react-router 6.x || 7.x || 8.x` (optional); dist-tag `v10` = 10.78.1 |
| eslint | 10.17.0 | 2026-12-11 | MIT | Node `^20.19 || ^22.13 || >=24` |
| typescript-eslint | 8.76.0 | 2026-12-14 | MIT | peer `eslint ^8.57 || ^9 || ^10`, **`typescript >=4.8.4 <6.1.0`** |
| eslint-plugin-react-hooks | 7.1.1 | — | MIT | peer eslint up to `^10` |

### Collaboration

| Package | Version | Published | Licence | Peer deps |
|---|---|---|---|---|
| yjs | 13.6.33 | 2026-09-23 | MIT | v14 is still pre-release (`beta` = 14.0.0-16) — do not use |
| y-protocols | 1.0.7 | 2025-12-16 | MIT | peer `yjs ^13.0.0` |
| y-indexeddb | 9.0.12 | 2023-11-02 | MIT | peer `yjs ^13.0.0` |
| @hocuspocus/server, provider, extension-database, extension-redis, extension-logger, extension-throttle | 4.10.0 | 2026-12-07 | MIT | peer `yjs ^13.6.8`, `y-protocols ^1.0.6`; server Node `>=22`; extension-redis depends on `ioredis ~5.6.1` |
| y-websocket (client provider) | 3.1.0 | 2026-08-06 | MIT | peer `yjs ^13.5.6` |
| @y/websocket-server | 0.1.5 | 2026-02-18 | MIT | reference server split out of y-websocket v2 |
| @y/redis | 0.1.6 | — | **AGPL-3.0 OR PROPRIETARY** | avoid |

### Export / import

| Package | Version | Published | Licence | Notes |
|---|---|---|---|---|
| jspdf | 4.2.1 | 2026-03-17 | MIT | optional deps: `html2canvas`, `dompurify`, `canvg`, `core-js` |
| pdf-lib | 1.17.1 | **2021-11-06** | MIT | unmaintained |
| @cantoo/pdf-lib | 2.11.1 | 2026-09-15 | MIT | maintained fork; peer `html-entities >=2.3.2` |
| mediabunny | 1.66.7 | 2026-12-10 | **MPL-2.0** | zero deps; types need TS >= 5.7 |
| mp4-muxer / webm-muxer | 5.2.2 / 5.1.4 | 2025-07-02 | MIT | **deprecated** → mediabunny |
| @tmcw/togeojson | 7.1.4 | 2026-11-16 | BSD-2-Clause | ESM + CJS, no runtime deps listed |
| papaparse (+ @types/papaparse) | 5.7.2 / 5.5.3 | 2026-12-14 | MIT | no deps |
| shpjs | 6.2.0 | 2025-09-30 | MIT | deps `but-unzip`, `parsedbf`, `proj4` |
| shapefile (mbostock) | 0.6.6 | old | BSD-3-Clause | streaming alternative for server side |
| geotiff | 3.0.5 | 2026-03-11 | MIT | v3 has breaking changes vs v2; `beta` = 3.1.0-beta.0 |
| @types/geojson | 7946.0.16 | — | MIT | |

(Related, owned by the map research area: `cesium@1.148.1` Apache-2.0, Node `>=22`; `resium@1.29.0` peer `cesium 1.x`, `react >=18.2`; `vite-plugin-static-copy@4.1.1` peer `vite ^6 || ^7 || ^8`; `vite-plugin-cesium@1.2.23` peer `vite >=2.7.1`.)

### Peer-compatibility check of the recommended set

All satisfied simultaneously with **Node 24 LTS (>= 24.15), React 19.3.1, Vite 8.4.3, TypeScript 6.0.3**:

- react-router 8 (`react >=19.2.7`) ✔; @sentry/react 11 (`react 19.x`, `react-router 8.x`) ✔; TanStack Query 5 / zustand 5 / radix-ui / lucide / testing-library (`^19`) ✔.
- @vitejs/plugin-react 6 (`vite ^8`), @tailwindcss/vite 4.3 (`^8`), vite-plugin-pwa 2 (`^8`), vitest 5 (`^8`), msw 3 (`vite >=6`) ✔.
- typescript-eslint 8.76 (`typescript <6.1.0`) ✔ with 6.0.3, ✘ with 7.0.2. i18next 27 / msw 3 / mediabunny types accept TS 6.
- Hocuspocus 4.10 (`yjs ^13.6.8`, `y-protocols ^1.0.6`) ✔ with yjs 13.6.33 / y-protocols 1.0.7; y-indexeddb ✔.
- vite-plugin-pwa 2 ↔ workbox 7.4.1 ✔.

---

## 2. TypeScript

- **7.0.2** (2026-07-08): native compiler. Verified from the tarball: `bin` is only `tsc` (no `tsserver`), `exports["."]` is `./lib/version.cjs`; experimental API lives under `typescript/unstable/*`. The archived staging repo README lists "API: not ready". `@typescript/typescript6@6.0.2` exists and ships a `tsc6` binary for side-by-side use.
- **6.0.3** (2026-04-16): transition release, "API compatible with TypeScript 5.9". Deprecations can be silenced with `"ignoreDeprecations": "6.0"`, but TS 7 does not support any deprecated option.
- TS 6 default changes (from the 6.0 release notes): `strict: true`; `module: esnext`; `target` = current-year ES (es2025); `noUncheckedSideEffectImports: true`; `libReplacement: false`; `rootDir` defaults to `.`; `types` defaults to `[]`; `dom` lib now includes `dom.iterable`.
- Deprecated in 6 / removed in 7: `baseUrl`, `moduleResolution node|node10|classic`, `target es5`, `downlevelIteration`, `module amd|umd|systemjs`, `outFile`, `esModuleInterop false`, `alwaysStrict false`, `asserts` import keyword.
- TS 7 intentional behaviour differences (JS/JSDoc handling, `.d.ts` emit from JS) are listed in `CHANGES.md` of microsoft/typescript-go. Not relevant for a TS-only codebase.
- UNVERIFIED: the official 7.0 announcement text (devblogs.microsoft.com unreachable); statement that a stable programmatic API arrives in 7.1 comes from third-party write-ups only.

Sources: https://www.npmjs.com/package/typescript · https://github.com/microsoft/TypeScript-Website/blob/v2/packages/documentation/copy/en/release-notes/TypeScript%206.0.md · https://github.com/microsoft/typescript-go · https://typescript-eslint.io/users/dependency-versions

## 3. Vite 8, React plugin, React 19.3

- Vite 8 uses **Rolldown + Oxc** instead of Rollup + esbuild. `optimizeDeps.esbuildOptions` and the `esbuild` option are deprecated (auto-converted to `optimizeDeps.rolldownOptions` / `oxc`). `esbuild` is now an optional peer (`^0.27 || ^0.28`).
- Default `build.target` (`'baseline-widely-available'`): Chrome 111, Edge 111, Firefox 114, Safari 16.4.
- Oxc cannot lower native decorators yet (use `@rolldown/plugin-babel` if ever needed).
- `@vitejs/plugin-react@6` requires Vite 8; Babel is no longer built in (React Compiler is opt-in through `@rolldown/plugin-babel` + `babel-plugin-react-compiler@1.0.0`).
- Gotcha for Cesium: Rollup-specific plugins/options must be Rolldown-compatible; check the map research doc for the static-asset copy approach.

Sources: https://vite.dev/guide/migration (source: https://github.com/vitejs/vite/blob/main/docs/guide/migration.md) · https://www.npmjs.com/package/@vitejs/plugin-react

## 4. Tailwind CSS 4.3 + shadcn/ui + Radix

### Tailwind v4 with Vite (exact setup, from shadcn's Vite guide and the `@tailwindcss/vite` README)

```bash
npm install tailwindcss @tailwindcss/vite
```
```ts
// vite.config.ts
import tailwindcss from "@tailwindcss/vite"
import react from "@vitejs/plugin-react"
export default defineConfig({ plugins: [react(), tailwindcss()] })
```
```css
/* src/index.css */
@import "tailwindcss";
```

- No `tailwind.config.js` and no PostCSS needed; theme is CSS-first (`@theme`, `@theme inline`, `@utility`, `@variant`, `@plugin`).
- Browser floor: Safari 16.4, Chrome 111, Firefox 128 (relies on `@property`, `color-mix()`).
- RTL: `rtl:` and `ltr:` variants exist. Logical utilities to prefer over `ml-/pl-/left-`: `ms-*`, `me-*`, `ps-*`, `pe-*`, `start-*`, `end-*`, `text-start`, `text-end`, `border-s-*`, `border-e-*`, `rounded-s-*`, `rounded-e-*`. Added in 4.2.0 (2026-02-18): `pbs-*`/`pbe-*`, `mbs-*`/`mbe-*`, `border-bs-*`/`border-be-*`, `inline-*`/`block-*` sizing. Added in 4.3.0 (2026-05-08): `scrollbar-*`, `zoom-*`, `tab-*`, `@container-size`.
- UNVERIFIED: the tailwindcss.com install page itself (host unreachable); the snippet above is taken from shadcn's official Vite guide.

### shadcn CLI 4.24.1 (verified from the docs source in shadcn-ui/ui)

- Commands: `init` (alias `create`), `add`, `apply`, `preset`, `migrate`, plus registry/MCP tooling.
- New project: `npx shadcn@latest init -t vite` (templates: `next, vite, start, react-router, laravel, astro`). Flags we need: `-b, --base <base>` (`base` | `radix` | `aria`), `--rtl`, `--monorepo`, `-p, --preset`, `--css-variables`.
- Recommended for us: `npx shadcn@latest init -t vite -b radix --rtl` → `components.json` gets `"rtl": true` and a `radix-nova`-family style.
- **Unified Radix package: yes.** Component docs install `radix-ui` (single package) and `npx shadcn@latest migrate radix` converts older `@radix-ui/react-*` imports. Other migrations: `cn`, `icons`, `base-color`, `rtl`.
- The CLI default base in the docs examples is **Base UI** (`base-nova`); Radix must be chosen explicitly with `-b radix`.
- CSS entry shown by shadcn for Vite: `@import "tailwindcss"; @import "tw-animate-css"; @import "shadcn/tailwind.css";` (the `shadcn` npm package exports `./tailwind.css`).
- Existing-project path alias: shadcn doc says add `baseUrl` + `paths` — see blocker B2 (omit `baseUrl`).

### RTL in shadcn/Radix

- With `rtl: true`, the CLI rewrites physical classes to logical ones on `add` (`left-*` → `start-*`, `slide-in-from-right` → `slide-in-from-end`, icons get `rtl:rotate-180`). Only for the new styles created via `shadcn create/init`.
- `npx shadcn@latest add direction` adds `components/ui/direction.tsx`, exporting `DirectionProvider` (prop `direction="rtl" | "ltr"`) and `useDirection()`; it wraps Radix's DirectionProvider from `radix-ui`.
- Also set `<html lang="ur" dir="rtl">`; switch both `dir` and the provider prop on language change.
- Not auto-migrated: Calendar, Pagination, Sidebar (manual RTL steps in each component doc).
- Gotcha: `tw-animate-css` logical slide utilities are broken (issue Wombosvideo/tw-animate-css#67); pass `dir="rtl"` on portalled content (`PopoverContent`, `TooltipContent`, …).

Sources: https://ui.shadcn.com/docs/installation/vite · https://ui.shadcn.com/docs/cli · https://ui.shadcn.com/docs/rtl · https://ui.shadcn.com/docs/rtl/vite · https://www.radix-ui.com/primitives/docs/utilities/direction-provider · https://github.com/tailwindlabs/tailwindcss/blob/main/CHANGELOG.md · https://tailwindcss.com/docs/upgrade-guide

## 5. i18n (English + Urdu, RTL)

**Choice: i18next 27 + react-i18next 18** (most widely used, typed keys, lazy namespaces, both published within the last month). Lingui 6 (`@lingui/core@6.13.0`) exists but needs a compile step and was not evaluated further.

- APIs: `i18next.use(initReactI18next).init({...})`, `useTranslation(ns)`, `<Trans>`, `i18n.changeLanguage('ur')`, `i18n.dir(lng)` → `'rtl' | 'ltr'` (use it to drive `<html dir>` and `DirectionProvider`). Plugins: `i18next-browser-languagedetector`, `i18next-http-backend` (default load path `/locales/{{lng}}/{{ns}}.json`).
- **i18next 27 breaking defaults** (must be set deliberately):
  - `fallbackLng` now defaults to `false` (was `['dev']`) → set `fallbackLng: 'en'`.
  - `returnEmptyString` now `false` (empty strings fall back).
  - types: `strictInterpolationChecks` defaults to `true`.
  - `/` is no longer HTML-escaped; logger and post-processors are per instance; unsafe language codes are refused unless listed in `supportedLngs` → set `supportedLngs: ['en', 'ur']`.
- **react-i18next 18**: requires i18next >= 27.0.1 and React >= 18; `Trans` re-renders on language change by itself; `icu.macro` removed.
- Urdu plurals/numbers: use `Intl` (`Intl.NumberFormat('ur-PK')`, `Intl.DateTimeFormat`) via i18next's built-in formatter; `i18next-icu` only if ICU MessageFormat is wanted.

### Urdu fonts (all SIL OFL 1.1, self-hosted through Fontsource, no Google Fonts request)

| Font | Import | CSS family | Arabic-subset woff2 size | Use |
|---|---|---|---|---|
| Noto Nastaliq Urdu (variable) | `@fontsource-variable/noto-nastaliq-urdu` | `'Noto Nastaliq Urdu Variable'` | **239 KB** | Culturally expected Urdu style; headings, labels, reading text |
| Noto Naskh Arabic (variable) | `@fontsource-variable/noto-naskh-arabic` | `'Noto Naskh Arabic Variable'` | 94 KB | Dense UI (tables, small controls, map labels) where Nastaliq's tall line height hurts |

- Subsets shipped per package: `arabic`, `latin`, `latin-ext` (Naskh also `math`, `symbols`); per-subset files with `unicode-range`, so Latin users never download the Arabic file. Static packages allow `@fontsource/noto-nastaliq-urdu/arabic-400.css` style imports.
- Gotchas: Nastaliq needs generous `line-height` (about 2+) and must not be letter-spaced or truncated tightly; precache the woff2 files in the service worker; Cesium labels render to canvas, so the font must be loaded (`document.fonts.load(...)`) before label creation, and complex-script shaping in Cesium labels should be tested (owned by the map research area).

Sources: https://github.com/i18next/i18next/blob/master/CHANGELOG.md · https://www.i18next.com/misc/migration-guide · https://react.i18next.com/latest/migrating-v17-to-v18 · https://fontsource.org/fonts/noto-nastaliq-urdu · https://fontsource.org/fonts/noto-naskh-arabic

## 6. State, data, routing

- **zustand 5.1.0**: `create`, `createStore`, `useStore`, middleware `persist`, `devtools`, `subscribeWithSelector`, `immer`; `useShallow` from `zustand/react/shallow`. Keep the Cesium `Viewer` out of React state; store plain camera/layer state.
- **@tanstack/react-query 5.108.7**: `QueryClient`, `QueryClientProvider`, `useQuery`, `useMutation`, `useInfiniteQuery`, `useSuspenseQuery`, `queryOptions`. v5 uses a single object argument and `gcTime` (not `cacheTime`). Offline persistence available via `@tanstack/react-query-persist-client@5.108.7` (peer `@tanstack/react-query ^5.108.7`).
- **react-router 8.5.4** (v8.0.0 released 2026-06-17): three modes — Declarative (`<BrowserRouter>`), Data (`createBrowserRouter` + `<RouterProvider>` from `react-router/dom`), Framework (`@react-router/dev` Vite plugin). For a Cesium SPA use **Data mode**. v8 changes: ESM-only, `react-router-dom` removed, middleware always on (`context` is a `RouterContextProvider`), all `future.v8_*` flags are defaults, yearly majors (v9 planned ~mid-2027).

Sources: https://github.com/remix-run/react-router/blob/main/CHANGELOG.md · https://reactrouter.com/start/modes · https://github.com/pmndrs/zustand · https://tanstack.com/query/latest

## 7. PWA: vite-plugin-pwa 2.0.0 + Workbox 7.4.1

- Plugin options (verified in `dist/index.d.ts`): `strategies: 'generateSW' | 'injectManifest'`, `registerType: 'prompt' | 'autoUpdate'`, `workbox: {...}`, `injectManifest: {...}`, `manifest`, `devOptions`, `includeAssets`. Virtual modules: `virtual:pwa-register`, `virtual:pwa-register/react` (`useRegisterSW`). The build **fails** if a precache file exceeds `maximumFileSizeToCacheInBytes` (Workbox default 2 MiB — UNVERIFIED number) → exclude Cesium's `Workers/Assets` from precache or raise the limit.
- `generateSW` runtime caching entry shape: `{ urlPattern, handler, method?, options: { cacheName, expiration: { maxEntries, maxAgeSeconds }, cacheableResponse: { statuses: [0, 200] }, backgroundSync, rangeRequests } }`; handlers `'CacheFirst' | 'CacheOnly' | 'NetworkFirst' | 'NetworkOnly' | 'StaleWhileRevalidate'`.
- `injectManifest` (custom SW): `precacheAndRoute(self.__WB_MANIFEST)`; classes `CacheFirst`, `StaleWhileRevalidate`, `NetworkFirst` (workbox-strategies), `ExpirationPlugin({ maxEntries, maxAgeSeconds, purgeOnQuotaError, matchOptions })`, `CacheableResponsePlugin`, `RangeRequestsPlugin`, `registerRoute`.
- UNVERIFIED: the 2.0.0 release notes (GitHub releases page returned 403; docs change-log page has no 2.0 entry). Peer ranges and option types above are from the published package.

### Recommended tile-caching strategy

| Resource | Strategy | Notes |
|---|---|---|
| App shell (JS/CSS/HTML, fonts) | precache | versioned by build hash |
| Cesium `Workers/`, `Assets/`, `ThirdParty/` | runtime `CacheFirst`, own cache | too large/numerous for precache |
| Raster/vector/terrain tiles (self-hosted, versioned URL) | `CacheFirst` + `ExpirationPlugin` (`maxEntries` cap, `maxAgeSeconds`, `purgeOnQuotaError: true`) | put a dataset version in the URL so expiry is safe |
| Style JSON, tilesets (`tileset.json`), layer metadata | `StaleWhileRevalidate` | |
| API GETs | `NetworkFirst` with timeout | |
| Live feeds / WebSocket | not cached | |
| Mutations while offline | `NetworkOnly` + `backgroundSync` | |
| PMTiles / COG via HTTP Range | needs `RangeRequestsPlugin` and a full cached file; otherwise leave uncached | range responses (206) are not cacheable by default |

- Serve tiles **same-origin or with CORS** (`crossorigin` + `Access-Control-Allow-Origin`). Opaque (no-CORS) responses can only be cached with status 0 and browsers pad their accounted size (MDN: "browsers voluntarily pad the size of the cross-origin data"; exact padding amount UNVERIFIED).
- Explicit "download region for offline" is better done by the app writing tiles to Cache Storage/OPFS with progress UI than by passive runtime caching.

### Storage limits (MDN "Storage quotas and eviction criteria")

| Browser | Per-origin quota | Eviction |
|---|---|---|
| Chrome / Edge (Chromium) | up to **60% of total disk**, best-effort and persistent alike; browser as a whole uses at most 80% | LRU by origin under storage pressure; persistent origins skipped |
| Firefox | best-effort: smaller of **10% of total disk or 10 GiB** (group limit per site); persistent: 50% of disk, capped at 8 TiB | LRU; persistence prompts the user |
| Safari / WebKit (macOS 14, iOS 17+) | browser apps and Home-Screen web apps: about **60% of disk** per origin; embedded WebViews about 15%; overall cap 80% / 20%; cross-origin frames about 1/10 of parent | LRU, plus **proactive eviction: script-created data deleted after 7 days of browser use without user interaction** when tracking prevention is on |
| Web Storage (all) | 5 MiB localStorage + 5 MiB sessionStorage | — |

APIs: `navigator.storage.estimate()`, `navigator.storage.persist()`, `navigator.storage.persisted()`; writes over quota throw `QuotaExceededError`. Call `persist()` after the user opts in to offline maps; on iOS, tell users to install to the Home Screen.

Sources: https://www.npmjs.com/package/vite-plugin-pwa · https://vite-pwa-org.netlify.app/workbox/generate-sw (source: https://github.com/vite-pwa/docs) · https://developer.chrome.com/docs/workbox · https://developer.mozilla.org/en-US/docs/Web/API/Storage_API/Storage_quotas_and_eviction_criteria

## 8. Testing

- **Vitest 5.1.2** — notable v5 changes (migration guide): `clearMocks` is `true` by default; **unawaited async assertions fail the test**; `expect.poll` fails on timeout; `test.sequential`/`describe.sequential` removed; hoisted `vi.mock` must be top level; browser locators strict by default; `browser.api` replaced by top-level `api`; reports go to `.vitest/`; config files are not looked up from parent directories; inline projects inherit root config. Browser mode provider package: `@vitest/browser-playwright@5.1.2` (peer `playwright *`). `V4` dist-tag = 4.1.12 if a fallback is needed.
- `@testing-library/jest-dom@8.0.0` peers `vitest >=5 <6` (import `@testing-library/jest-dom/vitest`).
- jsdom/happy-dom have no WebGL: unit-test logic around Cesium with mocks; test the globe in Playwright.
- **Playwright 1.66.0**: `@playwright/test`, `npx playwright install --with-deps`. For WebGL in CI use Chromium with software GL flags (exact flag set to be confirmed during implementation — UNVERIFIED), and `expect(page).toHaveScreenshot()` with a tolerance for canvas output.
- `msw@3.0.11` for API mocking (note peer `vite >=6`, `typescript >=5.9`).

Sources: https://vitest.dev/guide/migration (source: https://github.com/vitest-dev/vitest/blob/main/docs/guide/migration/index.md) · https://playwright.dev/docs/release-notes

## 9. Error monitoring: Sentry SDK 11 and GlitchTip

- `@sentry/react@11.27.0`: `Sentry.init({ dsn, integrations, tracesSampleRate, ... })`, `Sentry.ErrorBoundary`, `Sentry.reactErrorHandler` (React 19 root `onUncaughtError`/`onCaughtError`), `browserTracingIntegration`, `replayIntegration`. Router integrations exported: `reactRouterV6BrowserTracingIntegration`, `reactRouterV7BrowserTracingIntegration`, `wrapCreateBrowserRouterV6/V7` — **no `V8`-named export** although the peer range allows `react-router 8.x` (use the V7 one; behaviour with RR 8 UNVERIFIED).
- **v11 breaking changes** (MIGRATION.md):
  - Span streaming is default; `beforeSendTransaction` and `ignoreTransactions` no-op. Opt out with `traceLifecycle: 'static'`.
  - `sendDefaultPii` replaced by `dataCollection`; **unset now collects `userInfo`, `cookies`, HTTP headers and all HTTP bodies**. Set it explicitly (`userInfo: false, cookies: false, httpBodies: [] …`).
  - Minimums: Node 20.19, TS 5.0.4, React 17, Safari 15. Officially compatible with self-hosted Sentry **>= 26.4.2**.
- Source maps: `@sentry/vite-plugin@11.27.0` (Vite 8/Rolldown compatibility not tested here — UNVERIFIED).

### Pricing

| Service | Free | Paid | Source quality |
|---|---|---|---|
| Sentry SaaS | Developer: 1 user, 5,000 errors/month | Team from $26/month (annual billing; 50,000 errors), Business from $80/month | **UNVERIFIED** — third-party aggregators only (sentry.io unreachable); one source quotes $29 |
| Sentry self-hosted | free (FSL licence, heavy stack) | — | UNVERIFIED licence detail |
| GlitchTip hosted | up to 1,000 events/month, $0 | $15/month up to 100k events; $50/month up to 500k; $250/month up to 3M | glitchtip.com/pricing via search snippet |
| GlitchTip self-hosted | free, open source (MIT per third-party source — UNVERIFIED) | — | |

### GlitchTip compatibility (all **UNVERIFIED** — glitchtip.com unreachable, third-party reports)

- GlitchTip states it "attempts to maintain compatibility" with Sentry's open-source SDKs (best effort).
- Reported with SDK 11.x: errors ingest fine; performance data missing unless `traceLifecycle: 'static'` (GlitchTip reads classic transactions only); no Session Replay; no debug-ID/artifact-bundle sourcemap flow (legacy release-based upload only); uptime checks and transactions count toward the event quota.
- Latest GlitchTip version: not found.
- Recommendation: decide the backend first. With GlitchTip, either pin `@sentry/react@10.78.1` or run 11.x with `traceLifecycle: 'static'`, explicit `dataCollection`, no Replay, and an ingestion smoke test in CI.

Sources: https://github.com/getsentry/sentry-javascript/blob/develop/MIGRATION.md · https://www.npmjs.com/package/@sentry/react · https://glitchtip.com/pricing · https://sentry.io/pricing/

## 10. Real-time collaboration (shared annotations + cursors)

**Choice: Yjs 13.6.33 + Hocuspocus 4.10.0** (`@hocuspocus/server` in our Node backend, `@hocuspocus/provider` in the browser).

Why over plain y-websocket: y-websocket 3.x is now only the client provider; the server is the minimal reference `@y/websocket-server@0.1.5` (LevelDB persistence, no auth hooks), and its scalable sibling `@y/redis` is AGPL/proprietary. Hocuspocus is MIT, actively released (4.10.0 on 2026-12-07), and ships auth hooks, Postgres-friendly persistence and Redis fan-out, which match our PostGIS + Redis stack.

- Server (`import { Server } from '@hocuspocus/server'`): `new Server({ port, extensions, ...hooks })`, `server.listen()`. Hooks (from `.d.ts`): `onConfigure`, `onListen`, `onUpgrade`, `onRequest`, `onConnect`, `onAuthenticate`, `onTokenSync`, `onCreateDocument`, `onLoadDocument`, `onChange`, `onStoreDocument`, `onAwarenessUpdate`, `onDisconnect`, `onDestroy`. Also `Hocuspocus`, `DirectConnection` (server-side edits).
- Extensions: `@hocuspocus/extension-database` (`new Database({ fetch, store })` → store the Yjs binary update as `bytea` in Postgres), `@hocuspocus/extension-redis` (multi-instance sync, uses `ioredis ~5.6.1` + redlock), `extension-logger`, `extension-throttle`.
- Client: `new HocuspocusProvider({ url, name, document, token, awareness?, onSynced, onAwarenessUpdate, onAuthenticationFailed })`; `token` may be a string or (async) function. Shared socket via `HocuspocusProviderWebsocket` (`websocketProvider`) to multiplex several documents.
- Cursors/presence: Yjs **Awareness** (`provider.awareness.setLocalStateField('cursor', { lon, lat, height, name, color })`, `awareness.on('change', …)`); throttle pointer updates (about 10–20 Hz) and send geographic coordinates, not screen pixels. v4 adds a `sessionAwareness` option and awareness de-duplication.
- Offline: `y-indexeddb@9.0.12` (`new IndexeddbPersistence(name, doc)`); last published 2023 but stable.
- v4 changes vs v3 (changelog): Node >= 22; WebSocket layer moved to `crossws` (Node, Bun, Deno, uWebSockets); `onLoadDocument` may return a Yjs update (`Uint8Array`) or a `Y.Doc`; store hooks fire on any document change; SQLite extension moved to `better-sqlite3`; generic `Context` typing.
- Data model suggestion: one Y.Doc per map project; `Y.Map<featureId, Y.Map>` for GeoJSON features; persist a snapshot to PostGIS on `onStoreDocument` (debounced) for querying.
- Hosted alternative: Tiptap Collab (pricing not researched — UNVERIFIED).

Sources: https://github.com/ueberdosis/hocuspocus/blob/main/CHANGELOG.md · https://tiptap.dev/docs/hocuspocus/introduction · https://github.com/yjs/y-websocket · https://github.com/yjs/y-websocket-server · https://docs.yjs.dev/api/about-awareness

## 11. Client-side export

### PDF

- **jsPDF 4.2.1** (MIT) for "map snapshot + legend + title" reports: `new jsPDF({ orientation, unit, format })`, `doc.addImage(dataUrlOrCanvas, 'PNG', x, y, w, h)`, `doc.text`, `doc.addPage`, `doc.save(name)` / `doc.output('blob')`. `doc.html()` needs optional `html2canvas` (+ `dompurify` for string input), loaded dynamically. v4 restricts local file reads under Node (`allowFsRead` / Node permission flags) — irrelevant in the browser.
- **Urdu text in PDFs is the hard part**: neither jsPDF nor pdf-lib does Nastaliq shaping reliably (UNVERIFIED in detail). Safest approach: render Urdu blocks with the browser (DOM → canvas, or draw onto a 2D canvas with the loaded font) and embed as images; or generate PDFs server-side with headless Chromium (Playwright `page.pdf()`).
- **@cantoo/pdf-lib 2.11.1** (MIT; maintained fork, same API as pdf-lib plus `drawSvg`, `encrypt()`) if we need to merge/stamp existing PDFs. Original `pdf-lib` is frozen at 1.17.1 (2021).
- Canvas capture gotcha: read the Cesium canvas in the same frame as a render (`scene.render()` then `canvas.toBlob`/`toDataURL`), or create the viewer with `preserveDrawingBuffer: true` (performance cost). Tiles must be CORS-clean or the canvas is tainted.

### Video of the WebGL canvas

| Option | Output | Support | Verdict |
|---|---|---|---|
| **mediabunny 1.66.7** (WebCodecs) | MP4 (H.264/AVC etc.), WebM, MKV, MOV | needs `VideoEncoder`: Chrome 94+, Firefox 130+ desktop (**not Firefox Android**), Safari 16.4+ (MDN browser-compat-data) | **Primary**: frame-accurate, deterministic offline render of camera fly-throughs |
| `MediaRecorder` + `canvas.captureStream(fps)` | WebM everywhere; MP4 in Safari and newer Chrome | MediaRecorder: Chrome 47, Firefox 25, Safari 14.1 | **Fallback**: real-time only, variable frame timing; exact Chrome version for `video/mp4` UNVERIFIED — always feature-detect with `MediaRecorder.isTypeSupported()` |
| mp4-muxer / webm-muxer | — | — | deprecated, do not adopt |

mediabunny API (from its README and `.d.ts`):

```js
import { Output, Mp4OutputFormat, BufferTarget, CanvasSource, Quality } from 'mediabunny';
const output = new Output({ format: new Mp4OutputFormat(), target: new BufferTarget() });
const videoSource = new CanvasSource(canvas, { codec: 'avc', bitrate: new Quality('high') });
output.addVideoTrack(videoSource);
await output.start();
// per frame: render the scene, then add the frame with explicit timestamp/duration
await output.finalize();
const buffer = output.target.buffer;
```

Also available: `StreamTarget` (chunked writes for long videos), `WebMOutputFormat`, `MediaStreamVideoTrackSource`, `VideoSampleSource`, `EncodedVideoPacketSource`, helpers `canEncode`, `canEncodeVideo`, `getFirstEncodableVideoCodec`. Licence **MPL-2.0**: fine for closed-source use; only modifications to mediabunny's own files must be published. CSP note: it uses `blob:` workers. The exact per-frame method signature on `CanvasSource` should be read from mediabunny.dev during implementation (site unreachable here — UNVERIFIED).

Sources: https://github.com/Vanilagy/mediabunny · https://www.npmjs.com/package/mp4-muxer · https://github.com/mdn/browser-compat-data (api/VideoEncoder.json, api/MediaRecorder.json) · https://github.com/parallax/jsPDF · https://www.npmjs.com/package/@cantoo/pdf-lib

## 12. Parsing uploads

General rule: parse in a **Web Worker** for anything beyond a few MB; validate again server-side (never trust client-converted GeoJSON); normalise to EPSG:4326 before PostGIS insert.

| Format | Library | Exact API | Where | Gotchas |
|---|---|---|---|---|
| GeoJSON | none (`JSON.parse`) + `@types/geojson@7946.0.16` | — | browser + server | validate geometry and CRS (RFC 7946 = WGS84 lon/lat); large files block the main thread |
| KML (also GPX, TCX) | `@tmcw/togeojson@7.1.4` | `kml(doc, options?)`, `kmlGen`, `kmlWithFolders`, `gpx`, `gpxGen`, `tcx`, `tcxGen`; input is a DOM `Document` | browser: `new DOMParser().parseFromString(text, 'text/xml')`; server/worker: needs `@xmldom/xmldom` (no `DOMParser` in workers) | KMZ must be unzipped first (e.g. `fflate`); network links and most styling are not resolved; changelog in repo stops at 5.6.2, so 6.x/7.x breaking changes are UNVERIFIED |
| CSV | `papaparse@5.7.2` | `Papa.parse(file, { header: true, dynamicTyping: true, skipEmptyLines: true, worker: true, step, chunk, complete, error })`, `Papa.unparse` | browser (streams `File`), server | we must detect lat/lon (or WKT) columns ourselves; `worker: true` needs a CSP that allows blob workers |
| Shapefile | `shpjs@6.2.0` | `import shp from 'shpjs'`; `await shp(arrayBufferOfZip)` or `await shp({ shp, dbf, prj, cpg })` → GeoJSON reprojected to WGS84 via `proj4`; multiple layers in one zip → array, each with `fileName` | browser or server | loads everything in memory; needs `.prj` to reproject and `.cpg` for non-UTF-8 DBF (common in Pakistani datasets); for very large files do it server-side (GDAL/ogr2ogr or streaming `shapefile@0.6.6`) |
| GeoTIFF / COG | `geotiff@3.0.5` | `fromUrl(url)`, `fromUrls`, `fromArrayBuffer(buf)`, `fromBlob(file)`; `tiff.getImage()`, `image.getBoundingBox()`, `image.readRasters({ window, samples, interleave, pool })`, `image.readRGB()`, `new Pool()`, `writeArrayBuffer` | browser for preview/metadata; server for ingestion | **v3 breaking**: deferred tag reading (some metadata getters are now async, sync access via `getValue()`), `Pool` API changed (`pool.bindParameters`); `fromUrl` needs HTTP Range + CORS; large rasters should be converted to COG/tiles server-side (GDAL) rather than read fully in the browser |

Sources: https://github.com/placemark/togeojson · https://www.papaparse.com/docs · https://github.com/calvinmetcalf/shapefile-js · https://github.com/geotiffjs/geotiff.js (README "Migration Guide (v2 to v3)")

---

## 13. Recommended install set

```bash
# runtime
npm i react@19.3.1 react-dom@19.3.1 react-router@8.5.4 zustand@5.1.0 @tanstack/react-query@5.108.7 \
  radix-ui@1.8.4 lucide-react class-variance-authority clsx tailwind-merge tw-animate-css \
  i18next@27 react-i18next@18 i18next-browser-languagedetector i18next-http-backend \
  @fontsource-variable/noto-nastaliq-urdu @fontsource-variable/noto-naskh-arabic \
  yjs@13.6.33 y-protocols @hocuspocus/provider@4.10.0 y-indexeddb \
  @sentry/react@11.27.0 workbox-window@7.4.1 \
  jspdf@4.2.1 mediabunny@1.66.7 @tmcw/togeojson@7.1.4 papaparse@5.7.2 shpjs@6.2.0 geotiff@3.0.5

# dev
npm i -D typescript@~6.0.3 vite@8.4.3 @vitejs/plugin-react@6.3.1 tailwindcss@4.3.5 @tailwindcss/vite@4.3.5 \
  shadcn@4.24.1 vite-plugin-pwa@2.0.0 workbox-build@7.4.1 \
  vitest@5.1.2 @vitest/coverage-v8@5.1.2 jsdom @testing-library/react @testing-library/dom \
  @testing-library/jest-dom@8 @testing-library/user-event msw@3 @playwright/test@1.66.0 \
  eslint@10 typescript-eslint@8.76.0 eslint-plugin-react-hooks@7 @sentry/vite-plugin@11.27.0 \
  @types/react @types/react-dom @types/node @types/papaparse @types/geojson
```

Server side (backend research area owns the details): `@hocuspocus/server@4.10.0`, `@hocuspocus/extension-database`, `@hocuspocus/extension-redis`.

## 14. UNVERIFIED list

1. Official TypeScript 7.0 announcement content and the timing of a stable JS API (7.1?) — devblogs.microsoft.com unreachable.
2. vite-plugin-pwa 2.0.0 release notes / breaking changes — only package metadata and types verified.
3. Workbox `maximumFileSizeToCacheInBytes` default (2 MiB) and the size padding applied to opaque responses.
4. tailwindcss.com install page text (setup confirmed through shadcn's guide and package READMEs).
5. Sentry SaaS prices (third-party aggregators) and Sentry self-hosted licence.
6. Everything about GlitchTip beyond hosted price tiers: licence, latest version, behaviour with SDK 11 (span streaming, Replay, sourcemaps).
7. `reactRouterV7BrowserTracingIntegration` behaviour with react-router 8; `@sentry/vite-plugin` with Vite 8/Rolldown.
8. Chrome version that added `video/mp4` to MediaRecorder; Firefox MP4 recording status.
9. mediabunny per-frame `CanvasSource` method signature and options (docs site unreachable; class names verified from `.d.ts`).
10. @tmcw/togeojson 6.x/7.x breaking changes (repo changelog ends at 5.6.2).
11. Urdu/Nastaliq shaping quality in jsPDF and pdf-lib; Cesium label shaping.
12. Playwright Chromium flags for WebGL in CI.
13. Tiptap Collab (hosted Hocuspocus) pricing.
