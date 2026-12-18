#!/usr/bin/env bash
# Step 6: $TILES_DIR/basemap-manifest.json, served at /tiles/basemap/manifest.json.
# It tells the API (and through it the web app) which tile address to use, how
# far it can zoom and what credit to show.
#
# "version" is the fingerprint of the styles, sprites, fonts and vector tiles
# (infra/tiles/fingerprint.mjs) and is part of every tile address. The tile
# renderer computes the same fingerprint from the files it has loaded and
# answers only for that one, and it restarts itself when the files change, so:
#   - nothing has to be restarted by hand after a data build or a style edit;
#   - a tile drawn from old styles or data can never be stored or served under
#     the new version, whatever order things happen in.
# Run this step after ANY change to infra/tiles/styles, infra/tiles/config.json
# or the data (build.sh does): until the manifest names the new fingerprint,
# the API reports Streets and Dark as not available rather than show stale tiles.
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
VERSION="$(node "$REPO/infra/tiles/fingerprint.mjs" --styles "$REPO/infra/tiles/styles" --config "$REPO/infra/tiles/config.json" --data "$TILES_DIR")"
DATA_ID="$(readlink -f "$OSM_DIR/osm-input.osm.pbf" | xargs basename | sed 's/\.osm\.pbf$//; s/[^A-Za-z0-9]//g')"
OSM_TS="$(osmium fileinfo -g header.option.osmosis_replication_timestamp "$OSM_DIR/osm-input.osm.pbf" 2>/dev/null || true)"
# The planet extract has no timestamp in its header; the planet's date is in its name.
case "$DATA_ID" in region[0-9][0-9][0-9][0-9][0-9][0-9]) OSM_TS="20${DATA_ID:6:2}-${DATA_ID:8:2}-${DATA_ID:10:2}" ;; esac
python3 -I - "$TILES_DIR/basemap-manifest.json" "$VERSION" "$EXTRACT_BBOX" "$COVERAGE_BBOX" "$WORLD_MAXZOOM" "$OSM_TS" "$DATA_ID" "$(( $(stat -c %s "$PM") + $(stat -c %s "$TILES_DIR/$TILESET-world.pmtiles") ))" <<'PY'
import json, sys, datetime
out, version, extract, coverage, world_max, osm_ts, data_id, size = sys.argv[1:]
manifest = {
    "version": version,
    # What the API hands to the app (apps/api/src/modules/map/service.ts). ".png"
    # in place of ".webp" is also served.
    "tiles": "/tiles/basemap/{version}/{style}/{z}/{x}/{y}{scale}.webp",
    "formats": ["webp", "png"],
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
        # Plain text, for exports and anywhere links cannot be shown.
        "text": "© OpenMapTiles © OpenStreetMap contributors",
        # The parts of "text" (and of "lowZoomNote") that must link to their
        # source: OpenStreetMap's attribution guideline asks for a link to the
        # copyright page (which states the ODbL), OpenMapTiles' CC-BY for a link back.
        "links": [
            {"text": "© OpenMapTiles", "url": "https://openmaptiles.org/"},
            {"text": "© OpenStreetMap contributors", "url": "https://www.openstreetmap.org/copyright"},
            {"text": "Natural Earth", "url": "https://www.naturalearthdata.com/"},
        ],
        "lowZoomNote": "Coastline, borders and lakes below zoom 8: Made with Natural Earth",
    },
    "labels": {"languages": ["en", "ur"]},
    "data": {"osmTimestamp": osm_ts or None, "osmFile": data_id, "pmtilesBytes": int(size),
             "built": datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")},
}
tmp = out + ".tmp"
json.dump(manifest, open(tmp, "w"), indent=2, ensure_ascii=False)
import os; os.replace(tmp, out)
print("manifest version", version, file=sys.stderr)
PY
