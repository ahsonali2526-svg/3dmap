"""Tests for extract.py on a hand-written OSM file. Run: python -m pytest pipeline/places/tests"""

import gzip
import json
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent))

import extract  # noqa: E402

# Made-up objects with made-up ids: only the tags and the geometry matter.
OSM = """<?xml version='1.0' encoding='UTF-8'?>
<osm version="0.6" generator="test">
  <node id="1" lat="31.5497" lon="74.3436" version="1">
    <tag k="place" v="city"/><tag k="name" v="لاہور"/><tag k="name:en" v="Lahore"/>
    <tag k="name:ur" v="لاہور"/><tag k="population" v="13,004,135"/>
  </node>
  <node id="2" lat="30.0" lon="70.0" version="1">
    <tag k="place" v="village"/><tag k="name" v="Test Village"/><tag k="population" v="about 300"/>
  </node>
  <node id="3" lat="35.8808" lon="76.5155" version="1">
    <tag k="natural" v="peak"/><tag k="name" v="K2"/><tag k="ele" v="8611"/>
  </node>
  <node id="4" lat="30.0" lon="70.0" version="1"><tag k="place" v="hamlet"/></node>
  <node id="5" lat="10.0" lon="10.0" version="1"><tag k="place" v="city"/><tag k="name" v="Far Away"/></node>
  <node id="6" lat="33.6" lon="73.1" version="1">
    <tag k="aeroway" v="aerodrome"/><tag k="name" v="Test Airport"/><tag k="iata" v="TST"/>
  </node>
  <!-- a lake drawn as a closed way -->
  <node id="10" lat="35.0" lon="74.0" version="1"/>
  <node id="11" lat="35.0" lon="74.1" version="1"/>
  <node id="12" lat="35.1" lon="74.1" version="1"/>
  <node id="13" lat="35.1" lon="74.0" version="1"/>
  <way id="100" version="1">
    <nd ref="10"/><nd ref="11"/><nd ref="12"/><nd ref="13"/><nd ref="10"/>
    <tag k="natural" v="water"/><tag k="water" v="lake"/><tag k="name" v="Test Lake"/>
  </way>
  <!-- an unnamed lake is left out -->
  <way id="101" version="1">
    <nd ref="10"/><nd ref="11"/><nd ref="12"/><nd ref="10"/>
    <tag k="natural" v="water"/><tag k="water" v="lake"/>
  </way>
  <!-- river A: two ways joined end to end, no relation -->
  <node id="20" lat="34.0" lon="71.0" version="1"/>
  <node id="21" lat="33.0" lon="71.5" version="1"/>
  <node id="22" lat="32.0" lon="72.0" version="1"/>
  <way id="200" version="1"><nd ref="20"/><nd ref="21"/><tag k="waterway" v="river"/><tag k="name" v="River A"/></way>
  <way id="201" version="1"><nd ref="21"/><nd ref="22"/><tag k="waterway" v="river"/><tag k="name" v="River A"/></way>
  <!-- a different river with the same name, not touching A -->
  <node id="23" lat="25.0" lon="68.0" version="1"/>
  <node id="24" lat="25.1" lon="68.1" version="1"/>
  <way id="202" version="1"><nd ref="23"/><nd ref="24"/><tag k="waterway" v="river"/><tag k="name" v="River A"/></way>
  <!-- river B: a waterway relation over two unnamed ways -->
  <node id="30" lat="36.0" lon="75.0" version="1"/>
  <node id="31" lat="35.5" lon="75.5" version="1"/>
  <node id="32" lat="35.0" lon="76.0" version="1"/>
  <way id="300" version="1"><nd ref="30"/><nd ref="31"/><tag k="waterway" v="river"/></way>
  <way id="301" version="1"><nd ref="31"/><nd ref="32"/><tag k="waterway" v="river"/></way>
  <relation id="400" version="1">
    <member type="way" ref="300" role="main_stream"/><member type="way" ref="301" role="main_stream"/>
    <tag k="type" v="waterway"/><tag k="waterway" v="river"/><tag k="name" v="River B"/><tag k="name:ur" v="دریا ب"/>
  </relation>
</osm>
"""


def run(tmp_path: Path, bbox: str | None = "59,22,80,39") -> list[dict]:
    source = tmp_path / "in.osm"
    source.write_text(OSM, encoding="utf-8")
    out = tmp_path / "places.ndjson.gz"
    args = [str(source), str(out)] + (["--bbox", bbox] if bbox else [])
    assert extract.main(args) == 0
    with gzip.open(out, "rt", encoding="utf-8") as f:
        return [json.loads(line) for line in f]


def by_name(records: list[dict], name: str) -> list[dict]:
    return [r for r in records if r["name"] == name or r["name_en"] == name]


def test_places_keep_names_population_and_rank(tmp_path):
    records = run(tmp_path)
    (lahore,) = by_name(records, "Lahore")
    assert lahore["kind"] == "city"
    assert lahore["name_ur"] == "لاہور"
    assert lahore["population"] == 13004135
    assert lahore["rank"] == 1
    assert lahore["bbox"] is None
    (village,) = by_name(records, "Test Village")
    # "about 300" is not a number: it stays unknown rather than guessed.
    assert village["population"] is None
    assert village["rank"] == 5


def test_unnamed_and_outside_the_box_are_left_out(tmp_path):
    records = run(tmp_path)
    assert not [r for r in records if r["kind"] == "hamlet"]
    assert not by_name(records, "Far Away")
    assert len(run(tmp_path, bbox=None)) == len(records) + 1


def test_peaks_airports_and_lakes(tmp_path):
    records = run(tmp_path)
    (k2,) = by_name(records, "K2")
    assert (k2["kind"], k2["ele"], k2["rank"]) == ("peak", 8611, 1)
    (airport,) = by_name(records, "Test Airport")
    assert (airport["kind"], airport["rank"]) == ("airport", 3)
    lakes = [r for r in records if r["kind"] == "lake"]
    assert [r["name"] for r in lakes] == ["Test Lake"]
    assert lakes[0]["id"] == "w100"
    assert lakes[0]["bbox"] == [74.0, 35.0, 74.1, 35.1]
    assert 74.0 < lakes[0]["lon"] < 74.1 and 35.0 < lakes[0]["lat"] < 35.1


def test_rivers_join_ways_and_use_relations(tmp_path):
    records = run(tmp_path)
    river_a = sorted(by_name(records, "River A"), key=lambda r: r["id"])
    # Two rivers called "River A": the two touching ways are one, the far one is another.
    assert [r["id"] for r in river_a] == ["w200", "w202"]
    assert river_a[0]["bbox"] == [71.0, 32.0, 72.0, 34.0]
    (river_b,) = by_name(records, "River B")
    assert river_b["id"] == "r400"
    assert river_b["name_ur"] == "دریا ب"
    assert river_b["bbox"] == [75.0, 35.0, 76.0, 36.0]


def test_output_is_sorted_and_reproducible(tmp_path):
    first = (tmp_path / "a").mkdir() or run(tmp_path / "a")
    second = (tmp_path / "b").mkdir() or run(tmp_path / "b")
    assert first == second
    ranks = [r["rank"] for r in first]
    assert ranks == sorted(ranks)
    assert (tmp_path / "a" / "places.ndjson.gz").read_bytes() == (
        tmp_path / "b" / "places.ndjson.gz"
    ).read_bytes()


def test_parse_int():
    assert extract.parse_int("8611") == 8611
    assert extract.parse_int("8611 m") == 8611
    assert extract.parse_int("1,234") == 1234
    assert extract.parse_int("~500") is None
    assert extract.parse_int("-3") is None
    assert extract.parse_int("2.5") is None


def test_clean_name_drops_direction_marks_but_keeps_the_non_joiner():
    assert extract.clean_name("\u067e\u0634\u0627\u0648\u0631\u200e") == "\u067e\u0634\u0627\u0648\u0631"
    assert extract.clean_name("\u202bLahore\u202c ") == "Lahore"
    assert extract.clean_name("\u0627\u0633\u0644\u0627\u0645\u200c\u0622\u0628\u0627\u062f") == (
        "\u0627\u0633\u0644\u0627\u0645\u200c\u0622\u0628\u0627\u062f"
    )
    assert extract.clean_name("\u200e") is None


def test_elevations_outside_the_earths_range_are_dropped():
    assert extract.parse_elevation("8611") == 8611
    assert extract.parse_elevation("8849 m") == 8849
    assert extract.parse_elevation("29055") is None
    assert extract.parse_elevation("-500") is None
    assert extract.parse_elevation(None) is None
