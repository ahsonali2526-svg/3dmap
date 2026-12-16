# engine

The map engine. `cesium-engine.ts` and `layers/` are the only code in the app
that imports `cesium`; everything else talks to the `MapEngine` interface in
`types.ts` (docs/ARCHITECTURE.md, section 4).

| File                | What it is                                                                                                                     |
| ------------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| `types.ts`          | `MapEngine`, `CameraView`, events, errors. No Cesium types leak out.                                                           |
| `index.ts`          | `loadMapEngine()`: fetches the engine chunk on demand (about 4 MB, 1.1 MB gzipped). Importing `@/engine` does not load Cesium. |
| `cesium-engine.ts`  | The CesiumJS 1.148 implementation (`CesiumWidget`, no `Viewer`, no ion).                                                       |
| `quality.ts`        | Quality tiers by device class, and the governor that steps down when the map stays slow while moving.                          |
| `view-math.ts`      | Scale, exaggeration and light arithmetic, unit-tested without WebGL.                                                           |
| `layer-registry.ts` | `LayerRegistry` and `LayerHost`: the seam for data layers.                                                                     |
| `layers/`           | Layer modules (none yet) and the registry instance.                                                                            |

## Adding a data layer (Phase 2)

1. Write `layers/<id>.ts` exporting a `LayerDefinition<CesiumLayerContext>`:
   `id`, `titleKey`, `badge`, optional `attribution`, and `mount(context)`
   returning `{ setOpacity, setOrder, setTime?, unmount }`.
2. Register it in `layers/index.ts`.
3. Put `{ id, opacity }` into the map store's `layers`. The URL (`l=`),
   the attribution control and `engine.setLayers` follow from that.

Imagery layers must be added above the basemap (the basemap occupies the
bottom one or two slots of `imageryLayers`). The engine draws on demand: call
`context.requestRender()` after any change.

## Things that are deliberate

- **Lighting is a fixed daytime light**, from the north-west of whatever the
  camera is over. The real sun arrives with the time slider in Phase 4.
- **Cesium's credit strip is not shown.** Attribution comes from
  `/api/map/config` and is drawn by `features/map/components/attribution.tsx`.
- **Imagery zoom is decoupled from the terrain quality setting** (see
  `#rebuildBasemap`), or lower tiers would blur map labels.
- **`pick()` heights are what is drawn**, which is coarse from far away. Use
  `sampleElevation()` for a figure shown to people.
- Runtime files (workers, star map) are copied to `/cesiumStatic` by
  `vite-plugin-static-copy` (see `vite.config.ts`); `Widgets/` is not copied.
