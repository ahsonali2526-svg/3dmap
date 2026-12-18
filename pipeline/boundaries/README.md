# Administrative boundaries (provisional)

Country, province, district and tehsil outlines for search and the
"Administrative boundaries" layer.

**Status: provisional.** These come from geoBoundaries gbOpen until the
official dataset is chosen. The map shows the dataset's name and the word
"provisional" whenever the layer is on, and search marks provinces, districts
and tehsils from it as provisional.

```bash
bash pipeline/boundaries/build.sh   # writes data/boundaries/adm0..3.geojson + manifest.json
```

## Pinned release

`sources.json` pins geoBoundaries commit `8ce2700` (build of 2023-12-12) and
the sha256 of each file:

| Level         | Units | Source (per geoBoundaries metadata)           | Licence       |
| ------------- | ----- | --------------------------------------------- | ------------- |
| ADM0 country  | 1     | OpenStreetMap, Wambacher                      | ODbL 1.0      |
| ADM1 province | 7     | geoBoundaries, Wikipedia                      | Public domain |
| ADM2 district | 126   | geoBoundaries, Wikipedia                      | Public domain |
| ADM3 tehsil   | 554   | Pathways Data Pvt. Ltd. (from the PBS census) | ODbL 1.0      |

The script downloads the files from GitHub. They are Git LFS objects; where
the machine cannot reach GitHub's LFS storage (the build machine used for
Phase 2 could not), download the four `geoBoundaries-PAK-ADM{0..3}.geojson`
files from the geoBoundaries site or repository elsewhere and copy them into
`data/boundaries/src/`. Either way each file is checked against the pinned
sha256, and a file that differs is refused, so the map always shows exactly
the dataset it names.

Known limits of this dataset, to keep in mind until the official one replaces
it: the levels come from different sources and years (2017 and 2019), so
their edges do not always line up, and the representation of disputed areas
follows the sources, not an official position.

## Output

One GeoJSON per level with `properties.id` and `properties.name` only, plus a
manifest (dataset, title, version, status, attribution, sha256 per file) that
the database loader checks before loading.

## Tests

```bash
data/boundaries/tools/venv/bin/python -m pytest -q pipeline/boundaries/tests
```
