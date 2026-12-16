#!/usr/bin/env bash
# Step 7: prove a real CesiumJS page loads the tiles (headless Chromium via the repo's Playwright).
# Screenshots and cesium-check.json go to data/terrain/_check/. Needs: node, the repo's
# node_modules (pnpm install), Playwright's Chromium already installed.
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
repo="$(cd "$here/../.." && pwd)"
data="${PK3D_TERRAIN_DATA:-$repo/data/terrain}"
py="$data/.venv/bin/python"

# CesiumJS build for the check page only (the web app bundles its own copy).
if [ ! -f "$data/work/cesium/package/Build/Cesium/Cesium.js" ]; then
  mkdir -p "$data/work/cesium"
  (cd "$data/work/cesium" && npm pack cesium@1.148.1 --silent && tar xzf cesium-1.148.1.tgz package/Build/Cesium package/package.json)
fi

# Expected ellipsoidal heights at named places, computed from the raw GLO-30 pixels and
# PROJ's EGM2008 grid (the validator's independent path), for Cesium's own terrain sampling.
PK3D_SAMPLES="$(cd "$here" && "$py" - <<'PY'
import importlib, json
import numpy as np
v = importlib.import_module("06_validate")
out = []
for name, (lon, lat) in v.NAMED.items():
    lo, la = np.array([lon]), np.array([lat])
    exp = float(v.source_ortho(lo, la)[0] + v.proj_undulation(lo, la)[0])
    steep = name in ("K2", "Nanga Parbat", "Tirich Mir")
    out.append({"name": name, "lon": lon, "lat": lat, "expected": round(exp, 2), "tolerance": 30 if steep else 6})
print(json.dumps(out))
PY
)"
export PK3D_SAMPLES
exec node "$here/07_check_cesium.mjs"
