#!/usr/bin/env bash
# Step 4: vector tiles (OpenMapTiles schema, PMTiles) with Planetiler.
#
# Two archives, because they cover different areas:
#   $TILESET-world.pmtiles    zoom 0..WORLD_MAXZOOM, whole planet
#   $TILESET-detail.pmtiles   zoom WORLD_MAXZOOM+1..14, EXTRACT_BBOX only
# The styles draw the world set everywhere and the detail set on top of it
# inside the bbox, so the map never has a hole. (One merged archive was tried
# first. It needs the renderer to fall back to a parent tile where a detailed
# one is missing, and tileserver-gl 5.7.0 crashes on exactly that path.)
#
# Resumable per archive: a finished one is kept and skipped. Planetiler itself
# cannot continue a half-finished run; an interrupted run starts over (2 and
# 5 minutes here, see README).
. "$(dirname "$0")/lib.sh"
OSM="$OSM_DIR/osm-input.osm.pbf"
[ -e "$OSM" ] || { log "run 02-osm.sh first"; exit 1; }
KEY="$(readlink -f "$OSM" | xargs basename)-$PLANETILER_VERSION-z$WORLD_MAXZOOM-$EXTRACT_BBOX"
current() { [ -s "$TILES_DIR/$TILESET-$1.pmtiles" ] && [ "$(cat "$TILES_DIR/.$TILESET-$1.key" 2>/dev/null)" = "$KEY" ]; }
if current world && current detail; then log "vector tiles are up to date"; exit 0; fi

"$TOOLS/venv/bin/python" "$HERE/03-water.py" --coastlines "$SRC/coastlines-$DAYLIGHT_VERSION.tgz" \
  --work "$WORK" --out "$WORK/sources" --region-bbox "$EXTRACT_BBOX"

planetiler() { # NAME WATER_PARQUET EXTRA_ARGS...
  local name="$1" water="$2"; shift 2
  local out="$TILES_DIR/$TILESET-$name.pmtiles"
  if current "$name"; then log "$name: already built"; return 0; fi
  local build="$WORK/$name.build.pmtiles"
  if [ ! -e "$build.ok" ]; then
    log "$name: planetiler $*"
    rm -rf "$WORK/planetiler-tmp" "$build"
    "$JAVA" "-Xmx$PLANETILER_XMX" -jar "$SRC/planetiler.jar" openmaptiles \
      --download=false \
      --osm-path="$OSM" \
      --natural-earth-path="$SRC/natural_earth/zip" \
      --water-polygons-path="$water" \
      --lake-centerlines-path="$WORK/sources/lake_centerline.parquet" \
      --languages=en,ur \
      --tmpdir="$WORK/planetiler-tmp" --compress-temp \
      --output="$build" --force \
      "$@" 2>&1 | grep -v -E '^(Picked up|WARNING: )' | tee "$WORK/planetiler-$name.log" | grep -E ' ERR |^ERROR|Finished in|Starting\.\.\.' >&2
    [ "${PIPESTATUS[0]}" = 0 ] || { log "$name: planetiler failed, see $WORK/planetiler-$name.log"; exit 1; }
    rm -rf "$WORK/planetiler-tmp"
    touch "$build.ok"
  fi
  # Planetiler writes a centre zoom of 5 even when the archive starts at zoom 8,
  # which "pmtiles verify" rejects. Put it inside the archive's zoom range.
  "$TOOLS/pmtiles/pmtiles" show --header-json "$build" > "$build.header.json"
  python3 -I -c 'import json,sys; h=json.load(open(sys.argv[1])); h["center"][2]=min(max(h["center"][2],h["minzoom"]),h["maxzoom"]); json.dump(h,open(sys.argv[1],"w"))' "$build.header.json"
  "$TOOLS/pmtiles/pmtiles" edit --header-json="$build.header.json" "$build"
  "$TOOLS/pmtiles/pmtiles" verify "$build"
  rm -f "$build.header.json" "$build.ok"
  mv "$WORK/$name.build.pmtiles" "$out"; echo "$KEY" > "$TILES_DIR/.$TILESET-$name.key"
  log "$name: $(du -h "$out" | cut -f1)"
}
planetiler world "$WORK/sources/water_polygons_world.parquet" --bounds=planet --minzoom=0 --maxzoom="$WORLD_MAXZOOM"
planetiler detail "$WORK/sources/water_polygons_region.parquet" --bounds="$EXTRACT_BBOX" --minzoom="$((WORLD_MAXZOOM + 1))" --maxzoom=14
# The world's coastline as GeoParquet is 1 GB and only the world run reads it.
rm -f "$WORK/sources/water_polygons_world.parquet"
log "step 4 done"
