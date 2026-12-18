"""Shared settings for the terrain pipeline. Every path is under data/terrain (git-ignored)."""

from __future__ import annotations

import os
from pathlib import Path

REPO = Path(__file__).resolve().parents[2]
DATA = Path(os.environ.get("PK3D_TERRAIN_DATA", REPO / "data" / "terrain"))

SRC = DATA / "src"
GLO30_DIR = SRC / "glo30"
GEOID_DIR = SRC / "geoid"
NE_DIR = SRC / "natural-earth"
TERRARIUM_DIR = SRC / "terrarium"
WORK = DATA / "work"
OUT_MESH = DATA / "tiles" / "mesh"  # quantized-mesh, served at /terrain
OUT_RELIEF = DATA / "tiles" / "relief"  # shaded relief XYZ, served at /terrain-relief
CHECK = DATA / "_check"

# GLO-30 1-degree tiles fetched: SW corners lon 60..78, lat 23..38, i.e. the DEM covers
# 60-79 E, 23-39 N. Pakistan itself spans about 60.87-77.84 E, 23.69-37.09 N, so the
# margin is at least 0.7 degrees on every side.
DEM_LON = (60, 79)
DEM_LAT = (23, 39)

# Levels 12-13 are built inside this tighter box (Pakistan plus a small margin).
CORE_BBOX = (60.8, 23.6, 77.9, 37.3)

GLO30_BASE = "https://copernicus-dem-30m.s3.amazonaws.com/"
GEOID_URL = "https://raw.githubusercontent.com/OSGeo/PROJ-data/master/us_nga/us_nga_egm08_25.tif"
GEOID96_URL = "https://raw.githubusercontent.com/OSGeo/PROJ-data/master/us_nga/us_nga_egm96_15.tif"
NE_BASE = "https://raw.githubusercontent.com/nvkelso/natural-earth-vector/master/geojson/"
TERRARIUM_BASE = "https://elevation-tiles-prod.s3.amazonaws.com/terrarium/"
TERRARIUM_ZOOM = 6  # 64 x 64 tiles of 256 px: 0.022 degrees per pixel at the equator

# Quantized-mesh levels.
WORLD_MAX_ZOOM = 6  # levels 0..6 cover the whole globe
REGION_MAX_ZOOM = 11  # levels 7..11 cover the whole DEM extent
MAX_ZOOM = 13  # levels 12..13 cover CORE_BBOX (check areas are built first)

# Named areas that are built first at levels 12-13 (west, south, east, north).
CHECK_AREAS = {
    "karakoram": (74.0, 35.4, 77.2, 36.9),  # Hunza, Baltoro, K2
    "nanga-parbat": (74.2, 35.0, 75.0, 35.6),
    "islamabad-murree": (72.7, 33.4, 73.7, 34.2),
    "lahore": (74.0, 31.2, 74.7, 31.8),
    "karachi": (66.6, 24.6, 67.6, 25.3),
    "sukkur-indus": (68.3, 27.3, 69.3, 28.1),
}

GLO30_ATTRIBUTION = (
    "produced using Copernicus WorldDEM-30 © DLR e.V. 2010-2014 and © Airbus Defence and "
    "Space GmbH 2014-2018 provided under COPERNICUS by the European Union and ESA; "
    "all rights reserved"
)
# The licence's second required statement (Article 6(c) of the GLO-30 Public licence).
# Wording as quoted by two independent redistributors of the data (Organic Maps'
# DATA_LICENSE.txt and the awesome-gee-community-datasets catalogue); the licence PDF
# itself could not be fetched from the build machine.
GLO30_LIABILITY = (
    "The organisations in charge of the Copernicus programme by law or by delegation do "
    "not incur any liability for any use of the Copernicus WorldDEM-30."
)
# Mesh levels 0-6 and relief zoom 0-6 outside the GLO-30 extent.
WORLD_BACKDROP_ATTRIBUTION = (
    "World backdrop: Terrain Tiles (Mapzen/Tilezen: ETOPO1, GMTED2010, SRTM courtesy of "
    "NOAA and the U.S. Geological Survey); made with Natural Earth."
)
# The credit that travels with every derived tileset (layer.json, tilejson.json). The
# mesh and the relief carry the same text on purpose: the app then shows it once.
TERRAIN_ATTRIBUTION = f"{GLO30_ATTRIBUTION}. {GLO30_LIABILITY} {WORLD_BACKDROP_ATTRIBUTION}"
