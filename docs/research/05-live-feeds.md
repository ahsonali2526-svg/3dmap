# 05 - Live data feeds (research, 2026-12-15)

Scope: Open-Meteo, USGS earthquakes, TomTom Traffic (+ alternatives), Mapillary, sun/moon libraries.

## How to read this file (verification levels)

The research sandbox could only open a few hosts directly. Each fact is tagged:

- **[P]** primary source read directly in this session (npm registry, GitHub source of the official repo, or a live call to the API host).
- **[S]** read only as a web-search excerpt of the official page (the page itself could not be opened: `open-meteo.com`, `developer.tomtom.com`, `docs.tomtom.com`, `www.mapillary.com`, `docs.here.com`, `developers.google.com`, `docs.mapbox.com` are all blocked from this session). Treat as probably right, re-check before signing a contract.
- **UNVERIFIED** third-party source only, conflicting sources, or not found.

Pakistan bounding box used below: lat 23.5 to 37.2, lon 60.8 to 77.9.

---

## 1. Open-Meteo

### 1.1 Versions and licence

| Item | Value | Level |
|---|---|---|
| API server (open-source) latest tag | `1.9.0` (git tag on `open-meteo/open-meteo`; release date UNVERIFIED) | [P] |
| Server code licence | AGPLv3 | [P] |
| Data licence | CC BY 4.0; attribution required, "must include a link next to any location Open-Meteo data are displayed" | [P] |
| npm `openmeteo` (FlatBuffers TS client) | 1.2.3 (2025-11-28), MIT | [P] |
| npm `@openmeteo/weather-map-layer` | 0.3.3 (2026-12-03), README says "not yet fully production-ready" | [P] |
| npm `@openmeteo/file-reader` | 0.0.21 (2026-10-29) | [P] |

Sources: https://github.com/open-meteo/open-meteo (README, tags), https://github.com/open-meteo/open-meteo-website (`src/routes/en/licence`, `terms`, `pricing`; last commit 2026-12-14), npm registry.

### 1.2 Endpoints and hostnames

| Purpose | URL | Level |
|---|---|---|
| Forecast, free | `https://api.open-meteo.com/v1/forecast` | [P] |
| Forecast, paid | `https://customer-api.open-meteo.com/v1/forecast?...&apikey=KEY` | [P] |
| Historical (ERA5 archive), free | `https://archive-api.open-meteo.com/v1/archive` (also `/v1/era5`) | [P] |
| Historical, paid | `https://customer-archive-api.open-meteo.com/...` | [P] (hostname appears in the website's own code/tests) |
| Historical forecast (archived model runs) | `https://historical-forecast-api.open-meteo.com/v1/forecast?start_date=&end_date=` | [P] |
| Geocoding, paid | `https://customer-geocoding-api.open-meteo.com/v1/search` | [P] |

"The API syntax is identical to the free tier - only the domain and key parameter differ." [P]

### 1.3 Current-conditions request

All seven variables we want are valid values of `current=` [P, website `docs/options.ts`]:
`temperature_2m, precipitation, rain, cloud_cover, wind_speed_10m, wind_direction_10m, weather_code`
(also available in `current`: `relative_humidity_2m, apparent_temperature, is_day, showers, snowfall, pressure_msl, surface_pressure, wind_gusts_10m`).

```
GET https://api.open-meteo.com/v1/forecast
  ?latitude=33.6844,24.8607,31.5204
  &longitude=73.0479,67.0011,74.3587
  &current=temperature_2m,precipitation,rain,cloud_cover,wind_speed_10m,wind_direction_10m,weather_code
  &wind_speed_unit=ms
  &timezone=Asia%2FKarachi
```

- Multi-location: "Multiple coordinates can be comma separated"; `timezone` may also be a comma-separated list, or `auto`. [P]
- Other documented parameters: `temperature_unit, wind_speed_unit, precipitation_unit, timeformat, timezone, past_days (0-92), forecast_days, start_date, models, cell_selection, apikey`. [P]
- Response shape for multiple locations (array with one object per location) and the default wind unit (km/h): UNVERIFIED in this session (live call failed, see 1.8).

### 1.4 Wind grid for animated particles

Findings [P, from the docs site source]:

1. **`bounding_box=south,west,north,east`** exists on the forecast API. It returns the model's native grid cells inside the box (top and right edges excluded so that boxes can be tiled).
   - Does **not** work with the default "best match"; an explicit `models=` is required (e.g. `ecmwf_ifs025`, `gfs_global`; exact list of model ids to pick UNVERIFIED).
   - "The results are limited to a maximum of 1000 locations."
   - Open-Meteo itself says: "The bounding box selection method is not recommended for building maps", and points to https://github.com/open-meteo/mapbox-layer (now `weather-map-layer`).
2. **No u/v variables on the standard forecast API.** `wind_u_component_10m` appears only in the option lists of the WeatherNext-3 and ensemble-mean docs pages. For the normal API request `wind_speed_10m` + `wind_direction_10m` and convert server-side:
   `u = -speed * sin(dir_rad)`, `v = -speed * cos(dir_rad)` (direction is the meteorological "from" direction).
3. **Grid size for Pakistan**: a 0.25 degree model gives about 55 x 69 = 3,800 cells, over the 1,000 limit. Options: four or more bbox calls, or our own explicit coordinate lists at 0.5 degree (about 28 x 35 = 980 points) or 1 degree (about 14 x 18 = 252 points). Particle animation interpolates anyway, so 0.5 or 1 degree is adequate.
4. **Call accounting** [P, formula in pricing page source]:
   `weight = max(1, (variables*models/10) * max(1, days/14)) * locations`.
   So a 980-point grid costs about 980 calls per refresh. Hourly refresh = 23,520 calls/day, which is over the free 10,000/day limit and is about 705k/month (fits the Standard plan's 1M). A 1 degree grid refreshed hourly is about 6,050 calls/day. (That bbox requests are counted per returned cell is inferred from the formula: UNVERIFIED.)
5. **Spatial files alternative**: Open-Meteo publishes whole-domain `.om` files on S3 (`https://openmeteo.s3.amazonaws.com/data_spatial/<model>/latest.json?variable=...`) read by `@openmeteo/weather-map-layer` through a MapLibre `om://` protocol; it has a wind example and vector "arrows" sources. It targets MapLibre/Mapbox, not Cesium; we would use `@openmeteo/file-reader` on the backend to decode a wind field and ship our own u/v texture. Feasibility in Node: UNVERIFIED.

Recommendation: backend job fetches a 0.5 or 1 degree grid (speed + direction) every 1 to 3 hours, converts to u/v, stores in Redis/PostGIS, serves one compact u/v texture or JSON to the client. Model data only updates every few hours, so faster polling has no value.

### 1.5 Rate limits and pricing [P, pricing and terms pages in website repo]

| | Free | API Standard | API Professional | API Enterprise |
|---|---|---|---|---|
| Commercial use | No | Yes | Yes | Yes |
| Per minute / hour / day | 600 / 5,000 / 10,000 | unlimited | unlimited | unlimited |
| Per month | 300,000 | 1M | 5M | >50M |
| Forecast, air quality, elevation, flood, geocoding, marine | yes | yes | yes | yes |
| Historical weather, historical forecast, ensemble, climate, satellite radiation, previous runs | yes | **no** | yes | yes |
| Reserved servers, 99.9% uptime target | no | yes | yes | yes |

- **Prices**: not present in the page source (rendered from Stripe). Open-Meteo's own blog post (older) gives Standard $29/month and Professional $99/month; a German review site says EUR 29 / EUR 99; Enterprise is by quote. **Current price and currency: UNVERIFIED.**
- Fixed monthly price, no overage charges; emails at 80/90/100%; "until [the usage dashboard] is live, no hard cutoffs are enforced".
- Free tier: limits apply "by IP addresses and application"; shared hosting egress IPs get limited early. Non-commercial means no subscriptions, no advertising, not a commercial product. **A production public product must budget for at least Standard; if we want the Historical API for replay, Professional.**

### 1.6 Historical / archive

- `archive-api.open-meteo.com/v1/archive` with `start_date`, `end_date`, `hourly=`/`daily=`; README states 80 years of history. [P]
- `historical-forecast-api.open-meteo.com/v1/forecast` serves archived high-resolution forecasts. [P]
- Paid access to both requires Professional. [P]

### 1.7 Self-hosting [P, `docs/getting-started.md`]

```
docker run -d --rm --name open-meteo -v open-meteo-data:/app/data \
  -e REMOTE_DATA_DIRECTORY=https://openmeteo.s3.amazonaws.com/data/ \
  -e CACHE_SIZE=8GB -p 127.0.0.1:8080:8080 ghcr.io/open-meteo/open-meteo
curl "http://127.0.0.1:8080/v1/forecast?latitude=33.68&longitude=73.05&models=ecmwf_ifs025&hourly=temperature_2m"
```

- Image: `ghcr.io/open-meteo/open-meteo` (also AWS ECR public). Ubuntu 22.04 apt package also exists.
- Hardware: x86-64 or Arm with SIMD, 8 GB RAM minimum (16 GB recommended), 100 GB+ NVMe.
- In this mode data is read from Open-Meteo's S3 bucket on demand and cached; docs warn it is "generally slower than the free Open-Meteo API" (several seconds on cold cache).
- Gotchas: AGPLv3 applies if we modify and expose the server. Self-hosting removes the non-commercial restriction of the hosted API, but the data stays CC BY 4.0 (attribution).

### 1.8 Live request

Three attempts from the sandbox to `api.open-meteo.com/v1/forecast` (initial, plus two retries more than 30 s later):

```
1) HTTP 429  {"error":true,"reason":"Daily API request limit exceeded. Please try again tomorrow."}
2) curl: (35) Recv failure: Connection reset by peer
3) curl: (35) Recv failure: Connection reset by peer
```

No sample payload could be obtained. This is itself a finding: the sandbox's shared egress IP had already used the free daily quota, exactly the failure mode the terms describe for shared IPs. Do not ship the free endpoint from shared cloud egress.

---

## 2. USGS earthquakes

All of this section is [P]: read from `earthquake.usgs.gov` directly.

### 2.1 Summary feeds (GeoJSON)

Template: `https://earthquake.usgs.gov/earthquakes/feed/v1.0/summary/{level}_{period}.geojson`

- `level`: `significant`, `4.5`, `2.5`, `1.0`, `all`
- `period`: `hour`, `day`, `week`, `month`
- All 20 combinations exist, e.g. `all_hour`, `all_day`, `all_week`, `all_month`, `2.5_day`, `2.5_week`, `4.5_week`, `significant_month`.
- Cadence: every feed "Updated every minute". Response header observed: `cache-control: public, max-age=60` (CloudFront). Poll at most once per 60 s.
- Feeds are global; filter to Pakistan ourselves. USGS asks automated apps to prefer the feeds over the query API.
- Caveat for us: USGS detection threshold outside the US is roughly M4+, so `2.5_*` feeds will show few Pakistan events (10 events M2.5+ in the bbox in the last 30 days, see 2.3).

Fields: `metadata {generated, url, title, api, count, status}`, `bbox`, and per feature
`properties {mag, place, time (ms epoch), updated, tz, url, detail, felt, cdi, mmi, alert, status, tsunami, sig, net, code, ids, sources, types, nst, dmin, rms, gap, magType, type, title}`,
`geometry.coordinates = [longitude, latitude, depth_km]`, `id`.

Source: https://earthquake.usgs.gov/earthquakes/feed/v1.0/geojson.php

### 2.2 FDSN event query API

Base: `https://earthquake.usgs.gov/fdsnws/event/1/{method}`; methods `query`, `count`, `version`, `catalogs`, `contributors`, `application.json`. Service version returned: `2.9.0`.

Pakistan query:

```
https://earthquake.usgs.gov/fdsnws/event/1/query?format=geojson
  &minlatitude=23.5&maxlatitude=37.2&minlongitude=60.8&maxlongitude=77.9
  &starttime=2026-11-15&minmagnitude=2.5&orderby=time&limit=1000
```

- Parameters: `format` (geojson, csv, kml, quakeml/xml, text; default quakeml), `starttime` (default now minus 30 days), `endtime`, `updatedafter` (use for incremental sync), rectangle `min/maxlatitude`, `min/maxlongitude`, circle `latitude, longitude, maxradius|maxradiuskm`, `minmagnitude`, `orderby`, `limit`, `eventid`, `includedeleted`.
- Hard cap: 20,000 events per request (`count` returns `"maxAllowed":20000`).
- New on the docs page: planned time/area limits, "not enforced yet", e.g. 1,830 days for unlimited rectangle searches; no time limit when `orderby=time` with `limit<=1000`. Build the historical backfill as paged yearly windows with `limit<=1000` or `orderby=time`.
- Times are UTC ISO8601 unless an offset is given.

Source: https://earthquake.usgs.gov/fdsnws/event/1/

### 2.3 Live samples (2026-12-15, trimmed)

`GET .../summary/4.5_day.geojson` -> HTTP 200

```json
{"type":"FeatureCollection","metadata":{"generated":1797322065000,"url":"https://earthquake.usgs.gov/earthquakes/feed/v1.0/summary/4.5_day.geojson","title":"USGS Magnitude 4.5+ Earthquakes, Past Day","status":200,"api":"2.8.2","count":15},
 "features":[{"type":"Feature","properties":{"mag":5.3,"place":"52 km ENE of Ossora, Russia","time":1797315717042,"updated":1797316696040,"tz":null,"url":"https://earthquake.usgs.gov/earthquakes/eventpage/us7000u6a3","detail":"https://earthquake.usgs.gov/earthquakes/feed/v1.0/detail/us7000u6a3.geojson","felt":null,"cdi":null,"mmi":null,"alert":null,"status":"reviewed","tsunami":0,"sig":432,"net":"us","code":"7000u6a3","ids":",us7000u6a3,","sources":",us,","types":",origin,phase-data,","nst":109,"dmin":6.721,"rms":0.88,"gap":40,"magType":"mww","type":"earthquake","title":"M 5.3 - 52 km ENE of Ossora, Russia"},"geometry":{"type":"Point","coordinates":[163.9549,59.3804,10]},"id":"us7000u6a3"}, "..."]}
```

`GET .../fdsnws/event/1/count?format=geojson&starttime=2026-11-15&<Pakistan bbox>&minmagnitude=2.5` -> `{"count":10,"maxAllowed":20000}`

`GET .../fdsnws/event/1/query?format=geojson&starttime=2026-11-15&<Pakistan bbox>&minmagnitude=4&orderby=time&limit=2` -> HTTP 200

```json
{"type":"FeatureCollection","metadata":{"generated":1797322131000,"title":"USGS Earthquakes","status":200,"api":"2.9.0","limit":2,"offset":1},
 "features":[{"type":"Feature","properties":{"mag":4,"place":"77 km NNW of Bela, Pakistan","time":1797089375461,"updated":1797102068040,"status":"reviewed","tsunami":0,"sig":246,"net":"us","code":"7000u5vh","magType":"mb","type":"earthquake","title":"M 4.0 - 77 km NNW of Bela, Pakistan","detail":"https://earthquake.usgs.gov/fdsnws/event/1/query?eventid=us7000u5vh&format=geojson"},"geometry":{"type":"Point","coordinates":[66.055,26.89,36.842]},"id":"us7000u5vh"},
 {"type":"Feature","properties":{"mag":4.3,"place":"56 km SW of Ashkāsham, Afghanistan","time":1796991751722,"magType":"mb","title":"M 4.3 - 56 km SW of Ashkāsham, Afghanistan"},"geometry":{"type":"Point","coordinates":[71.1404,36.2849,91.569]},"id":"us7000u5l9"}],
 "bbox":[66.055,26.89,36.842,71.1404,36.2849,91.569]}
```

### 2.4 Licence, price, gotchas

- Price: free, no key. Rate limits: none published on the pages read.
- Licence: USGS-authored data is US public domain; the policy page (`www.usgs.gov`) is blocked from this session, so the exact wording and the requested credit line are **UNVERIFIED**. Plan to credit "USGS Earthquake Hazards Program".
- Storing history for replay: no restriction found; public-domain status makes this safe (subject to the caveat above).
- Events get revised and deleted: upsert by `id`, use `updated`, and handle `status: "deleted"`.
- Feed `api` version (2.8.2) differs from FDSN service (2.9.0); do not depend on `metadata.api`.

---

## 3. TomTom Traffic

### 3.1 BLOCKER: Pakistan coverage

- TomTom's Traffic API market-coverage page (search excerpts of the official page) lists, for Asia, India, Indonesia, Malaysia, Philippines, Singapore, Thailand, Vietnam and others with both Traffic Incidents and Traffic Flow ticked. **Pakistan does not appear in the traffic table in any excerpt returned.** TomTom's coverage pages state that a market missing from the tables is not supported. [S]
- Pakistan does appear on the Map Display coverage page (star = simplified/partial map data) and on Routing coverage (calculate route ticked, real-time traffic column blank). [S]
- M-2 motorway: no source of any kind. UNVERIFIED, and moot if the country is not covered.
- The excerpt of the legacy-URL coverage page was flagged by the search tool as old. Final confirmation requires opening https://docs.tomtom.com/traffic-api/documentation/tomtom-maps/v1/product-information/market-coverage or simply requesting one flow tile over Lahore with a free key (10-minute test). **Direct read: UNVERIFIED.**

Working assumption: TomTom has no usable live traffic for Pakistan.

### 3.2 API versions and URL templates [S]

Two generations exist; base URL `api.tomtom.com`.

Legacy "TomTom Maps" Traffic API:

| Service | Template |
|---|---|
| Raster flow tiles (v4) | `https://api.tomtom.com/traffic/map/4/tile/flow/{style}/{zoom}/{x}/{y}.png?key=KEY&thickness=10&tileSize=256` |
| Vector flow tiles (v4) | `https://api.tomtom.com/traffic/map/4/tile/flow/{type}/{zoom}/{x}/{y}.pbf?key=KEY` (exact form UNVERIFIED) |
| Flow Segment Data (v4) | `https://api.tomtom.com/traffic/services/4/flowSegmentData/{style}/{zoom}/json?point={lat},{lon}&unit=kmph&key=KEY`; returns `currentSpeed`, `freeFlowSpeed` and travel times for the nearest road fragment |
| Incident Details (v5) | `https://api.tomtom.com/traffic/services/5/incidentDetails?bbox={minLon},{minLat},{maxLon},{maxLat}&fields=...&language=&categoryFilter=&timeValidityFilter=&key=KEY` (a 10,000 km2 bbox cap is reported by a third party: UNVERIFIED) |

- Raster flow styles: `absolute`, `relative`, `relative0`, `relative0-dark`, `relative-delay`, `reduced-sensitivity`. `relative*` = speed relative to free-flow; `relative-delay` draws only segments that differ from free-flow; TomTom recommends `relative0` / `relative0-dark`. `thickness` (1-20, default 10) only works with `absolute`, `relative`, `relative-delay`, `reduced-sensitivity`.

Newer "TomTom Orbis Maps" Traffic API (v1 and v2 documented):

| Service | Template |
|---|---|
| Raster flow, Orbis | `https://api.tomtom.com/maps/orbis/traffic/tile/flow/{zoom}/{x}/{y}.png?apiVersion=1&key=KEY` (styles `light`, `dark` via a `style` query parameter) |
| Vector flow, Orbis v1 | `https://api.tomtom.com/maps/orbis/traffic/tile/flow/{zoom}/{x}/{y}.pbf?apiVersion=1&key=KEY` |
| Vector flow, Orbis v2 | `https://api.tomtom.com/maps/orbis/traffic/flow/vector/tile/{zoom}/{x}/{y}?apiVersion=2&key=KEY` |
| Vector incidents, Orbis v2 | `https://api.tomtom.com/maps/orbis/traffic/incidents/vector/tile/{zoom}/{x}/{y}?apiVersion=2&key=KEY` |

- Zoom 0-22; v2 docs recommend the `TomTom-Api-Key` header over `?key=`.
- No Orbis equivalent of Flow Segment Data was found.
- Whether the legacy v4 endpoints have a published sunset date: UNVERIFIED.
- SDK: npm `@tomtom-org/maps-sdk` 1.1.0 (2026-12-10) is the current web SDK; `@tomtom-international/web-sdk-maps` 6.25.0 (2026-01-22) is the legacy one. Both proprietary licence ("SEE LICENSE IN LICENSE.txt"). [P] Neither is needed for Cesium; tiles can go into a `UrlTemplateImageryProvider`.

### 3.3 Pricing

- Free: **50,000 tile requests/day + 2,500 non-tile requests/day**, usable on any API, no card. Over the free quota requests get HTTP 429 unless on Pay As You Grow with credit. [S, official pricing page excerpt]
- Pay As You Grow, per 1,000 requests: traffic/map tiles about **$0.08**, traffic non-tile (flow segment, incident details) about **$0.75**. Third-party aggregators only, which say they read docs.tomtom.com: **UNVERIFIED**.
- Some aggregators mention a TomTom price change effective 2026-07-01 with no details: UNVERIFIED. Re-read https://docs.tomtom.com/pricing before budgeting.

### 3.4 Terms: caching, proxying, recording history [S]

From the developer-portal terms (https://developer.tomtom.com/terms-and-conditions), clause 11.4 as excerpted:

- "The caching or storing of any Results shall be prohibited except that you may cache Results delivered by the Licensed Products provided that..." caching is limited to the maximum age set in the cache-control headers (11.4.2).
- Nothing in 11.4 "entitles any form of caching for the purpose of scaling results to serve multiple clients or users".
- Separate retention limits (90 days; 60 days for "traffic analytics products") apply to downloadable/analytics products, not to the live API.
- Older TomTom traffic feed EULAs (2017-2019) limited server storage to 24 hours.

Answer to "may we record traffic history for replay?": **No, not under the standard self-service terms.** Storing results beyond cache-control lifetime and serving one cached response to many users are both excluded. A server-side proxy that only hides the key and forwards each user's request is not addressed by the excerpts (UNVERIFIED); a shared tile cache is prohibited. Historical replay would need a negotiated licence (TomTom sells Traffic Stats / historical products separately). Full clause text not read directly.

### 3.5 Alternatives

| Provider | Pakistan traffic coverage | Price | Can we store history? | Notes |
|---|---|---|---|---|
| **Google Maps Platform** | **Yes**: official coverage table marks Pakistan as supported for Traffic Layer and driving directions; Navigation SDK table shows traffic for Pakistan; Routes API two-wheeler list includes Pakistan [S, https://developers.google.com/maps/coverage] | Routes API Compute Routes: Essentials about $5/1,000 after 10,000 free per month; Pro (traffic-aware) about $10/1,000 after 5,000 free per month; Enterprise about $15/1,000 after 1,000 free. Third-party blogs agree, official price page not read: UNVERIFIED | Google terms on caching and on showing Google content on a non-Google map were not read: UNVERIFIED, expect restrictions | Google offers no traffic tile endpoint for third-party renderers; the Traffic Layer only draws inside Google's own map SDKs. For Cesium the route is: Routes API per corridor (e.g. M-2 Islamabad-Lahore) with traffic-aware durations and per-segment speed intervals, then colour our own road geometry. Field names not verified in this session |
| **HERE Traffic API v7** | Not confirmed. HERE says real-time traffic covers "more than 70 countries"; the country list page was not retrieved. Only hint: Urdu (PK) is a supported incident-translation language. **UNVERIFIED** | Third-party: 5,000 free/month then about $2.50-$2.92 per 1,000 for real-time traffic. Official table blank in excerpt: UNVERIFIED | Not researched: UNVERIFIED | Has raster/vector traffic tiles and a flow endpoint with jam factor, so it is the best technical fit if Pakistan is covered. Check https://docs.here.com (Traffic coverage page) |
| **Mapbox Traffic (`mapbox.mapbox-traffic-v1`)** | Not confirmed. Mapbox marketing lists North America, Western Europe, Middle East, ANZ, Japan/Korea and says to contact them for other markets. Directions traffic list truncated before "P". **UNVERIFIED** | Traffic Data product is Enterprise-plan only [S]; tileset pricing UNVERIFIED | UNVERIFIED | Lowest priority |

Decision-relevant summary: among the four, only Google has documented live traffic for Pakistan, and it cannot be consumed as tiles on a Cesium globe. Plan the traffic layer as (a) a small set of named corridors polled through a routes API and drawn on our own OSM road geometry, with our own time series of the derived congestion level if the provider's terms permit (to be checked), or (b) descope live traffic. Ask HERE sales for Pakistan flow coverage before deciding.

---

## 4. Mapillary

### 4.1 Versions

| Item | Value | Level |
|---|---|---|
| API | v4, host `https://graph.mapillary.com` (default endpoint in MapillaryJS source) | [P] |
| `mapillary-js` latest stable | **4.1.2** (changelog date 2023-11-15), MIT | [P] |
| `mapillary-js` next | 5.0.0-beta.6 (2026-10-01), repo active (last commit 2026-11-30), depends on three 0.152.2 | [P] |
| Official demo | https://github.com/mapillary/api-demo (last commit 2026-12-11), uses MapillaryJS 4 + MapLibre | [P] |

### 4.2 Endpoints

Vector tiles [P, official api-demo source]:

```
https://tiles.mapillary.com/maps/vtp/mly1_public/2/{z}/{x}/{y}?access_token={token}                    coverage
https://tiles.mapillary.com/maps/vtp/mly_map_feature_point/2/{z}/{x}/{y}?access_token={token}          map features
https://tiles.mapillary.com/maps/vtp/mly_map_feature_traffic_sign/2/{z}/{x}/{y}?access_token={token}   traffic signs
```

- Also documented: `mly1_computed_public` (coverage with computer-vision-corrected positions). [S]
- Coverage tile layers: `overview` (low zoom points), `sequence` (lines), `image` (points, zoom 14). Zoom ranges per layer (commonly 0-5 / 6-14 / 14): from community code, UNVERIFIED. These are Mapbox Vector Tiles; Cesium has no native MVT layer, so render via a 2D inset (MapLibre) or decode in the backend/worker and draw polylines.

Graph API [S unless noted]:

| Call | Notes |
|---|---|
| `GET https://graph.mapillary.com/images?bbox={west},{south},{east},{north}&fields=id,captured_at,compass_angle,computed_geometry,geometry,sequence,is_pano,thumb_1024_url&limit=N` | Returns up to `limit` images, nearest the bbox centre first. `limit` default 2000, max 5000 per one excerpt (an older forum post says max 2000). bbox must be small (third-party: under 0.01 degree square): UNVERIFIED. No real pagination, so tile the area into small boxes or, better, read image ids from the z14 coverage tiles |
| `GET https://graph.mapillary.com/{image_id}?fields=...` | Fields include `id, captured_at, compass_angle, computed_compass_angle, geometry, computed_geometry, altitude, computed_altitude, camera_type, make, model, creator, sequence, is_pano, quality_score, width, height, thumb_256_url, thumb_1024_url, thumb_2048_url, thumb_original_url, sfm_cluster, mesh` (`sfm_cluster` confirmed in MapillaryJS source [P]) |
| `GET https://graph.mapillary.com/image_ids?sequence_id={id}` | Image ids of a sequence in capture order; `fields` is not honoured here. Path `image_ids` confirmed in MapillaryJS source [P] |
| `GET https://graph.mapillary.com/images?image_ids=a,b,c&fields=...` | Batch fetch, used by MapillaryJS [P] |

Auth: tiles take `?access_token=`; graph calls should send `Authorization: OAuth {token}` header (header form UNVERIFIED) or `access_token` query. Thumbnail URLs are signed and expire, so do not persist them; persist image ids.

### 4.3 Tokens [S]

- **Client token** (`MLY|<app id>|<secret>`): created by registering an application at https://www.mapillary.com/dashboard/developers; enough for all public read endpoints, tiles and MapillaryJS. It ends up in browser code by design; still prefer proxying tile/graph calls through our backend to protect the quota.
- **User/OAuth token**: only for acting on behalf of a user (private/organisation data, uploads). Not needed. Details UNVERIFIED.

### 4.4 Rate limits [S, official API docs excerpt]

- `graph.mapillary.com/:image_id` entity calls: 60,000 requests/minute per app.
- `graph.mapillary.com/images?bbox=` search: 10,000 requests/minute per app.
- `tiles.mapillary.com`: **50,000 requests/day** per app. This is the tight one: a public viewer panning Pakistan can exhaust it, so cache coverage tiles on our backend if the terms allow (UNVERIFIED) or prefetch Pakistan coverage on a schedule.
- Price: free. No paid tier found.

### 4.5 MapillaryJS usage [P, README]

```ts
import { Viewer } from "mapillary-js";
import "mapillary-js/dist/mapillary.css";
const viewer = new Viewer({ accessToken: "MLY|...", container: "mly", imageId: "<image id>" });
```

- Events/methods (`viewer.moveTo(id)`, `viewer.on("image", ...)`, `viewer.on("position", ...)`) are the v4 API as I know it: UNVERIFIED in this session.
- It is its own WebGL (three.js) viewer; run it in a side panel or picture-in-picture next to Cesium and sync camera position/bearing to a marker on the globe. Do not try to share the Cesium GL context.
- Stay on 4.1.2 for production; 5.0 is still beta after nearly two years.

### 4.6 Licence and derived works

- Images: **CC BY-SA 4.0** ("User Content provided by other users is subject to the CC BY-SA license, unless Mapillary indicates otherwise"). [S, mapillary.com/terms excerpt]
- Commercial use is subject to additional terms in "Section 12" of the Terms of Use; some content may be licensed separately. [S] Section text not read: UNVERIFIED.
- Attribution [P, official api-demo README]: if serving downloaded images from our servers, visibly attribute and link to the Mapillary homepage or image page; if integrating data Mapillary extracts from imagery (API or vector tiles), visibly attribute and link to Mapillary.
- **3D reconstruction from image sequences**: no primary text obtained. What is established: CC BY-SA 4.0 itself permits adaptations, including commercial ones, on condition of attribution and share-alike of the adapted material. A photogrammetric mesh/point cloud textured from the images is very likely an adaptation, so we would have to publish that derived 3D asset under CC BY-SA 4.0 with per-contributor attribution. Secondary sources conflict on whether Mapillary's own derived data is offered under ODbL or CC BY-SA, and on what Section 12 adds for commercial users. Mapillary's API also exposes its own SfM output (`sfm_cluster`, `mesh` fields); licence of that data UNVERIFIED. **Whole question UNVERIFIED: read https://www.mapillary.com/terms (sections on API, derived data, section 12) and get legal sign-off before building a reconstruction pipeline.** Also relevant: privacy blurring is applied by Mapillary to served images; bulk-downloading to our servers moves that compliance burden to us.
- Pakistan coverage density was not measured (tiles host blocked): UNVERIFIED. Expect sparse coverage outside major cities.

---

## 5. Sun / moon computation

### 5.1 Candidates [P: npm registry and GitHub sources]

| Library | Latest | Maintained? | Licence | Types | Notes |
|---|---|---|---|---|---|
| **Cesium built-in** | cesium 1.148.1 (2026-12-02), Apache-2.0 | yes, monthly | Apache-2.0 | built in | `Simon1994PlanetaryPositions.computeSunPositionInEarthInertialFrame(julianDate, result)` and `.computeMoonPositionInEarthInertialFrame(julianDate, result)`; drives `scene.sun`, `scene.moon`, `SunLight` (default intensity 2.0) |
| **suncalc** (mourner, original) | **2.1.4** (2026-11-10) | **yes, revived**: 2.0 rewrite and five releases in Oct-Nov 2026 | BSD 2-clause style (LICENSE file; npm `license` field empty) | bundled `index.d.ts`, ESM + CJS | sun position, sunlight phases, moon position, illumination, moonrise/set |
| suncalc3 (fork) | 2.0.5 (2022-05-19) | stale | not checked | - | superseded by suncalc 2.x |
| **astronomy-engine** | 2.1.19 (2023-12-14) | stable but no release in 3 years | MIT | bundled `astronomy.d.ts` | far broader: `SearchRiseSet`, `Horizon`, `MoonPhase`, `Illumination`, eclipses, equinoxes, planets |

Sources: https://github.com/mourner/suncalc, https://github.com/cosinekitty/astronomy, https://github.com/CesiumGS/cesium (`packages/engine/Source/Core/Simon1994PlanetaryPositions.js`, `Scene/SunLight.js`).

### 5.2 Gotchas

- **suncalc 2.0 is a breaking rewrite** ("breaking changes to units and conventions"): angles are now **degrees**, azimuth is **clockwise from north** (1.x used radians and azimuth from south). Most blog snippets and `@types/suncalc` 1.9.2 describe the old API; do not install `@types/suncalc` with 2.x.
- suncalc 2.x signatures: `getPosition(date, lat, lng)`, `getTimes(date, lat, lng, height = 0, utcOffset)`, `getMoonPosition(date, lat, lng)`, `getMoonIllumination(date)`, `getMoonTimes(date, lat, lng, utcOffset)`. Stated accuracy: about 0.08-0.09 degrees position, about 15 s rise/set.
- Cesium's Simon1994 functions return positions in the **inertial** frame; to get a direction in Earth-fixed coordinates multiply by `Transforms.computeIcrfToFixedMatrix(time)` (needs EOP data preloaded, else fall back to `computeTemeToPseudoFixedMatrix`). For rendering we never need to do this by hand: set `viewer.clock.currentTime`, `scene.globe.enableLighting = true`, and keep `scene.sun` / `scene.moon` / `scene.light = new SunLight()`. Whether Cesium renders the moon's phase correctly: UNVERIFIED.
- Cesium has no rise/set/twilight API; that is why a second library is needed for the UI.

### 5.3 Recommendation

- Rendering (sun direction, shadows, day/night terminator, moon position): Cesium built-in only. One source of truth, no drift between two ephemerides.
- UI facts (sunrise, sunset, golden hour, moon phase, moonrise for a clicked city): **suncalc 2.1.4**. Small, typed, actively maintained, accuracy is far beyond what the UI needs.
- Use astronomy-engine only if we add eclipses or planets.

### 5.4 Asia/Karachi time handling

- Keep everything in UTC internally: Cesium `JulianDate`, PostGIS `timestamptz`, feed timestamps (USGS ms epoch; Open-Meteo returns local ISO strings without offset when `timezone=Asia/Karachi` is set, so prefer `timeformat=unixtime` or `timezone=GMT` on the backend; behaviour UNVERIFIED in this session).
- Display with `Intl.DateTimeFormat(locale, { timeZone: "Asia/Karachi", ... })`. Verified in Node here: `2026-12-15T08:00:00Z` formats as `15/12/2026, 13:00:00 GMT+5`. [P]
- Asia/Karachi is UTC+5; Pakistan currently observes no DST, but it did in some past years, so historical replay must go through the IANA zone rather than a hard-coded +5 (historical DST years: UNVERIFIED, from memory).
- suncalc "which day" trap: without `utcOffset`, `getTimes` picks the solar day around the given instant. Pass `utcOffset = 300` (minutes east of UTC) for Pakistan so that results belong to the PKT calendar day regardless of the server or browser zone.
- Never use `Date#getHours()` and friends for display: they use the viewer's browser zone, which is wrong for users outside Pakistan.

---

## 6. UNVERIFIED list (consolidated)

1. Open-Meteo current plan prices (blog says $29 / $99 per month; Enterprise by quote).
2. Open-Meteo multi-location response shape, default units, exact model ids for `bounding_box`, per-cell call counting for bbox requests, Node decoding of `.om` spatial files; no live sample obtained (429 daily limit on shared IP, then connection resets).
3. Open-Meteo server 1.9.0 release date.
4. USGS public-domain wording and preferred credit line (policy page blocked).
5. TomTom Pakistan traffic coverage by direct page read (excerpts say not listed); M-2 coverage.
6. TomTom per-1,000 prices ($0.08 tile, $0.75 non-tile), rumoured July 2026 price change, legacy v4 sunset, exact legacy vector flow tile template, 10,000 km2 incident bbox cap.
7. TomTom clause 11.4 full text; whether a pass-through (non-caching) proxy is allowed.
8. HERE: Pakistan traffic coverage, official traffic price, storage terms.
9. Google: official Routes API prices, caching/display terms, exact per-segment traffic field names.
10. Mapbox: Pakistan traffic coverage, pricing, terms.
11. Mapillary: Terms of Use section 12 and derived-data clauses (3D reconstruction), licence of `sfm_cluster`/`mesh` data, bbox size limit and `limit` maximum, coverage tile zoom ranges, auth header form, tile caching permission, OAuth details, MapillaryJS event names, Pakistan coverage density.
12. Cesium moon phase rendering; Pakistan's historical DST years.

Hosts that would need to be allowed to close these: `open-meteo.com`, `developer.tomtom.com`, `docs.tomtom.com`, `www.mapillary.com`, `tiles.mapillary.com`, `graph.mapillary.com`, `docs.here.com`, `developers.google.com`, `docs.mapbox.com`, `www.usgs.gov`.
