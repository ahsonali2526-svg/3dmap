#!/bin/bash
# Entry point of the "tiles-render" service (tileserver-gl).
#
# tileserver-gl exits when the vector tiles named in config.json are missing,
# which on a server where the OSM pipeline has not run yet would keep the whole
# stack from starting. So: when the data is not there, say so and wait for it
# (checking every few seconds), and start the renderer as soon as it appears.
# No restart is needed after "bash pipeline/osm/build.sh".
#
# While waiting, /tmp/pk3d-waiting-for-data exists and the container's health
# check passes on it: the container is doing what it should. Whether Streets
# and Dark can actually be drawn is a different question, answered by the API
# (GET /api/map/config asks the tile service for a real tile).
set -euo pipefail

MARKER=/tmp/pk3d-waiting-for-data
REQUIRED=(
  /data/pk-osm-world.pmtiles
  /data/pk-osm-detail.pmtiles
  /data/fonts
  /data/sprites
)

missing() {
  local path
  for path in "${REQUIRED[@]}"; do
    [ -e "$path" ] || { echo "$path"; return 0; }
  done
  return 1
}

if first=$(missing); then
  touch "$MARKER"
  echo "tiles-render: map tiles are not built (missing ${first})."
  echo "tiles-render: run 'bash pipeline/osm/build.sh' on the server; waiting for the data to appear."
  while missing >/dev/null; do sleep 5; done
  # Let a build that is still writing its last files finish.
  sleep 5
  echo "tiles-render: data found, starting the renderer."
fi
rm -f "$MARKER"

exec /usr/src/app/docker-entrypoint.sh --config /config/config.json --silent
