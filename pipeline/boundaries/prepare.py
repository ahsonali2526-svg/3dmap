"""Turn pinned geoBoundaries GeoJSON files into what the database loader reads.

Reads   <src>/geoBoundaries-PAK-ADM{0..3}.geojson  (checked against sources.json)
Writes  <out>/adm{0..3}.geojson                     one Feature per unit: id, name, geometry
        <out>/manifest.json                         dataset, status, attribution, sha256 per file

A file whose checksum differs from the pin is refused: the map must show the
dataset it says it shows. Coordinates are rounded to 6 decimals (about 0.1 m).
"""

from __future__ import annotations

import argparse
import hashlib
import json
import sys
from pathlib import Path

from shapely.geometry import mapping, shape
from shapely.validation import make_valid

HERE = Path(__file__).resolve().parent


def sha256_of(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as handle:
        for chunk in iter(lambda: handle.read(1 << 20), b""):
            digest.update(chunk)
    return digest.hexdigest()


def round_coords(value, places: int = 6):
    if isinstance(value, (list, tuple)):
        return [round_coords(item, places) for item in value]
    return round(float(value), places)


def polygons_only(geometry):
    """make_valid can return a GeometryCollection; keep its polygons."""
    if geometry.geom_type in ("Polygon", "MultiPolygon"):
        return geometry
    if geometry.geom_type == "GeometryCollection":
        from shapely.geometry import MultiPolygon

        parts = []
        for part in geometry.geoms:
            if part.geom_type == "Polygon":
                parts.append(part)
            elif part.geom_type == "MultiPolygon":
                parts.extend(part.geoms)
        if parts:
            return MultiPolygon(parts)
    return None


def convert_level(source: Path, level: dict) -> tuple[list[dict], list[str]]:
    data = json.loads(source.read_text(encoding="utf-8"))
    if data.get("type") != "FeatureCollection":
        raise ValueError(f"{source.name}: not a GeoJSON FeatureCollection")
    features: list[dict] = []
    problems: list[str] = []
    seen: set[str] = set()
    for index, feature in enumerate(data.get("features", [])):
        props = feature.get("properties") or {}
        unit_id = str(props.get("shapeID") or "").strip()
        name = str(props.get("shapeName") or "").strip()
        if unit_id == "" or name == "":
            problems.append(f"{source.name} feature {index}: no shapeID or shapeName")
            continue
        if unit_id in seen:
            problems.append(f"{source.name}: shapeID {unit_id} appears twice")
            continue
        seen.add(unit_id)
        geometry = shape(feature["geometry"])
        if not geometry.is_valid:
            geometry = make_valid(geometry)
        geometry = polygons_only(geometry)
        if geometry is None or geometry.is_empty:
            problems.append(f"{source.name} {unit_id}: no polygon left after repair")
            continue
        geo = mapping(geometry)
        features.append(
            {
                "type": "Feature",
                "properties": {"id": unit_id, "name": name},
                "geometry": {"type": geo["type"], "coordinates": round_coords(geo["coordinates"])},
            }
        )
    if level.get("units") is not None and len(features) != level["units"]:
        problems.append(
            f"{source.name}: {len(features)} units, the release metadata says {level['units']}"
        )
    return features, problems


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("src", type=Path, help="folder with the geoBoundaries GeoJSON files")
    parser.add_argument("out", type=Path, help="folder to write the loader's files to")
    parser.add_argument("--sources", type=Path, default=HERE / "sources.json")
    args = parser.parse_args(argv)

    sources = json.loads(args.sources.read_text(encoding="utf-8"))
    args.out.mkdir(parents=True, exist_ok=True)
    levels = []
    all_problems: list[str] = []
    for level in sources["levels"]:
        source = args.src / level["file"]
        if not source.is_file():
            print(f"missing: {source}", file=sys.stderr)
            return 2
        actual = sha256_of(source)
        if actual != level["sha256"]:
            print(
                f"refused: {source.name} has sha256 {actual}, the pinned release has {level['sha256']}",
                file=sys.stderr,
            )
            return 3
        features, problems = convert_level(source, level)
        all_problems.extend(problems)
        name = f"adm{level['level']}.geojson"
        target = args.out / name
        target.write_text(
            json.dumps({"type": "FeatureCollection", "features": features}, ensure_ascii=False, separators=(",", ":")),
            encoding="utf-8",
        )
        levels.append(
            {
                "level": level["level"],
                "kind": level["kind"],
                "file": name,
                "sha256": sha256_of(target),
                "units": len(features),
                "source": level["source"],
                "licence": level["licence"],
                "source_sha256": level["sha256"],
            }
        )
        print(f"ADM{level['level']}: {len(features)} units", file=sys.stderr)

    for problem in all_problems:
        print(f"warning: {problem}", file=sys.stderr)
    release = sources["release"]
    manifest = {
        "dataset": sources["dataset"],
        "title": sources["title"],
        "version": f"{release['commit'][:7]} ({release['build_date']})",
        "status": sources["status"],
        "attribution": sources["attribution"],
        "citation": sources["citation"],
        "source": release["repository"],
        "levels": levels,
    }
    tmp = args.out / "manifest.json.tmp"
    tmp.write_text(json.dumps(manifest, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    tmp.replace(args.out / "manifest.json")
    return 0


if __name__ == "__main__":
    sys.exit(main())
