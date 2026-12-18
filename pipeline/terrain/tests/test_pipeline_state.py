"""Resumability and bookkeeping of the terrain pipeline (no map data needed).

* a level that is only partly built is never advertised in tilejson.json;
* derived rasters are written atomically, so an interrupted write is not mistaken
  for a finished file;
* SOURCES.md gets one row per real retrieval, not one per run.
"""

from __future__ import annotations

import importlib
import json
import sys
from pathlib import Path

import numpy as np
import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import config as C  # noqa: E402
import lib  # noqa: E402

relief = importlib.import_module("05_build_relief")
mesh = importlib.import_module("04_build_mesh")


def blocks(z: int) -> set[tuple[int, int, int]]:
    return {j for j in relief.plan(z) if j[0] == z}


def test_complete_max_zoom_ignores_a_partly_built_level() -> None:
    done = set(relief.plan(7))
    assert relief.complete_max_zoom(done) == 7
    level8 = sorted(blocks(8))
    assert len(level8) > 1
    # Interrupted after the first block of level 8.
    assert relief.complete_max_zoom(done | {level8[0]}) == 7
    assert relief.complete_max_zoom(done | set(level8[:-1])) == 7
    assert relief.complete_max_zoom(done | set(level8)) == 8


def test_complete_max_zoom_needs_every_lower_level() -> None:
    assert relief.complete_max_zoom(set()) is None
    assert relief.complete_max_zoom(blocks(1)) is None  # level 0 is missing
    # A hole in level 3 hides the complete levels above it.
    done = set(relief.plan(5)) - {sorted(blocks(3))[0]}
    assert relief.complete_max_zoom(done) == 2


def test_tilejson_advertises_only_complete_levels(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    log = tmp_path / "relief_done.txt"
    out = tmp_path / "relief"
    monkeypatch.setattr(relief, "DONE_LOG", log)
    monkeypatch.setattr(C, "OUT_RELIEF", out)

    assert relief.write_tilejson() is None  # nothing built: no file at all
    assert not (out / "tilejson.json").exists()

    done = sorted(relief.plan(7)) + sorted(blocks(8))[:3]  # level 8 was interrupted
    log.write_text("".join(f"{z} {x} {y} 64 1000\n" for z, x, y in done))
    assert relief.write_tilejson() == 7
    meta = json.loads((out / "tilejson.json").read_text())
    assert meta["maxzoom"] == 7
    assert meta["worldMaxzoom"] == C.WORLD_MAX_ZOOM
    assert not list(out.glob("*.tmp*"))  # written under a temporary name, then renamed

    with open(log, "a") as f:
        f.writelines(f"{z} {x} {y} 64 1000\n" for z, x, y in sorted(blocks(8))[3:])
    assert relief.write_tilejson() == 8


def test_attribution_credits_every_source_and_carries_the_liability_notice(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    for text in (C.GLO30_ATTRIBUTION, C.GLO30_LIABILITY, "Terrain Tiles", "NOAA", "Natural Earth"):
        assert text in C.TERRAIN_ATTRIBUTION
    # The mesh's levels 0-6 are the world backdrop: layer.json must credit it too.
    monkeypatch.setattr(mesh, "DONE_LOG", tmp_path / "mesh_done.txt")
    monkeypatch.setattr(C, "OUT_MESH", tmp_path / "mesh")
    (tmp_path / "mesh_done.txt").write_text("0 0 0 2 100 0\n")
    assert mesh.write_layer_json()["attribution"] == C.TERRAIN_ATTRIBUTION
    monkeypatch.setattr(relief, "DONE_LOG", tmp_path / "relief_done.txt")
    monkeypatch.setattr(C, "OUT_RELIEF", tmp_path / "relief")
    (tmp_path / "relief_done.txt").write_text("0 0 0 1 100\n")
    relief.write_tilejson()
    assert json.loads((tmp_path / "relief" / "tilejson.json").read_text())["attribution"] == C.TERRAIN_ATTRIBUTION


def test_interrupted_npy_write_leaves_no_file_under_the_final_name(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    target = tmp_path / "world_ortho.npy"
    real_save = np.save

    def dies_half_way(file, array):  # the container restarts in the middle of the write
        file.write(b"\x93NUMPY truncated")
        raise KeyboardInterrupt

    monkeypatch.setattr(np, "save", dies_half_way)
    with pytest.raises(KeyboardInterrupt):
        lib.atomic_save_npy(target, np.zeros((4, 4), np.float32))
    assert not target.exists()  # so step 3 builds it again instead of skipping it

    monkeypatch.setattr(np, "save", real_save)
    lib.atomic_save_npy(target, np.arange(6, dtype=np.float32).reshape(2, 3))
    np.testing.assert_array_equal(np.load(target, mmap_mode="r"), np.arange(6, dtype=np.float32).reshape(2, 3))


SOURCES = "# Sources\n\n## Table\n\n| Source | Used for | URL | Licence | Retrieved | Checksum |\n| - | - | - | - | - | - |\n\n## After\n"


def rows(path: Path) -> list[str]:
    return [ln for ln in path.read_text().splitlines() if ln.startswith("| ") and "Used for" not in ln and not ln.startswith("| - ")]


def test_sources_row_is_written_once_per_retrieval(tmp_path: Path) -> None:
    md = tmp_path / "SOURCES.md"
    md.write_text(SOURCES)
    row = dict(source="GLO-30", used_for="terrain", url="https://example.org/", licence="x", sources_md=md)

    assert lib.append_source(**row, checksum="abc", date="2026-12-15", fetched=True)
    # The pipeline is run again the next day and finds every file on disk.
    assert not lib.append_source(**row, checksum="abc", date="2026-12-16", fetched=False)
    # Even a run that claims a fetch does not list the same bytes twice.
    assert not lib.append_source(**row, checksum="abc", date="2026-12-16", fetched=True)
    assert len(rows(md)) == 1 and "2026-12-15" in rows(md)[0]

    # New bytes (the source changed upstream and was downloaded again): a new row.
    assert lib.append_source(**row, checksum="def", date="2026-12-20", fetched=True)
    assert len(rows(md)) == 2
    assert md.read_text().endswith("## After\n")  # the rest of the file is untouched


def test_sources_row_is_recovered_when_an_earlier_run_never_wrote_it(tmp_path: Path) -> None:
    md = tmp_path / "SOURCES.md"
    md.write_text(SOURCES)
    # Files on disk (fetched=False) but no row: the earlier run died before recording it.
    assert lib.append_source(source="EGM2008", used_for="datum", url="u", licence="pd", checksum="c1",
                             date="2026-12-16", fetched=False, sources_md=md)
    assert len(rows(md)) == 1


def test_build_id_changes_when_tiles_are_rebuilt_not_when_only_described(tmp_path: Path) -> None:
    import os

    log = tmp_path / "done.txt"
    assert lib.build_id(log) == "none"
    log.write_text("7 0 0 64 1000 0\n")
    os.utime(log, ns=(1_000_000_000, 1_000_000_000))
    first = lib.build_id(log)
    assert first == lib.build_id(log)  # rewriting the description alone keeps the address
    # Same blocks, same sizes, rebuilt later (for example a new colour ramp).
    log.write_text("7 0 0 64 1000 0\n")
    os.utime(log, ns=(2_000_000_000, 2_000_000_000))
    assert lib.build_id(log) != first
    # Different bytes.
    log.write_text("7 0 0 64 1001 0\n")
    os.utime(log, ns=(1_000_000_000, 1_000_000_000))
    assert lib.build_id(log) != first
