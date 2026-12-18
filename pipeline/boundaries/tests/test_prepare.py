import hashlib
import json
import sys
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import prepare  # noqa: E402

SQUARE = [[[70.0, 30.0], [71.0, 30.0], [71.0, 31.0], [70.0, 31.0], [70.0, 30.0]]]
# A bow tie: invalid until repaired.
BOWTIE = [[[72.0, 30.0], [73.0, 31.0], [73.0, 30.0], [72.0, 31.0], [72.0, 30.0]]]


def write_source(folder: Path, name: str, features: list[dict]) -> str:
    path = folder / name
    path.write_text(json.dumps({"type": "FeatureCollection", "features": features}))
    return hashlib.sha256(path.read_bytes()).hexdigest()


def feature(shape_id: str, name: str, rings, kind="Polygon") -> dict:
    return {
        "type": "Feature",
        "properties": {"shapeID": shape_id, "shapeName": name, "shapeISO": "", "shapeGroup": "PAK"},
        "geometry": {"type": kind, "coordinates": rings},
    }


@pytest.fixture()
def release(tmp_path: Path):
    src = tmp_path / "src"
    src.mkdir()
    sha0 = write_source(src, "adm0.json", [feature("PAK-0", "Pakistan", SQUARE)])
    sha1 = write_source(
        src,
        "adm1.json",
        [feature("PAK-1a", "Punjab", SQUARE), feature("PAK-1b", "Sindh", BOWTIE)],
    )
    sources = {
        "dataset": "geoboundaries-gbopen-pak",
        "title": "geoBoundaries gbOpen Pakistan",
        "status": "provisional",
        "release": {"repository": "https://example.test", "commit": "abcdef0123", "build_date": "2023-12-12"},
        "citation": "Runfola et al. 2020",
        "attribution": "Boundaries: geoBoundaries (test)",
        "levels": [
            {"level": 0, "kind": "country", "file": "adm0.json", "sha256": sha0, "units": 1, "source": "s", "licence": "ODbL 1.0"},
            {"level": 1, "kind": "province", "file": "adm1.json", "sha256": sha1, "units": 2, "source": "s", "licence": "Public Domain"},
        ],
    }
    pins = tmp_path / "sources.json"
    pins.write_text(json.dumps(sources))
    return src, tmp_path / "out", pins


def test_writes_loader_files_with_checksums_and_provisional_status(release):
    src, out, pins = release
    assert prepare.main([str(src), str(out), "--sources", str(pins)]) == 0
    manifest = json.loads((out / "manifest.json").read_text())
    assert manifest["status"] == "provisional"
    assert manifest["version"] == "abcdef0 (2023-12-12)"
    assert manifest["attribution"] == "Boundaries: geoBoundaries (test)"
    assert [level["file"] for level in manifest["levels"]] == ["adm0.geojson", "adm1.geojson"]
    for level in manifest["levels"]:
        data = (out / level["file"]).read_bytes()
        assert hashlib.sha256(data).hexdigest() == level["sha256"]
    provinces = json.loads((out / "adm1.geojson").read_text())["features"]
    assert [f["properties"] for f in provinces] == [
        {"id": "PAK-1a", "name": "Punjab"},
        {"id": "PAK-1b", "name": "Sindh"},
    ]
    # The bow tie was repaired into polygons rather than dropped.
    assert provinces[1]["geometry"]["type"] in ("Polygon", "MultiPolygon")


def test_refuses_a_file_that_is_not_the_pinned_release(release):
    src, out, pins = release
    (src / "adm1.json").write_text(json.dumps({"type": "FeatureCollection", "features": []}))
    assert prepare.main([str(src), str(out), "--sources", str(pins)]) == 3
    assert not (out / "manifest.json").exists()


def test_reports_a_missing_file(release):
    src, out, pins = release
    (src / "adm0.json").unlink()
    assert prepare.main([str(src), str(out), "--sources", str(pins)]) == 2


def test_round_coords_keeps_six_decimals():
    assert prepare.round_coords([[70.12345678, 30.000000049]]) == [[70.123457, 30.0]]
