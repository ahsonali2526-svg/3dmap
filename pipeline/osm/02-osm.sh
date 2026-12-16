#!/usr/bin/env bash
# Step 2: the OpenStreetMap data, as $OSM_DIR/osm-input.osm.pbf (a symlink to
# the file that was actually fetched).
. "$(dirname "$0")/lib.sh"
TODAY="$(date -u +%F)"
OUT="$OSM_DIR/osm-input.osm.pbf"

geofabrik() {
  local pbf="$SRC/pakistan-latest.osm.pbf"
  # Small request first: tells us quickly whether the host answers at all.
  curl -sS --fail -L --max-time 60 -o "$SRC/pakistan-latest.osm.pbf.md5.new" "$GEOFABRIK_URL.md5" || return 1
  if [ -s "$pbf" ] && [ "$(md5sum "$pbf" | cut -d' ' -f1)" = "$(cut -d' ' -f1 "$SRC/pakistan-latest.osm.pbf.md5.new")" ]; then
    log "Geofabrik extract is current"
  else
    rm -f "$pbf"
    fetch "$GEOFABRIK_URL" "$pbf" || return 1
    [ "$(md5sum "$pbf" | cut -d' ' -f1)" = "$(cut -d' ' -f1 "$SRC/pakistan-latest.osm.pbf.md5.new")" ] || { log "md5 mismatch"; rm -f "$pbf"; return 1; }
  fi
  mv "$SRC/pakistan-latest.osm.pbf.md5.new" "$SRC/pakistan-latest.osm.pbf.md5"
  source_row "OpenStreetMap, Geofabrik Pakistan extract ($(osmium fileinfo -g header.option.osmosis_replication_timestamp "$pbf"), $(stat -c %s "$pbf") bytes). © OpenStreetMap contributors" \
    "Streets and Dark basemaps" "$GEOFABRIK_URL" "ODbL 1.0" "md5:$(cut -d' ' -f1 "$SRC/pakistan-latest.osm.pbf.md5")" "$TODAY"
  ln -sfn "$pbf" "$OUT"
}

planet() {
  local pbf="$OSM_DIR/region-$PLANET_DATE.osm.pbf"
  curl -sS --fail --max-time 60 -o "$SRC/planet-$PLANET_DATE.osm.pbf.md5" "$PLANET_URL.md5"
  python3 "$HERE/planet_extract.py" --url "$PLANET_URL" --bbox "$EXTRACT_BBOX" \
    --work "$WORK/planet-$PLANET_DATE" --output "$pbf" --workers "${EXTRACT_WORKERS:-8}"
  # The planet is filtered as a stream and never stored, so its md5 cannot be
  # checked here. What is recorded: the planet's published md5 (identifies the
  # input) and the sha256 of the extract that was built from it.
  source_row "OpenStreetMap planet file planet-$PLANET_DATE.osm.pbf ($(curl -sS -I "$PLANET_URL" | tr -d '\r' | awk 'tolower($1)=="content-length:"{print $2}') bytes), cut to bbox $EXTRACT_BBOX plus the place nodes of countries, states, cities and seas worldwide; extract is $(stat -c %s "$pbf") bytes. © OpenStreetMap contributors" \
    "Streets and Dark basemaps" "$PLANET_URL" "ODbL 1.0" \
    "planet md5 (published, not re-computed): $(cut -d' ' -f1 "$SRC/planet-$PLANET_DATE.osm.pbf.md5"); extract sha256:$(sha256 "$pbf")" "$TODAY"
  ln -sfn "$pbf" "$OUT"
}

case "$OSM_SOURCE" in
  geofabrik) geofabrik || { log "Geofabrik download failed"; exit 1; } ;;
  planet) planet ;;
  auto) geofabrik || { log "Geofabrik is not reachable from here; using the planet file on AWS"; planet; } ;;
  *) log "OSM_SOURCE must be geofabrik, planet or auto"; exit 1 ;;
esac
log "step 2 done: $(readlink -f "$OUT")"
