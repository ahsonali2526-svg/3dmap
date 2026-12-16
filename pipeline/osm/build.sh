#!/usr/bin/env bash
# Builds everything the Streets and Dark basemaps need. Safe to run again at
# any point: each step skips what is already done.
set -euo pipefail
cd "$(dirname "$0")"
bash 01-fetch.sh      # tools, Natural Earth, coastline, fonts
bash 02-osm.sh        # OpenStreetMap data
bash 04-tiles.sh      # vector tiles (calls 03-water.py)
bash 05-assets.sh     # glyphs and sprites
bash 06-manifest.sh   # basemap-manifest.json
