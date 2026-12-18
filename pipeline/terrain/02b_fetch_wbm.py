#!/usr/bin/env python3
"""Step 2b: download the GLO-30 water body masks (WBM auxiliary rasters) for the DEM extent.

Same product and licence as the DEM. Values: 0 no water, 1 ocean, 2 lake, 3 river.
Used only to draw water in the Terrain basemap. Resumable.
"""

from __future__ import annotations

import json
import sys
from concurrent.futures import ThreadPoolExecutor

import config as C
from lib import append_source, atomic_write_text, download, sha256_text


def main() -> int:
    manifest = json.loads((C.GLO30_DIR / "manifest.json").read_text())

    def one(t: str) -> tuple[str, dict]:
        w = t.replace("_DEM", "_WBM")
        return w, download(f"{C.GLO30_BASE}{t}/AUXFILES/{w}.tif", C.GLO30_DIR / "wbm" / f"{w}.tif")

    with ThreadPoolExecutor(8) as pool:
        res = dict(pool.map(one, manifest))
    text = json.dumps({k: {"size": v["size"], "etag_md5": v["etag"]} for k, v in sorted(res.items())}, indent=1)
    atomic_write_text(C.GLO30_DIR / "wbm" / "manifest.json", text)
    total = sum(v["size"] for v in res.values())
    print(f"OK: {len(res)} WBM tiles, {total / 1e6:.1f} MB")
    append_source(
        source=f"Copernicus DEM GLO-30 Public, water body mask (WBM auxiliary rasters), {len(res)} tiles. "
               f"Attribution: {C.GLO30_ATTRIBUTION}.",
        used_for="Sea, lakes and rivers in the Terrain basemap",
        url=C.GLO30_BASE,
        licence="Copernicus DEM GLO-30 Public licence (free, attribution required)",
        checksum="sha256(wbm/manifest.json of per-file MD5)=" + sha256_text(text),
        fetched=any(v["fetched"] for v in res.values()),
    )
    return 0


if __name__ == "__main__":
    sys.exit(main())
