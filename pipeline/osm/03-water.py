#!/usr/bin/env python3
"""Step 3: sea polygons and lake centre lines as GeoParquet, the format Planetiler 0.11 reads.

Planetiler normally downloads water_polygons.parquet and lake_centerline.parquet
from planetiler.onthegomap.com, which is not reachable from this build
machine. This script makes local equivalents (called by 04-tiles.sh):

  water_polygons_world.parquet    every polygon of the Daylight coastlines
                                  archive (OSMCoastline output, already split
                                  into small polygons); used for the world run
  water_polygons_region.parquet   those that touch --region-bbox; used for the
                                  detailed run
  lake_centerline.parquet         a table with the right columns and no real
                                  lake. Consequence: a lake's name is placed at
                                  a point inside it instead of along its length.
"""

import argparse
import shutil
import tarfile
from pathlib import Path

import geopandas as gpd
import pyogrio
from shapely.geometry import LineString

ap = argparse.ArgumentParser()
ap.add_argument("--coastlines", required=True, type=Path, help="coastlines-vX.tgz from Daylight")
ap.add_argument("--region-bbox", required=True, help="west,south,east,north")
ap.add_argument("--work", required=True, type=Path)
ap.add_argument("--out", required=True, type=Path, help="output directory")
a = ap.parse_args()

a.out.mkdir(parents=True, exist_ok=True)
world = a.out / "water_polygons_world.parquet"
region = a.out / "water_polygons_region.parquet"
if not (world.exists() and region.exists()):
    shp_dir = a.work / "coastlines"
    shp = shp_dir / "water_polygons.shp"
    if not (shp_dir / ".extracted").exists():
        shp_dir.mkdir(parents=True, exist_ok=True)
        with tarfile.open(a.coastlines) as tar:
            for m in tar:
                if m.isfile() and Path(m.name).name.startswith("water_polygons."):
                    m.name = Path(m.name).name
                    tar.extract(m, shp_dir, filter="data")
        (shp_dir / ".extracted").touch()
    for target, bbox in ((world, None), (region, tuple(float(v) for v in a.region_bbox.split(",")))):
        if target.exists():
            continue
        gdf = pyogrio.read_dataframe(shp, bbox=bbox)
        if gdf.crs is None or gdf.crs.to_epsg() != 4326:
            gdf = gdf.to_crs(4326)
        gdf = gdf[gdf.geometry.notna()]  # the shapefile has a few hundred empty records
        tmp = target.with_suffix(".tmp")
        gdf[["geometry"]].to_parquet(tmp, geometry_encoding="WKB", compression="zstd")
        tmp.replace(target)
        print(f"{target}: {len(gdf)} polygons, {target.stat().st_size / 1e6:.1f} MB")
        del gdf
    shutil.rmtree(shp_dir)  # 1.2 GB that the archive can give back

lakes = a.out / "lake_centerline.parquet"
if not lakes.exists():
    # Planetiler rejects a table with no rows, so the table holds one line that
    # belongs to no lake (OSM_ID 0 is never a real way).
    none = gpd.GeoDataFrame({"OSM_ID": [0], "geometry": [LineString([(0, 0), (0, 0.0001)])]}, crs=4326)
    none["OSM_ID"] = none["OSM_ID"].astype("int64")
    none.to_parquet(lakes, geometry_encoding="WKB")
    print(f"{lakes}: placeholder with no real lake")
