#!/usr/bin/env python3
"""Step 2: download the EGM2008 geoid grid, Natural Earth land/lakes and the low-resolution
world elevation (AWS Terrain Tiles, zoom 6) used outside the GLO-30 extent. Resumable."""

from __future__ import annotations

import json
import sys
from concurrent.futures import ThreadPoolExecutor

import config as C
from lib import append_source, atomic_write_text, download, sha256_file, sha256_text


def main() -> int:
    g = C.GEOID_DIR / "us_nga_egm08_25.tif"
    got = download(C.GEOID_URL, g)
    append_source(
        fetched=got["fetched"],
        source="EGM2008 geoid undulation grid, 2.5 arc-minute (`us_nga_egm08_25.tif`, PROJ-data; "
               "origin: US National Geospatial-Intelligence Agency)",
        used_for="Converting GLO-30 heights from EGM2008 orthometric to WGS84 ellipsoidal",
        url=C.GEOID_URL, licence="Public domain", checksum="sha256=" + sha256_file(g))
    g96 = C.GEOID_DIR / "us_nga_egm96_15.tif"
    got = download(C.GEOID96_URL, g96)
    append_source(
        fetched=got["fetched"],
        source="EGM96 geoid undulation grid, 15 arc-minute (`us_nga_egm96_15.tif`, PROJ-data; origin: NGA)",
        used_for="Test only: independent cross-check of the EGM2008 datum shift (not in any output)",
        url=C.GEOID96_URL, licence="Public domain", checksum="sha256=" + sha256_file(g96))

    for name in ("ne_10m_land", "ne_10m_lakes", "ne_10m_minor_islands"):
        p = C.NE_DIR / f"{name}.geojson"
        got = download(C.NE_BASE + f"{name}.geojson", p)
        append_source(
            fetched=got["fetched"],
            source=f"Natural Earth 1:10m physical vectors, `{name}` (made with Natural Earth)",
            used_for="Land/sea mask for the world backdrop of the Terrain basemap and the world terrain base",
            url=C.NE_BASE + f"{name}.geojson", licence="Public domain",
            checksum="sha256=" + sha256_file(p))

    z = C.TERRARIUM_ZOOM
    jobs = [(x, y) for x in range(2**z) for y in range(2**z)]

    def one(xy: tuple[int, int]) -> tuple[str, dict]:
        x, y = xy
        m = download(f"{C.TERRARIUM_BASE}{z}/{x}/{y}.png", C.TERRARIUM_DIR / str(z) / str(x) / f"{y}.png")
        return f"{z}/{x}/{y}", m

    with ThreadPoolExecutor(16) as pool:
        res = dict(pool.map(one, jobs))
    text = json.dumps({k: [v["size"], v["etag"]] for k, v in sorted(res.items())}, sort_keys=True)
    atomic_write_text(C.TERRARIUM_DIR / "manifest.json", text)
    total = sum(v["size"] for v in res.values())
    print(f"terrarium z{z}: {len(res)} tiles, {total / 1e6:.1f} MB")
    append_source(
        source=f"Terrain Tiles on AWS Open Data (Mapzen/Tilezen Joerd), Terrarium PNG, zoom {z}, whole world "
               f"({len(res)} tiles). Mixed open sources (at this zoom: ETOPO1, GMTED2010, SRTM); "
               "attribution list: https://github.com/tilezen/joerd/blob/master/docs/attribution.md",
        used_for="Low-resolution elevation outside the GLO-30 extent: terrain levels 0-6 and the "
                 "world backdrop of the Terrain basemap",
        url=C.TERRARIUM_BASE, licence="Open data, attribution required (per-source terms in the attribution list)",
        checksum="sha256(manifest of per-tile MD5)=" + sha256_text(text),
        fetched=any(v["fetched"] for v in res.values()))
    return 0


if __name__ == "__main__":
    sys.exit(main())
