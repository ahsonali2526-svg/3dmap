#!/usr/bin/env python3
"""Step 5: the "Terrain" basemap: shaded relief + hypsometric tint, XYZ Web Mercator WebP.

Coverage
  levels 0..6     whole world (low-resolution world relief; GLO-30 inside its extent)
  levels 7..MAX   every tile that intersects the GLO-30 extent (60-79 E, 23-39 N)

Colour is by orthometric height (metres above sea level), not ellipsoidal height. Water
comes from the GLO-30 water body mask inside the extent and from Natural Earth outside.
Blocks of 8 x 8 tiles; finished blocks are logged in work/relief_done.txt and skipped on a
re-run. tilejson.json advertises only levels whose every block is finished.
"""

from __future__ import annotations

import argparse
import io
import json
import multiprocessing as mp
import os
import sys
import time

import numpy as np
from PIL import Image

import config as C
import dem
from lib import atomic_write_text, build_id

BLOCK = 8
TS = 256
DEFAULT_MAX_ZOOM = 12
DONE_LOG = C.WORK / "relief_done.txt"
R = 6378137.0

# Hypsometric tint: orthometric metres -> sRGB. Low ground is kept pale and desaturated
# (most of lowland Pakistan is arid: a strong green would be read as vegetation); rock
# browns from about 1500 m; grey scree from 4000 m; snow and ice above about 5000 m.
RAMP = np.array([
    (-450, 150, 168, 140),
    (0, 176, 198, 160),
    (60, 190, 208, 166),
    (150, 208, 217, 172),
    (300, 225, 224, 180),
    (600, 232, 220, 174),
    (1000, 228, 207, 160),
    (1500, 216, 190, 146),
    (2200, 200, 172, 136),
    (3000, 184, 160, 132),
    (3800, 174, 158, 140),
    (4400, 184, 176, 166),
    (4900, 208, 208, 208),
    (5300, 232, 236, 240),
    (6000, 246, 249, 252),
    (8900, 255, 255, 255),
], np.float32)
WATER = np.array([166, 197, 219], np.float32) / 255.0
# Relief exaggeration by zoom: coarse pixels flatten slopes, so low zooms are exaggerated more.
EXAGGERATION = {0: 10, 1: 10, 2: 10, 3: 8.5, 4: 7, 5: 5.5, 6: 4.5, 7: 3.6, 8: 2.9, 9: 2.3, 10: 1.8, 11: 1.45, 12: 1.2}
LIGHTS = ((315.0, 45.0, 0.62), (255.0, 45.0, 0.19), (15.0, 45.0, 0.19))  # azimuth, altitude, weight
SHADOW_TINT = np.array([1.0, 0.94, 0.84], np.float32)  # shadows are slightly cool

_world: dict[int, tuple[np.ndarray, np.ndarray]] = {}
_water_full: np.ndarray | None = None


def world_water_full() -> np.ndarray:
    """World water fraction at 0.022 degrees: Natural Earth, with GLO-30 WBM inside the extent."""
    global _water_full
    if _water_full is None:
        land = np.load(dem.LAND_NPY, mmap_mode="r")
        water = (np.asarray(land) != 1).astype(np.float32)
        res = dem.WORLD_RES
        c0, c1 = int((C.DEM_LON[0] + 180) / res), int(np.ceil((C.DEM_LON[1] + 180) / res))
        r0, r1 = int((90 - C.DEM_LAT[1]) / res), int(np.ceil((90 - C.DEM_LAT[0]) / res))
        lon2, lat2 = np.meshgrid(-180 + (np.arange(c0, c1) + 0.5) * res, 90 - (np.arange(r0, r1) + 0.5) * res)
        w = dem.feather_weight(lon2, lat2)
        water[r0:r1, c0:c1] = w * dem.glo30_water(lon2, lat2, 6) + (1 - w) * water[r0:r1, c0:c1]
        _water_full = water
    return _water_full


def world_level(z: int) -> tuple[np.ndarray, np.ndarray]:
    """(height, water fraction) world grids averaged to suit Web Mercator level z <= 6."""
    if z not in _world:
        f = 1 << (6 - z)
        h = np.asarray(np.load(dem.WORLD_NPY, mmap_mode="r"), np.float32)
        wa = world_water_full()
        if f > 1:
            h, wa = dem._pool(h, f), dem._pool(wa, f)
        _world[z] = (h, wa)
    return _world[z]


def tint(h: np.ndarray) -> np.ndarray:
    return np.stack([np.interp(h, RAMP[:, 0], RAMP[:, i]) for i in (1, 2, 3)], -1).astype(np.float32) / 255.0


def shade(h: np.ndarray, px_m: np.ndarray, z: int) -> np.ndarray:
    """Relative illumination for the interior of h (1-pixel margin): 1 = flat ground."""
    ex = EXAGGERATION.get(z, 1.2)
    gx = (h[1:-1, 2:] - h[1:-1, :-2]) / (2 * px_m[1:-1, None]) * ex  # east
    gy = (h[:-2, 1:-1] - h[2:, 1:-1]) / (2 * px_m[1:-1, None]) * ex  # north (row 0 is north)
    inv = 1.0 / np.sqrt(gx * gx + gy * gy + 1)
    out = np.zeros(gx.shape, np.float32)
    for az, alt, wt in LIGHTS:
        a, e = np.radians(az), np.radians(alt)
        lx, ly, lz = np.sin(a) * np.cos(e), np.cos(a) * np.cos(e), np.sin(e)
        out += wt * np.clip((-gx * lx - gy * ly + lz) * inv, 0, None) / lz
    return out


def render(h: np.ndarray, water: np.ndarray, px_m: np.ndarray, z: int) -> np.ndarray:
    """uint8 RGB for the interior of h. h has a 1-pixel margin; water matches the interior."""
    rel = shade(h.astype(np.float32), px_m.astype(np.float32), z)[..., None]
    col = tint(h[1:-1, 1:-1])
    dark = col * (1 - 0.72 * np.clip(1 - rel, 0, 1) * SHADOW_TINT)
    light = col + (1 - col) * 0.38 * np.clip((rel - 1) / 0.414, 0, 1)
    out = np.where(rel < 1, dark, light)
    a = np.clip(water, 0, 1)[..., None]
    # Water is drawn flat; a hint of the relief is kept under thin rivers so they sit in the land.
    out = out * (1 - a) + WATER * a
    return np.round(np.clip(out, 0, 1) * 255).astype(np.uint8)


def block_pixels(z: int, bx: int, by: int, nt: int) -> tuple[np.ndarray, np.ndarray]:
    """lon [cols], lat [rows] of pixel centres for nt x nt tiles from tile (bx*BLOCK, by*BLOCK), 1-px margin."""
    n = TS * (1 << z)
    i = bx * BLOCK * TS + np.arange(-1, nt * TS + 1) + 0.5
    j = by * BLOCK * TS + np.arange(-1, nt * TS + 1) + 0.5
    lon = i / n * 360.0 - 180.0
    lat = np.degrees(np.arctan(np.sinh(np.pi * (1 - 2 * np.clip(j, 0.5, n - 0.5) / n))))
    return lon, lat


def build_block(job: tuple[int, int, int]) -> tuple[int, int, int, int, int]:
    z, bx, by = job
    nt = min(BLOCK, 1 << z)
    lon, lat = block_pixels(z, bx, by, nt)
    lon2, lat2 = np.meshgrid(lon, lat)
    spacing = 360.0 / (TS * (1 << z))
    if z <= C.WORLD_MAX_ZOOM:
        hg, wg = world_level(z)
        h = dem.bilinear_global(hg, lon2, lat2)
        water = dem.bilinear_global(wg, lon2[1:-1, 1:-1], lat2[1:-1, 1:-1])
    else:
        h = dem.ortho_height(lon2, lat2, spacing)
        li, la = lon2[1:-1, 1:-1], lat2[1:-1, 1:-1]
        w = dem.feather_weight(li, la)
        water = dem.bilinear_global(world_water_full(), li, la)
        if (w > 0).any():
            water = w * dem.glo30_water(li, la, dem.level_for_spacing(spacing)) + (1 - w) * water
    px_m = 2 * np.pi * R * np.cos(np.radians(lat)) / (TS * (1 << z))
    rgb = render(h, water, px_m, z)
    count = size = 0
    for ty in range(nt):
        for tx in range(nt):
            x, y = bx * BLOCK + tx, by * BLOCK + ty
            if x >= (1 << z) or y >= (1 << z):
                continue
            buf = io.BytesIO()
            Image.fromarray(rgb[ty * TS : (ty + 1) * TS, tx * TS : (tx + 1) * TS]).save(buf, "WEBP", quality=84, method=4)
            d = C.OUT_RELIEF / str(z) / str(x)
            d.mkdir(parents=True, exist_ok=True)
            tmp = d / f"{y}.webp.tmp{os.getpid()}"
            tmp.write_bytes(buf.getvalue())
            tmp.replace(d / f"{y}.webp")
            count += 1
            size += buf.tell()
    return z, bx, by, count, size


def xyz_range(z: int, west: float, south: float, east: float, north: float) -> tuple[int, int, int, int]:
    n = 1 << z

    def ty(lat: float) -> float:
        return (1 - np.arcsinh(np.tan(np.radians(lat))) / np.pi) / 2 * n

    x0, x1 = int(np.floor((west + 180) / 360 * n + 1e-9)), int(np.ceil((east + 180) / 360 * n - 1e-9)) - 1
    y0, y1 = int(np.floor(ty(north) + 1e-9)), int(np.ceil(ty(south) - 1e-9)) - 1
    return max(x0, 0), max(y0, 0), min(x1, n - 1), min(y1, n - 1)


def plan(max_zoom: int) -> list[tuple[int, int, int]]:
    jobs = []
    for z in range(0, max_zoom + 1):
        box = (-180.0, -85.0511, 180.0, 85.0511) if z <= C.WORLD_MAX_ZOOM else (C.DEM_LON[0], C.DEM_LAT[0], C.DEM_LON[1], C.DEM_LAT[1])
        x0, y0, x1, y1 = xyz_range(z, *box)
        jobs += [(z, bx, by) for by in range(y0 // BLOCK, y1 // BLOCK + 1) for bx in range(x0 // BLOCK, x1 // BLOCK + 1)]
    return jobs


def read_done() -> set[tuple[int, int, int]]:
    if not DONE_LOG.exists():
        return set()
    return {tuple(int(v) for v in ln.split()[:3]) for ln in DONE_LOG.read_text().splitlines() if ln.strip()}  # type: ignore[misc]


def complete_max_zoom(done: set[tuple[int, int, int]]) -> int | None:
    """Highest zoom Z such that every block of levels 0..Z is in the done log.

    A level that was started and interrupted (some blocks logged, not all) must not be
    advertised: the app would request its tiles over the whole region and get 404s.
    """
    if not done:
        return None
    wanted: dict[int, set[tuple[int, int, int]]] = {}
    for job in plan(max(d[0] for d in done)):
        wanted.setdefault(job[0], set()).add(job)
    top = None
    for z in sorted(wanted):
        if not wanted[z] <= done:
            break
        top = z
    return top


def write_tilejson() -> int | None:
    """Describe what is completely built. Returns the advertised maxzoom (None: nothing yet)."""
    done = read_done()
    maxzoom = complete_max_zoom(done)
    if maxzoom is None:
        return None
    partial = sorted({d[0] for d in done if d[0] > maxzoom})
    if partial:
        print(f"levels {partial} are only partly built and are not advertised "
              f"(finish them with --max-zoom {partial[-1]})", flush=True)
    meta = {
        "tilejson": "3.0.0",
        "name": "pk3d-terrain-relief",
        # Changes when tiles are rebuilt, so the tile addresses change too (lib.build_id).
        "build": build_id(DONE_LOG),
        "description": "Shaded relief with hypsometric tint. Levels 0-6 cover the world at low resolution; "
                       "levels above 6 exist only for tiles that intersect regionBounds.",
        "scheme": "xyz",
        "format": "webp",
        "tileSize": TS,
        "tiles": ["{z}/{x}/{y}.webp"],
        "minzoom": 0,
        "maxzoom": maxzoom,
        "worldMaxzoom": min(C.WORLD_MAX_ZOOM, maxzoom),
        "bounds": [-180, -85.0511, 180, 85.0511],
        "regionBounds": [C.DEM_LON[0], C.DEM_LAT[0], C.DEM_LON[1], C.DEM_LAT[1]],
        "attribution": C.TERRAIN_ATTRIBUTION,
    }
    C.OUT_RELIEF.mkdir(parents=True, exist_ok=True)
    atomic_write_text(C.OUT_RELIEF / "tilejson.json", json.dumps(meta, indent=1))
    return maxzoom


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--max-zoom", type=int, default=DEFAULT_MAX_ZOOM)
    ap.add_argument("--workers", type=int, default=os.cpu_count() or 4)
    ap.add_argument("--tilejson-only", action="store_true", help="only rewrite tilejson.json from the done log")
    args = ap.parse_args()
    if args.tilejson_only:
        print(f"tilejson.json: maxzoom {write_tilejson()}", flush=True)
        return 0
    done = read_done()
    jobs = [j for j in plan(args.max_zoom) if j not in done]
    print(f"{len(jobs)} blocks to build ({len(done)} already done)", flush=True)
    world_water_full()
    for z in range(0, C.WORLD_MAX_ZOOM + 1):
        if any(j[0] == z for j in jobs):
            world_level(z)
    t0 = last = time.time()
    tiles = size = 0
    with mp.get_context("fork").Pool(args.workers) as pool, open(DONE_LOG, "a") as log:
        for n, (z, bx, by, count, sz) in enumerate(pool.imap_unordered(build_block, jobs), 1):
            log.write(f"{z} {bx} {by} {count} {sz}\n")
            log.flush()
            tiles += count
            size += sz
            if time.time() - last > 30 or n == len(jobs):
                last = time.time()
                print(f"  {n}/{len(jobs)} blocks, level {z}, {tiles} tiles, {size / 1e6:.0f} MB, {last - t0:.0f} s", flush=True)
    write_tilejson()
    print(f"done: {tiles} tiles, {size / 1e6:.0f} MB in {time.time() - t0:.0f} s", flush=True)
    return 0


if __name__ == "__main__":
    sys.exit(main())
