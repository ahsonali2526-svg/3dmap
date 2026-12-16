"""quantized-mesh-1.0 encoder and decoder (Cesium terrain tile format), plus tile maths.

Spec: https://github.com/CesiumGS/quantized-mesh. Coordinates are kept in float64 until
quantisation (a float32 longitude would move a level-13 vertex by about a metre).
"""

from __future__ import annotations

import struct

import numpy as np

A = 6378137.0
B = 6356752.314245179
E2 = 1 - (B * B) / (A * A)
RADII = np.array([A, A, B])
# Cesium: TerrainProvider.getEstimatedLevelZeroGeometricErrorForAHeightmap(ellipsoid, 65, 2)
LEVEL0_ERROR = A * 2 * np.pi * 0.25 / (65 * 2)


def level_error(z: int) -> float:
    return LEVEL0_ERROR / (1 << z)


def tile_bounds(z: int, x: int, y: int) -> tuple[float, float, float, float]:
    """(west, south, east, north) of TMS tile z/x/y in the geographic (EPSG:4326) scheme."""
    span = 180.0 / (1 << z)
    return (-180 + x * span, -90 + y * span, -180 + (x + 1) * span, -90 + (y + 1) * span)


def tile_range(z: int, west: float, south: float, east: float, north: float) -> tuple[int, int, int, int]:
    """Inclusive TMS tile range (x0, y0, x1, y1) of tiles that intersect the box."""
    span = 180.0 / (1 << z)
    eps = 1e-9
    x0 = int(np.floor((west + 180) / span + eps))
    x1 = int(np.ceil((east + 180) / span - eps)) - 1
    y0 = int(np.floor((south + 90) / span + eps))
    y1 = int(np.ceil((north + 90) / span - eps)) - 1
    return max(x0, 0), max(y0, 0), min(x1, (2 << z) - 1), min(y1, (1 << z) - 1)


def to_ecef(lon_deg: np.ndarray, lat_deg: np.ndarray, h: np.ndarray) -> np.ndarray:
    lon = np.radians(lon_deg)
    lat = np.radians(lat_deg)
    n = A / np.sqrt(1 - E2 * np.sin(lat) ** 2)
    cl = np.cos(lat)
    return np.stack([(n + h) * cl * np.cos(lon), (n + h) * cl * np.sin(lon), (n * (1 - E2) + h) * np.sin(lat)], -1)


def enu_to_ecef(lon_deg: np.ndarray, lat_deg: np.ndarray, e: np.ndarray, n: np.ndarray, u: np.ndarray) -> np.ndarray:
    lon = np.radians(lon_deg)
    lat = np.radians(lat_deg)
    sl, cl, sp, cp = np.sin(lon), np.cos(lon), np.sin(lat), np.cos(lat)
    x = -sl * e - sp * cl * n + cp * cl * u
    y = cl * e - sp * sl * n + cp * sl * u
    z = cp * n + sp * u
    return np.stack([x, y, z], -1)


def oct_encode(n: np.ndarray) -> np.ndarray:
    """Unit vectors [N,3] -> 2 bytes each (Cesium AttributeCompression.octEncode, range 255)."""
    n = n / np.abs(n).sum(axis=1, keepdims=True)
    x, y = n[:, 0].copy(), n[:, 1].copy()
    neg = n[:, 2] < 0
    ox = (1 - np.abs(y)) * np.where(x < 0, -1.0, 1.0)
    oy = (1 - np.abs(x)) * np.where(y < 0, -1.0, 1.0)
    x[neg], y[neg] = ox[neg], oy[neg]
    out = np.stack([x, y], -1)
    return np.round((np.clip(out, -1, 1) * 0.5 + 0.5) * 255).astype(np.uint8)


def oct_decode(b: np.ndarray) -> np.ndarray:
    v = b.astype(np.float64) / 255 * 2 - 1
    x, y = v[:, 0], v[:, 1]
    z = 1 - (np.abs(x) + np.abs(y))
    neg = z < 0
    ox = (1 - np.abs(y)) * np.where(x < 0, -1.0, 1.0)
    oy = (1 - np.abs(x)) * np.where(y < 0, -1.0, 1.0)
    x = np.where(neg, ox, x)
    y = np.where(neg, oy, y)
    n = np.stack([x, y, z], -1)
    return n / np.linalg.norm(n, axis=1, keepdims=True)


def horizon_occlusion_point(pos: np.ndarray, center: np.ndarray) -> np.ndarray:
    """Cesium EllipsoidalOccluder.computeHorizonCullingPointFromVertices."""
    d = center / RADII
    d = d / np.linalg.norm(d)
    p = pos / RADII
    mag2 = np.maximum((p * p).sum(1), 1.0)
    mag = np.sqrt(mag2)
    direction = (pos / RADII) / np.linalg.norm(p, axis=1, keepdims=True)
    cos_a = direction @ d
    sin_a = np.linalg.norm(np.cross(direction, d), axis=1)
    cos_b = 1.0 / mag
    sin_b = np.sqrt(mag2 - 1.0) * cos_b
    return d * (1.0 / (cos_a * cos_b - sin_a * sin_b)).max()


def _zigzag(v: np.ndarray) -> np.ndarray:
    v = v.astype(np.int32)
    return ((v << 1) ^ (v >> 31)).astype(np.uint16)


def encode(
    bounds: tuple[float, float, float, float],
    u: np.ndarray,
    v: np.ndarray,
    h: np.ndarray,
    triangles: np.ndarray,
    normals_ecef: np.ndarray | None,
) -> bytes:
    """Encode one tile.

    u, v: integer vertex coordinates 0..32767 (west->east, south->north); h: heights in
    metres above the ellipsoid; triangles: [T,3] vertex indices, counter-clockwise.
    """
    west, south, east, north = bounds
    # Renumber vertices in order of first use (required by high-water-mark index coding).
    flat = triangles.reshape(-1)
    _, first = np.unique(flat, return_index=True)
    order = flat[np.sort(first)]
    remap = np.empty(len(u), np.int64)
    remap[order] = np.arange(len(order))
    u, v, h = u[order], v[order], h[order]
    if normals_ecef is not None:
        normals_ecef = normals_ecef[order]
    idx = remap[flat]

    hmin, hmax = float(h.min()), float(h.max())
    hq = np.zeros(len(h), np.int64) if hmax <= hmin else np.round((h - hmin) / (hmax - hmin) * 32767).astype(np.int64)
    lon = west + u / 32767.0 * (east - west)
    lat = south + v / 32767.0 * (north - south)
    pos = to_ecef(lon, lat, h)
    center = to_ecef(np.array((west + east) / 2), np.array((south + north) / 2), np.array((hmin + hmax) / 2))
    bmin, bmax = pos.min(0), pos.max(0)
    sc = (bmin + bmax) / 2
    radius = float(np.sqrt(((pos - sc) ** 2).sum(1).max()))
    hop = horizon_occlusion_point(pos, sc)

    out = [struct.pack("<3d2f4d3d", *center, hmin, hmax, *sc, radius, *hop), struct.pack("<I", len(u))]
    for q in (u.astype(np.int64), v.astype(np.int64), hq):
        out.append(_zigzag(np.diff(q, prepend=0)).tobytes())
    # High-water-mark encoding.
    highest = np.maximum.accumulate(idx)
    prev_high = np.concatenate([[-1], highest[:-1]]) + 1
    code = (prev_high - idx).astype(np.uint16)
    out.append(struct.pack("<I", len(idx) // 3))
    out.append(code.tobytes())
    n_idx = np.arange(len(u), dtype=np.uint16)
    for mask in (u == 0, v == 0, u == 32767, v == 32767):  # west, south, east, north
        e = n_idx[mask]
        out.append(struct.pack("<I", len(e)))
        out.append(e.tobytes())
    if normals_ecef is not None:
        data = oct_encode(normals_ecef).tobytes()
        out.append(struct.pack("<BI", 1, len(data)))
        out.append(data)
    return b"".join(out)


def decode(buf: bytes, bounds: tuple[float, float, float, float]) -> dict:
    """Decode a tile (independent of encode(): written from the spec, used by the validator)."""
    west, south, east, north = bounds
    hd = struct.unpack_from("<3d2f4d3d", buf, 0)
    off = 88
    (n,) = struct.unpack_from("<I", buf, off)
    off += 4

    def unzig(count: int, o: int) -> np.ndarray:
        a = np.frombuffer(buf, "<u2", count, o).astype(np.int32)
        return np.cumsum((a >> 1) ^ -(a & 1))

    u, v, hq = unzig(n, off), unzig(n, off + 2 * n), unzig(n, off + 4 * n)
    off += 6 * n
    wide = n > 65536
    isz = 4 if wide else 2
    if off % isz:
        off += isz - off % isz
    (t,) = struct.unpack_from("<I", buf, off)
    off += 4
    codes = np.frombuffer(buf, "<u4" if wide else "<u2", 3 * t, off).astype(np.int64)
    off += 3 * t * isz
    idx = np.empty(3 * t, np.int64)
    highest = 0
    for i, c in enumerate(codes):
        idx[i] = highest - c
        if c == 0:
            highest += 1
    edges = {}
    for name in ("west", "south", "east", "north"):
        (c,) = struct.unpack_from("<I", buf, off)
        off += 4
        edges[name] = np.frombuffer(buf, "<u4" if wide else "<u2", c, off).astype(np.int64)
        off += c * isz
    ext = {}
    while off < len(buf):
        eid, length = struct.unpack_from("<BI", buf, off)
        off += 5
        ext[eid] = buf[off : off + length]
        off += length
    hmin, hmax = hd[3], hd[4]
    out = {
        "center": hd[0:3], "min_height": hmin, "max_height": hmax, "sphere_center": hd[5:8],
        "sphere_radius": hd[8], "horizon_occlusion_point": hd[9:12],
        "u": u, "v": v, "lon": west + u / 32767 * (east - west), "lat": south + v / 32767 * (north - south),
        "height": hmin + hq / 32767 * (hmax - hmin), "triangles": idx.reshape(-1, 3), "edges": edges,
        "extensions": ext,
    }
    if 1 in ext:
        out["normals"] = oct_decode(np.frombuffer(ext[1], np.uint8).reshape(-1, 2))
    return out
