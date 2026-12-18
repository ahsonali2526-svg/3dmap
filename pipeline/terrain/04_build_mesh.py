#!/usr/bin/env python3
"""Step 4: quantized-mesh terrain tiles (TMS, EPSG:4326) with oct-encoded vertex normals.

Coverage
  levels 0..6   whole world (GLO-30 inside its extent, low-resolution world data outside)
  levels 7..11  the GLO-30 extent (60-79 E, 23-39 N)
  levels 12..13 CORE_BBOX; the check areas in config.CHECK_AREAS are built first

Work is done in blocks of 16 x 16 tiles. A finished block is appended to
work/mesh_done.txt; a re-run skips finished blocks, so the build can be stopped and
restarted at any time. layer.json is rewritten from that log (--layer-only does just that),
so its "available" ranges always describe exactly what is on disk.

Meshing. Each tile starts from 65 x 65 samples. The inner 63 x 63 samples are simplified
by greedy Delaunay refinement (pydelatin) to a tolerance of ERROR_FACTOR x the level's
geometric error. Vertices on the tile edge are chosen from that edge's own height profile
alone (same tolerance), so the two tiles that share an edge pick the same vertices with
the same heights: same-level neighbours meet without cracks. The one-sample-wide ring
between the edge and the inner mesh is filled with a zipper triangulation; it contains no
samples of its own, so every one of the 65 x 65 samples is within the tolerance of the mesh. Normals of edge vertices also come from the shared height
lattice, so lighting has no seam there; interior normals come from the mesh itself.

Tiles are stored gzip-compressed under their plain name ({z}/{x}/{y}.terrain): the web
server must send "Content-Encoding: gzip" for them (see README).
"""

from __future__ import annotations

import argparse
import gzip
import json
import multiprocessing as mp
import os
import sys
import time

import numpy as np
from pydelatin import Delatin

import config as C
import dem
import qmesh
from lib import build_id

BLOCK = 16
N = 64  # intervals per tile side (65 x 65 samples)
M = 8  # margin, in samples, kept around each tile for edge normals
ERROR_FACTOR = 0.33  # mesh tolerance as a fraction of the level's geometric error
FULL_GRID_MAX_ZOOM = 3  # tiles this large are not simplified (curvature dominates)
DONE_LOG = C.WORK / "mesh_done.txt"

_world_lattice: dict[int, np.ndarray] = {}


def world_lattice(z: int) -> np.ndarray:
    """Ellipsoidal heights on the level-z node lattice for the whole world (row 0 = south).

    Each node is the mean of the world raster over a box one node spacing wide.
    """
    if z in _world_lattice:
        return _world_lattice[z]
    w = np.load(dem.WORLD_NPY, mmap_mode="r")
    f = 1 << (6 - z)  # pooling factor; node spacing is 2f world pixels
    p = np.asarray(w, np.float32)
    if f > 1:
        p = p.reshape(dem.WORLD_H // f, f, dem.WORLD_W // f, f).mean(axis=(1, 3), dtype=np.float64).astype(np.float32)
    rows, cols = p.shape[0] // 2 + 1, p.shape[1] // 2 + 1
    # node (r from north, c): corner between pooled pixels (2r-1, 2r) x (2c-1, 2c)
    ra = np.clip(2 * np.arange(rows) - 1, 0, p.shape[0] - 1)
    rb = np.clip(2 * np.arange(rows), 0, p.shape[0] - 1)
    ca = (2 * np.arange(cols) - 1) % p.shape[1]
    cb = (2 * np.arange(cols)) % p.shape[1]
    lat_nodes = (p[ra][:, ca] + p[ra][:, cb] + p[rb][:, ca] + p[rb][:, cb]) / 4
    lat_nodes[0, :] = lat_nodes[0, :].mean()  # a pole is one point
    lat_nodes[-1, :] = lat_nodes[-1, :].mean()
    lat = 90 - np.arange(rows) * (180.0 / (rows - 1))
    lon = -180 + np.arange(cols) * (360.0 / (cols - 1))
    lon2, lat2 = np.meshgrid(lon, lat)
    out = (lat_nodes + dem.geoid_undulation(lon2, lat2)).astype(np.float32)[::-1].copy()
    _world_lattice[z] = out
    return out


def block_heights(z: int, bx: int, by: int, ntx: int, nty: int) -> tuple[np.ndarray, np.ndarray, np.ndarray]:
    """Heights for ntx x nty tiles starting at tile (bx*BLOCK, by*BLOCK), with an M-sample margin.

    Returns (H [nty*64+1+2M, ntx*64+1+2M], lon [cols], lat [rows]); row 0 is the south.
    """
    s = 180.0 / (1 << z) / N
    c = bx * BLOCK * N + np.arange(-M, ntx * N + M + 1)
    r = by * BLOCK * N + np.arange(-M, nty * N + M + 1)
    lon = -180.0 + c * s
    lat = -90.0 + r * s
    if z <= C.WORLD_MAX_ZOOM:
        lat_w = world_lattice(z)
        rr = np.clip(r, 0, lat_w.shape[0] - 1)
        cc = c % (lat_w.shape[1] - 1)
        return lat_w[np.ix_(rr, cc)].astype(np.float64), lon, lat
    lon2, lat2 = np.meshgrid(lon, np.clip(lat, -90, 90))
    return dem.ellipsoidal_height(lon2, lat2, s), lon, lat


def edge_nodes(profiles: np.ndarray, tol: float) -> np.ndarray:
    """Which of the 65 samples of each edge profile to keep: bool [E, 65].

    Recursive halving: a span is split at its middle while any sample in it is further than
    tol from the straight line between the span's ends. The result depends only on the
    profile, so both tiles sharing an edge get the same vertices.
    """
    e = profiles.shape[0]
    keep = np.zeros((e, N + 1), bool)
    keep[:, 0] = keep[:, N] = True
    reached = np.ones((e, 1), bool)
    for k in range(6, 0, -1):
        span = 1 << k
        nseg = N // span
        seg = profiles[:, np.arange(nseg)[:, None] * span + np.arange(span + 1)[None, :]]
        chord = seg[..., :1] + (seg[..., -1:] - seg[..., :1]) * (np.arange(span + 1) / span)
        split = reached & (np.abs(seg - chord).max(-1) > tol)
        keep[:, np.arange(nseg) * span + span // 2] |= split
        reached = np.repeat(split, 2, axis=1)
    return keep


_GRID: tuple[np.ndarray, np.ndarray, np.ndarray] | None = None


def full_grid() -> tuple[np.ndarray, np.ndarray, np.ndarray]:
    global _GRID
    if _GRID is None:
        rr, cc = np.meshgrid(np.arange(N + 1), np.arange(N + 1), indexing="ij")
        i = (rr[:-1, :-1] * (N + 1) + cc[:-1, :-1]).reshape(-1)
        tris = np.concatenate([np.stack([i, i + 1, i + N + 2], 1), np.stack([i, i + N + 2, i + N + 1], 1)])
        _GRID = (rr.reshape(-1), cc.reshape(-1), tris)
    return _GRID


def _gap(keep: np.ndarray) -> np.ndarray:
    """For each kept sample of one edge: distance to its nearest kept neighbour (capped at M)."""
    idx = np.nonzero(keep)[0]
    d = np.diff(idx)
    g = np.minimum(np.concatenate([[N], d]), np.concatenate([d, [N]]))
    out = np.zeros(N + 1, np.int64)
    out[idx] = np.minimum(g, M)
    return out


def zipper(outer: np.ndarray, outer_pos: np.ndarray, inner: np.ndarray, inner_pos: np.ndarray) -> np.ndarray:
    """Triangles filling the strip between two parallel vertex chains.

    outer/inner are vertex indices ordered along the strip, *_pos their coordinate along
    it. Equivalent to walking both chains and always advancing the one whose next vertex
    comes first (ties: the outer chain).
    """
    j = np.clip(np.searchsorted(inner_pos, outer_pos[1:], "left") - 1, 0, len(inner) - 1)
    i = np.clip(np.searchsorted(outer_pos, inner_pos[1:], "right") - 1, 0, len(outer) - 1)
    return np.concatenate([np.stack([outer[:-1], outer[1:], inner[j]], 1), np.stack([inner[:-1], inner[1:], outer[i]], 1)])


def triangulate(z: int, h: np.ndarray, lon_t: np.ndarray, lat_t: np.ndarray):
    """Vertex rows/cols, triangles and per-vertex edge scale (0 = interior) for one tile."""
    tol = max(ERROR_FACTOR * qmesh.level_error(z), 0.5)
    half_r = qmesh.A / 2
    dl = np.radians(lon_t - lon_t[N // 2])
    dp = np.radians(lat_t - lat_t[N // 2])
    cos_s, cos_n = np.cos(np.radians(lat_t[0])), np.cos(np.radians(lat_t[N]))
    # Edge profiles as seen from each edge's own tangent line (south, north, west, east).
    prof = np.stack([h[0] - half_r * (cos_s * dl) ** 2, h[N] - half_r * (cos_n * dl) ** 2,
                     h[:, 0] - half_r * dp**2, h[:, N] - half_r * dp**2])
    keep = edge_nodes(prof, tol)
    gs, gn, gw, ge = (_gap(k) for k in keep)
    ks, kn = np.nonzero(keep[0])[0], np.nonzero(keep[1])[0]
    kw, ke = np.nonzero(keep[2])[0][1:-1], np.nonzero(keep[3])[0][1:-1]
    e_rows = np.concatenate([np.zeros_like(ks), np.full_like(kn, N), kw, ke])
    e_cols = np.concatenate([ks, kn, np.zeros_like(kw), np.full_like(ke, N)])
    e_scale = np.concatenate([gs[ks], gn[kn], gw[kw], ge[ke]])
    e_scale[(e_cols % N == 0) & (e_rows % N == 0)] = 2  # corners: fixed scale, shared by four tiles
    ne = len(e_rows)
    # The surface as seen from the tangent plane at the tile centre, so the tolerance also
    # bounds how far a flat triangle may cut under the curved Earth.
    t = np.ascontiguousarray(h - half_r * ((dl * np.cos(np.radians(lat_t[N // 2])))[None, :] ** 2 + dp[:, None] ** 2), np.float32)
    tin = Delatin(np.ascontiguousarray(t[1:N, 1:N]), max_error=tol)
    vt = np.round(tin.vertices[:, :2]).astype(np.int64)
    if ne == 4 and len(vt) == 4 and len(Delatin(t, max_error=tol).vertices) == 4:
        # Flat enough for two triangles (most sea tiles).
        return e_rows, e_cols, np.array([[0, 1, 3], [0, 3, 2]]), e_scale, False
    i_cols = vt[:, 0] + 1
    i_rows = (N - 2) - vt[:, 1] + 1  # pydelatin returns y flipped (its y axis points up)
    rows = np.concatenate([e_rows, i_rows])
    cols = np.concatenate([e_cols, i_cols])
    scale = np.concatenate([e_scale, np.zeros(len(vt), np.int64)])
    inner = np.arange(len(vt)) + ne

    def chain(mask: np.ndarray, pos: np.ndarray) -> tuple[np.ndarray, np.ndarray]:
        idx = inner[mask]
        o = np.argsort(pos[mask])
        return idx[o], pos[mask][o]

    n_s, n_n, n_w = len(ks), len(kn), len(kw)
    sw, se, nw, nea = 0, n_s - 1, n_s, n_s + n_n - 1  # corner vertex indices
    west = np.concatenate([[sw], np.arange(n_w) + n_s + n_n, [nw]])
    east = np.concatenate([[se], np.arange(len(ke)) + n_s + n_n + n_w, [nea]])
    tris = np.concatenate([
        tin.triangles.astype(np.int64) + ne,
        zipper(np.arange(n_s), ks, *chain(i_rows == 1, i_cols)),
        zipper(np.arange(n_n) + n_s, kn, *chain(i_rows == N - 1, i_cols)),
        zipper(west, np.concatenate([[0], kw, [N]]), *chain(i_cols == 1, i_rows)),
        zipper(east, np.concatenate([[0], ke, [N]]), *chain(i_cols == N - 1, i_rows)),
    ])
    a, b, c = tris[:, 0], tris[:, 1], tris[:, 2]
    area = (cols[b] - cols[a]) * (rows[c] - rows[a]) - (cols[c] - cols[a]) * (rows[b] - rows[a])
    tris = tris[area != 0]
    cw = area[area != 0] < 0
    tris[cw] = tris[cw][:, ::-1]
    if np.abs(area).sum() != 2 * N * N or len(np.unique(tris)) != len(rows):
        # Never seen in practice. A full grid is always valid.
        rows, cols, tris = full_grid()
        scale = np.where((rows % N == 0) | (cols % N == 0), 1, 0)
        scale[(rows % N == 0) & (cols % N == 0)] = 2
        return rows, cols, tris, scale, True
    return rows, cols, tris, scale, False


def mesh_tile(z: int, x: int, y: int, H: np.ndarray, lon: np.ndarray, lat: np.ndarray) -> tuple[bytes, bool]:
    """H: [65+2M, 65+2M] heights incl. margin; lon/lat: node coordinates incl. margin."""
    h = H[M:-M, M:-M]
    lon_t, lat_t = lon[M:-M], lat[M:-M]
    fallback = False
    if z <= FULL_GRID_MAX_ZOOM:
        rows, cols, tris = full_grid()
        scale = np.where((rows % N == 0) | (cols % N == 0), 1, 0)
        scale[(rows % N == 0) & (cols % N == 0)] = 2
    else:
        rows, cols, tris, scale, fallback = triangulate(z, h, lon_t, lat_t)
    hv = h[rows, cols].astype(np.float64)
    latv = np.clip(lat_t[rows], -89.9, 89.9)
    # Interior normals: area-weighted normals of the mesh triangles.
    pos = qmesh.to_ecef(lon_t[cols], lat_t[rows], hv)
    fn = np.cross(pos[tris[:, 1]] - pos[tris[:, 0]], pos[tris[:, 2]] - pos[tris[:, 0]])
    flat = tris.reshape(-1)
    fn3 = np.repeat(fn, 3, axis=0)
    normals = np.stack([np.bincount(flat, fn3[:, k], minlength=len(pos)) for k in range(3)], 1)
    length = np.linalg.norm(normals, axis=1, keepdims=True)
    up = qmesh.enu_to_ecef(lon_t[cols], latv, 0.0 * hv, 0.0 * hv, 1.0 + 0.0 * hv)
    normals = np.where(length > 0, normals / np.where(length > 0, length, 1), up)
    # Edge normals: central differences in the shared height lattice at the edge's own
    # vertex spacing; both tiles that share the vertex compute the same vector.
    e = scale > 0
    if e.any():
        r, c, d = rows[e] + M, cols[e] + M, scale[e]
        s_rad = np.radians(lon[1] - lon[0])
        dx = (H[r, c + d] - H[r, c - d]) / (2 * d * s_rad * qmesh.A * np.cos(np.radians(latv[e])))
        dy = (H[r + d, c] - H[r - d, c]) / (2 * d * s_rad * qmesh.A)
        inv = 1.0 / np.sqrt(dx * dx + dy * dy + 1)
        normals[e] = qmesh.enu_to_ecef(lon_t[cols[e]], latv[e], -dx * inv, -dy * inv, inv)
    u = np.round(cols * (32767.0 / N)).astype(np.int64)
    v = np.round(rows * (32767.0 / N)).astype(np.int64)
    return qmesh.encode(qmesh.tile_bounds(z, x, y), u, v, hv, tris, normals), fallback


def build_block(job: tuple[int, int, int]) -> tuple[int, int, int, int, int, int]:
    z, bx, by = job
    nx_tiles, ny_tiles = 2 << z, 1 << z
    ntx, nty = min(BLOCK, nx_tiles), min(BLOCK, ny_tiles)
    H, lon, lat = block_heights(z, bx, by, ntx, nty)
    count = size = fallbacks = 0
    for ty in range(nty):
        y = by * BLOCK + ty
        if y >= ny_tiles:
            continue
        for tx in range(ntx):
            x = bx * BLOCK + tx
            if x >= nx_tiles:
                continue
            sl_r = slice(ty * N, ty * N + N + 2 * M + 1)
            sl_c = slice(tx * N, tx * N + N + 2 * M + 1)
            data, fb = mesh_tile(z, x, y, H[sl_r, sl_c], lon[sl_c], lat[sl_r])
            fallbacks += fb
            d = C.OUT_MESH / str(z) / str(x)
            d.mkdir(parents=True, exist_ok=True)
            blob = gzip.compress(data, compresslevel=6, mtime=0)
            tmp = d / f"{y}.terrain.tmp{os.getpid()}"
            tmp.write_bytes(blob)
            tmp.replace(d / f"{y}.terrain")
            count += 1
            size += len(blob)
    return z, bx, by, count, size, fallbacks


def blocks_for(z: int, box: tuple[float, float, float, float]) -> list[tuple[int, int, int]]:
    x0, y0, x1, y1 = qmesh.tile_range(z, *box)
    return [(z, bx, by) for by in range(y0 // BLOCK, y1 // BLOCK + 1) for bx in range(x0 // BLOCK, x1 // BLOCK + 1)]


def plan(max_zoom: int, areas_only: bool) -> list[tuple[int, int, int]]:
    jobs: list[tuple[int, int, int]] = []
    world = (-180.0, -90.0, 180.0, 90.0)
    extent = (C.DEM_LON[0], C.DEM_LAT[0], C.DEM_LON[1], C.DEM_LAT[1])
    for z in range(0, min(max_zoom, C.WORLD_MAX_ZOOM) + 1):
        jobs += blocks_for(z, world)
    for z in range(C.WORLD_MAX_ZOOM + 1, min(max_zoom, C.REGION_MAX_ZOOM) + 1):
        jobs += blocks_for(z, extent)
    hi = [z for z in range(C.REGION_MAX_ZOOM + 1, max_zoom + 1)]
    for z in hi:  # check areas first, both levels
        for box in C.CHECK_AREAS.values():
            jobs += blocks_for(z, box)
    if not areas_only:
        for z in hi:
            jobs += blocks_for(z, C.CORE_BBOX)
    seen: set[tuple[int, int, int]] = set()
    return [j for j in jobs if not (j in seen or seen.add(j))]


def read_done() -> set[tuple[int, int, int]]:
    if not DONE_LOG.exists():
        return set()
    return {tuple(int(v) for v in ln.split()[:3]) for ln in DONE_LOG.read_text().splitlines() if ln.strip()}  # type: ignore[misc]


def merge_rects(blocks: set[tuple[int, int]], z: int) -> list[dict[str, int]]:
    """Merge finished blocks of one level into few rectangles of TMS tile coordinates."""
    nx_tiles, ny_tiles = 2 << z, 1 << z
    runs: dict[tuple[int, int], list[int]] = {}
    for by in sorted({b[1] for b in blocks}):
        xs = sorted(b[0] for b in blocks if b[1] == by)
        start = prev = xs[0]
        for bx in xs[1:] + [None]:  # type: ignore[list-item]
            if bx is None or bx != prev + 1:
                runs.setdefault((start, prev), []).append(by)
                start = bx  # type: ignore[assignment]
            prev = bx  # type: ignore[assignment]
    rects = []
    for (bx0, bx1), ys in sorted(runs.items()):
        y_start = y_prev = ys[0]
        for by in ys[1:] + [None]:  # type: ignore[list-item]
            if by is None or by != y_prev + 1:
                rects.append({
                    "startX": bx0 * BLOCK, "startY": y_start * BLOCK,
                    "endX": min((bx1 + 1) * BLOCK, nx_tiles) - 1, "endY": min((y_prev + 1) * BLOCK, ny_tiles) - 1,
                })
                y_start = by  # type: ignore[assignment]
            y_prev = by  # type: ignore[assignment]
    return rects


def write_layer_json() -> dict:
    done = read_done()
    levels = sorted({d[0] for d in done})
    available = []
    for z in range(0, (max(levels) if levels else -1) + 1):
        available.append(merge_rects({(d[1], d[2]) for d in done if d[0] == z}, z))
    layer = {
        "tilejson": "2.1.0",
        "name": "pk3d-terrain",
        # Shown to map users as the "terrain coverage" note, so it is written for
        # them. The datum (ellipsoidal heights, EGM2008 in geoid.json) is in the README.
        "description": "Detailed terrain (Copernicus GLO-30, about 30 m) covers 60-79 E, 23-39 N. "
                       "The rest of the world is a low-resolution backdrop.",
        "version": "1.0.0",
        # Changes when tiles are rebuilt, so the tile addresses change too (lib.build_id).
        "build": build_id(DONE_LOG),
        "format": "quantized-mesh-1.0",
        # Levels 0-6 are the world backdrop (Terrain Tiles, Natural Earth), so those
        # sources are credited here too, not only on the relief basemap.
        "attribution": C.TERRAIN_ATTRIBUTION,
        "scheme": "tms",
        "extensions": ["octvertexnormals"],
        "tiles": ["{z}/{x}/{y}.terrain?v={version}"],
        "projection": "EPSG:4326",
        "bounds": [-180, -90, 180, 90],
        "minzoom": 0,
        "maxzoom": len(available) - 1,
        "available": available,
    }
    C.OUT_MESH.mkdir(parents=True, exist_ok=True)
    tmp = C.OUT_MESH / "layer.json.tmp"
    tmp.write_text(json.dumps(layer, separators=(",", ":")))
    tmp.replace(C.OUT_MESH / "layer.json")
    return layer


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--max-zoom", type=int, default=C.MAX_ZOOM)
    ap.add_argument("--areas-only", action="store_true", help="levels 12+ only for the check areas")
    ap.add_argument("--workers", type=int, default=os.cpu_count() or 4)
    ap.add_argument("--layer-only", action="store_true", help="only rewrite layer.json from the done log")
    args = ap.parse_args()
    C.WORK.mkdir(parents=True, exist_ok=True)
    if args.layer_only:
        write_layer_json()
        return 0
    done = read_done()
    jobs = [j for j in plan(args.max_zoom, args.areas_only) if j not in done]
    print(f"{len(jobs)} blocks to build ({len(done)} already done)", flush=True)
    for z in range(0, C.WORLD_MAX_ZOOM + 1):  # build once, shared with the workers by fork
        if any(j[0] == z for j in jobs):
            world_lattice(z)
    t0 = time.time()
    tiles = size = fallbacks = 0
    last = t0
    with mp.get_context("fork").Pool(args.workers) as pool, open(DONE_LOG, "a") as log:
        for n, (z, bx, by, count, sz, fb) in enumerate(pool.imap_unordered(build_block, jobs), 1):
            log.write(f"{z} {bx} {by} {count} {sz} {fb}\n")
            log.flush()
            tiles += count
            size += sz
            fallbacks += fb
            if time.time() - last > 30 or n == len(jobs):
                last = time.time()
                el = last - t0
                print(f"  {n}/{len(jobs)} blocks, level {z}, {tiles} tiles, {size / 1e6:.0f} MB, "
                      f"{el:.0f} s, {tiles / el:.0f} tiles/s", flush=True)
                write_layer_json()
    write_layer_json()
    print(f"done: {tiles} tiles, {size / 1e6:.0f} MB in {time.time() - t0:.0f} s; "
          f"{fallbacks} tiles fell back to a full grid", flush=True)
    return 0


if __name__ == "__main__":
    sys.exit(main())
