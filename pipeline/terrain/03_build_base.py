#!/usr/bin/env python3
"""Step 3: derived rasters used by every later step (re-run is skipped when outputs exist).

Every output is written under a temporary name and renamed when complete, so "the file
exists" really means "the file is finished": an interrupted run is simply run again.

* work/glo30_k{4,5,6}.npy : GLO-30 mosaic averaged to 16, 32 and 64 arc-seconds.
* work/world_ortho.npy    : world orthometric height, 16384 x 8192 (0.022 degrees):
    Terrarium zoom-6 tiles (Web Mercator) resampled to geographic; open sea (outside
    Natural Earth land) set to 0; large lakes that carry bathymetry flattened to their
    shore level; GLO-30 blended in over its extent. South of 85.05 S the last Mercator
    row is repeated (no data there in Web Mercator). Antarctica is bedrock clamped at 0 m,
    not the ice surface: the world backdrop is a low-resolution stand-in, labelled as such.
* work/world_land.npy     : uint8 land mask on the same grid (1 = land, 2 = lake).
* work/water_k{3..6}.npy  : water fraction (x255) from the GLO-30 water body masks at 8-64".
"""

from __future__ import annotations

import json
import sys

import numpy as np
from PIL import Image
from rasterio import features
from rasterio.transform import from_origin
from scipy import ndimage

import config as C
import dem
from lib import atomic_save_npy


def pool2(a: np.ndarray) -> np.ndarray:
    return a.reshape(a.shape[0] // 2, 2, a.shape[1] // 2, 2).mean(axis=(1, 3), dtype=np.float64).astype(np.float32)


def build_coarse() -> None:
    if all(p.exists() for p in dem.COARSE_NPY.values()):
        return
    print("GLO-30 8-arcsec mosaic ...", flush=True)
    a = dem.read_glo30(3, 0, 0, dem.NX0 // 8, dem.NY0 // 8)
    # Pad to a multiple of 8 pixels (edge values) so three 2x2 poolings divide evenly; the
    # padding lies outside the extent, where the feather weight is 0.
    a = np.pad(a, ((0, -a.shape[0] % 8), (0, -a.shape[1] % 8)), mode="edge")
    for k in (4, 5, 6):
        a = pool2(a)
        atomic_save_npy(dem.COARSE_NPY[k], a)
        print(f"  level {k}: {a.shape}", flush=True)


def build_water() -> None:
    if all(p.exists() for p in dem.WATER_NPY.values()) or not (C.GLO30_DIR / "wbm").exists():
        return
    print("water fraction mosaics ...", flush=True)
    nx, ny = dem.NX0 // 8, dem.NY0 // 8
    a = np.ones((ny, nx), np.float32)  # no tile = open sea
    for ty in range(C.DEM_LAT[1] - C.DEM_LAT[0]):
        for tx in range(C.DEM_LON[1] - C.DEM_LON[0]):
            ds = dem._open_wbm(C.DEM_LAT[1] - 1 - ty, C.DEM_LON[0] + tx)
            if ds is not None:
                a[ty * 450 : (ty + 1) * 450, tx * 450 : (tx + 1) * 450] = dem._pool((ds.read(1) > 0).astype(np.float32), 8)
    a = np.pad(a, ((0, -a.shape[0] % 8), (0, -a.shape[1] % 8)), mode="edge")
    for k in (3, 4, 5, 6):
        atomic_save_npy(dem.WATER_NPY[k], np.round(a * 255).astype(np.uint8))
        if k < 6:
            a = pool2(a)


def shapes(name: str):
    gj = json.loads((C.NE_DIR / f"{name}.geojson").read_text())
    return [f["geometry"] for f in gj["features"] if f["geometry"]]


def build_world() -> None:
    land_p = C.WORK / "world_land.npy"
    if dem.WORLD_NPY.exists() and land_p.exists():
        return
    z = C.TERRARIUM_ZOOM
    n = 2**z
    size = n * 256
    assert size == dem.WORLD_W
    print("decoding Terrarium tiles ...", flush=True)
    merc = np.empty((size, size), np.float32)
    for x in range(n):
        for y in range(n):
            im = np.asarray(Image.open(C.TERRARIUM_DIR / str(z) / str(x) / f"{y}.png").convert("RGB"), np.float32)
            merc[y * 256 : (y + 1) * 256, x * 256 : (x + 1) * 256] = im[..., 0] * 256 + im[..., 1] + im[..., 2] / 256 - 32768
    lat = 90.0 - (np.arange(dem.WORLD_H) + 0.5) * dem.WORLD_RES
    lat_c = np.clip(lat, -85.0511, 85.0511)
    my = (1 - np.arcsinh(np.tan(np.radians(lat_c))) / np.pi) / 2 * size - 0.5
    my = np.clip(my, 0, size - 1)
    y0 = np.minimum(np.floor(my).astype(int), size - 2)
    fy = (my - y0)[:, None].astype(np.float32)
    world = merc[y0] * (1 - fy) + merc[y0 + 1] * fy
    del merc

    print("rasterising Natural Earth land and lakes ...", flush=True)
    tr = from_origin(-180.0, 90.0, dem.WORLD_RES, dem.WORLD_RES)
    shp = (dem.WORLD_H, dem.WORLD_W)
    land = features.rasterize(shapes("ne_10m_land") + shapes("ne_10m_minor_islands"), out_shape=shp, transform=tr, dtype="uint8")
    lakes = shapes("ne_10m_lakes")
    lake_id = features.rasterize([(g, i + 1) for i, g in enumerate(lakes)], out_shape=shp, transform=tr, dtype="int32")

    world[land == 0] = 0.0
    # Bathymetry bleeding onto the first land pixels at the coast: no negative heights there.
    near_sea = ndimage.binary_dilation(land == 0, iterations=3)
    world[near_sea & (world < 0)] = 0.0
    # Lakes with bathymetry in the source (Caspian, Great Lakes, Baikal ...): flatten to shore level.
    ids = np.arange(1, len(lakes) + 1)
    if len(ids):
        objs = ndimage.find_objects(lake_id)
        for i, sl in zip(ids, objs):
            if sl is None:
                continue
            m = lake_id[sl] == i
            v = world[sl][m]
            lvl = np.percentile(v, 95)
            if v.min() < lvl - 20:
                world[sl][m] = lvl
    # Antarctica: the source carries bedrock (below sea level under the ice), not the ice
    # surface. Clamp to 0 there; nothing on land is lower than the Dead Sea shore (-440 m).
    world[(lat < -60)[:, None] & (world < 0)] = 0.0
    world[world < -450] = 0.0
    mask = land.copy()
    mask[(lake_id > 0) & (land > 0)] = 2

    print("blending GLO-30 into the world raster ...", flush=True)
    c0, c1 = int((C.DEM_LON[0] + 180) / dem.WORLD_RES), int(np.ceil((C.DEM_LON[1] + 180) / dem.WORLD_RES))
    r0, r1 = int((90 - C.DEM_LAT[1]) / dem.WORLD_RES), int(np.ceil((90 - C.DEM_LAT[0]) / dem.WORLD_RES))
    lon = -180 + (np.arange(c0, c1) + 0.5) * dem.WORLD_RES
    la = 90 - (np.arange(r0, r1) + 0.5) * dem.WORLD_RES
    lon2, lat2 = np.meshgrid(lon, la)
    w = dem.feather_weight(lon2, lat2)
    g = dem.glo30_ortho(lon2, lat2, 6)
    world[r0:r1, c0:c1] = (w * g + (1 - w) * world[r0:r1, c0:c1]).astype(np.float32)
    # Inside the GLO-30 extent the sea is where GLO-30 says so (exactly 0 m), not Natural Earth.
    atomic_save_npy(dem.WORLD_NPY, world.astype(np.float32))
    atomic_save_npy(land_p, mask)
    print(f"world raster: min {world.min():.0f} m, max {world.max():.0f} m", flush=True)


def main() -> int:
    C.WORK.mkdir(parents=True, exist_ok=True)
    build_coarse()
    build_water()
    build_world()
    return 0


if __name__ == "__main__":
    sys.exit(main())
