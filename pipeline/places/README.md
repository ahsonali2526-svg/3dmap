# Places (search and place-name labels)

Builds the gazetteer that powers the search box and the "Place names" layer,
from the OpenStreetMap extract that `pipeline/osm/build.sh` already made.

```bash
bash pipeline/osm/build.sh      # once: makes data/osm/osm-input.osm.pbf
bash pipeline/places/build.sh   # writes data/places/places.ndjson.gz + manifest.json
```

The database loads it when the `migrate` job runs with `GEODATA_DIR` pointing
at the data folder (the Compose files do this), and again whenever the files
change (the manifest's sha256 is compared).

## What is kept

Named settlements (city, town, village, hamlet, suburb, quarter, neighbourhood,
locality), peaks, passes, glaciers, lakes, rivers, airports, railway stations
and national parks inside the extract box. Each record has its local name, its
English and Urdu names where OSM has them (`name:en`, `name:ur`), a point, an
extent for areas and rivers, population and elevation when tagged, and a rank
from 1 (largest cities) to 9 used to thin labels when zoomed out.

## Honesty

- Names, populations and elevations are what OpenStreetMap contributors
  tagged; nothing is filled in. A place with no `name:ur` is shown with its
  local name in Urdu, not a machine transliteration.
- Population tags in OSM are of mixed age and source. They are used only to
  rank places, never shown as census figures (those arrive in Phase 5 with
  their own sources).

## Licence

ODbL 1.0, © OpenStreetMap contributors. The gazetteer is a Derivative
Database; the credit is shown on the map while the layer is on and under the
search results.

## Tests

```bash
data/places/tools/venv/bin/python -m pytest -q pipeline/places/tests
```
