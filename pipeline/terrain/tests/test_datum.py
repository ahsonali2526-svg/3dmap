"""Vertical datum proof: ellipsoidal = orthometric (GLO-30, EGM2008) + geoid undulation N.

N is checked three ways:
  1. against PROJ itself (pyproj, EPSG:4326+3855 -> EPSG:4979 with the same grid file):
     an independent implementation of the interpolation, and PROJ decides the sign;
  2. against the EGM96 model (a different geoid model and grid): EGM2008 and EGM96 agree
     to within a few metres in high mountains, well under a metre on plains;
  3. sign and size: N is negative over Pakistan (ellipsoid above the geoid).
The pipeline output (dem.ellipsoidal_height) must differ from the raw GLO-30 pixel by N.
"""

from __future__ import annotations

import sys
from pathlib import Path

import numpy as np
import pytest
import rasterio

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import config as C  # noqa: E402
import dem  # noqa: E402

pyproj = pytest.importorskip("pyproj")

POINTS = {
    # name: (lon, lat, published orthometric height in m, tolerance vs GLO-30 in m)
    "K2 summit": (76.5133, 35.8808, 8611.0, 80.0),
    "Nanga Parbat summit": (74.5894, 35.2375, 8126.0, 80.0),
    "Karachi coast (Clifton)": (67.0300, 24.8000, 5.0, 15.0),
}


def proj_undulation(lon: float, lat: float, vertical_epsg: int, grid: str) -> float:
    """h - H as PROJ computes it for the CRS pair (compound geoid CRS -> EPSG:4979).

    PROJ chooses the operation and its sign from the EPSG registry; nothing here says
    whether N is added or subtracted. The test fails if PROJ did not use the geoid grid.
    """
    pyproj.datadir.append_data_dir(str(C.GEOID_DIR))
    from pyproj.transformer import TransformerGroup

    group = TransformerGroup(f"EPSG:4326+{vertical_epsg}", "EPSG:4979", always_xy=True)
    usable = [t for t in group.transformers if grid in t.definition]
    assert usable, f"PROJ has no usable operation with {grid}: {[t.definition for t in group.transformers]}"
    tr = usable[0]
    _, _, h = tr.transform(lon, lat, 0.0)
    return float(h)


def raw_glo30_peak(lon: float, lat: float, radius_px: int) -> tuple[float, float, float]:
    """Highest raw GLO-30 pixel within radius_px of the point: (H, lon, lat) at pixel centre."""
    name = dem.glo30_name(int(np.floor(lat - 1e-9)), int(np.floor(lon)))
    with rasterio.open(C.GLO30_DIR / f"{name}.tif") as d:
        r, c = d.index(lon, lat)
        r0, c0 = max(r - radius_px, 0), max(c - radius_px, 0)
        a = d.read(1)[r0 : r + radius_px + 1, c0 : c + radius_px + 1]
        i, j = np.unravel_index(np.argmax(a), a.shape)
        x, y = d.xy(r0 + i, c0 + j)
        return float(a[i, j]), float(x), float(y)


@pytest.mark.parametrize("name", list(POINTS))
def test_ellipsoidal_equals_orthometric_plus_undulation(name: str) -> None:
    lon, lat, published, tol = POINTS[name]
    radius = 12 if published > 1000 else 0
    H, plon, plat = raw_glo30_peak(lon, lat, radius)
    n_proj = proj_undulation(plon, plat, 3855, "us_nga_egm08_25.tif")
    n_egm96 = proj_undulation(plon, plat, 5773, "us_nga_egm96_15.tif")
    n_ours = float(dem.geoid_undulation(np.array([plon]), np.array([plat]))[0])
    h_ours = float(dem.ellipsoidal_height(np.array([plon]), np.array([plat]), 1 / 3600)[0])
    print(f"\n{name}: GLO-30 H={H:.2f} m (published {published:.0f}), N_ours={n_ours:.3f}, "
          f"N_PROJ={n_proj:.3f}, N_EGM96={n_egm96:.3f}, h_ellipsoidal={h_ours:.2f}")
    assert abs(H - published) < tol  # the DEM really has the feature here
    assert n_ours == pytest.approx(n_proj, abs=0.01)  # same number as PROJ, to 1 cm
    assert abs(n_ours - n_egm96) < 4.0  # independent geoid model agrees
    assert -80 < n_ours < -10  # sign and size over Pakistan
    assert h_ours == pytest.approx(H + n_proj, abs=0.02)  # the pipeline applies exactly N


def test_undulation_is_not_silently_zero() -> None:
    lon = np.linspace(61, 78, 50)
    lat = np.linspace(24, 37, 50)
    n = dem.geoid_undulation(lon, lat)
    assert n.max() < -10 and n.min() > -80


def test_browser_geoid_grid_matches_full_grid() -> None:
    """geoid.json (0.1 degree grid, bilinear) reproduces N to better than 0.5 m in the region."""
    import importlib

    g = importlib.import_module("04b_geoid_json").grid(59.0, 22.0, 80.0, 40.0, 0.1)
    vals = np.array(g["values"], np.float64).reshape(g["ny"], g["nx"]) / 100
    rng = np.random.default_rng(5)
    lon, lat = rng.uniform(60, 79, 5000), rng.uniform(23, 39, 5000)
    c, r = (lon - g["west"]) / g["step"], (lat - g["south"]) / g["step"]
    c0, r0 = np.floor(c).astype(int), np.floor(r).astype(int)
    fc, fr = c - c0, r - r0
    n = (vals[r0, c0] * (1 - fc) + vals[r0, c0 + 1] * fc) * (1 - fr) + (vals[r0 + 1, c0] * (1 - fc) + vals[r0 + 1, c0 + 1] * fc) * fr
    err = np.abs(n - dem.geoid_undulation(lon, lat))
    print(f"\ngeoid.json vs full grid: max {err.max():.3f} m, mean {err.mean():.3f} m")
    assert err.max() < 0.5
