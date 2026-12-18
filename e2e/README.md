# End-to-end tests

Playwright tests that drive the real app in Chromium, in two profiles: a
desktop window (`chromium`) and a 360 px wide phone (`phone`).

They run against the **built production stack** (the same images and Caddy
configuration that are deployed), started as a throwaway Compose project named
`pk3d-e2e` with test-only settings from [`stack.env`](stack.env). Its
secrets are published, so they all contain `e2e-only`, and the stack sets
`PK3D_TEST_STACK=true` to let them through: anywhere else, a production
program refuses to start with such a secret.

The map needs WebGL. Headless Chromium draws it in software (the flags are in
`playwright.config.ts`), which is slow, so the map tests wait for states, never
for fixed times, and say nothing about speed on a real GPU or phone.

## Map data for the tests

The real tiles are tens of gigabytes and are never committed. The stack
therefore mounts a small **test fixture**, [`fixtures/mapdata`](fixtures/mapdata)
(about 3 MB): a coarse world, real terrain above K2 base camp and Karachi down
to level 10, relief to zoom 2, and a coarse OpenStreetMap extract with a subset
of the fonts. `stack:up` copies it to `e2e/.mapdata` and adds empty glyph
ranges (`scripts/prepare-mapdata.mjs`). It goes through the same Caddy routes,
tile renderer, API checks and browser code as real data, and is good for
nothing else. Regenerate it from built data with `node e2e/fixtures/build.mjs`
when a pipeline's output format changes.

To run the same tests against the real tiles under `data/`:

```sh
PK3D_DATA_DIR="$PWD/data" pnpm --filter @pk3d/e2e stack:up
pnpm e2e
```

The tests ask the server what it has (`GET /api/map/config`) and adapt: a test
that needs something this stack has not built is reported as skipped, with the
reason, rather than failing or pretending.

## Run

From the repository root:

```sh
pnpm --filter @pk3d/e2e stack:build   # build the images (first time, and after code changes)
pnpm --filter @pk3d/e2e stack:up      # start, wait for health, seed the test administrator
pnpm e2e                              # run the tests
pnpm --filter @pk3d/e2e stack:down    # stop and delete the stack and its data
```

The stack listens on http://localhost:8080. A failed test leaves a trace,
screenshot and video in `e2e/test-results/`; `pnpm --filter @pk3d/e2e report`
opens the HTML report.

The first time, Playwright needs its browser:
`pnpm --filter @pk3d/e2e exec playwright install chromium`. To use a Chromium
that is already on the machine instead, set `PLAYWRIGHT_CHROMIUM_EXECUTABLE` to
its path.

## Screenshots

`node e2e/scripts/screenshots.mjs <output directory>` signs in to the running
stack and photographs the real pages (English and Urdu, dark and light, desktop
and phone). The phase reports in `docs/phase-reports/` use it.

## Against another deployment

Set these and skip the `stack:*` commands (for example for `pnpm dev`):

```sh
E2E_BASE_URL=http://localhost:5173 \
E2E_ADMIN_EMAIL=you@example.org \
E2E_ADMIN_PASSWORD=... \
pnpm e2e
```

The tests create accounts (named `E2E ...`, addresses ending in
`@e2e.example.org`) and audit entries, and nothing deletes them: point the
tests only at a deployment where that is acceptable. The keys test expects at
least one provider key to be unset.

## What is covered

| File                  | Checks                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| --------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `auth.setup.ts`       | Signs in as the seeded administrator, creates a viewer, saves both sessions                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| `auth.spec.ts`        | Signed-out visitors are sent to the login page; the administrator signs in and out; a wrong password is refused                                                                                                                                                                                                                                                                                                                                                                                                 |
| `admin-users.spec.ts` | The administrator creates an editor, who can then sign in; duplicate email is rejected                                                                                                                                                                                                                                                                                                                                                                                                                          |
| `permissions.spec.ts` | A viewer is not offered the admin pages, cannot open them by address, and is refused by the API                                                                                                                                                                                                                                                                                                                                                                                                                 |
| `audit.spec.ts`       | The audit log shows sign-ins and account creation with the actor, and no password                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `language.spec.ts`    | Switching to Urdu makes the page right-to-left, and the choice survives a reload                                                                                                                                                                                                                                                                                                                                                                                                                                |
| `keys.spec.ts`        | `/settings/keys` shows "Add a key to enable" for every service without a key                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| `layout.spec.ts`      | No page scrolls sideways, in English and Urdu (the `phone` project is the one that matters)                                                                                                                                                                                                                                                                                                                                                                                                                     |
| `map.spec.ts`         | The map in a real browser: the canvas shows a picture (sampled pixels); switching basemap requests the other tiles; Satellite says "Add a key to enable" and the proxy answers 503; the exaggeration slider; elevation at K2 base camp and Karachi within real-world ranges; a copied link reopens the same view in a fresh browser; Back / Forward; Urdu mirroring; nothing off-screen on desktop and phone. Every test also fails on a console error, a Content-Security-Policy violation or a failed request |
| `harness.spec.ts`     | The browser itself launches and lays out right-to-left text                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
