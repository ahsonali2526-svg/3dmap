# engine

Reserved for the map engine (Phase 1). Nothing is implemented here yet.

This folder will be the only code in the app that imports `cesium`. It will
expose one typed `MapEngine` interface (fly to, set layer, set time, pick,
measure) that React components, the assistant's tools and the presentation
player all call (docs/ARCHITECTURE.md, section 4).

The route that will host it is the index route in `src/app/routes.tsx`, which
currently renders `features/map/map-placeholder.tsx`. That placeholder fills
the same full-bleed area under the top bar that the viewer will occupy.
