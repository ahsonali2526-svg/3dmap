#!/usr/bin/env bash
# Step 1: tools and every input except the OSM data itself.
# Resumable: each file is skipped when present and continued when partial.
. "$(dirname "$0")/lib.sh"
TODAY="$(date -u +%F)"

# --- tools -------------------------------------------------------------------
FETCHED=0
fetch "https://github.com/onthegomap/planetiler/releases/download/$PLANETILER_VERSION/planetiler.jar" "$SRC/planetiler.jar"
fetch "https://github.com/onthegomap/planetiler/releases/download/$PLANETILER_VERSION/planetiler.jar.sha256" "$SRC/planetiler.jar.sha256"
[ "$(sha256 "$SRC/planetiler.jar")" = "$(cut -d' ' -f1 "$SRC/planetiler.jar.sha256")" ] || { log "planetiler.jar checksum mismatch"; exit 1; }
if ! "$JAVA" -version 2>&1 | grep -q 'version "2[5-9]'; then
  log "Planetiler $PLANETILER_VERSION needs Java 25 or newer; found: $("$JAVA" -version 2>&1 | grep version || echo none)"
  log "Install one (Ubuntu 24.04: apt-get install openjdk-25-jre-headless) or set JAVA=/path/to/java"
  exit 1
fi
if [ ! -x "$TOOLS/martin/martin" ]; then
  fetch "https://github.com/maplibre/martin/releases/download/$MARTIN_VERSION/martin-$(uname -m)-unknown-linux-gnu.tar.gz" "$TOOLS/martin.tar.gz"
  mkdir -p "$TOOLS/martin" && tar xzf "$TOOLS/martin.tar.gz" -C "$TOOLS/martin"
fi
if [ ! -x "$TOOLS/pmtiles/pmtiles" ]; then
  fetch "https://github.com/protomaps/go-pmtiles/releases/download/v$PMTILES_VERSION/go-pmtiles_${PMTILES_VERSION}_Linux_$(uname -m).tar.gz" "$TOOLS/go-pmtiles.tar.gz"
  mkdir -p "$TOOLS/pmtiles" && tar xzf "$TOOLS/go-pmtiles.tar.gz" -C "$TOOLS/pmtiles"
fi
# Stamp written only after pip has finished (see pipeline/terrain/run_all.sh).
VENV_WANT="$(sha256 "$HERE/requirements.txt")"
if [ "$(cat "$TOOLS/venv/.pk3d-installed" 2>/dev/null || true)" != "$VENV_WANT" ]; then
  [ -x "$TOOLS/venv/bin/python" ] || python3 -m venv "$TOOLS/venv"
  "$TOOLS/venv/bin/pip" -q install -r "$HERE/requirements.txt"
  printf '%s\n' "$VENV_WANT" > "$TOOLS/venv/.pk3d-installed"
fi
command -v osmium >/dev/null || { log "osmium-tool is missing: apt-get install osmium-tool"; exit 1; }

# --- Natural Earth: the 22 shapefiles the OpenMapTiles profile reads ----------
# Planetiler's own URLs point at naciscdn.org; the same files are in Natural
# Earth's S3 bucket, which that CDN fronts.
NE="$SRC/natural_earth"
NE_FILES="
10m_cultural/ne_10m_admin_0_boundary_lines_land 10m_cultural/ne_10m_admin_0_countries
10m_cultural/ne_10m_admin_1_states_provinces 10m_cultural/ne_10m_admin_1_states_provinces_lines
10m_cultural/ne_10m_populated_places 10m_physical/ne_10m_antarctic_ice_shelves_polys
10m_physical/ne_10m_geography_marine_polys 10m_physical/ne_10m_glaciated_areas
10m_physical/ne_10m_lakes 10m_physical/ne_10m_ocean
50m_cultural/ne_50m_admin_0_boundary_lines_land 50m_cultural/ne_50m_urban_areas
50m_physical/ne_50m_antarctic_ice_shelves_polys 50m_physical/ne_50m_glaciated_areas
50m_physical/ne_50m_lakes 50m_physical/ne_50m_ocean 50m_physical/ne_50m_rivers_lake_centerlines
110m_cultural/ne_110m_admin_0_boundary_lines_land 110m_physical/ne_110m_glaciated_areas
110m_physical/ne_110m_lakes 110m_physical/ne_110m_ocean 110m_physical/ne_110m_rivers_lake_centerlines
"
FETCHED=0
for f in $NE_FILES; do
  fetch "https://naturalearth.s3.amazonaws.com/$f.zip" "$NE/zip/$(basename "$f").zip"
  [ -e "$NE/shp/$(basename "$f").shp" ] || unzip -q -o "$NE/zip/$(basename "$f").zip" -d "$NE/shp"
done
if [ "$FETCHED" = 1 ] || once ne-source; then
  source_row "Natural Earth 1:10m, 1:50m and 1:110m vector themes (22 shapefiles: countries, boundary lines, states, populated places, ocean, lakes, rivers, glaciers, ice shelves, urban areas, marine names). Made with Natural Earth" \
    "Streets and Dark basemaps, zoom 0 to 7 (coastline, borders, lakes, ice)" \
    "https://naturalearth.s3.amazonaws.com/ (10m_cultural, 10m_physical, 50m_*, 110m_*; the bucket behind naciscdn.org)" \
    "Public domain" "sha256 of the 22 zips, concatenated in name order: $(cat "$NE"/zip/*.zip | sha256sum | cut -d' ' -f1)" "$TODAY"
  finished ne-source
fi

# --- Coastline (ocean polygons) -------------------------------------------------
# The usual source, osmdata.openstreetmap.de, and Planetiler's own mirror
# (planetiler.onthegomap.com) are not on the allowlist here. The Daylight Map
# Distribution publishes the same OSMCoastline product on AWS; its last release
# is v1.58 (OSM data of October 2024).
FETCHED=0
fetch "https://daylight-map-distribution.s3.us-west-1.amazonaws.com/release/$DAYLIGHT_VERSION/coastlines-$DAYLIGHT_VERSION.tgz" "$SRC/coastlines-$DAYLIGHT_VERSION.tgz"
if [ "$FETCHED" = 1 ] || once coast-source; then
  source_row "Daylight Map Distribution $DAYLIGHT_VERSION coastlines (water polygons made from OpenStreetMap coastlines with OSMCoastline). © OpenStreetMap contributors" \
    "Sea areas of the Streets and Dark basemaps from zoom 6" \
    "https://daylight-map-distribution.s3.us-west-1.amazonaws.com/release/$DAYLIGHT_VERSION/coastlines-$DAYLIGHT_VERSION.tgz" \
    "ODbL 1.0" "sha256:$(sha256 "$SRC/coastlines-$DAYLIGHT_VERSION.tgz")" "$TODAY"
  finished coast-source
fi

# --- Fonts ----------------------------------------------------------------------
FETCHED=0
for f in NotoSans/hinted/ttf/NotoSans-Regular.ttf NotoSans/hinted/ttf/NotoSans-Medium.ttf \
         NotoSans/hinted/ttf/NotoSans-SemiBold.ttf NotoSans/hinted/ttf/NotoSans-Italic.ttf \
         NotoSansArabic/hinted/ttf/NotoSansArabic-Regular.ttf NotoSansArabic/hinted/ttf/NotoSansArabic-SemiBold.ttf; do
  fetch "$NOTO_BASE/$f" "$SRC/fonts/$(basename "$f")"
done
fetch "$NOTO_BASE/LICENSE" "$SRC/fonts/OFL.txt"
if [ "$FETCHED" = 1 ] || once font-source; then
  source_row "Noto Sans (Regular, Medium, SemiBold, Italic) and Noto Sans Arabic (Regular, SemiBold), © 2022 The Noto Project Authors" \
    "Map labels (Latin and Urdu), served as glyph ranges from our own tile server" \
    "https://github.com/notofonts/notofonts.github.io/tree/main/fonts" \
    "SIL Open Font License 1.1" "sha256 of the 6 TTF files, concatenated in name order: $(cat "$SRC"/fonts/*.ttf | sha256sum | cut -d' ' -f1)" "$TODAY"
  finished font-source
fi
if once tool-source; then
  source_row "Planetiler $PLANETILER_VERSION with its bundled OpenMapTiles profile (tile schema © OpenMapTiles, CC-BY 4.0: the map must credit OpenMapTiles)" \
    "Builds the vector tiles; defines their layer schema" \
    "https://github.com/onthegomap/planetiler/releases/tag/$PLANETILER_VERSION" \
    "Apache-2.0 (code), BSD-3-Clause (profile code), CC-BY 4.0 (schema)" "sha256:$(sha256 "$SRC/planetiler.jar")" "$TODAY"
  finished tool-source
fi
log "step 1 done"
