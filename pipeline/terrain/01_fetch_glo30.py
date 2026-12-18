#!/usr/bin/env python3
"""Step 1: download the Copernicus GLO-30 COG tiles for the DEM extent (resumable).

Each file is verified against Content-Length and its S3 ETag (MD5). Finished files are
skipped on a re-run. Tiles absent from the bucket's tileList.txt are open sea (or withheld):
they are logged to data/terrain/src/glo30/missing.txt and treated as 0 m orthometric.
"""

from __future__ import annotations

import json
import sys
import time
from concurrent.futures import ThreadPoolExecutor, as_completed

import config as C
from lib import NotFound, append_source, atomic_write_text, download, sha256_text


def tile_name(lat: int, lon: int) -> str:
    ns = f"N{lat:02d}" if lat >= 0 else f"S{-lat:02d}"
    ew = f"E{lon:03d}" if lon >= 0 else f"W{-lon:03d}"
    return f"Copernicus_DSM_COG_10_{ns}_00_{ew}_00_DEM"


def main() -> int:
    C.GLO30_DIR.mkdir(parents=True, exist_ok=True)
    download(C.GLO30_BASE + "tileList.txt", C.GLO30_DIR / "tileList.txt")
    download(C.GLO30_BASE + "blacklist.txt", C.GLO30_DIR / "blacklist.txt")
    listed = set((C.GLO30_DIR / "tileList.txt").read_text().split())
    withheld = set((C.GLO30_DIR / "blacklist.txt").read_text().split())
    wanted = [tile_name(lat, lon) for lat in range(*C.DEM_LAT) for lon in range(*C.DEM_LON)]
    present = [t for t in wanted if t in listed]
    missing = [t for t in wanted if t not in listed]
    (C.GLO30_DIR / "missing.txt").write_text(
        "".join(f"{t}\t{'withheld (blacklist.txt)' if t in withheld else 'not in tileList.txt (sea)'}\n"
                for t in missing))
    print(f"{len(wanted)} cells, {len(present)} tiles to fetch, {len(missing)} absent", flush=True)

    t0 = time.time()
    results: dict[str, dict] = {}
    failed: list[str] = []

    def one(t: str) -> tuple[str, dict]:
        return t, download(f"{C.GLO30_BASE}{t}/{t}.tif", C.GLO30_DIR / f"{t}.tif")

    with ThreadPoolExecutor(8) as pool:
        futs = [pool.submit(one, t) for t in present]
        for n, fut in enumerate(as_completed(futs), 1):
            try:
                t, meta = fut.result()
                results[t] = meta
            except NotFound as e:
                failed.append(str(e))
            except Exception as e:  # noqa: BLE001
                failed.append(str(e))
            if n % 20 == 0 or n == len(futs):
                gb = sum(m["size"] for m in results.values()) / 1e9
                print(f"  {n}/{len(futs)} files, {gb:.2f} GB, {time.time() - t0:.0f} s", flush=True)
    if failed:
        print("FAILED:\n  " + "\n  ".join(failed), file=sys.stderr)
        return 1
    manifest = {t: {"size": m["size"], "etag_md5": m["etag"]} for t, m in sorted(results.items())}
    text = json.dumps(manifest, indent=1, sort_keys=True)
    atomic_write_text(C.GLO30_DIR / "manifest.json", text)
    total = sum(m["size"] for m in manifest.values())
    print(f"OK: {len(manifest)} tiles, {total} bytes ({total / 1e9:.2f} GB); "
          f"{sum(m['fetched'] for m in results.values())} newly fetched")
    append_source(
        source=(f"Copernicus DEM GLO-30 Public (2021 release, COG), {len(manifest)} one-degree "
                f"tiles covering {C.DEM_LON[0]}-{C.DEM_LON[1]} E, {C.DEM_LAT[0]}-{C.DEM_LAT[1]} N. "
                f"Attribution: {C.GLO30_ATTRIBUTION}."),
        used_for="Terrain mesh (quantized-mesh) and the Terrain basemap (shaded relief)",
        url=C.GLO30_BASE,
        licence="Copernicus DEM GLO-30 Public licence (free, attribution required; "
                "https://documentation.dataspace.copernicus.eu/APIs/SentinelHub/Data/DEM/resources/license/License-COPDEM-30.pdf)",
        checksum="sha256(manifest.json of per-file MD5)=" + sha256_text(text),
        # A re-run that found every file on disk is not a new retrieval.
        fetched=any(m["fetched"] for m in results.values()),
    )
    return 0


if __name__ == "__main__":
    sys.exit(main())
