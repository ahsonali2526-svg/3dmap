#!/usr/bin/env python3
"""Step 4b: a small EGM2008 undulation grid for the browser (served as /terrain/geoid.json).

Terrain heights are ellipsoidal. To show "metres above sea level" the client computes
    H = h_ellipsoidal - N(lon, lat)
with N bilinear in this grid: "region" at 0.1 degrees over the terrain extent plus a
margin, "world" at 1 degree elsewhere. Values are centimetres (integers), row 0 = south.
"""

from __future__ import annotations

import json
import sys

import numpy as np

import config as C
import dem
from lib import atomic_write_text


def grid(west: float, south: float, east: float, north: float, step: float) -> dict:
    nx, ny = int(round((east - west) / step)) + 1, int(round((north - south) / step)) + 1
    lon2, lat2 = np.meshgrid(west + np.arange(nx) * step, south + np.arange(ny) * step)
    n = dem.geoid_undulation(lon2, lat2)
    return {"west": west, "south": south, "step": step, "nx": nx, "ny": ny,
            "values": np.round(n * 100).astype(int).reshape(-1).tolist()}


def main() -> int:
    out = {
        "model": "EGM2008", "unit": "cm", "order": "row-major, row 0 = south, column 0 = west",
        "usage": "orthometric = ellipsoidal - N; N = bilinear(values) / 100",
        "region": grid(C.DEM_LON[0] - 1.0, C.DEM_LAT[0] - 1.0, C.DEM_LON[1] + 1.0, C.DEM_LAT[1] + 1.0, 0.1),
        "world": grid(-180.0, -90.0, 180.0, 90.0, 1.0),
    }
    C.OUT_MESH.mkdir(parents=True, exist_ok=True)
    p = C.OUT_MESH / "geoid.json"
    atomic_write_text(p, json.dumps(out, separators=(",", ":")))
    print(f"{p}: {p.stat().st_size / 1e3:.0f} kB")
    return 0


if __name__ == "__main__":
    sys.exit(main())
