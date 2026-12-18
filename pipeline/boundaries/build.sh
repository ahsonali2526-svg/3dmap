#!/usr/bin/env bash
# Administrative boundaries (country, provinces, districts, tehsils) from the
# pinned geoBoundaries gbOpen release in sources.json, marked PROVISIONAL until
# the official dataset is chosen. Writes
#   data/boundaries/adm{0..3}.geojson and manifest.json
# which the database loader reads (GEODATA_DIR, `pnpm db:migrate`).
#
# The release files are Git LFS objects on GitHub. If this machine cannot
# download them, put the four geoBoundaries-PAK-ADM{0..3}.geojson files in
# data/boundaries/src yourself; they are checked against the pinned sha256
# either way, and anything else is refused.
#
# usage: bash pipeline/boundaries/build.sh
set -euo pipefail
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO="$(cd "$HERE/../.." && pwd)"
WORK="${BOUNDARIES_DIR:-$REPO/data/boundaries}"
OUT="$WORK"
VENV="$WORK/tools/venv"
log() { printf '%s %s\n' "$(date +%H:%M:%S)" "$*" >&2; }

mkdir -p "$WORK/src" "$OUT"
if [ ! -x "$VENV/bin/python" ]; then
  python3 -m venv "$VENV"
  "$VENV/bin/pip" install -q -r "$HERE/requirements.txt"
fi
py="$VENV/bin/python"

commit="$("$py" -I -c "import json,sys; print(json.load(open(sys.argv[1]))['release']['commit'])" "$HERE/sources.json")"
missing=0
while read -r level file sha; do
  target="$WORK/src/$file"
  if [ -s "$target" ] && [ "$(sha256sum "$target" | cut -d' ' -f1)" = "$sha" ]; then
    continue
  fi
  url="https://github.com/wmgeolab/geoBoundaries/raw/$commit/releaseData/gbOpen/PAK/ADM$level/$file"
  log "download ADM$level"
  if curl -fsSL --retry 3 -o "$target.part" "$url" \
    && [ "$(sha256sum "$target.part" | cut -d' ' -f1)" = "$sha" ]; then
    mv "$target.part" "$target"
  else
    rm -f "$target.part"
    log "could not get $file (download failed or the checksum differs)"
    missing=1
  fi
done < <("$py" -I -c "
import json, sys
for level in json.load(open(sys.argv[1]))['levels']:
    print(level['level'], level['file'], level['sha256'])
" "$HERE/sources.json")

if [ "$missing" = 1 ]; then
  log "Put the missing files from geoBoundaries commit ${commit:0:7} (releaseData/gbOpen/PAK) in $WORK/src and run this again."
  exit 1
fi

"$py" -I -m pytest -q "$HERE/tests"
"$py" -I "$HERE/prepare.py" "$WORK/src" "$OUT"
log "boundaries ready in $OUT (status: provisional)"
