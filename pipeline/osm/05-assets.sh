#!/usr/bin/env bash
# Step 5: glyph ranges for the label fonts and the sprite sheet, written to
# $TILES_DIR/fonts and $TILES_DIR/sprites for the tile server.
#
# Martin (already part of the architecture) can turn TTF files into the
# signed-distance-field glyph ranges MapLibre needs, and a folder of SVG files
# into a sprite sheet at 1x and 2x. It is started here on a local port, asked
# for every range and stopped again.
. "$(dirname "$0")/lib.sh"
PORT="${ASSET_PORT:-3999}"
SPRITE_SRC="$REPO/infra/tiles/sprites-src"
STAMP="$TILES_DIR/.assets-$(cat "$SRC"/fonts/*.ttf "$SPRITE_SRC"/*.svg | sha256sum | cut -c1-16)"
if [ -e "$STAMP" ]; then log "fonts and sprites are up to date"; exit 0; fi

"$TOOLS/martin/martin" --font "$SRC/fonts" --sprite "$SPRITE_SRC" -l "127.0.0.1:$PORT" >"$WORK/martin-assets.log" 2>&1 &
MARTIN=$!
trap 'kill $MARTIN 2>/dev/null || true' EXIT
get() { curl -sS --fail --noproxy '*' "$@"; }
for _ in $(seq 50); do get -o /dev/null "http://127.0.0.1:$PORT/health" 2>/dev/null && break; sleep 0.2; done

get "http://127.0.0.1:$PORT/catalog" | python3 -I -c 'import json,sys; print("\n".join(json.load(sys.stdin)["fonts"]))' | while read -r font; do
  out="$TILES_DIR/fonts.tmp/$font"; mkdir -p "$out"
  enc="${font// /%20}"
  for start in $(seq 0 256 65280); do
    range="$start-$((start + 255))"
    # A range with no glyphs comes back as an empty font: keep it, so the
    # renderer never has to fall back to a font we did not choose.
    get -o "$out/$range.pbf" "http://127.0.0.1:$PORT/font/$enc/$range"
  done
  log "glyphs: $font"
done
rm -rf "$TILES_DIR/fonts" && mv "$TILES_DIR/fonts.tmp" "$TILES_DIR/fonts"
cp "$SRC/fonts/OFL.txt" "$TILES_DIR/fonts/OFL.txt"

mkdir -p "$TILES_DIR/sprites"
for s in "" "@2x"; do
  get -o "$TILES_DIR/sprites/pk3d$s.json" "http://127.0.0.1:$PORT/sprite/sprites-src$s.json"
  get -o "$TILES_DIR/sprites/pk3d$s.png" "http://127.0.0.1:$PORT/sprite/sprites-src$s.png"
done
rm -f "$TILES_DIR"/.assets-*; touch "$STAMP"
log "step 5 done: $(du -sh "$TILES_DIR/fonts" | cut -f1) of glyphs, $(ls "$TILES_DIR/sprites" | wc -l) sprite files"
