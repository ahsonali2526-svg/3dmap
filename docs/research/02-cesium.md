# 02 — CesiumJS 3D engine: research findings

Research date: 2026-12-15. Docs research only; no application code was written.

## How to read this file

Every claim carries one of three evidence levels:

- **[PKG]** — read directly from the published npm tarballs (`cesium@1.148.1`, `@cesium/engine@26.7.0`, `@cesium/widgets@16.3.3`): the bundled `Cesium.d.ts` type definitions and the JS source. This is the strongest evidence for API names.
- **[GH]** — read from a GitHub repository file (changelog, README, example config) or from the npm registry (`npm view`).
- **[SEARCH]** — taken from a web-search summary of an official page. The page itself could not be opened: `cesium.com` and `developers.google.com` are both outside this session's allowed network domains. Treat these as leads, not as verified facts.

Anything marked **UNVERIFIED** was not confirmed from a primary source. A consolidated list is in the last section.

---

## 1. Versions and release cadence

| Package | Latest stable | Published | Licence | Peer deps / engines |
| --- | --- | --- | --- | --- |
| `cesium` | 1.148.1 | 2026-12-02 | Apache-2.0 | `engines.node >=22.0.0` |
| `@cesium/engine` | 26.7.0 | 2026-12-02 | Apache-2.0 | — |
| `@cesium/widgets` | 16.3.3 | 2026-12-02 | Apache-2.0 | — |
| `@cesium/core` | 0.1.3 (new package, added in 1.146) | — | Apache-2.0 | — |
| `resium` | 1.29.0 | 2026-12-09 | MIT | `react >=18.2.0`, `react-dom >=18.2.0`, `cesium 1.x`; `engines.node >=20.19.0` |
| `vite` | 8.4.3 | 2026-12-14 | MIT | — |
| `react` | 19.3.1 | 2026-12-14 | MIT | — |
| `vite-plugin-static-copy` | 4.1.1 | 2026-06-06 | MIT | `vite ^6 \|\| ^7 \|\| ^8`; Node `^22 \|\| >=24` |
| `vite-plugin-cesium` | 1.2.23 | 2024-08-06 (stale) | MIT | `cesium ^1.95.0`, `vite >=2.7.1` |
| `deck.gl` | 9.4.2 (10.0.0-beta.1 on `master`) | 2026-12-14 | MIT | — |
| `cesium-wind-layer` | 0.10.1 | 2026-04-26 | MIT | `cesium ^1.127.0` |
| `cesium-mvt-imagery-provider` | 1.4.2 | 2025-05-20 | MIT | `cesium 1.x` |

All from `npm view` [GH].

**Cadence [GH, CHANGES.md]:** one minor release per month, on or about the first working day (1.137 on 2026-01-05 through 1.148 on 2026-12-01), with occasional `.1` patches (1.139.1, 1.148.1). 1.149 is scheduled for 2027-01-04 and is already drafted in `CHANGES.md` on `main`.

**Deprecation policy:** deprecated APIs are removed a few releases after the warning (typically 3–4 months). Pin an exact version and upgrade deliberately.

Source: https://github.com/CesiumGS/cesium/blob/main/CHANGES.md

### Breaking changes and deprecations in the last 12 months that affect us

| Release | Change | Impact on us |
| --- | --- | --- |
| 1.148 (2026-12) | Build targets **ES2022** instead of ES2020 | Browser support floor rises; set Vite `build.target` to `es2022` or later |
| 1.148.1 | `Cesium3DTileset.fromGltf` deprecated, removed in 1.152; `fromUrl` now also loads 3D Tiles 2.0 | Use `fromUrl` only |
| 1.146 (2026-10) | Math, geometry, time and utility classes moved to new `@cesium/core`; importing them from `@cesium/engine` is deprecated, **removed in 1.150** | Import from `cesium` (re-exports everything) and we are unaffected |
| 1.146 | `Matrix4.fromCamera` deprecated, removed in 1.151 | Use `camera.viewMatrix` |
| 1.145 (2026-09) | `ClippingPolygon` positions are frozen (`Object.freeze`); mutating throws | To change a clip area, remove the polygon and add a new one |
| 1.145 | `ClippingPolygonCollection.quality` and `debugShowDistanceTexture` deprecated; new algorithm, holes supported | Do not set `quality` |
| 1.141 (2026-05) | Minimum Node 22 | Build machines and CI need Node 22+ |
| 1.140 (2026-04) | Billboards and labels need WebGL 2, or WebGL 1 with `ANGLE_instanced_arrays` and vertex texture units | Very old mobile GPUs lose labels |
| 1.139 (2026-03) | `Cartesian2/3/4` are ES6 classes; `new Cartesian3.fromArray()` throws | Never `new` a factory method |
| 1.135 (2025-11) | `scene.drillPick` is breadth-first | Pick ordering differs from old tutorials |
| 1.134 (2025-10) | `defaultValue` removed (use `??`) | Old snippets and old third-party plugins break |

---

## 2. Bundling with Vite

**Recommendation: `cesium` package + `vite-plugin-static-copy` + a `CESIUM_BASE_URL` define.** This is what Cesium's own example repo does.

### What CesiumJS needs at runtime [PKG]

CesiumJS loads four directories over HTTP at runtime; they cannot be bundled into JS:

- `Workers/` (web workers, 1.2 MB)
- `Assets/` (4.7 MB: `Textures/` with `NaturalEarthII`, `SkyBox`, `moonSmall.jpg`, `waterNormals.jpg`; `IAU2006_XYS`; `approximateTerrainHeights.json`)
- `ThirdParty/` (1.1 MB, e.g. Draco/Basis WASM)
- `Widgets/` (744 KB, CSS and icons)

`buildModuleUrl.js` reads the global `CESIUM_BASE_URL`; if it is undefined and cannot be inferred, it throws "Unable to determine Cesium base URL automatically, try defining a global variable called CESIUM_BASE_URL."

### Official config [GH]

From `CesiumGS/cesium-vite-example` (`vite.config.js` on `main`):

```js
import { defineConfig } from "vite";
import { viteStaticCopy } from "vite-plugin-static-copy";

const cesiumSource = "node_modules/cesium/Build/Cesium";
const cesiumBaseUrl = "cesiumStatic";

export default defineConfig({
  define: { CESIUM_BASE_URL: JSON.stringify(`/${cesiumBaseUrl}`) },
  plugins: [
    viteStaticCopy({
      targets: [
        { src: `${cesiumSource}/ThirdParty`, dest: cesiumBaseUrl },
        { src: `${cesiumSource}/Workers`, dest: cesiumBaseUrl },
        { src: `${cesiumSource}/Assets`, dest: cesiumBaseUrl },
        { src: `${cesiumSource}/Widgets`, dest: cesiumBaseUrl },
      ],
    }),
  ],
});
```

App code imports named exports and the CSS:

```js
import { Viewer, Terrain } from "cesium";
import "cesium/Build/Cesium/Widgets/widgets.css";
```

Source: https://github.com/CesiumGS/cesium-vite-example

### Gotchas

- **The official example is pinned to old tooling** (`vite ^5.0.8`, `vite-plugin-static-copy ^1.0.0`, `cesium ^1.114.0`). We will be on Vite 8 and static-copy 4.
- **`vite-plugin-static-copy` 4.0.0 (2026-03-22) has a breaking change: "Simplify glob behavior and always preserve directory structure"**, and drops Vite 5. The `src`/`dest` targets above may land in a different output path under v4. **UNVERIFIED** whether the official snippet works unchanged on v4 — test on day one. Fallback that needs no plugin: a `postinstall`/prebuild script that copies the four directories into `public/cesiumStatic/`.
- **`vite-plugin-cesium` — avoid.** Last published 2024-08-06, peer range `vite >=2.7.1` was never updated. Compatibility with Vite 8 is **UNVERIFIED**; it is a third-party convenience wrapper around the same copy step.
- **`cesium` vs `@cesium/engine`:** it matters only for bundle size and widgets. `cesium` = `@cesium/engine` + `@cesium/widgets` (+ `@cesium/core`, `@cesium/gltf`). `Viewer`, the timeline and animation widgets, the geocoder and the base-layer picker live in `@cesium/widgets`. With `@cesium/engine` alone you get `CesiumWidget` (no timeline UI), copy from `node_modules/@cesium/engine/Build/Workers`, `.../Build/ThirdParty`, `.../Source/Assets`, and import `@cesium/engine/Source/Widget/CesiumWidget.css`. **Use `cesium`**: we want `Viewer` plus the clock/timeline, Resium peer-depends on `cesium`, and importing from `cesium` sidesteps the `@cesium/core` move.
- `package.json` has `"sideEffects"` set and ESM entry `./Source/Cesium.js`, so named imports tree-shake.
- Set `build.target` to ES2022+ (1.148 ships ES2022 syntax).

---

## 3. Resium (React bindings) vs imperative

**Resium 1.29.0 (2026-12-09) is actively maintained and tracks CesiumJS monthly** [GH]:

- 1.29.0 supports Cesium 1.148, 1.28.0 supports 1.147, 1.27.0 supports 1.146 — a release within about a week of each Cesium release.
- React 19: the changelog records "Upgrade to React 19" (#710) and the repo builds against `react 19.3.1`; peer range is `>=18.2.0`. **React 19 is supported.**
- Its `Cesium3DTileset` component loads through `fromUrl`.
- A Next.js + Webpack mount crash affected 1.21.1–1.25.0; Vite consumers were unaffected.

Source: https://github.com/reearth/resium/blob/main/CHANGELOG.md

**Recommendation: hybrid.** Use Resium for the shell (`<Viewer>` lifecycle, unmount cleanup, HMR) and get the `Cesium.Viewer` instance from its ref; drive everything performance-sensitive or newly added imperatively in our own modules. Reasons:

- Many APIs we need are not declarative React props in any useful sense: `createGooglePhotorealistic3DTileset`, `MVTDataProvider`, `ClippingPolygonCollection` edits, `CustomShader`, clock scrubbing, per-frame camera collision.
- Resium wraps new Cesium features with a lag and marks several as experimental.
- Imperative code has no dependency on a third-party wrapper's release schedule; if Resium ever stalls we lose only the shell.

Going fully imperative (one `useEffect` creating the `Viewer`) is also viable and removes one dependency; the cost is hand-written teardown.

---

## 4. Exact API names (verified against `cesium@1.148.1`) [PKG]

### 4.1 Viewer

`new Viewer(container, options)` — `Viewer.ConstructorOptions` keys relevant to us:

`animation`, `timeline`, `baseLayerPicker`, `geocoder` (`boolean | IonGeocodeProviderType | GeocoderService[]`), `homeButton`, `infoBox`, `sceneModePicker`, `selectionIndicator`, `navigationHelpButton`, `fullscreenButton`, `vrButton`, `scene3DOnly`, `shouldAnimate`, `clockViewModel`, `baseLayer` (`ImageryLayer | false`), `terrain` (`Terrain`), `terrainProvider`, `skyBox`, `skyAtmosphere`, `globe` (`Globe | false`), `shadows`, `terrainShadows` (`ShadowMode`), `requestRenderMode`, `maximumRenderTimeChange`, `targetFrameRate`, `useBrowserRecommendedResolution`, `msaaSamples`, `contextOptions`, `orderIndependentTranslucency`, `creditContainer`, `sceneMode`, `useDefaultRenderLoop`, `showRenderLoopErrors`.

**Gotcha — default base layer calls Cesium ion.** `baseLayer` defaults to `ImageryLayer.fromWorldImagery()` (ion Bing imagery), and `Ion.defaultAccessToken` is a shared demo token that triggers an on-screen warning. To be ion-free: `baseLayerPicker: false`, `geocoder: false`, and pass our own `baseLayer` (or `false`).

### 4.2 Terrain (self-hosted quantized-mesh)

```ts
CesiumTerrainProvider.fromUrl(
  url: Resource | string | Promise<Resource> | Promise<string>,
  options?: { requestVertexNormals?, requestWaterMask?, requestMetadata?, ellipsoid?, credit? }
): Promise<CesiumTerrainProvider>

new Terrain(terrainProviderPromise: Promise<TerrainProvider>)   // .readyEvent, .errorEvent, .ready, .provider
viewer = new Viewer(el, { terrain: new Terrain(CesiumTerrainProvider.fromUrl("/terrain")) })
scene.setTerrain(terrain)
```

Server contract (from `CesiumTerrainProvider.js`):

- The client requests `<url>/layer.json`. It must have `format` starting with `quantized-mesh-1.`, a `tiles` URL-template array, and optionally `available`, `extensions`, `parentUrl`.
- The provider's tiling scheme is `GeographicTilingScheme` (per the `.d.ts`); terrain tiles must be cut for it.
- Extensions are negotiated by header: `Accept: application/vnd.quantized-mesh;extensions=octvertexnormals-watermask-metadata,application/octet-stream;q=0.9,*/*;q=0.01`. The extension names in `layer.json` `extensions` are exactly `octvertexnormals`, `watermask`, `metadata`.
- `hasWaterMask` / `hasVertexNormals` are true only if `layer.json` lists them.

Also available: `Terrain.fromWorldTerrain({ requestVertexNormals, requestWaterMask })` and `createWorldTerrainAsync()` (ion asset 1 — needs ion), and experimental `Cesium3DTilesTerrainProvider` (3D Tiles as terrain, since 1.135).

### 4.3 Vertical exaggeration

`scene.verticalExaggeration: number` (default 1.0) and `scene.verticalExaggerationRelativeHeight: number` (default 0.0). These are on **Scene**, not Globe; they also apply to 3D Tiles (sandcastle `3d-tiles-vertical-exaggeration`). Old `globe.terrainExaggeration` snippets are obsolete.

### 4.4 3D Tiles

```ts
Cesium3DTileset.fromUrl(url: Resource | string, options?: Cesium3DTileset.ConstructorOptions): Promise<Cesium3DTileset>
Cesium3DTileset.fromIonAssetId(assetId, options?)
viewer.scene.primitives.add(tileset)
```

Options and members we will use: `maximumScreenSpaceError`, `cacheBytes`, `maximumCacheOverflowBytes`, `dynamicScreenSpaceError` (+ `Density`, `Factor`, `HeightFalloff`), `foveatedScreenSpaceError`, `skipLevelOfDetail`, `cullRequestsWhileMoving`, `preloadFlightDestinations`, `shadows`, `clippingPolygons`, `clippingPlanes`, `enableCollision`, `enablePick`, `showCreditsOnScreen`, `backFaceCulling`, `featureIdLabel`, `heightReference`+`scene`; members `style: Cesium3DTileStyle`, `customShader: CustomShader`, `imageryLayers` (imagery draped on tiles), `featureLayers` (experimental), `getHeight(cartographic, scene)`, events `tileLoad`, `allTilesLoaded`, `initialTilesLoaded`, `loadProgress`.

The constructor is not used directly for loading; `readyPromise` patterns from old tutorials are gone.

### 4.5 Google Photorealistic 3D Tiles

```ts
createGooglePhotorealistic3DTileset(
  apiOptions?: { key?: string; onlyUsingWithGoogleGeocoder?: true },
  tilesetOptions?: Cesium3DTileset.ConstructorOptions
): Promise<Cesium3DTileset>

GoogleMaps.defaultApiKey: string | undefined
GoogleMaps.mapTilesApiEndpoint: string | Resource   // default "https://tile.googleapis.com/"
```

What the function does (source, `createGooglePhotorealistic3DTileset.js`):

1. Defaults `cacheBytes` to 1536 MB, `maximumCacheOverflowBytes` to 1024 MB, `enableCollision` to `true`.
2. Logs a one-time warning unless `onlyUsingWithGoogleGeocoder: true` is passed ("Only the Google geocoder can be used with Google Photorealistic 3D Tiles").
3. **If no key is supplied it falls back to Cesium ion asset 2275207** (needs an ion token and ion quota).
4. Otherwise it builds `new Resource({ url: `${GoogleMaps.mapTilesApiEndpoint}v1/3dtiles/root.json`, queryParameters: { key }, credits })` and calls `Cesium3DTileset.fromUrl`.

Note the signature differs from older tutorials that passed a single options object.

See section 5 for proxying and terms.

### 4.6 Clock, timeline, lighting, shadows, atmosphere

| Feature | API |
| --- | --- |
| Clock | `viewer.clock`: `currentTime`, `startTime`, `stopTime`, `multiplier`, `shouldAnimate`, `clockRange` (`ClockRange`), `clockStep` (`ClockStep`), `onTick`, `onStop`; `JulianDate.fromDate()/fromIso8601()` |
| Timeline widget | `Viewer` options `timeline: true`, `animation: true`; `viewer.timeline.zoomTo(start, stop)` |
| Day/night terminator on globe | `scene.globe.enableLighting = true` |
| Scene light | `scene.light` (`SunLight` default, or `DirectionalLight`) |
| Dynamic atmosphere lighting | `scene.atmosphere.dynamicLighting = DynamicAtmosphereLightingType.SUNLIGHT` — enum values `NONE = 0`, `SCENE_LIGHT = 1`, `SUNLIGHT = 2`. `globe.dynamicAtmosphereLighting` and `globe.dynamicAtmosphereLightingFromSun` still exist as booleans |
| Atmosphere (shared) | `scene.atmosphere`: `lightIntensity`, `rayleighCoefficient`, `mieCoefficient`, `rayleighScaleHeight`, `mieScaleHeight`, `mieAnisotropy`, `hueShift`, `saturationShift`, `brightnessShift` |
| Sky | `scene.skyAtmosphere` (`SkyAtmosphere`): `show`, `perFragmentAtmosphere`, `atmosphereLightIntensity`, `hueShift`, `saturationShift`, `brightnessShift`; `scene.skyBox` |
| Ground atmosphere | `globe.showGroundAtmosphere`, `globe.atmosphereLightIntensity`, `globe.lightingFadeInDistance/OutDistance`, `globe.nightFadeInDistance/OutDistance` |
| Fog | `scene.fog`: `enabled`, `renderable`, `density`, `heightScalar`, `maxHeight`, `visualDensityScalar`, `screenSpaceErrorFactor`, `minimumBrightness`, `heightFalloff` |
| Shadows | `viewer.shadows = true` / option `shadows`; `viewer.terrainShadows = ShadowMode.ENABLED`; `scene.shadowMap`: `enabled`, `size`, `softShadows`, `darkness`, `maximumDistance`, `fadingEnabled`, `normalOffset`; per tileset `shadows: ShadowMode` |
| Sun / Moon | `scene.sun` (`Sun`: `show`, `glowFactor`), `scene.moon` (`Moon`: `show`, `textureUrl`, `onlySunLighting`) |
| HDR | `scene.highDynamicRange`, `scene.highDynamicRangeSupported` |
| Post-processing | `scene.postProcessStages`, `PostProcessStageLibrary` |

When the globe is hidden (`globe: false`, as in the Google tiles samples) set `scene.skyAtmosphere.show = true` explicitly.

### 4.7 Water

`globe.showWaterEffect` (animated water where a water mask exists) and `globe.oceanNormalMapUrl`. It only works if the terrain provider was created with `requestWaterMask: true` **and** the tiles carry the `watermask` extension. Our self-hosted terrain pipeline must generate water masks or there is no water effect; the alternative is our own water polygons/material.

### 4.8 Night lights

- `ImageryLayer` options include `dayAlpha` and `nightAlpha` (plus `alpha`, `brightness`, `contrast`, `hue`, `saturation`, `gamma`, `colorToAlpha`, `cutoutRectangle`, `minimumTerrainLevel`, `maximumTerrainLevel`).
- Official pattern (sandcastle `earth-at-night`): add the night-lights layer on top, set `nightLayer.dayAlpha = 0.0`, enable `globe.enableLighting`; the layer then shows only on the dark side.
- That sample uses ion asset 3812 ("Earth at Night", Black Marble 2017) via `IonImageryProvider.fromAssetId(3812)`. **To avoid ion we need our own night-lights raster tiles** (e.g. NASA Black Marble/VIIRS) served through `UrlTemplateImageryProvider`. Data source and licence belong to the imagery research area — **UNVERIFIED here**.

### 4.9 Imagery providers

```ts
new UrlTemplateImageryProvider({ url, subdomains?, credit?, minimumLevel?, maximumLevel?, rectangle?,
  tilingScheme?, tileWidth?, tileHeight?, hasAlphaChannel?, customTags?, enablePickFeatures?, pickFeaturesUrl? })
// URL placeholders include {z} {x} {y} {reverseY} {s}

new WebMapTileServiceImageryProvider({ url, layer, style, tileMatrixSetID, format?, tileMatrixLabels?,
  tilingScheme?, minimumLevel?, maximumLevel?, clock?, times?, dimensions?, subdomains?, credit?,
  enablePickFeatures?, getFeatureInfoUrl?, getFeatureInfoFormats?, getFeatureInfoParameters? })

new ImageryLayer(provider, options) | ImageryLayer.fromProviderAsync(promise, options)
viewer.imageryLayers.add(layer) / .addImageryProvider(provider) / .raise() / .lowerToBottom()
```

- WMTS `clock` + `times` gives time-dynamic imagery tied to the viewer clock (useful for weather/satellite time series).
- WMTS `GetFeatureInfo` picking was added in 1.140.
- Also present: `TileMapServiceImageryProvider`, `OpenStreetMapImageryProvider`, `SingleTileImageryProvider`, `MapboxStyleImageryProvider`, `Google2DImageryProvider` (1.134), `Azure2DImageryProvider`.
- Offline fallback bundled in the package: `Assets/Textures/NaturalEarthII` (TMS) — usable as a zero-dependency base layer.
- `Cesium3DTileset.imageryLayers` lets imagery drape on 3D Tiles.

### 4.10 Measurement, elevation profile, line of sight

| Need | API | Notes |
| --- | --- | --- |
| Click to 3D position | `scene.pickPosition(windowPosition, result?)`; check `scene.pickPositionSupported` | Reconstructs from the depth buffer. Set `globe.depthTestAgainstTerrain = true` for correct terrain hits; `scene.pickTranslucentDepth` for translucent surfaces |
| Pick object | `scene.pick`, `scene.drillPick`, `scene.pickAsync` (non-blocking, WebGL 2, since 1.136) | |
| Terrain-only ray hit | `globe.pick(ray, scene, result?)` with `camera.getPickRay(windowPosition)` | |
| Precise terrain heights | `sampleTerrainMostDetailed(terrainProvider, positions: Cartographic[], rejectOnTileFail?): Promise<Cartographic[]>`; `sampleTerrain(provider, level, positions)` | Mutates and returns the input array. Queries terrain tiles only, not 3D Tiles |
| Heights incl. 3D Tiles | `scene.sampleHeight(cartographic, objectsToExclude?, width?)`; `scene.sampleHeightMostDetailed(positions, objectsToExclude?, width?)`; check `scene.sampleHeightSupported` | Sync version only sees currently rendered tiles |
| Clamp points | `scene.clampToHeight(cartesian, objectsToExclude?, width?, result?)`; `scene.clampToHeightMostDetailed(cartesians, ...)`; check `scene.clampToHeightSupported` | |
| Tileset height | `tileset.getHeight(cartographic, scene)` | Needs `enableCollision: true` |
| Snap to geometry | `scene.snap` (experimental, 1.144) | |

- **Elevation profile:** densify the line (e.g. `EllipsoidGeodesic` interpolation), then `sampleTerrainMostDetailed` for bare terrain or `scene.sampleHeightMostDetailed` to include buildings. For long profiles do it server-side against the DEM instead.
- **Line of sight:** there is **no public ray-cast API**. `Scene.prototype.pickFromRay`, `drillPickFromRay` and `pickFromRayMostDetailed` exist in the source but are tagged `@private` and are absent from `Cesium.d.ts`; they also only test globe tiles and 3D Tiles "rendered in the current view". Options: (a) sample heights along the sight line with the public APIs above and compare with the line's height — fully public, works for terrain and tiles; (b) call the private methods and accept breakage risk on upgrade; (c) compute server-side from the DEM (best for viewsheds).

### 4.11 CustomShader (lit windows at night)

```ts
tileset.customShader = new CustomShader({
  mode: CustomShaderMode.MODIFY_MATERIAL | REPLACE_MATERIAL,
  lightingModel: LightingModel.PBR | UNLIT,
  translucencyMode, uniforms, varyings, vertexShaderText, fragmentShaderText,
});
customShader.setUniform(name, value);
```

Shader entry points: `void vertexMain(VertexInput vsInput, inout czm_modelVertexOutput vsOutput)` and `void fragmentMain(FragmentInput fsInput, inout czm_modelMaterial material)`. Inputs include `fsInput.attributes.positionMC`, `positionWC` (low precision), `positionEC`, `normalEC`, `texCoord_0`, and `fsInput.featureIds.featureId_N`; metadata via `fsInput.metadata.*`.

Guide: https://github.com/CesiumGS/cesium/blob/main/Documentation/CustomShaderGuide/README.md

Approach for lit windows: in `fragmentMain`, build a procedural window grid from model/world position and normal (walls only), and add to `material.emissive` scaled by a `u_night` uniform we update from the clock/sun elevation. Notes:

- Property-table metadata from `EXT_structural_metadata` is readable in custom shaders since 1.139 (so per-building attributes such as height or type can drive the effect). In 1.139 the implicit type-casting behaviour for that metadata changed.
- `KHR_materials_emissive_strength` is supported since 1.147, so authored emissive windows in our own glTF tiles are an alternative to a shader.
- Applying a `CustomShader` to Google Photorealistic tiles is technically possible (it is a normal `Cesium3DTileset`), but those tiles are textured photogrammetry with no per-building features, so window logic has nothing to key on. Plan lit windows for **our own** building tiles only.
- Custom shaders for Gaussian-splat tilesets were added in 1.148.

### 4.12 Cesium3DTileStyle

`tileset.style = new Cesium3DTileStyle({ color: { conditions: [[expr, colorExpr], ...] }, show: expr, ... })`. Expressions reference feature properties as `${propertyName}`. Works on 3D Tiles 1.0 batch tables and 1.1 `EXT_structural_metadata` property tables, and since 1.142–1.144 on vector tiles and `MVTDataProvider` output.

### 4.13 Clipping polygons (replacing buildings inside a captured area)

```ts
new ClippingPolygon({ positions: Cartesian3[], holes?: Cartesian3[][], ellipsoid? })
new ClippingPolygonCollection({ polygons?, enabled?, inverse?, ellipsoid? })
  // .add(polygon) .remove(polygon) .removeAll() .contains() .get(i) .length .enabled .inverse
  // events polygonAdded / polygonRemoved; static isSupported(scene)
tileset.clippingPolygons = collection;   // or constructor option clippingPolygons
scene.globe.clippingPolygons = collection;
```

- Assign a collection to the generated-buildings tileset to cut a hole, then add the captured tileset in that footprint. `inverse: true` keeps only the inside (to crop the captured tileset to its boundary).
- 1.145: new algorithm with much better quality, hole support, and **immutable positions** — replace polygons, do not edit them.
- `ClippingPolygonCollection.isSupported(scene)` must be checked (requires WebGL 2 features).
- Official sample doing exactly this on Google tiles: sandcastle `google-photorealistic-3d-tiles-with-building-insert`.

### 4.14 First-person camera and collision

There is **no built-in first-person / walk controller**. The 1.144 `Controller` framework (`Viewer.addController`, `scene.controllerHost`) ships only `HybridScreenSpacePanCameraController`, `ScreenSpaceElevatorCameraController`, `ScreenSpaceMapCameraController`, `ScreenSpaceTiltOrbitCameraController`, `ScreenSpaceZoomCameraController` — aimed at asset inspection.

Building blocks:

- `scene.screenSpaceCameraController`: `enableInputs`, `enableRotate/Translate/Zoom/Tilt/Look`, `enableCollisionDetection`, `minimumZoomDistance`, `maximumZoomDistance`, `minimumCollisionTerrainHeight`, `maximumTiltAngle`.
- `camera.moveForward/Backward/Left/Right/Up/Down(amount)`, `camera.lookLeft/Right/Up/Down(angle)`, `camera.setView`, `camera.flyTo`.
- Built-in collision keeps the camera above **terrain**, and above 3D Tiles only for tilesets with `enableCollision: true`. It is ground collision, not wall collision.

Approach: disable default inputs, run our own WASD + pointer-lock loop on `scene.preUpdate`/`clock.onTick`, each frame set camera height to `scene.sampleHeight(cartographic) + eyeHeight`. Wall collision needs a ray test ahead of the camera — the same private `pickFromRay` limitation as line of sight, or a depth-buffer probe with `pickPosition`. Could be packaged as a custom `Controller`. This is design guidance, not a verified recipe — **UNVERIFIED** as a whole until prototyped.

### 4.15 Particles and wind

- Built-in `ParticleSystem` (sandcastles `particle-system`, `particle-system-weather`) is a CPU billboard emitter — good for local rain/snow/smoke, unsuitable for a country-scale wind field.
- **`cesium-wind-layer` 0.10.1** (MIT, peer `cesium ^1.127.0`, repo `hongfaqiu/cesium-wind-layer`) [GH]: GPU particle wind field with terrain occlusion. API: `new WindLayer(viewer, windData, options)` where `windData = { u: {array: Float32Array, min?, max?}, v: {...}, width, height, bounds: {west, south, east, north} }`; options `particlesTextureSize`, `particleHeight`, `lineWidth`, `lineLength`, `speedFactor`, `dropRate`, `dropRateBump`, `colors`, `flipY`, `useViewerBounds`, `domain`, `displayRange`, `dynamic`; methods `updateWindData`, `updateOptions`, `getDataAtLonLat`, `zoomTo`, `destroy`.
- **Maintenance risk:** 0.10.0 was 2024-11-08, then one release 0.10.1 on 2026-04-26 — effectively a single-maintainer, low-activity package. It uses Cesium's private renderer internals (custom draw commands), which monthly Cesium releases can break. Compatibility with 1.148 is **UNVERIFIED**. Plan to vendor/fork it and pin Cesium.
- `cesium-wind` 1.0.6 also exists on npm (modified 2026-12-08); not evaluated — **UNVERIFIED**.

### 4.16 Mobile and performance settings

| Setting | API | Guidance |
| --- | --- | --- |
| Render on demand | `requestRenderMode: true`, `maximumRenderTimeChange`, `scene.requestRender()` | Biggest battery win. Animated layers (clock, wind, water) must call `requestRender()` or set `maximumRenderTimeChange` low |
| Resolution | `viewer.resolutionScale`, `viewer.useBrowserRecommendedResolution` (default true = ignore devicePixelRatio) | Keep browser-recommended on phones; lower `resolutionScale` below 1 on weak GPUs |
| Terrain detail | `globe.maximumScreenSpaceError` (default 2), `globe.tileCacheSize`, `globe.preloadSiblings/Ancestors` | Raise SSE to 3–4 on mobile |
| 3D Tiles detail | `tileset.maximumScreenSpaceError` (default 16), `dynamicScreenSpaceError`, `foveatedScreenSpaceError`, `cacheBytes`, `maximumCacheOverflowBytes`, `cullRequestsWhileMoving` | Raise SSE to 24–32 on mobile; **lower `cacheBytes`** — the Google helper defaults to 1536 MB, too high for phones |
| Anti-aliasing | `msaaSamples` (Viewer option / `scene.msaaSamples`), `scene.postProcessStages.fxaa.enabled` | MSAA 1 on mobile |
| Costly effects | `shadows`, `scene.highDynamicRange`, `skyAtmosphere.perFragmentAtmosphere`, `fog`, `globe.showWaterEffect` | Off by default on mobile tier |
| Frame cap | `targetFrameRate` | 30 on mobile |
| Fog culling | `scene.fog.screenSpaceErrorFactor` | Fog also reduces distant terrain detail — keep it on for performance |

Sandcastle reference: `scene-rendering-performance`. The numeric tiers above are starting points to tune on real devices, not documented recommendations.

### 4.17 3D Tiles 1.1, glTF, metadata

- 3D Tiles 1.1 is the current spec on `CesiumGS/3d-tiles` `main`: glTF (`.gltf`/`.glb`) as direct tile content, implicit tiling, and metadata via glTF extensions **`EXT_mesh_features`** (feature IDs) and **`EXT_structural_metadata`** (property tables/textures/attributes). 1.0 (b3dm/i3dm/pnts) was approved as an OGC Community Standard on 2018-12-14. Source: https://github.com/CesiumGS/3d-tiles
- A **3D Tiles 2.0** draft now exists in that repo (`next/2.0/`); CesiumJS 1.148.1 loads 2.0 tilesets through `fromUrl` and has experimental support for `3DTILES_tileset_vectors` and `3DTILES_shape_ellipsoid_region`. Draft status — do not target it for production tiles yet.
- CesiumJS support we can rely on: `featureIdLabel` / `instanceFeatureIdLabel` options, `Cesium3DTileFeature.getProperty()`, `scene.pickMetadata(windowPosition, schemaId, className, propertyName)`, `scene.pickMetadataSchema`, styling and custom-shader access to property tables.
- Compression/extension support added this year: `KHR_meshopt_compression` (1.143), `KHR_materials_emissive_strength` (1.147), `KHR_mesh_primitive_restart` (1.144), `EXT_mesh_primitive_edge_visibility` (1.135).
- Build our own building tiles as **3D Tiles 1.1 + glb + EXT_mesh_features + EXT_structural_metadata** (one feature per building, attributes such as height/type/source).

---

## 5. Google Photorealistic 3D Tiles through our server proxy

### 5.1 Mechanics [PKG]

- Root request: `GET https://tile.googleapis.com/v1/3dtiles/root.json?key=KEY`.
- CesiumJS has **no Google-specific session code** in `Cesium3DTileset`/`Cesium3DTile`. Child content is fetched with `baseResource.getDerivedResource({ url: contentUri })`, which resolves the child URI against the parent URL and carries the parent's query parameters forward. Google's child URIs carry a `session` parameter, which then propagates to deeper tiles the same way; the `key` is carried from the root resource.
- Google docs (via search): child tileset URIs "carry only a path and the session parameter, so the API key must be attached to each subsequent request" [SEARCH].

### 5.2 Proxy design that keeps the key off the browser

1. Skip `createGooglePhotorealistic3DTileset` (it requires a key client-side or falls back to ion). Call `Cesium3DTileset.fromUrl(new Resource({ url: "<our-origin>/v1/3dtiles/root.json" }), options)` and replicate its defaults (`enableCollision: true`, a cache size suited to the device, `showCreditsOnScreen: true`). Equivalent alternative: set `GoogleMaps.mapTilesApiEndpoint` to our proxy origin and pass a dummy key that the server discards.
2. Server: forward `/v1/3dtiles/*` to `tile.googleapis.com`, append `key=` server-side, pass through the `session` query parameter and Google's response headers (including `Cache-Control`).
3. **Path gotcha:** if Google's child URIs are host-absolute paths (`/v1/3dtiles/datasets/...`), a proxy mounted under a prefix such as `/api/google/` will break, because the browser resolves them against the origin root. Either mount the proxy at `/v1/3dtiles/` on a dedicated host (e.g. `g3d.ourdomain`) or rewrite URIs in JSON responses. The exact child-URI shape is **UNVERIFIED** (could not open Google's docs); confirm with one real request.
4. Alternative hooks: `Resource` option `proxy: new DefaultProxy("/proxy/")` (rewrites every request to `/proxy/?<encoded-url>`), or `Resource` `headers` / `retryCallback`.
5. Attribution: CesiumJS turns each glTF's `asset.copyright` into on-screen credits (`GltfLoader.js`); do not strip it in the proxy, and keep the credit container visible. The Google logo credit is added by `GoogleMaps.getDefaultCredit()` only on the helper path, so add it ourselves if we bypass the helper.
6. Protect the proxy (auth, rate limits, origin checks): an open proxy lets anyone spend our Google quota.

### 5.3 Billing and sessions [SEARCH — official pages not opened]

- SKU "Map Tiles API: Photorealistic 3D Tiles", Enterprise category: **1,000 free root-tileset requests per month, then USD 6.00 per 1,000**, with volume tiers 5.10 / 4.20 / 3.30 / 2.40 per 1,000.
- Only root tileset requests (`GetRootTileset`) are billed; tile requests made by the renderer are not.
- One root request yields a session valid for about three hours of tile requests; after that a new root request is needed.
- Daily quota figures (10,000 root requests/day, 12,000 tile requests/minute) come from a third-party source only — **UNVERIFIED**.
- With a proxy, **every browser session still needs its own root request**; do not share one session token across users to cut cost without checking the terms.

Pages to confirm on: https://developers.google.com/maps/documentation/tile/usage-and-billing and https://developers.google.com/maps/billing-and-pricing/pricing

### 5.4 Terms: is proxying or caching allowed? [SEARCH — not legal advice]

- Map Tiles API policies: you "must not pre-fetch, index, store, or cache any Content except under the limited conditions stated in the terms"; responses "may include Cache-Control headers which should be implemented according to the HTTP protocol". So: **no server-side tile cache beyond what Google's `Cache-Control` headers allow, no pre-fetching, no offline store.**
- Non-visualization use (image analysis, object detection, geometry extraction) is prohibited.
- Google's FAQ says tiles may not be accessed "through any mechanism besides Google Maps Platform". A pass-through proxy that calls the official API with our key is not addressed explicitly anywhere in the results. **Whether a key-hiding pass-through proxy is permitted is UNVERIFIED** — needs a read of the Maps Service Specific Terms and ideally confirmation from Google.
- CesiumJS itself warns that the tiles may only be used with the Google geocoder; Cesium's Google terms say Google Maps content may not be cached except as the Service Specific Terms permit.
- The standard, clearly-permitted alternative to a proxy is a browser key restricted by HTTP referrer and by API (Map Tiles API only), with quota caps. If legal review of the proxy is inconclusive, use that.

Policies page: https://developers.google.com/maps/documentation/tile/policies

### 5.5 Coverage blocker

Google's marketing page says Photorealistic 3D Tiles cover "over 49 countries" [SEARCH]. **Whether any Pakistani city is covered is UNVERIFIED** — the coverage page could not be opened. Check this before investing in the integration; if Pakistan is not covered, the feature is moot and section 5 reduces to "not applicable".

---

## 6. Vector tiles (MVT) in CesiumJS

**The premise "Cesium has no native MVT layer" is out of date.** [PKG, GH]

- **`MVTDataProvider`** was added in **1.142 (2026-06)**: "loading Mapbox Vector Tiles (MVT) directly into CesiumJS as 3D Tiles. Supports per-feature styling via `Cesium3DTileStyle`, feature picking with metadata (`getProperty`), and automatic property table encoding via `EXT_structural_metadata`."

```ts
MVTDataProvider.fromUrl(url: Resource | string, options?: {
  minZoom?: number;          // default 0
  maxZoom?: number;          // default 14
  extent?: Rectangle;        // radians
  featureIdProperty?: string;
  heightReference?: HeightReference; // CLAMP_TO_TERRAIN | CLAMP_TO_3D_TILE | CLAMP_TO_GROUND; needs scene
  scene?: Scene;
}): Promise<MVTDataProvider>
// url is a template with {z} {x} {y}; loads .mvt / .pbf
// members: tileset (Cesium3DTileset), show, featureLayers (one per MVT source layer), resource
```

- Draping onto terrain and 3D Tiles: `heightReference` option added in 1.145; per-layer show/hide through `featureLayers` in 1.148; experimental `VectorStyle` / `SymbologyLayer` styling in 1.148.1.
- Related: `GeoJsonPrimitive` (1.142) loads GeoJSON straight into buffer primitives, bypassing entities — far faster than `GeoJsonDataSource` for large data; `BufferPointCollection` / `BufferPolylineCollection` / `BufferPolygonCollection` (1.140).

**Caveats:**

- The source marks it `@experimental`: "not final and is subject to change without Cesium's standard deprecation policy." The surrounding vector API changed in every release from 1.140 to 1.149.
- No evidence of **text label or icon symbol rendering** from MVT (only circle symbolizers, lines, polygons) — labels would still be ours to build. **UNVERIFIED**; also unverified: Mapbox/MapLibre style-JSON support (none found) and PMTiles input (URL templates only).
- How the provider is attached to the scene is not shown in a public example I could read. The class has `update(frameState)` and a `tileset` member, so `scene.primitives.add(provider)` is the likely pattern — **UNVERIFIED**.
- Performance on mobile at country scale is unknown.

**Options ranked:**

1. **Server-side rasterisation to PNG/WebP tiles → `UrlTemplateImageryProvider`** for the cartographic basemap (roads, labels, landuse). Most robust and best on mobile, with full MapLibre style fidelity and labels; costs interactivity and crispness when tilted. Use this as the production baseline.
2. **Native `MVTDataProvider`** for interactive, pickable, styleable overlay layers (admin boundaries, roads to highlight, POI points) draped on terrain. Adopt behind a feature flag and pin the Cesium version.
3. **`cesium-mvt-imagery-provider` 1.4.2** (re:earth, MIT, last release 2025-05): rasterises MVT client-side into imagery tiles on a canvas. A middle path if native proves unstable.
4. **`cesium-vector-provider`**: not on the npm registry (404). Do not plan on it.
5. **deck.gl overlay**: see section 7 — not a real option on a Cesium globe.

---

## 7. deck.gl with CesiumJS

**There is no official deck.gl–CesiumJS integration.** [GH]

- deck.gl's "Base Maps" doc lists ArcGIS, Google Maps, harp.gl, Leaflet, Mapbox GL JS, MapLibre GL JS, OpenLayers and Apple Maps. Cesium is not in the table. Source: https://github.com/visgl/deck.gl/blob/master/docs/get-started/using-with-map.md
- No `@deck.gl/cesium` package exists on npm (404). Integration modules that do exist at 9.4.2: `@deck.gl/mapbox`, `@deck.gl/google-maps`, `@deck.gl/arcgis`.
- Community threads asking for it exist (deck.gl discussion #8415; Cesium forum) with no supported answer [SEARCH].

A hand-rolled overlay (separate deck canvas, camera synced each frame) is limited: no depth occlusion against Cesium terrain or buildings, no terrain draping, and matching Cesium's ECEF perspective camera with deck's `GlobeView` is approximate. deck.gl's `GlobeView` became officially supported in 9.4 (with `Tile3DLayer` and `TerrainLayer` on the globe), which makes deck.gl a competing engine rather than a Cesium add-on.

**Decision: do not combine them.** Build data layers with Cesium primitives (`Buffer*Collection`, `GeoJsonPrimitive`, `MVTDataProvider`, custom primitives). If a 2D analytic view is ever wanted, make it a separate MapLibre + deck.gl mode.

---

## 8. Cesium ion: free tier, paid tiers, and what self-hosting avoids

### 8.1 Pricing [SEARCH — cesium.com could not be opened; figures conflict between sources]

| Plan | Price | Storage | Streaming | Notes |
| --- | --- | --- | --- | --- |
| Community | Free | 5 GB (another Cesium page shows 10 GB) | 15 GB/month | Personal and non-commercial use, plus exploratory commercial/government development |
| Commercial | USD 149/month individual; USD 524/month team | 50 GB (one secondary source says 100 GB) | 150 GB/month | |
| Premium | USD 499/month individual; USD 874/month team | 250 GB (one secondary source says 500 GB) | 500 GB/month | |
| Custom / Self-Hosted | Quote | — | — | Contact sales |

**All figures UNVERIFIED** against the live page: https://cesium.com/platform/cesium-ion/pricing/ . The licence consequence is the decision-relevant part: a production commercial service cannot run on the Community tier.

### 8.2 What ion provides and our self-hosted replacement

| ion service | CesiumJS entry point (ion asset) | Self-hosted replacement |
| --- | --- | --- |
| Cesium World Terrain | `Terrain.fromWorldTerrain()`, `createWorldTerrainAsync()` (asset 1) | Our quantized-mesh tiles + `CesiumTerrainProvider.fromUrl` |
| Bing aerial imagery (default base layer) | `ImageryLayer.fromWorldImagery()`, `createWorldImageryAsync({ style: IonWorldImageryStyle.AERIAL \| AERIAL_WITH_LABELS \| ROAD })` | Our raster tiles + `UrlTemplateImageryProvider` / WMTS |
| Cesium OSM Buildings | `createOsmBuildingsAsync()` (asset 96188) | Our own 3D Tiles 1.1 buildings + `Cesium3DTileset.fromUrl` |
| Google Photorealistic 3D Tiles via ion | `createGooglePhotorealistic3DTileset()` with no key (asset 2275207) | Our own Google key (section 5) |
| Earth at Night | `IonImageryProvider.fromAssetId(3812)` | Our own Black Marble tiles |
| Geocoder | `Viewer` `geocoder` option / `IonGeocoderService` | `geocoder: false` + our own search (PostGIS / Nominatim-style) |
| Tiling pipeline (upload → 3D Tiles/terrain) | ion web app / REST | Open-source tilers, run by us |

**CesiumJS itself is Apache-2.0 and needs no ion account.** With `baseLayer`, `terrain`, `geocoder: false` and `baseLayerPicker: false` all set to our own sources, the app makes zero ion requests and needs no `Ion.defaultAccessToken`. Self-hosting therefore removes the ion subscription entirely; what we take on is the tiling pipelines and tile hosting.

---

## 9. Decisions summary

| Topic | Decision |
| --- | --- |
| Engine | `cesium@1.148.1`, pinned exactly; review the changelog monthly before bumping |
| Bundling | `vite-plugin-static-copy` + `define: { CESIUM_BASE_URL }`; test v4 path behaviour first, fall back to a copy script |
| Package | `cesium` (not `@cesium/engine` alone) |
| React | Resium 1.29 for the Viewer shell (React 19 OK) + imperative modules; or fully imperative |
| Terrain | `CesiumTerrainProvider.fromUrl` on self-hosted quantized-mesh with `octvertexnormals` and `watermask` |
| Basemap | Server-rasterised tiles via `UrlTemplateImageryProvider`; native `MVTDataProvider` for interactive overlays behind a flag |
| Buildings | Own 3D Tiles 1.1 (glb + `EXT_mesh_features` + `EXT_structural_metadata`); `ClippingPolygonCollection` to swap in captured areas |
| Night | `globe.enableLighting` + night-lights layer with `dayAlpha: 0` + `CustomShader` emissive windows on own buildings |
| Google 3D Tiles | Blocked on Pakistan coverage check and terms review of the proxy |
| deck.gl | Not used with Cesium |
| Wind | `cesium-wind-layer`, vendored, compatibility to be tested |
| ion | Not required |

---

## 10. UNVERIFIED items

1. **Cesium ion prices and quotas** — search snippets only; storage figures conflict (5 vs 10 GB free; 50 vs 100 GB Commercial; 250 vs 500 GB Premium). `cesium.com` was unreachable.
2. **Google Photorealistic 3D Tiles pricing** (1,000 free root requests/month, USD 6 per 1,000) and the three-hour session — search snippets of official pages only.
3. **Google daily quota numbers** — third-party source only.
4. **Whether a key-hiding pass-through proxy complies with Google's terms** — not addressed in any text I could read; caching/pre-fetching is clearly restricted.
5. **Google 3D Tiles coverage of Pakistan** — not confirmed either way.
6. **Shape of Google's child tile URIs** (host-absolute vs relative), which determines the proxy mount path.
7. **`vite-plugin-static-copy` v4 output paths** with the official Cesium target list (v4 "always preserve directory structure").
8. **`vite-plugin-cesium` on Vite 8** — untested upstream since 2024-08.
9. **`MVTDataProvider` scene attachment pattern, label/symbol support, style-JSON and PMTiles support, mobile performance.**
10. **`cesium-wind-layer` 0.10.1 compatibility with Cesium 1.148**, and its GitHub activity (GitHub API was rate-limited; npm dates only). `cesium-wind` not evaluated.
11. **First-person controller approach** — design guidance assembled from verified building blocks; not a documented recipe.
12. **Night-lights data source and licence** for a self-hosted replacement of ion asset 3812.
13. **Mobile tuning numbers** in 4.16 are starting points, not documented values.
14. Cesium reference-doc pages (`cesium.com/learn/cesiumjs/ref-doc/`) were not opened; API names come from the shipped type definitions instead, which is at least as authoritative for 1.148.1.

## 11. Sources

- npm registry (`npm view`) for all versions, dates, licences, peer dependencies
- `cesium@1.148.1`, `@cesium/engine@26.7.0`, `@cesium/widgets@16.3.3` tarballs: `Source/Cesium.d.ts` and JS source
- https://github.com/CesiumGS/cesium/blob/main/CHANGES.md
- https://github.com/CesiumGS/cesium/blob/main/Documentation/CustomShaderGuide/README.md
- https://github.com/CesiumGS/cesium/tree/main/packages/sandcastle/gallery (`earth-at-night`, `google-photorealistic-3d-tiles-with-building-insert`, `3d-tiles-3d-native-vector`)
- https://github.com/CesiumGS/cesium-vite-example
- https://github.com/CesiumGS/3d-tiles
- https://github.com/reearth/resium/blob/main/CHANGELOG.md
- https://github.com/sapphi-red/vite-plugin-static-copy/blob/main/CHANGELOG.md
- https://github.com/visgl/deck.gl/blob/master/docs/get-started/using-with-map.md and `docs/whats-new.md`
- https://github.com/hongfaqiu/cesium-wind-layer (README via npm)
- Search-only (not opened): https://cesium.com/platform/cesium-ion/pricing/ , https://developers.google.com/maps/documentation/tile/policies , https://developers.google.com/maps/documentation/tile/usage-and-billing , https://developers.google.com/maps/billing-and-pricing/pricing , https://developers.google.com/maps/documentation/tile/3d-tiles , https://cesium.com/legal/terms-for-google/
