#!/usr/bin/env bash
# Step 6: $TILES_DIR/basemap-manifest.json, served at /tiles/basemap/manifest.json.
# It tells the web app which URL to use, how far it can zoom and what credit to
# show. "version" changes whenever the data or a style changes, and is part of
# every tile URL, so cached tiles never outlive the build they came from.
. "$(dirname "$0")/lib.sh"
PM="$TILES_DIR/$TILESET-detail.pmtiles"
[ -s "$PM" ] && [ -s "$TILES_DIR/$TILESET-world.pmtiles" ] || { log "run 04-tiles.sh first"; exit 1; }
node "$REPO/infra/tiles/styles/build.mjs" --check
# The styles mask the world tiles inside the detail area: both must agree on it.
for style in streets dark; do
  python3 -I -c 'import json,sys; m=json.load(open(sys.argv[1]))["metadata"]; sys.exit(0 if (m["pk3d:detail-bbox"], m["pk3d:detail-minzoom"]) == (sys.argv[2], int(sys.argv[3]) + 1) else 1)' \
    "$REPO/infra/tiles/styles/$style.json" "$EXTRACT_BBOX" "$WORLD_MAXZOOM" \
    || { log "$style.json was generated for a different EXTRACT_BBOX / WORLD_MAXZOOM: edit infra/tiles/styles/build.mjs and rebuild it"; exit 1; }
done
STYLE_HASH="$(cat "$REPO"/infra/tiles/styles/*.json "$REPO/infra/tiles/config.json" "$TILES_DIR"/sprites/* | sha256sum | cut -c1-8)"
DATA_ID="$(readlink -f "$OSM_DIR/osm-input.osm.pbf" | xargs basename | sed 's/\.osm\.pbf$//; s/[^A-Za-z0-9]//g')"
OSM_TS="$(osmium fileinfo -g header.option.osmosis_replication_timestamp "$OSM_DIR/osm-input.osm.pbf" 2>/dev/null || true)"
# The planet extract has no timestamp in its header; the planet's date is in its name.
case "$DATA_ID" in region[0-9][0-9][0-9][0-9][0-9][0-9]) OSM_TS="20${DATA_ID:6:2}-${DATA_ID:8:2}-${DATA_ID:10:2}" ;; esac
python3 -I - "$TILES_DIR/basemap-manifest.json" "$DATA_ID-$STYLE_HASH" "$EXTRACT_BBOX" "$COVERAGE_BBOX" "$WORLD_MAXZOOM" "$OSM_TS" "$(( $(stat -c %s "$PM") + $(stat -c %s "$TILES_DIR/$TILESET-world.pmtiles") ))" <<'PY'
import json, sys, datetime
out, version, extract, coverage, world_max, osm_ts, size = sys.argv[1:]
manifest = {
    "version": version,
    "tiles": "/tiles/basemap/{version}/{style}/{z}/{x}/{y}{scale}.png",
    "styles": ["streets", "dark"],
    "scales": {"1": "", "2": "@2x"},
    "tileSize": 256,
    "scheme": "xyz",
    "projection": "EPSG:3857",
    "minzoom": 0,
    "maxzoom": 18,
    # Tiles are served everywhere at every zoom, but only "detail.bbox" has
    # OSM detail; elsewhere the picture stops gaining detail at world.maxzoom
    # and has no labels above it.
    "world": {"maxzoom": int(world_max) + 1},
    "detail": {"bbox": [float(v) for v in coverage.split(",")], "dataBbox": [float(v) for v in extract.split(",")], "vectorMaxzoom": 14},
    "attribution": {
        "text": "© OpenMapTiles © OpenStreetMap contributors",
        "html": '<a href="https://openmaptiles.org/" target="_blank" rel="noopener">© OpenMapTiles</a> '
                '<a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">© OpenStreetMap contributors</a>',
        "lowZoomNote": "Coastline, borders and lakes below zoom 8: Made with Natural Earth",
    },
    "labels": {"languages": ["en", "ur"]},
    "data": {"osmTimestamp": osm_ts or None, "pmtilesBytes": int(size),
             "built": datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")},
}
tmp = out + ".tmp"
json.dump(manifest, open(tmp, "w"), indent=2, ensure_ascii=False)
import os; os.replace(tmp, out)
print("manifest version", version, file=sys.stderr)
PY
