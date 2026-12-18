#!/usr/bin/env bash
# Gazetteer for search and place labels, from the OSM extract the basemap
# build already made (pipeline/osm, step 02). Writes
#   data/places/places.ndjson.gz   one place per line (see extract.py)
#   data/places/manifest.json      version, counts, where the data came from
# The database loader (pnpm db:load-geodata) reads both.
#
# usage: bash pipeline/places/build.sh [OSM_FILE]
set -euo pipefail
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO="$(cd "$HERE/../.." && pwd)"
. "$REPO/pipeline/osm/config.sh"
PLACES_DIR="${PLACES_DIR:-$REPO/data/places}"
VENV="$PLACES_DIR/tools/venv"
INPUT="${1:-$OSM_DIR/osm-input.osm.pbf}"
log() { printf '%s %s\n' "$(date +%H:%M:%S)" "$*" >&2; }

[ -s "$INPUT" ] || { log "No OSM extract at $INPUT. Run pipeline/osm/build.sh first (step 02 makes it)."; exit 1; }
mkdir -p "$PLACES_DIR/work"
if [ ! -x "$VENV/bin/python" ]; then
  python3 -m venv "$VENV"
  "$VENV/bin/pip" install -q -r "$HERE/requirements.txt"
fi

filters=$("$VENV/bin/python" -I -c "import sys; sys.path.insert(0, '$HERE'); import extract; print(' '.join(extract.OSMIUM_FILTERS))")
filtered="$PLACES_DIR/work/places-filtered.osm.pbf"
log "osmium tags-filter $(basename "$(readlink -f "$INPUT")")"
# shellcheck disable=SC2086  # the filter list is meant to split into arguments
osmium tags-filter --overwrite -o "$filtered" "$INPUT" $filters

out="$PLACES_DIR/places.ndjson.gz"
log "extract"
"$VENV/bin/python" -I "$HERE/extract.py" "$filtered" "$out" --bbox "$EXTRACT_BBOX" 2> "$PLACES_DIR/work/extract.log"
cat "$PLACES_DIR/work/extract.log" >&2

input_real="$(readlink -f "$INPUT")"
"$VENV/bin/python" -I - "$out" "$input_real" "$EXTRACT_BBOX" "$PLACES_DIR/manifest.json" "$PLACES_DIR/work/extract.log" <<'PY'
import datetime, hashlib, json, sys
from pathlib import Path
out, source, bbox, manifest, log = sys.argv[1:]
digest = hashlib.sha256(Path(out).read_bytes()).hexdigest()
stats = json.loads(Path(log).read_text().strip().splitlines()[-1])
data = {
    "dataset": "osm-places",
    "title": "OpenStreetMap places and named features",
    "version": digest[:12],
    "sha256": digest,
    "file": Path(out).name,
    "records": stats["records"],
    "kinds": stats["kinds"],
    "source": Path(source).name,
    "bbox": [float(v) for v in bbox.split(",")],
    "licence": "ODbL 1.0",
    "attribution": "© OpenStreetMap contributors",
    "built": datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
}
tmp = Path(manifest + ".tmp")
tmp.write_text(json.dumps(data, indent=2, ensure_ascii=False) + "\n")
tmp.replace(manifest)
print(f"places: {data['records']} records, version {data['version']}", file=sys.stderr)
PY
