#!/usr/bin/env bash
# Integration test of the basemap tile service (renderer + cache), on the small
# committed map data fixture. Needs Docker and Node; takes about a minute.
#
#   bash infra/tiles/test.sh
#
# What it proves:
#   1. a tile is served only under the fingerprint of the styles and data it is
#      drawn from; any other version is 404, is not drawn and is not stored;
#   2. after a style edit the renderer restarts by itself, and at no moment is
#      a picture from the old style served or stored under the new version;
#   3. cache misses are rate-limited per client while cached tiles keep flowing;
#   4. the cache runs as an unprivileged user on a read-only file system.
#
# It starts its own Compose project (pk3d-tiles-test, port 18090) from scratch
# copies of the configuration and the fixture, and removes it afterwards.
set -euo pipefail
REPO="$(cd "$(dirname "$0")/../.." && pwd)"
PORT="${TILES_TEST_PORT:-18090}"
BASE="http://127.0.0.1:$PORT/tiles/basemap"
SCRATCH="$(mktemp -d "${TMPDIR:-/tmp}/pk3d-tiles-test.XXXXXX")"
export PK3D_DATA_DIR="$SCRATCH/data" PK3D_TILES_CONFIG_DIR="$SCRATCH/config" TILES_HOST_PORT="$PORT"
export TILES_WATCH_SECONDS=1 TILES_MISS_RATE_PER_SECOND=2 TILES_MISS_BURST=6 TILES_MISS_BURST_AT_ONCE=6
compose() { docker compose -p pk3d-tiles-test -f "$REPO/infra/compose/compose.tiles.yaml" "$@"; }
cleanup() { compose down --volumes --remove-orphans >/dev/null 2>&1 || true; rm -rf "$SCRATCH"; }
trap cleanup EXIT

failures=0
ok() { printf '  ok    %s\n' "$1"; }
bad() { printf '  FAIL  %s\n' "$1"; failures=$((failures + 1)); }
check() { if [ "$2" = "$3" ]; then ok "$1 ($2)"; else bad "$1: got '$2', expected '$3'"; fi; }
status() { curl -s -o /dev/null -w '%{http_code}' "$1"; }
header() { curl -s -o /dev/null -D - "$1" | tr -d '\r' | awk -v name="$2" -F': ' 'tolower($1)==tolower(name){print $2}'; }
fingerprint() { node "$REPO/infra/tiles/fingerprint.mjs" --styles "$SCRATCH/config/styles" --config "$SCRATCH/config/config.json" --data "$SCRATCH/data/tiles"; }

mkdir -p "$SCRATCH/config"
cp -r "$REPO/infra/tiles/styles" "$REPO/infra/tiles/config.json" "$REPO/infra/tiles/fingerprint.mjs" \
  "$REPO/infra/tiles/start-renderer.sh" "$REPO/infra/tiles/nginx.conf.template" "$SCRATCH/config/"
node "$REPO/e2e/scripts/prepare-mapdata.mjs" "$SCRATCH/data" >/dev/null
chmod -R a+rX "$SCRATCH"
compose down --volumes --remove-orphans >/dev/null 2>&1 || true
compose up --detach --wait >/dev/null 2>&1 || { compose logs --no-color | tail -n 40; echo "the tile service did not start"; exit 1; }

V1="$(fingerprint)"
echo "1. only the current version is served (version $V1)"
check "manifest names the fingerprint" "$(curl -s "$BASE/manifest.json" | node -p 'JSON.parse(require("fs").readFileSync(0,"utf8")).version')" "$V1"
for _ in $(seq 1 60); do [ "$(status "$BASE/$V1/dark/0/0/0.webp")" = 200 ] && break; sleep 1; done
check "current version, first request" "$(status "$BASE/$V1/dark/0/0/0.webp")" 200
check "current version, second request comes from the cache" "$(header "$BASE/$V1/dark/0/0/0.webp" X-Tile-Cache)" HIT
check "a drawn tile may be cached for a long time" "$(header "$BASE/$V1/dark/0/0/0.webp" Cache-Control)" "public, max-age=2592000, immutable"
curl -s -o "$SCRATCH/dark-v1.webp" "$BASE/$V1/dark/0/0/0.webp"
check "made-up version" "$(status "$BASE/0123456789ab/streets/0/0/0.webp")" 404
check "made-up version is not stored (asked again: still a miss)" "$(header "$BASE/0123456789ab/streets/0/0/0.webp" X-Tile-Cache)" MISS
check "made-up version must not be cached downstream" "$(header "$BASE/0123456789ab/streets/0/0/0.webp" Cache-Control)" no-store
check "free-text version (the old address form)" "$(status "$BASE/region261207-b76acf23/streets/0/0/0.webp")" 404
check "zoom out of range" "$(status "$BASE/$V1/streets/19/0/0.webp")" 404
check "POST is refused" "$(curl -s -o /dev/null -w '%{http_code}' -X POST "$BASE/$V1/streets/0/0/0.webp")" 405

echo "2. a style edit: the renderer follows, and never answers for a version it does not hold"
# The background colour of Dark becomes bright red.
node -e '
  const fs = require("fs"); const file = process.argv[1];
  const style = JSON.parse(fs.readFileSync(file, "utf8"));
  const background = style.layers.find((layer) => layer.type === "background");
  background.paint["background-color"] = "#ff0000";
  fs.writeFileSync(file + ".tmp", JSON.stringify(style)); fs.renameSync(file + ".tmp", file);
' "$SCRATCH/config/styles/dark.json"
V2="$(fingerprint)"
[ "$V2" != "$V1" ] && ok "the fingerprint changed ($V2)" || bad "the fingerprint did not change"
# From the moment of the edit until the new renderer is up, the new version may
# be 404 (old renderer) or 502 (restarting), but never a picture.
stale=0; up=0
for _ in $(seq 1 120); do
  code="$(status "$BASE/$V2/dark/1/0/0.webp")"
  if [ "$code" = 200 ]; then up=1; break; fi
  case "$code" in 404 | 502 | 504) ;; *) stale=1; echo "    unexpected status $code" ;; esac
  sleep 0.5
done
check "the renderer restarted by itself and draws the new version" "$up" 1
check "no other answer than 404/502 before that" "$stale" 0
curl -s -o "$SCRATCH/dark-v2.webp" "$BASE/$V2/dark/0/0/0.webp"
if cmp -s "$SCRATCH/dark-v1.webp" "$SCRATCH/dark-v2.webp"; then bad "the new version shows the old picture"; else ok "the new version shows the new picture"; fi
check "the old version is no longer drawn (a tile that was never cached)" "$(status "$BASE/$V1/dark/2/1/1.webp")" 404
grep -q "styles or data changed ($V1 -> $V2)" <(compose logs --no-color tiles-render) && ok "the renderer logged the restart" || bad "no restart in the renderer log"

echo "3. rate limit on tiles that have to be drawn (2 a second, bursts of 6, in this test)"
codes="$(for i in $(seq 0 39); do echo "$BASE/$V2/streets/6/$i/20.webp"; done | xargs -P 40 -n 1 curl -s -o /dev/null -w '%{http_code}\n' | sort | uniq -c | tr -s ' \n' ' ')"
echo "    40 uncached tiles at once:$codes"
limited="$(echo "$codes" | grep -c ' 429' || true)"
check "some were refused with 429" "$limited" 1
check "a refusal is not cacheable and says when to retry" "$(for i in $(seq 40 63); do echo "$BASE/$V2/streets/6/$i/21.webp"; done | xargs -P 24 -n 1 curl -s -o /dev/null -D - | tr -d '\r' | grep -c -i '^retry-after: 1$' | awk '{print ($1 > 0) ? "yes" : "no"}')" yes
check "a cached tile is still served meanwhile" "$(status "$BASE/$V2/dark/0/0/0.webp")" 200

echo "4. the cache container is unprivileged"
id="$(compose ps -q tiles)"
check "user" "$(docker exec "$id" id -u)" 101
check "read-only root file system" "$(docker inspect "$id" --format '{{.HostConfig.ReadonlyRootfs}}')" true
check "no capabilities" "$(docker inspect "$id" --format '{{.HostConfig.CapDrop}} {{.HostConfig.CapAdd}}')" "[ALL] []"
check "no new privileges" "$(docker inspect "$id" --format '{{.HostConfig.SecurityOpt}}')" "[no-new-privileges:true]"

if [ "$failures" -gt 0 ]; then
  echo "FAILED: $failures check(s)"
  compose logs --no-color | tail -n 60
  exit 1
fi
echo "all checks passed"
