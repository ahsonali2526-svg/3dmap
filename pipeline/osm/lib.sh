# Helpers shared by the scripts in this folder.
set -euo pipefail
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
. "$HERE/config.sh"
mkdir -p "$SRC" "$TOOLS" "$WORK" "$TILES_DIR"

log() { printf '%s %s\n' "$(date +%H:%M:%S)" "$*" >&2; }

# fetch URL DEST: resumable download. A finished file is never fetched again;
# an interrupted one continues from where it stopped (DEST.part).
fetch() {
  local url="$1" dest="$2"
  [ -s "$dest" ] && return 0
  mkdir -p "$(dirname "$dest")"
  log "fetch $url"
  curl -sS --fail -L --retry 8 --retry-all-errors --retry-delay 5 -C - -o "$dest.part" "$url"
  mv "$dest.part" "$dest"
  FETCHED=1
}

sha256() { sha256sum "$1" | cut -d' ' -f1; }

# source_row SOURCE USED_FOR URL LICENCE CHECKSUM [DATE]: one row in SOURCES.md
# (same row again is not added twice).
source_row() { python3 -I "$HERE/sources.py" "$REPO/SOURCES.md" "$@"; }

# once NAME: true when the step called NAME has not finished yet.
once() { [ ! -e "$WORK/.done-$1" ]; }
finished() { date -u +%FT%TZ > "$WORK/.done-$1"; }
