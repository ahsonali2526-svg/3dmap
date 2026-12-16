"""Elevation sampling: one definition of the surface used by every output.

Height model (all in metres):

    H_orthometric(lon, lat) = w * GLO30(lon, lat) + (1 - w) * WORLD(lon, lat)
    h_ellipsoidal           = H_orthometric + N_EGM2008(lon, lat)

* GLO30 is the Copernicus DEM (EGM2008 heights), read at the pyramid level that matches
  the requested sample spacing; cells with no tile are open sea (0 m).
* WORLD is the low-resolution world raster built by 03_build_base.py.
* w is 1 inside the GLO-30 extent, falling linearly to 0 over FEATHER_DEG at its edge,
  so the fetched DEM never ends in a cliff.
* N is the EGM2008 geoid undulation, bilinear in the 2.5-arc-minute PROJ grid.

Sampling is by point (bilinear) at exact coordinates, so two neighbouring tiles compute
the same height for a shared edge vertex.
"""

from __future__ import annotations

import functools
import os
from pathlib import Path

# GDAL's default block cache is 5 % of RAM per process; the workers need far less.
os.environ.setdefault("GDAL_CACHEMAX", "64")

import numpy as np
import rasterio
from rasterio.windows import Window
from scipy.ndimage import map_coordinates

import config as C

FEATHER_DEG = 0.25
LON0, LON1 = C.DEM_LON
LAT0, LAT1 = C.DEM_LAT
NX0 = (LON1 - LON0) * 3600  # level-0 mosaic width in pixels
NY0 = (LAT1 - LAT0) * 3600
WORLD_W, WORLD_H = 16384, 8192
WORLD_RES = 360.0 / WORLD_W

WORLD_NPY = C.WORK / "world_ortho.npy"  # float32 [8192, 16384], row 0 = north
COARSE_NPY = {k: C.WORK / f"glo30_k{k}.npy" for k in (4, 5, 6)}  # 16", 32", 64" mosaics
WATER_NPY = {k: C.WORK / f"water_k{k}.npy" for k in (3, 4, 5, 6)}  # water fraction * 255
LAND_NPY = C.WORK / "world_land.npy"


def glo30_name(lat: int, lon: int) -> str:
    return f"Copernicus_DSM_COG_10_N{lat:02d}_00_E{lon:03d}_00_DEM"


@functools.lru_cache(maxsize=24)
def _open(lat: int, lon: int, k: int):
    p = C.GLO30_DIR / f"{glo30_name(lat, lon)}.tif"
    if not p.exists():
        return None
    return rasterio.open(p, overview_level=k - 1) if k else rasterio.open(p)


@functools.lru_cache(maxsize=None)
def _coarse(k: int) -> np.ndarray:
    return np.load(COARSE_NPY[k], mmap_mode="r")


@functools.lru_cache(maxsize=None)
def _world() -> np.ndarray:
    return np.load(WORLD_NPY, mmap_mode="r")


@functools.lru_cache(maxsize=None)
def _geoid() -> tuple[np.ndarray, float, float, float]:
    with rasterio.open(C.GEOID_DIR / "us_nga_egm08_25.tif") as d:
        a = d.read(1)
        t = d.transform
        # Pixel centres are the grid nodes; node (0, 0) is at (lon_c, lat_c).
        return a, t.c + t.a / 2, t.f + t.e / 2, t.a


def read_glo30(k: int, c0: int, r0: int, c1: int, r1: int) -> np.ndarray:
    """Pixels [r0:r1, c0:c1] of the GLO-30 mosaic at pyramid level k (pixel = 2**k arcsec).

    Row 0 is the northernmost row. Anything outside the mosaic or in an absent tile is 0.
    Levels 0-3 come straight from the COGs (native + their internal overviews); levels 4-6
    from the averaged mosaics written by 03_build_base.py.
    """
    out = np.zeros((r1 - r0, c1 - c0), np.float32)
    f = 1 << k
    if k >= 4:
        h, w = _coarse(k).shape
    else:
        w, h = NX0 // f, NY0 // f
    cc0, cc1, rr0, rr1 = max(c0, 0), min(c1, w), max(r0, 0), min(r1, h)
    if cc0 >= cc1 or rr0 >= rr1:
        return out
    if k >= 4:
        out[rr0 - r0 : rr1 - r0, cc0 - c0 : cc1 - c0] = _coarse(k)[rr0:rr1, cc0:cc1]
        return out
    ts = 3600 // f
    for ty in range(rr0 // ts, (rr1 - 1) // ts + 1):
        for tx in range(cc0 // ts, (cc1 - 1) // ts + 1):
            ds = _open(LAT1 - 1 - ty, LON0 + tx, k)
            if ds is None:
                continue
            a0, a1 = max(cc0, tx * ts), min(cc1, (tx + 1) * ts)
            b0, b1 = max(rr0, ty * ts), min(rr1, (ty + 1) * ts)
            data = ds.read(1, window=Window(a0 - tx * ts, b0 - ty * ts, a1 - a0, b1 - b0))
            out[b0 - r0 : b1 - r0, a0 - c0 : a1 - c0] = np.nan_to_num(data, nan=0.0)
    return out


def _bilinear(arr: np.ndarray, rows: np.ndarray, cols: np.ndarray) -> np.ndarray:
    return map_coordinates(arr, [rows, cols], order=1, mode="nearest", output=np.float64)


def geoid_undulation(lon: np.ndarray, lat: np.ndarray) -> np.ndarray:
    """EGM2008 geoid height N (m) above the WGS84 ellipsoid, bilinear in the PROJ grid."""
    a, lon_c, lat_c, res = _geoid()
    lon = np.asarray(lon, np.float64)
    lat = np.asarray(lat, np.float64)
    cols = ((lon - lon_c) / res) % a.shape[1]
    rows = np.clip((lat_c - lat) / res, 0, a.shape[0] - 1)
    c0 = np.floor(cols).astype(np.int64)
    r0 = np.minimum(np.floor(rows).astype(np.int64), a.shape[0] - 2)
    fc, fr = cols - c0, rows - r0
    c1 = (c0 + 1) % a.shape[1]
    c0 %= a.shape[1]
    top = a[r0, c0] * (1 - fc) + a[r0, c1] * fc
    bot = a[r0 + 1, c0] * (1 - fc) + a[r0 + 1, c1] * fc
    return top * (1 - fr) + bot * fr


def world_ortho(lon: np.ndarray, lat: np.ndarray) -> np.ndarray:
    """Low-resolution world orthometric height, bilinear (longitude wraps)."""
    w = _world()
    lon = np.asarray(lon, np.float64)
    lat = np.asarray(lat, np.float64)
    cols = ((lon + 180.0) / WORLD_RES - 0.5) % WORLD_W
    rows = np.clip((90.0 - lat) / WORLD_RES - 0.5, 0, WORLD_H - 1)
    c0 = np.floor(cols).astype(np.int64)
    r0 = np.minimum(np.floor(rows).astype(np.int64), WORLD_H - 2)
    fc, fr = cols - c0, rows - r0
    c1 = (c0 + 1) % WORLD_W
    top = w[r0, c0] * (1 - fc) + w[r0, c1] * fc
    bot = w[r0 + 1, c0] * (1 - fc) + w[r0 + 1, c1] * fc
    return top * (1 - fr) + bot * fr


def feather_weight(lon: np.ndarray, lat: np.ndarray) -> np.ndarray:
    d = np.minimum(np.minimum(lon - LON0, LON1 - lon), np.minimum(lat - LAT0, LAT1 - lat))
    return np.clip(d / FEATHER_DEG, 0.0, 1.0)


def level_for_spacing(spacing_deg: float) -> int:
    """Coarsest GLO-30 pyramid level whose pixel is not larger than the sample spacing."""
    arcsec = spacing_deg * 3600.0
    return int(np.clip(np.floor(np.log2(max(arcsec, 1.0)) + 1e-9), 0, 6))


def glo30_ortho(lon: np.ndarray, lat: np.ndarray, k: int) -> np.ndarray:
    """GLO-30 orthometric height at the given points (regular or not), bilinear at level k."""
    lon = np.asarray(lon, np.float64)
    lat = np.asarray(lat, np.float64)
    f = float(1 << k)
    # Level-0 pixel (i, j) has its centre at lon = LON0 + i/3600, lat = LAT1 - j/3600;
    # a level-k pixel averages f x f of them.
    cols = ((lon - LON0) * 3600.0 - (f - 1) / 2) / f
    rows = ((LAT1 - lat) * 3600.0 - (f - 1) / 2) / f
    c0, c1 = int(np.floor(cols.min())) - 1, int(np.ceil(cols.max())) + 2
    r0, r1 = int(np.floor(rows.min())) - 1, int(np.ceil(rows.max())) + 2
    arr = read_glo30(k, c0, r0, c1, r1)
    return _bilinear(arr, rows - r0, cols - c0)


def ortho_height(lon: np.ndarray, lat: np.ndarray, spacing_deg: float) -> np.ndarray:
    """Blended orthometric (EGM2008) height at points; spacing picks the GLO-30 level."""
    lon = np.asarray(lon, np.float64)
    lat = np.asarray(lat, np.float64)
    w = feather_weight(lon, lat)
    out = np.empty(lon.shape, np.float64)
    if not (w > 0).any():
        return world_ortho(lon, lat)
    g = glo30_ortho(lon, lat, level_for_spacing(spacing_deg))
    if (w < 1).any():
        out = w * g + (1 - w) * world_ortho(lon, lat)
    else:
        out = g
    return out


def ellipsoidal_height(lon: np.ndarray, lat: np.ndarray, spacing_deg: float) -> np.ndarray:
    """Height above the WGS84 ellipsoid: orthometric + EGM2008 undulation."""
    return ortho_height(lon, lat, spacing_deg) + geoid_undulation(lon, lat)


# --- water (used by the Terrain basemap only) -------------------------------------------


@functools.lru_cache(maxsize=24)
def _open_wbm(lat: int, lon: int):
    p = C.GLO30_DIR / "wbm" / f"{glo30_name(lat, lon).replace('_DEM', '_WBM')}.tif"
    return rasterio.open(p) if p.exists() else None


def _pool(a: np.ndarray, f: int) -> np.ndarray:
    return a.reshape(a.shape[0] // f, f, a.shape[1] // f, f).mean(axis=(1, 3), dtype=np.float32)


def read_water(k: int, c0: int, r0: int, c1: int, r1: int) -> np.ndarray:
    """Water fraction 0..1 for pixels [r0:r1, c0:c1] of the level-k mosaic grid.

    From the GLO-30 water body mask (any class > 0 is water). A cell with no tile is open
    sea; outside the mosaic the value is 0 (the caller blends to Natural Earth there).
    """
    f = 1 << k
    out = np.zeros((r1 - r0, c1 - c0), np.float32)
    if k >= 3:
        m = np.load(WATER_NPY[k], mmap_mode="r")
        h, w = m.shape
        cc0, cc1, rr0, rr1 = max(c0, 0), min(c1, w), max(r0, 0), min(r1, h)
        if cc0 < cc1 and rr0 < rr1:
            out[rr0 - r0 : rr1 - r0, cc0 - c0 : cc1 - c0] = m[rr0:rr1, cc0:cc1] / 255.0
        return out
    w, h = NX0 // f, NY0 // f
    cc0, cc1, rr0, rr1 = max(c0, 0), min(c1, w), max(r0, 0), min(r1, h)
    if cc0 >= cc1 or rr0 >= rr1:
        return out
    ts = 3600
    n0 = np.ones(((rr1 - rr0) * f, (cc1 - cc0) * f), np.float32)  # default: sea
    for ty in range(rr0 * f // ts, (rr1 * f - 1) // ts + 1):
        for tx in range(cc0 * f // ts, (cc1 * f - 1) // ts + 1):
            ds = _open_wbm(LAT1 - 1 - ty, LON0 + tx)
            if ds is None:
                continue
            a0, a1 = max(cc0 * f, tx * ts), min(cc1 * f, (tx + 1) * ts)
            b0, b1 = max(rr0 * f, ty * ts), min(rr1 * f, (ty + 1) * ts)
            data = ds.read(1, window=Window(a0 - tx * ts, b0 - ty * ts, a1 - a0, b1 - b0))
            n0[b0 - rr0 * f : b1 - rr0 * f, a0 - cc0 * f : a1 - cc0 * f] = data > 0
    out[rr0 - r0 : rr1 - r0, cc0 - c0 : cc1 - c0] = _pool(n0, f) if f > 1 else n0
    return out


def glo30_water(lon: np.ndarray, lat: np.ndarray, k: int) -> np.ndarray:
    f = float(1 << k)
    cols = ((lon - LON0) * 3600.0 - (f - 1) / 2) / f
    rows = ((LAT1 - lat) * 3600.0 - (f - 1) / 2) / f
    c0, c1 = int(np.floor(cols.min())) - 1, int(np.ceil(cols.max())) + 2
    r0, r1 = int(np.floor(rows.min())) - 1, int(np.ceil(rows.max())) + 2
    return _bilinear(read_water(k, c0, r0, c1, r1), rows - r0, cols - c0)


def bilinear_global(grid: np.ndarray, lon: np.ndarray, lat: np.ndarray) -> np.ndarray:
    """Bilinear sample of a whole-world grid (row 0 = north, pixel-is-area, longitude wraps)."""
    hh, ww = grid.shape
    res = 360.0 / ww
    cols = ((lon + 180.0) / res - 0.5) % ww
    rows = np.clip((90.0 - lat) / res - 0.5, 0, hh - 1)
    c0 = np.floor(cols).astype(np.int64)
    r0 = np.minimum(np.floor(rows).astype(np.int64), hh - 2)
    fc, fr = cols - c0, rows - r0
    c1 = (c0 + 1) % ww
    top = grid[r0, c0] * (1 - fc) + grid[r0, c1] * fc
    bot = grid[r0 + 1, c0] * (1 - fc) + grid[r0 + 1, c1] * fc
    return top * (1 - fr) + bot * fr
