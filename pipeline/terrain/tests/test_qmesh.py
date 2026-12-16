"""Unit tests for the quantized-mesh encoder/decoder and the tile maths."""

from __future__ import annotations

import importlib
import sys
from pathlib import Path

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import qmesh  # noqa: E402

build_mesh = importlib.import_module("04_build_mesh")
relief = importlib.import_module("05_build_relief")


def test_tile_bounds_and_range_tms() -> None:
    assert qmesh.tile_bounds(0, 0, 0) == (-180.0, -90.0, 0.0, 90.0)
    assert qmesh.tile_bounds(0, 1, 0) == (0.0, -90.0, 180.0, 90.0)
    assert qmesh.tile_bounds(1, 0, 0) == (-180.0, -90.0, -90.0, 0.0)  # TMS: y = 0 is the south row
    # K2 at level 13: the tile must contain it
    x0, y0, x1, y1 = qmesh.tile_range(13, 76.5133, 35.8808, 76.5133, 35.8808)
    assert (x0, y0) == (x1, y1)
    w, s, e, n = qmesh.tile_bounds(13, x0, y0)
    assert w <= 76.5133 < e and s <= 35.8808 < n
    # a box on exact tile boundaries does not spill into neighbours
    assert qmesh.tile_range(2, -90, -45, 0, 0) == (2, 1, 3, 1)


def test_ecef_known_points() -> None:
    p = qmesh.to_ecef(np.array([0.0, 90.0, 0.0]), np.array([0.0, 0.0, 90.0]), np.array([0.0, 100.0, 0.0]))
    np.testing.assert_allclose(p[0], [qmesh.A, 0, 0], atol=1e-6)
    np.testing.assert_allclose(p[1], [0, qmesh.A + 100, 0], atol=1e-6)
    np.testing.assert_allclose(p[2], [0, 0, qmesh.B], atol=1e-6)


def test_oct_encoding_round_trip() -> None:
    rng = np.random.default_rng(1)
    n = rng.normal(size=(2000, 3))
    n /= np.linalg.norm(n, axis=1, keepdims=True)
    back = qmesh.oct_decode(qmesh.oct_encode(n))
    assert np.degrees(np.arccos(np.clip((n * back).sum(1), -1, 1))).max() < 1.5


def test_encode_decode_round_trip() -> None:
    rng = np.random.default_rng(2)
    bounds = qmesh.tile_bounds(13, 11673, 5728)
    g = np.arange(0, 65, 8)
    cols, rows = (a.reshape(-1) for a in np.meshgrid(g, g))
    k = len(g)
    i = (np.arange(k - 1)[:, None] * k + np.arange(k - 1)[None, :]).reshape(-1)
    tris = np.concatenate([np.stack([i, i + 1, i + k + 1], 1), np.stack([i, i + k + 1, i + k], 1)])
    tris = tris[rng.permutation(len(tris))]  # arbitrary order: the encoder must renumber vertices
    h = rng.uniform(5000, 8500, len(cols))
    normals = np.tile(qmesh.enu_to_ecef(np.array(76.5), np.array(35.9), 0.0, 0.0, 1.0), (len(cols), 1))
    u = np.round(cols * 32767 / 64).astype(np.int64)
    v = np.round(rows * 32767 / 64).astype(np.int64)
    m = qmesh.decode(qmesh.encode(bounds, u, v, h, tris, normals), bounds)
    assert len(m["u"]) == len(cols) and len(m["triangles"]) == len(tris)
    # same geometry: compare as sets of (u, v, height) per triangle corner
    got = {(int(a), int(b)): c for a, b, c in zip(m["u"], m["v"], m["height"])}
    for a, b, c in zip(u, v, h):
        assert abs(got[(int(a), int(b))] - c) <= (h.max() - h.min()) / 32767
    assert m["min_height"] == np.float32(h.min()) and m["max_height"] == np.float32(h.max())
    for name, n_edge in zip(("west", "south", "east", "north"), (k, k, k, k)):
        assert len(m["edges"][name]) == n_edge
    tri_uv = {tuple(sorted((int(m["u"][j]), int(m["v"][j])) for j in t)) for t in m["triangles"]}
    assert tri_uv == {tuple(sorted((int(u[j]), int(v[j])) for j in t)) for t in tris}
    assert np.degrees(np.arccos((m["normals"] * normals[0]).sum(1))).max() < 1.5


def test_merge_rects_covers_exactly_the_blocks() -> None:
    blocks = {(170, 80), (171, 80), (172, 80), (170, 81), (171, 81), (172, 81), (175, 81), (171, 83)}
    rects = build_mesh.merge_rects(blocks, 11)
    covered = set()
    for r in rects:
        assert r["startX"] % 16 == 0 and (r["endX"] + 1) % 16 == 0
        for bx in range(r["startX"] // 16, r["endX"] // 16 + 1):
            for by in range(r["startY"] // 16, r["endY"] // 16 + 1):
                assert (bx, by) not in covered
                covered.add((bx, by))
    assert covered == blocks
    assert len(rects) == 3
    # low levels are clipped to the level's size
    assert build_mesh.merge_rects({(0, 0)}, 0) == [{"startX": 0, "startY": 0, "endX": 1, "endY": 0}]


def _tile_inputs(z: int, x: int, y: int, fn):
    m = build_mesh.M
    w, s, e, n = qmesh.tile_bounds(z, x, y)
    step = (e - w) / 64
    lon = w + np.arange(-m, 65 + m) * step
    lat = s + np.arange(-m, 65 + m) * step
    lon2, lat2 = np.meshgrid(lon, lat)
    return fn(lon2, lat2), lon, lat, (w, s, e, n)


def test_flat_sea_tile_is_small_and_curved_enough() -> None:
    # A level-9 tile of flat sea: the tangent-plane trick must still add vertices for curvature.
    z, x, y = 9, 700, 330
    H, lon, lat, b = _tile_inputs(z, x, y, lambda lo, la: np.full(lo.shape, -40.0))
    data, fallback = build_mesh.mesh_tile(z, x, y, H, lon, lat)
    m = qmesh.decode(data, b)
    assert not fallback
    assert 4 < len(m["u"]) < 400
    assert np.allclose(m["height"], -40.0)
    # flat sea: every normal is the ellipsoid normal
    up = qmesh.enu_to_ecef(m["lon"], m["lat"], 0 * m["lon"], 0 * m["lon"], 1 + 0 * m["lon"])
    assert np.degrees(np.arccos(np.clip((m["normals"] * up).sum(1), -1, 1))).max() < 1.5


def test_neighbouring_tiles_share_edge_vertices_heights_and_normals() -> None:
    def rough(lo, la):  # mountains: several kilometres of relief inside one tile
        return 4000 + 1500 * np.sin(lo * 900) * np.cos(la * 700) + 300 * np.sin(lo * 5000 + la * 3000)

    z, x, y = 12, 5836, 2864
    a_in = _tile_inputs(z, x, y, rough)
    b_in = _tile_inputs(z, x + 1, y, rough)  # east neighbour, computed separately
    c_in = _tile_inputs(z, x, y + 1, rough)  # north neighbour
    a = qmesh.decode(build_mesh.mesh_tile(z, x, y, *a_in[:3])[0], a_in[3])
    b = qmesh.decode(build_mesh.mesh_tile(z, x + 1, y, *b_in[:3])[0], b_in[3])
    c = qmesh.decode(build_mesh.mesh_tile(z, x, y + 1, *c_in[:3])[0], c_in[3])
    for first, edge1, second, edge2, along in ((a, "east", b, "west", "v"), (a, "north", c, "south", "u")):
        i, j = first["edges"][edge1], second["edges"][edge2]
        i, j = i[np.argsort(first[along][i])], j[np.argsort(second[along][j])]
        assert len(i) > 10
        assert np.array_equal(first[along][i], second[along][j])  # same vertices
        q = (first["max_height"] - first["min_height"] + second["max_height"] - second["min_height"]) / 32767
        assert np.abs(first["height"][i] - second["height"][j]).max() <= q  # same heights (to quantisation)
        angle = np.degrees(np.arccos(np.clip((first["normals"][i] * second["normals"][j]).sum(1), -1, 1)))
        assert angle.max() < 2.0  # same normals (to oct-encoding precision)
    # and every triangle is counter-clockwise, covering the tile exactly once
    u, v, t = a["u"], a["v"], a["triangles"]
    area = (u[t[:, 1]] - u[t[:, 0]]) * (v[t[:, 2]] - v[t[:, 0]]) - (u[t[:, 2]] - u[t[:, 0]]) * (v[t[:, 1]] - v[t[:, 0]])
    assert (area > 0).all() and abs(area.sum() / 2 - 32767.0**2) <= 1


def _mesh_height_at_nodes(rows, cols, tris, values):
    """Height of the triangle mesh at all 65 x 65 samples (plain barycentric rasteriser)."""
    out = np.full((65, 65), np.nan)
    gy, gx = np.mgrid[0:65, 0:65]
    for t in tris:
        r, c, v = rows[t], cols[t], values[t]
        sl = (slice(r.min(), r.max() + 1), slice(c.min(), c.max() + 1))
        yy, xx = gy[sl], gx[sl]
        d = (r[1] - r[2]) * (c[0] - c[2]) + (c[2] - c[1]) * (r[0] - r[2])
        a = ((r[1] - r[2]) * (xx - c[2]) + (c[2] - c[1]) * (yy - r[2])) / d
        b = ((r[2] - r[0]) * (xx - c[2]) + (c[0] - c[2]) * (yy - r[2])) / d
        m = (a >= -1e-9) & (b >= -1e-9) & (1 - a - b >= -1e-9)
        out[sl][m] = (a * v[0] + b * v[1] + (1 - a - b) * v[2])[m]
    return out


def test_every_sample_is_within_the_tolerance_of_the_mesh() -> None:
    # The mesh must honour its tolerance at all 65 x 65 samples, on an asymmetric surface
    # (a mirrored or transposed vertex set would fail this by hundreds of metres).
    def rough(lo, la):
        return 3000 + 40000 * (lo - 76.4) ** 2 * (la - 35.7) + 120 * np.sin(lo * 600) * np.cos(la * 400) + 15 * np.sin(lo * 3000 + la * 1700)

    z, x, y = 13, 11673, 5728
    H, lon, lat, _ = _tile_inputs(z, x, y, rough)
    m = build_mesh.M
    h, lon_t, lat_t = H[m:-m, m:-m], lon[m:-m], lat[m:-m]
    rows, cols, tris, _, fallback = build_mesh.triangulate(z, h, lon_t, lat_t)
    assert not fallback and len(rows) < 65 * 65 * 0.8
    tol = build_mesh.ERROR_FACTOR * qmesh.level_error(z)
    err = np.abs(_mesh_height_at_nodes(rows, cols, tris, h[rows, cols]) - h)
    assert not np.isnan(err).any()  # the triangles cover every sample
    assert err.max() <= tol * 1.02 + 0.05  # float32 inside the simplifier


def test_zipper_fills_a_strip_exactly() -> None:
    outer_pos = np.array([0, 16, 24, 64])
    inner_pos = np.array([1, 5, 40, 41, 63])
    tris = build_mesh.zipper(np.arange(4), outer_pos, np.arange(5) + 4, inner_pos)
    xs = np.concatenate([outer_pos, inner_pos]).astype(float)
    ys = np.concatenate([np.zeros(4), np.ones(5)])
    a, b, c = tris[:, 0], tris[:, 1], tris[:, 2]
    area = np.abs((xs[b] - xs[a]) * (ys[c] - ys[a]) - (xs[c] - xs[a]) * (ys[b] - ys[a])) / 2
    assert len(tris) == 4 + 5 - 2 and (area > 0).all()
    assert area.sum() == (64 + 62) / 2  # trapezoid between the two chains


def test_edge_nodes_is_exact_within_tolerance() -> None:
    rng = np.random.default_rng(3)
    prof = np.cumsum(rng.normal(0, 3, (20, 65)), axis=1)
    keep = build_mesh.edge_nodes(prof, 5.0)
    assert keep[:, 0].all() and keep[:, 64].all()
    for p, k in zip(prof, keep):
        idx = np.nonzero(k)[0]
        assert np.abs(np.interp(np.arange(65), idx, p[idx]) - p).max() <= 5.0
    assert build_mesh.edge_nodes(np.zeros((1, 65)), 0.5).sum() == 2  # flat edge: just the corners


def test_relief_xyz_range_and_tint() -> None:
    assert relief.xyz_range(0, -180, -85, 180, 85) == (0, 0, 0, 0)
    x0, y0, x1, y1 = relief.xyz_range(7, 60, 23, 79, 39)
    assert (x0, x1) == (85, 92) and y0 < y1
    col = relief.tint(np.array([0.0, 6500.0]))
    assert col[1].min() > 0.95 and col[0][1] > col[0][0]  # snow is white, lowland is greenish
