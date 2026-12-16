#!/usr/bin/env python3
"""Step 6: validate the built tiles against the source DEM.

For random tiles of every level (plus the tiles holding named summits and cities):
  * file is gzip, decodes as quantized-mesh-1.0 with the octvertexnormals extension;
  * header (min/max height, centre, bounding sphere) agrees with the vertices; triangles
    are counter-clockwise; edge lists are right; normals are unit vectors pointing up;
  * the tile and its east and north neighbours have the same vertices and heights on the
    shared edge (no cracks between tiles of one level);
  * vertex heights and heights at random points inside the triangles are compared with
    the raw GLO-30 pixels read directly with rasterio (bilinear, native 1 arc-second)
    plus the EGM2008 undulation from PROJ. This path shares no code with dem.py.
Also checks layer.json "available" against the files on disk, and that relief tiles decode.
Writes data/terrain/_check/validate.json; exits 1 if any check fails.
"""

from __future__ import annotations

import argparse
import functools
import gzip
import json
import random
import sys
from pathlib import Path

import numpy as np
import pyproj
import rasterio
from PIL import Image
from pyproj.transformer import TransformerGroup

import config as C
import qmesh

FEATHER = 0.25
NAMED = {
    "K2": (76.5133, 35.8808),
    "Nanga Parbat": (74.5894, 35.2375),
    "Tirich Mir": (71.8428, 36.2553),
    "Islamabad": (73.0479, 33.6844),
    "Lahore": (74.3587, 31.5204),
    "Karachi": (67.0011, 24.8607),
    "Sukkur": (68.8574, 27.7052),
    "Quetta": (66.9750, 30.1798),
}

_geoid = None


@functools.lru_cache(maxsize=12)
def _tile_array(lat: int, lon: int) -> np.ndarray | None:
    p = C.GLO30_DIR / f"Copernicus_DSM_COG_10_N{lat:02d}_00_E{lon:03d}_00_DEM.tif"
    if not p.exists():
        return None
    with rasterio.open(p) as ds:
        return ds.read(1)


def proj_undulation(lon: np.ndarray, lat: np.ndarray) -> np.ndarray:
    global _geoid
    if _geoid is None:
        pyproj.datadir.append_data_dir(str(C.GEOID_DIR))
        group = TransformerGroup("EPSG:4326+3855", "EPSG:4979", always_xy=True)
        _geoid = next(t for t in group.transformers if "us_nga_egm08_25.tif" in t.definition)
    return np.asarray(_geoid.transform(lon, lat, np.zeros_like(lon))[2])


def source_ortho(lon: np.ndarray, lat: np.ndarray) -> np.ndarray:
    """Raw GLO-30 height (bilinear in native pixels) read tile by tile; NaN where unknown."""
    out = np.full(lon.shape, np.nan)
    # GLO-30 pixel centres sit on whole arc-seconds; tile for latitude cell L holds L+1/3600 .. L+1.
    cell_lon = np.floor(lon).astype(int)
    cell_lat = (np.ceil(lat) - 1).astype(int)
    for key in set(zip(cell_lat.tolist(), cell_lon.tolist())):
        m = (cell_lat == key[0]) & (cell_lon == key[1])
        a = _tile_array(*key)
        if a is None:
            continue
        col = (lon[m] - key[1]) * 3600.0
        row = (key[0] + 1 - lat[m]) * 3600.0
        c0 = np.floor(col).astype(int)
        r0 = np.floor(row).astype(int)
        ok = (c0 >= 0) & (c0 < 3599) & (r0 >= 0) & (r0 < 3599)  # points on a tile seam are skipped
        fc, fr = col - c0, row - r0
        c0, r0 = np.clip(c0, 0, 3598), np.clip(r0, 0, 3598)
        v = (a[r0, c0] * (1 - fc) + a[r0, c0 + 1] * fc) * (1 - fr) + (a[r0 + 1, c0] * (1 - fc) + a[r0 + 1, c0 + 1] * fc) * fr
        v[~ok] = np.nan
        out[m] = v
    return out


def inside_glo30(lon: np.ndarray, lat: np.ndarray) -> np.ndarray:
    return ((lon > C.DEM_LON[0] + FEATHER) & (lon < C.DEM_LON[1] - FEATHER)
            & (lat > C.DEM_LAT[0] + FEATHER) & (lat < C.DEM_LAT[1] - FEATHER))


def check_tile(z: int, x: int, y: int, rng: np.random.Generator) -> dict:
    p = C.OUT_MESH / str(z) / str(x) / f"{y}.terrain"
    raw = p.read_bytes()
    problems: list[str] = []
    if raw[:2] != b"\x1f\x8b":
        problems.append("not gzip")
    buf = gzip.decompress(raw)
    b = qmesh.tile_bounds(z, x, y)
    m = qmesh.decode(buf, b)
    n = len(m["u"])
    h, tri = m["height"], m["triangles"]
    if abs(h.min() - m["min_height"]) > 1e-3 or abs(h.max() - m["max_height"]) > 1e-3:
        problems.append("header min/max height disagree with vertices")
    if tri.min() < 0 or tri.max() >= n:
        problems.append("triangle index out of range")
    if m["u"].min() < 0 or m["u"].max() > 32767 or m["v"].min() < 0 or m["v"].max() > 32767:
        problems.append("u/v out of range")
    u, v = m["u"], m["v"]
    area = (u[tri[:, 1]] - u[tri[:, 0]]) * (v[tri[:, 2]] - v[tri[:, 0]]) - (u[tri[:, 2]] - u[tri[:, 0]]) * (v[tri[:, 1]] - v[tri[:, 0]])
    if (area <= 0).any():
        problems.append("clockwise or degenerate triangle")
    if abs(area.sum() / 2 - 32767.0**2) > 1:
        problems.append("triangles do not cover the tile exactly once")
    for name, arr, val in (("west", u, 0), ("south", v, 0), ("east", u, 32767), ("north", v, 32767)):
        if set(m["edges"][name].tolist()) != set(np.nonzero(arr == val)[0].tolist()):
            problems.append(f"{name} edge list wrong")
    pos = qmesh.to_ecef(m["lon"], m["lat"], h)
    if np.sqrt(((pos - np.array(m["sphere_center"])) ** 2).sum(1)).max() > m["sphere_radius"] * 1.0001 + 0.01:
        problems.append("bounding sphere does not contain the mesh")
    mid = qmesh.to_ecef(np.array((b[0] + b[2]) / 2), np.array((b[1] + b[3]) / 2), np.array((h.min() + h.max()) / 2))
    if np.linalg.norm(mid - np.array(m["center"])) > 1.0:
        problems.append("header centre is not the tile centre")
    if "normals" not in m or len(m["extensions"].get(1, b"")) != 2 * n:
        problems.append("no vertex normals")
    else:
        up = qmesh.enu_to_ecef(m["lon"], np.clip(m["lat"], -89.9, 89.9), 0.0 * h, 0.0 * h, 1.0 + 0.0 * h)
        if ((m["normals"] * up).sum(1) <= 0).any():
            problems.append("a normal points below the horizon")
    out = {"tile": f"{z}/{x}/{y}", "vertices": n, "triangles": len(tri), "bytes_gzip": len(raw), "bytes": len(buf),
           "problems": problems}
    # Heights against the source, where the tile lies in pure GLO-30 territory.
    ok = inside_glo30(m["lon"], m["lat"])
    if ok.any():
        exp = source_ortho(m["lon"][ok], m["lat"][ok]) + proj_undulation(m["lon"][ok], m["lat"][ok])
        d = (h[ok] - exp)[~np.isnan(exp)]
        if len(d):
            out["vertex_diff"] = d
    # Random points inside the triangles: measures simplification + level-of-detail error.
    k = 150
    t = tri[rng.choice(len(tri), k, p=area / area.sum())]
    w = rng.dirichlet((1, 1, 1), k)
    plon = (m["lon"][t] * w).sum(1)
    plat = (m["lat"][t] * w).sum(1)
    ph = (h[t] * w).sum(1)
    ok = inside_glo30(plon, plat)
    if ok.any():
        exp = source_ortho(plon[ok], plat[ok]) + proj_undulation(plon[ok], plat[ok])
        d = (ph[ok] - exp)[~np.isnan(exp)]
        if len(d):
            out["surface_diff"] = d
    return out


def load(z: int, x: int, y: int) -> dict | None:
    p = C.OUT_MESH / str(z) / str(x) / f"{y}.terrain"
    if not p.exists():
        return None
    return qmesh.decode(gzip.decompress(p.read_bytes()), qmesh.tile_bounds(z, x, y))


def edge_mismatch(z: int, x: int, y: int) -> list[float]:
    """Height mismatch (m) on the east and north edges against the neighbours; inf if vertices differ."""
    a = load(z, x, y)
    out = []
    for dx, dy, e1, e2, along in ((1, 0, "east", "west", "v"), (0, 1, "north", "south", "u")):
        b = load(z, (x + dx) % (2 << z), y + dy)
        if a is None or b is None:
            continue
        i, j = a["edges"][e1], b["edges"][e2]
        i, j = i[np.argsort(a[along][i])], j[np.argsort(b[along][j])]
        if len(i) != len(j) or not np.array_equal(a[along][i], b[along][j]):
            out.append(float("inf"))
            continue
        q = (a["max_height"] - a["min_height"] + b["max_height"] - b["min_height"]) / 32767  # quantisation
        out.append(max(0.0, float(np.abs(a["height"][i] - b["height"][j]).max()) - q))
    return out


def stats(d: np.ndarray) -> dict:
    a = np.abs(d)
    return {"n": int(len(d)), "mean": round(float(d.mean()), 3), "median_abs": round(float(np.median(a)), 3),
            "p95_abs": round(float(np.percentile(a, 95)), 3), "max_abs": round(float(a.max()), 2)}


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--per-level", type=int, default=60)
    ap.add_argument("--seed", type=int, default=20261215)
    args = ap.parse_args()
    random.seed(args.seed)
    rng = np.random.default_rng(args.seed)
    layer = json.loads((C.OUT_MESH / "layer.json").read_text())
    failures: list[str] = []
    report: dict = {"layer_maxzoom": layer["maxzoom"], "levels": {}, "named": {}, "availability": {}}

    # 1. availability vs disk
    for z, rects in enumerate(layer["available"]):
        listed = sum((r["endX"] - r["startX"] + 1) * (r["endY"] - r["startY"] + 1) for r in rects)
        on_disk = sum(1 for _ in (C.OUT_MESH / str(z)).glob("*/*.terrain"))
        report["availability"][z] = {"rectangles": len(rects), "listed": listed, "on_disk": on_disk}
        if listed != on_disk:
            failures.append(f"level {z}: layer.json lists {listed} tiles, {on_disk} on disk")

    # 2. random tiles per level
    for z, rects in enumerate(layer["available"]):
        picks = set()
        if z >= 7:  # bias towards the area that can be compared with GLO-30
            x0, y0, x1, y1 = qmesh.tile_range(z, C.DEM_LON[0] + 0.5, C.DEM_LAT[0] + 0.5, C.DEM_LON[1] - 0.5, C.DEM_LAT[1] - 0.5)
        for _ in range(args.per_level * 20):
            if len(picks) >= args.per_level:
                break
            r = random.choice(rects)
            x, y = random.randint(r["startX"], r["endX"]), random.randint(r["startY"], r["endY"])
            if z >= 7 and not (x0 <= x <= x1 and y0 <= y <= y1) and random.random() < 0.8:
                continue
            picks.add((x, y))
        vd, sd, sizes, verts, edges = [], [], [], [], []
        for x, y in sorted(picks):
            try:
                res = check_tile(z, x, y, rng)
                edges += edge_mismatch(z, x, y)
            except Exception as e:  # noqa: BLE001
                failures.append(f"{z}/{x}/{y}: {type(e).__name__}: {e}")
                continue
            if res["problems"]:
                failures.append(f"{res['tile']}: {', '.join(res['problems'])}")
            sizes.append(res["bytes_gzip"])
            verts.append(res["vertices"])
            if "vertex_diff" in res:
                vd.append(res["vertex_diff"])
            if "surface_diff" in res:
                sd.append(res["surface_diff"])
        lv: dict = {"tiles_checked": len(picks), "mean_gzip_bytes": int(np.mean(sizes)) if sizes else 0,
                    "mean_vertices": int(np.mean(verts)) if verts else 0,
                    "level_geometric_error_m": round(qmesh.level_error(z), 1)}
        if edges:
            differing = sum(1 for e in edges if e == float("inf"))
            lv["shared_edges"] = {"checked": len(edges), "different_vertices": differing,
                                  "max_height_mismatch_m": round(max([e for e in edges if e != float("inf")] or [0.0]), 4)}
            # Across the 16-tile build blocks the two sides are computed separately: a vertex
            # exactly at the tolerance can differ. Anything more than a rare case is a bug.
            if differing > 0.02 * len(edges) or lv["shared_edges"]["max_height_mismatch_m"] > 0.01:
                failures.append(f"level {z}: shared edges differ: {lv['shared_edges']}")
        if vd:
            lv["vertex_vs_glo30_m"] = stats(np.concatenate(vd))
        if sd:
            lv["surface_vs_glo30_m"] = stats(np.concatenate(sd))
            # The contract with Cesium: the mesh is within the level's geometric error of the truth.
            if z >= 7 and lv["surface_vs_glo30_m"]["p95_abs"] > qmesh.level_error(z):
                failures.append(f"level {z}: surface p95 error {lv['surface_vs_glo30_m']['p95_abs']} m exceeds "
                                f"the level's geometric error {qmesh.level_error(z):.1f} m")
            # A datum or registration mistake shows up as a bias (the geoid alone is 25-45 m).
            if z >= 9 and abs(lv["surface_vs_glo30_m"]["mean"]) > 0.1 * qmesh.level_error(z):
                failures.append(f"level {z}: surface is biased by {lv['surface_vs_glo30_m']['mean']} m")
        if z == 13 and vd and lv["vertex_vs_glo30_m"]["p95_abs"] > 1.0:
            failures.append(f"level 13 vertex heights differ from GLO-30 + N by p95 {lv['vertex_vs_glo30_m']['p95_abs']} m")
        report["levels"][z] = lv

    # 3. named places at the deepest level available there
    for name, (lon, lat) in NAMED.items():
        for z in range(layer["maxzoom"], -1, -1):
            x, y, _, _ = qmesh.tile_range(z, lon, lat, lon, lat)
            if any(r["startX"] <= x <= r["endX"] and r["startY"] <= y <= r["endY"] for r in layer["available"][z]):
                break
        res = check_tile(z, x, y, rng)
        if res["problems"]:
            failures.append(f"{name} {res['tile']}: {', '.join(res['problems'])}")
        m = qmesh.decode(gzip.decompress((C.OUT_MESH / str(z) / str(x) / f"{y}.terrain").read_bytes()), qmesh.tile_bounds(z, x, y))
        i = int(np.argmax(m["height"]))
        plon, plat = np.array([m["lon"][i]]), np.array([m["lat"][i]])
        report["named"][name] = {
            "tile": res["tile"], "tile_max_ellipsoidal_m": round(float(m["height"][i]), 2),
            "at": [round(float(plon[0]), 5), round(float(plat[0]), 5)],
            "glo30_orthometric_there_m": round(float(source_ortho(plon, plat)[0]), 2),
            "egm2008_undulation_m": round(float(proj_undulation(plon, plat)[0]), 3),
            **({"vertex_vs_glo30_m": stats(res["vertex_diff"])} if "vertex_diff" in res else {}),
        }

    # 4. relief tiles decode
    rj = C.OUT_RELIEF / "tilejson.json"
    if rj.exists():
        meta = json.loads(rj.read_text())
        files = list(C.OUT_RELIEF.glob("*/*/*.webp"))
        bad = 0
        for f in random.sample(files, min(200, len(files))):
            try:
                im = Image.open(f)
                im.load()
                bad += im.size != (256, 256)
            except Exception:  # noqa: BLE001
                bad += 1
        report["relief"] = {"maxzoom": meta["maxzoom"], "tiles_on_disk": len(files), "sample_bad": int(bad),
                            "bytes": sum(f.stat().st_size for f in files)}
        if bad:
            failures.append(f"relief: {bad} tiles failed to decode as 256 px WebP")
    report["failures"] = failures
    C.CHECK.mkdir(parents=True, exist_ok=True)
    (C.CHECK / "validate.json").write_text(json.dumps(report, indent=1))
    print(json.dumps(report, indent=1))
    return 1 if failures else 0


if __name__ == "__main__":
    sys.exit(main())
