#!/usr/bin/env bash
# Step 2: the OpenStreetMap data, as $OSM_DIR/osm-input.osm.pbf (a symlink to
# the file that was actually fetched).
. "$(dirname "$0")/lib.sh"
TODAY="$(date -u +%F)"
OUT="$OSM_DIR/osm-input.osm.pbf"

# A row goes into SOURCES.md only when data was really downloaded in this run
# (or when an earlier run was cut off before it could write its row). A re-run
# that finds everything on disk records nothing and needs no network.

geofabrik() {
  local pbf="$SRC/pakistan-latest.osm.pbf" got=0
  # Small request first: tells us quickly whether the host answers at all.
  if ! curl -sS --fail -L --max-time 60 -o "$SRC/pakistan-latest.osm.pbf.md5.new" "$GEOFABRIK_URL.md5"; then
    rm -f "$SRC/pakistan-latest.osm.pbf.md5.new"
    # Offline, with a verified extract from an earlier run: keep using it.
    if [ -s "$pbf" ] && [ -s "$SRC/pakistan-latest.osm.pbf.md5" ] && ! once geofabrik-source; then
      log "Geofabrik cannot be reached; using the extract already on disk"
      ln -sfn "$pbf" "$OUT"
      return 0
    fi
    return 1
  fi
  if [ -s "$pbf" ] && [ "$(md5sum "$pbf" | cut -d' ' -f1)" = "$(cut -d' ' -f1 "$SRC/pakistan-latest.osm.pbf.md5.new")" ]; then
    log "Geofabrik extract is current"
  else
    rm -f "$pbf"
    FETCHED=0
    fetch "$GEOFABRIK_URL" "$pbf" || return 1
    [ "$(md5sum "$pbf" | cut -d' ' -f1)" = "$(cut -d' ' -f1 "$SRC/pakistan-latest.osm.pbf.md5.new")" ] || { log "md5 mismatch"; rm -f "$pbf"; return 1; }
    got=1
  fi
  mv "$SRC/pakistan-latest.osm.pbf.md5.new" "$SRC/pakistan-latest.osm.pbf.md5"
  if [ "$got" = 1 ] || once geofabrik-source; then
    source_row "OpenStreetMap, Geofabrik Pakistan extract ($(osmium fileinfo -g header.option.osmosis_replication_timestamp "$pbf"), $(stat -c %s "$pbf") bytes). © OpenStreetMap contributors" \
      "Streets and Dark basemaps" "$GEOFABRIK_URL" "ODbL 1.0" "md5:$(cut -d' ' -f1 "$SRC/pakistan-latest.osm.pbf.md5")" "$TODAY"
    finished geofabrik-source
  fi
  ln -sfn "$pbf" "$OUT"
}

planet() {
  local pbf="$OSM_DIR/region-$PLANET_DATE.osm.pbf" md5="$SRC/planet-$PLANET_DATE.osm.pbf.md5" size="$SRC/planet-$PLANET_DATE.osm.pbf.size"
  local stamp="planet-source-$PLANET_DATE-${EXTRACT_BBOX//,/_}" got=0
  if [ ! -s "$pbf" ]; then
    # What identifies the input: the planet's published md5 and its length.
    # Fetched before the extract, so a finished extract needs no network again.
    [ -s "$md5" ] || { curl -sS --fail --max-time 60 -o "$md5.part" "$PLANET_URL.md5" && mv "$md5.part" "$md5"; }
    [ -s "$size" ] || { curl -sS --fail --max-time 60 -I "$PLANET_URL" | tr -d '\r' | awk 'tolower($1)=="content-length:"{print $2}' > "$size.part" && [ -s "$size.part" ] && mv "$size.part" "$size"; }
    python3 "$HERE/planet_extract.py" --url "$PLANET_URL" --bbox "$EXTRACT_BBOX" \
      --work "$WORK/planet-$PLANET_DATE" --output "$pbf" --workers "${EXTRACT_WORKERS:-8}"
    got=1
  fi
  # The planet is filtered as a stream and never stored, so its md5 cannot be
  # checked here. What is recorded: the planet's published md5 (identifies the
  # input) and the sha256 of the extract that was built from it.
  if [ "$got" = 0 ] && once "$stamp" && grep -qF "extract sha256:$(sha256 "$pbf")" "$REPO/SOURCES.md"; then
    finished "$stamp"   # this very extract is already listed (by a run that predates the stamp)
  fi
  if [ "$got" = 1 ] || once "$stamp"; then
    source_row "OpenStreetMap planet file planet-$PLANET_DATE.osm.pbf ($(cat "$size" 2>/dev/null || echo unknown) bytes), cut to bbox $EXTRACT_BBOX plus the place nodes of countries, states, cities and seas worldwide; extract is $(stat -c %s "$pbf") bytes. © OpenStreetMap contributors" \
      "Streets and Dark basemaps" "$PLANET_URL" "ODbL 1.0" \
      "planet md5 (published, not re-computed): $(cut -d' ' -f1 "$md5" 2>/dev/null || echo unknown); extract sha256:$(sha256 "$pbf")" "$TODAY"
    finished "$stamp"
  fi
  ln -sfn "$pbf" "$OUT"
}

case "$OSM_SOURCE" in
  geofabrik) geofabrik || { log "Geofabrik download failed"; exit 1; } ;;
  planet) planet ;;
  auto) geofabrik || { log "Geofabrik is not reachable from here; using the planet file on AWS"; planet; } ;;
  *) log "OSM_SOURCE must be geofabrik, planet or auto"; exit 1 ;;
esac
log "step 2 done: $(readlink -f "$OUT")"
