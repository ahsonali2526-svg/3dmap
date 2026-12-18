#!/bin/bash
# Entry point of the "tiles-render" service (tileserver-gl).
#
# 1. Waits for the data. tileserver-gl exits when the vector tiles named in
#    config.json are missing, which on a server where the OSM pipeline has not
#    run yet would keep the whole stack from starting. So: when the data is not
#    there, say so and wait for it, and start the renderer as soon as it appears.
#
# 2. Serves each style under the fingerprint of what it has loaded. The
#    renderer reads its styles and vector tiles once, at start. It is started
#    with a config in which the styles are called "streets-<fingerprint>" and
#    "dark-<fingerprint>" (fingerprint.mjs), and the cache in front of it asks
#    for exactly the version in the tile address. A renderer still holding old
#    styles or old data therefore cannot answer for a new version: it says 404
#    instead of drawing the old picture under the new name.
#
# 3. Restarts the renderer when the inputs change. Every few seconds the
#    fingerprint is computed again; when it differs (a style was edited, the
#    pipeline wrote new tiles) the renderer is stopped and started on the new
#    files. No "docker compose restart" is needed after "bash
#    pipeline/osm/build.sh" or after editing a style.
#
# While waiting for data, /tmp/pk3d-waiting-for-data exists and the container's
# health check passes on it: the container is doing what it should. Whether
# Streets and Dark can actually be drawn is a different question, answered by
# the API (GET /api/map/config asks the tile service for a real tile).
set -uo pipefail

MARKER=/tmp/pk3d-waiting-for-data
CONFIG=/config/config.json
RUN_CONFIG=/tmp/pk3d-renderer-config.json
CHECK_SECONDS="${TILES_WATCH_SECONDS:-5}"
child=""

log() { echo "tiles-render: $*"; }

# The fingerprint of what is on disk now; fails while something is missing.
current() {
  node /config/fingerprint.mjs --styles /config/styles --config "$CONFIG" --data /data "$@"
}

# Sleep that a signal can interrupt at once.
nap() { sleep "$1" & wait $! 2>/dev/null; }

stop_child() {
  [ -n "$child" ] || return 0
  # The entry point starts a virtual display next to the renderer: stop the
  # whole process group, not only the renderer.
  kill -TERM -- "-$child" 2>/dev/null || kill -TERM "$child" 2>/dev/null
  wait "$child" 2>/dev/null
  child=""
}

trap 'stop_child; exit 0' TERM INT

while true; do
  if ! version=$(current --write-config "$RUN_CONFIG" 2>/tmp/pk3d-fingerprint.err); then
    if [ ! -e "$MARKER" ]; then
      touch "$MARKER"
      log "map tiles are not built ($(tail -n 1 /tmp/pk3d-fingerprint.err))."
      log "run 'bash pipeline/osm/build.sh' on the server; waiting for the data to appear."
    fi
    nap 5
    continue
  fi
  if [ -e "$MARKER" ]; then
    # Let a build that is still writing its last files finish.
    nap 5
    version=$(current --write-config "$RUN_CONFIG" 2>/dev/null) || continue
    log "data found."
  fi
  rm -f "$MARKER"

  log "starting the renderer for version $version"
  setsid /usr/src/app/docker-entrypoint.sh --config "$RUN_CONFIG" --silent &
  child=$!

  while kill -0 "$child" 2>/dev/null; do
    nap "$CHECK_SECONDS"
    # Unreadable for a moment (a file being replaced): look again next time.
    now=$(current 2>/dev/null) || continue
    if [ "$now" != "$version" ]; then
      # Twice, a moment apart: do not restart in the middle of a write.
      nap 2
      again=$(current 2>/dev/null) || continue
      [ "$again" = "$now" ] || continue
      log "styles or data changed ($version -> $now); restarting the renderer"
      break
    fi
  done
  if kill -0 "$child" 2>/dev/null; then
    stop_child
  else
    wait "$child" 2>/dev/null
    log "the renderer stopped (exit $?); starting it again"
    child=""
    nap 3
  fi
done
