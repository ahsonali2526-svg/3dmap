#!/usr/bin/env python3
"""Fetch sample basemap tiles through the tile cache, stitch them for a human to look at,
and measure latency.

For each place, zoom and style: a 2x2 block of 256 px tiles around the place
is fetched (first request = rendered now, second = from the cache) and saved
as one PNG; one @2x tile is saved as well. Timings go to latency.json.

  python3 pipeline/osm/check.py [--base http://127.0.0.1:8090] [--out data/tiles/_check]

Needs Pillow (pipeline/osm/requirements.txt).
"""

import argparse
import io
import json
import math
import statistics
import time
import urllib.request
from pathlib import Path

from PIL import Image

PLACES = {
    "lahore": (74.3436, 31.5497),
    "karachi": (67.0099, 24.8615),
    "islamabad": (73.0479, 33.6844),
    "gilgit": (74.3080, 35.9208),
}
ZOOMS = [5, 8, 11, 13, 15, 17]


def tile(lon: float, lat: float, z: int) -> tuple[float, float]:
    n = 2 ** z
    x = (lon + 180) / 360 * n
    y = (1 - math.asinh(math.tan(math.radians(lat))) / math.pi) / 2 * n
    return x, y


def get(url: str) -> tuple[bytes, float, str]:
    opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))
    t0 = time.perf_counter()
    with opener.open(url, timeout=120) as r:
        body = r.read()
        return body, (time.perf_counter() - t0) * 1000, r.headers.get("X-Tile-Cache", "?")


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--base", default="http://127.0.0.1:8090")
    ap.add_argument("--out", type=Path, default=Path(__file__).resolve().parents[2] / "data/tiles/_check")
    ap.add_argument("--version", default=None, help="cache version to use (default: from the manifest)")
    ap.add_argument("--places", default=",".join(PLACES))
    ap.add_argument("--zooms", default=",".join(map(str, ZOOMS)))
    a = ap.parse_args()
    a.out.mkdir(parents=True, exist_ok=True)
    manifest = json.loads(get(f"{a.base}/tiles/basemap/manifest.json")[0])
    version = a.version or manifest["version"]
    cold, warm, rows = [], [], []
    for style in manifest["styles"]:
        for place in a.places.split(","):
            lon, lat = PLACES[place]
            for z in map(int, a.zooms.split(",")):
                fx, fy = tile(lon, lat, z)
                x0, y0 = int(fx - 0.5), int(fy - 0.5)
                sheet = Image.new("RGB", (512, 512))
                for dx in (0, 1):
                    for dy in (0, 1):
                        url = f"{a.base}/tiles/basemap/{version}/{style}/{z}/{x0 + dx}/{y0 + dy}.png"
                        body, ms, state = get(url)
                        _, ms2, state2 = get(url)
                        (cold if state == "MISS" else warm).append(ms)
                        warm.append(ms2)
                        rows.append({"url": url, "first_ms": round(ms, 1), "first": state, "second_ms": round(ms2, 1), "second": state2, "bytes": len(body)})
                        sheet.paste(Image.open(io.BytesIO(body)).convert("RGB"), (dx * 256, dy * 256))
                sheet.save(a.out / f"{place}-{style}-z{z:02d}.png")
                if z in (11, 15):
                    url = f"{a.base}/tiles/basemap/{version}/{style}/{z}/{int(fx)}/{int(fy)}@2x.png"
                    body, ms, state = get(url)
                    (cold if state == "MISS" else warm).append(ms)
                    rows.append({"url": url, "first_ms": round(ms, 1), "first": state, "bytes": len(body)})
                    (a.out / f"{place}-{style}-z{z:02d}@2x.png").write_bytes(body)

    def summary(v: list[float]) -> dict:
        if not v:
            return {"n": 0}
        s = sorted(v)
        return {"n": len(s), "median_ms": round(statistics.median(s), 1), "p95_ms": round(s[int(len(s) * 0.95) - 1], 1), "max_ms": round(s[-1], 1)}

    result = {"version": version, "rendered (cache MISS)": summary(cold), "cached (cache HIT)": summary(warm), "requests": rows}
    (a.out / "latency.json").write_text(json.dumps(result, indent=1))
    print(json.dumps({k: v for k, v in result.items() if k != "requests"}, indent=1))


if __name__ == "__main__":
    main()
