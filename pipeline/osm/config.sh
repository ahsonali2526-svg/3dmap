# Settings for the OSM basemap build. Sourced by every script in this folder.
# Override any of them from the environment.

REPO="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
OSM_DIR="${OSM_DIR:-$REPO/data/osm}"        # downloads, tools, work files (git-ignored)
TILES_DIR="${TILES_DIR:-$REPO/data/tiles}"  # what the tile server mounts (git-ignored)
SRC="$OSM_DIR/src"
TOOLS="$OSM_DIR/tools"
WORK="$OSM_DIR/work"

# Where the OSM data comes from:
#   geofabrik  the Pakistan extract (small, Pakistan only)
#   planet     cut EXTRACT_BBOX out of the weekly planet file on the OSM
#              Foundation's AWS bucket (Pakistan and its surroundings)
#   auto       geofabrik, and planet when Geofabrik cannot be reached
OSM_SOURCE="${OSM_SOURCE:-planet}"
GEOFABRIK_URL="${GEOFABRIK_URL:-https://download.geofabrik.de/asia/pakistan-latest.osm.pbf}"
PLANET_DATE="${PLANET_DATE:-261207}"        # planet-YYMMDD, pinned so a re-run is the same build
PLANET_URL="${PLANET_URL:-https://osm-planet-eu-central-1.s3.eu-central-1.amazonaws.com/planet/pbf/20${PLANET_DATE:0:2}/planet-${PLANET_DATE}.osm.pbf}"

# OSM data is cut to EXTRACT_BBOX. Ways that cross its edge are incomplete
# there, so the map advertises COVERAGE_BBOX, half a degree inside it.
EXTRACT_BBOX="${EXTRACT_BBOX:-59,22,80,39}"
COVERAGE_BBOX="${COVERAGE_BBOX:-59.5,22.5,79.5,38.5}"
# Zoom 0 to WORLD_MAXZOOM is built for the whole world (Natural Earth, the world's
# coastline, and the names of countries, states, cities and seas from OSM);
# zoom WORLD_MAXZOOM+1 to 14 only inside EXTRACT_BBOX.
WORLD_MAXZOOM="${WORLD_MAXZOOM:-7}"

PLANETILER_VERSION="${PLANETILER_VERSION:-v0.11.2}"   # needs Java 25
MARTIN_VERSION="${MARTIN_VERSION:-martin-v2.1.0}"     # build tool only: glyphs and sprites
PMTILES_VERSION="${PMTILES_VERSION:-1.31.2}"          # go-pmtiles: verifies the archives
DAYLIGHT_VERSION="${DAYLIGHT_VERSION:-v1.58}"         # last Daylight release (2024-11)
NOTO_BASE="${NOTO_BASE:-https://raw.githubusercontent.com/notofonts/notofonts.github.io/main/fonts}"

JAVA="${JAVA:-}"
if [ -z "$JAVA" ]; then
  for j in /usr/lib/jvm/java-25-openjdk-*/bin/java "$TOOLS"/jdk-25*/bin/java; do
    [ -x "$j" ] && JAVA="$j" && break
  done
fi
JAVA="${JAVA:-java}"
PLANETILER_XMX="${PLANETILER_XMX:-6g}"

TILESET="${TILESET:-pk-osm}"                 # data/tiles/pk-osm-world.pmtiles, pk-osm-detail.pmtiles
