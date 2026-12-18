#!/usr/bin/env bash
# Whole terrain pipeline, start to finish. Every step skips work that is already done,
# so this script can be re-run after an interruption (container restart, Ctrl-C).
#   pipeline/terrain/run_all.sh                 full build (mesh to level 13, relief to zoom 12)
#   MESH_ARGS="--areas-only" pipeline/terrain/run_all.sh    levels 12-13 only for the check areas
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
repo="$(cd "$here/../.." && pwd)"
data="${PK3D_TERRAIN_DATA:-$repo/data/terrain}"
workers="${WORKERS:-3}"

mkdir -p "$data"
# The stamp is written only after pip has finished, and holds the checksum of the
# requirements it installed: an install that was cut off, or a changed
# requirements.txt, is installed again instead of being taken for done.
want="$(sha256sum "$here/requirements.txt" | cut -d' ' -f1)"
if [ "$(cat "$data/.venv/.pk3d-installed" 2>/dev/null || true)" != "$want" ]; then
  [ -x "$data/.venv/bin/python" ] || python3 -m venv "$data/.venv"
  "$data/.venv/bin/pip" install -q -r "$here/requirements.txt"
  printf '%s\n' "$want" > "$data/.venv/.pk3d-installed"
fi
py="$data/.venv/bin/python"
cd "$here"

"$py" 01_fetch_glo30.py          # 291 GLO-30 tiles, 11.8 GB
"$py" 02_fetch_aux.py            # geoid grids, Natural Earth, world elevation tiles
"$py" 02b_fetch_wbm.py           # GLO-30 water body masks
"$py" 03_build_base.py           # derived rasters in data/terrain/work
"$py" -m pytest -q tests         # datum proof + encoder tests
# shellcheck disable=SC2086
"$py" 04_build_mesh.py --workers "$workers" ${MESH_ARGS:-}
"$py" 04b_geoid_json.py
"$py" 05_build_relief.py --workers "$workers" ${RELIEF_ARGS:-}
"$py" 06_validate.py > /dev/null && echo "validation OK: $data/_check/validate.json"
"$here/07_check_cesium.sh"
