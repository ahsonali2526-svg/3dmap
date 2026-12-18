#!/usr/bin/env python3
"""Build the gazetteer (search index and place labels) from an OSM extract.

Reads an OSM file that has already been cut down to the tags below
(build.sh runs `osmium tags-filter` first, which keeps the nodes the ways
and relations refer to) and writes one JSON object per line:

    {"id": "n123", "kind": "town", "name": "...", "name_en": "...",
     "name_ur": "...", "lon": 74.3, "lat": 31.5,
     "bbox": [w, s, e, n] | null, "population": 12000 | null,
     "ele": 8611 | null, "rank": 2}

`rank` orders results and decides from how far away a label is shown:
1 is the most important. It comes from the kind and, where OSM has them,
population, elevation, IATA code or river length. Nothing here is estimated
or invented: a missing population stays null.

usage: extract.py INPUT.osm.pbf OUTPUT.ndjson.gz [--bbox W,S,E,N]
"""

from __future__ import annotations

import argparse
import gzip
import json
import math
import sys
from dataclasses import dataclass, field
from pathlib import Path

import osmium
import shapely

PLACE_KINDS = {
    "city": 1,
    "town": 2,
    "suburb": 4,
    "village": 5,
    "quarter": 6,
    "hamlet": 7,
    "neighbourhood": 7,
    "locality": 8,
}

# The osmium-tool expression build.sh filters with. Kept here so the test
# and the build use the same list.
OSMIUM_FILTERS = [
    "n/place=" + ",".join(PLACE_KINDS),
    "n/natural=peak,volcano,saddle",
    "nw/mountain_pass=yes",
    "wr/natural=glacier",
    "wr/water=lake,reservoir",
    "nwr/aeroway=aerodrome",
    "n/railway=station",
    "w/waterway=river",
    "r/type=waterway",
    "wr/boundary=national_park",
]


@dataclass
class Record:
    id: str
    kind: str
    name: str
    name_en: str | None
    name_ur: str | None
    lon: float
    lat: float
    bbox: list[float] | None
    population: int | None
    ele: int | None
    rank: int

    def as_json(self) -> str:
        return json.dumps(self.__dict__, ensure_ascii=False, separators=(",", ":"))


# Invisible direction marks some mappers paste into names (Peshawar's Urdu
# name carries a trailing U+200E). They change nothing on screen but break
# matching and are dropped; the zero-width non-joiner (U+200C), which Urdu
# spelling uses, is kept.
BIDI_CONTROLS = dict.fromkeys(
    [0x200E, 0x200F, 0x061C, *range(0x202A, 0x202F), *range(0x2066, 0x206A), 0xFEFF]
)


def clean_name(value: str | None) -> str | None:
    if value is None:
        return None
    value = " ".join(value.translate(BIDI_CONTROLS).split())
    return value or None


def parse_int(value: str | None) -> int | None:
    """OSM numbers come as text in many forms ("12,000", "8611 m", "~500"). Take only plain integers."""
    if value is None:
        return None
    text = value.strip().replace(",", "").replace(" ", "")
    for suffix in ("m", "M"):
        if text.endswith(suffix):
            text = text[: -len(suffix)]
    try:
        number = float(text)
    except ValueError:
        return None
    if not math.isfinite(number) or number < 0 or number != int(number):
        return None
    return int(number)


def place_rank(kind: str, population: int | None) -> int:
    rank = PLACE_KINDS[kind]
    if kind in ("city", "town") and population is not None:
        if population >= 1_000_000:
            return 1
        if kind == "town" and population >= 100_000:
            return 2
    if kind == "village" and population is not None and population >= 10_000:
        return 4
    return rank


def peak_rank(ele: int | None) -> int:
    if ele is None:
        return 7
    if ele >= 8000:
        return 1
    if ele >= 7000:
        return 2
    if ele >= 6000:
        return 3
    if ele >= 4000:
        return 5
    return 7


def round_coord(value: float) -> float:
    return round(value, 6)


def round_bbox(bounds: tuple[float, float, float, float]) -> list[float]:
    return [round_coord(v) for v in bounds]


def names(tags) -> tuple[str | None, str | None, str | None]:
    return (
        clean_name(tags.get("name")),
        clean_name(tags.get("name:en")),
        clean_name(tags.get("name:ur")),
    )


@dataclass
class RiverWay:
    name: str | None
    name_en: str | None
    name_ur: str | None
    first: int
    last: int
    bounds: tuple[float, float, float, float]
    length_km: float
    mid: tuple[float, float]


@dataclass
class Collector:
    bbox: tuple[float, float, float, float] | None
    records: list[Record] = field(default_factory=list)
    river_ways: dict[int, RiverWay] = field(default_factory=dict)
    river_relations: list[tuple[int, tuple[str | None, str | None, str | None], list[int]]] = field(
        default_factory=list
    )
    seen_area_ids: set[str] = field(default_factory=set)

    def inside(self, lon: float, lat: float) -> bool:
        if self.bbox is None:
            return True
        w, s, e, n = self.bbox
        return w <= lon <= e and s <= lat <= n

    def add(self, record: Record) -> None:
        if self.inside(record.lon, record.lat):
            self.records.append(record)


# Lowest dry land (the Dead Sea shore) to the highest summit (Everest). An
# "ele" tag outside this is a typing error or feet without a unit (two peaks
# in Uzbekistan inside the extract box say 29,055 and 37,983); it is dropped,
# not guessed at, and the peak is ranked as one with no height.
ELEVATION_RANGE = (-440, 8_849)


def parse_elevation(value: str | None) -> int | None:
    ele = parse_int(value)
    if ele is None or not ELEVATION_RANGE[0] <= ele <= ELEVATION_RANGE[1]:
        return None
    return ele


def node_record(node) -> Record | None:
    tags = node.tags
    name, name_en, name_ur = names(tags)
    if name is None and name_en is None:
        return None
    lon, lat = node.location.lon, node.location.lat
    population = parse_int(tags.get("population"))
    ele = parse_elevation(tags.get("ele"))
    place = tags.get("place")
    natural = tags.get("natural")
    if place in PLACE_KINDS:
        kind, rank = place, place_rank(place, population)
    elif natural in ("peak", "volcano"):
        kind, rank = "peak", peak_rank(ele)
    elif natural == "saddle" or tags.get("mountain_pass") == "yes":
        kind, rank = "pass", 5
    elif tags.get("aeroway") == "aerodrome":
        kind, rank = "airport", 3 if tags.get("iata") else 6
    elif tags.get("railway") == "station":
        kind, rank = "station", 6
    else:
        return None
    return Record(
        id=f"n{node.id}",
        kind=kind,
        name=name or name_en or "",
        name_en=name_en,
        name_ur=name_ur,
        lon=round_coord(lon),
        lat=round_coord(lat),
        bbox=None,
        population=population if kind in PLACE_KINDS else None,
        ele=ele if kind in ("peak", "pass") else None,
        rank=rank,
    )


def area_kind(tags) -> tuple[str, int] | None:
    if tags.get("natural") == "glacier":
        return "glacier", 4
    if tags.get("water") in ("lake", "reservoir"):
        return "lake", 4
    if tags.get("aeroway") == "aerodrome":
        return "airport", 3 if tags.get("iata") else 6
    if tags.get("boundary") == "national_park":
        return "park", 4
    return None


def area_record(area, wkb: osmium.geom.WKBFactory) -> Record | None:
    tags = area.tags
    found = area_kind(tags)
    if found is None:
        return None
    name, name_en, name_ur = names(tags)
    if name is None and name_en is None:
        return None
    try:
        geometry = shapely.from_wkb(wkb.create_multipolygon(area))
    except (RuntimeError, shapely.errors.ShapelyError):
        return None
    if geometry.is_empty:
        return None
    kind, rank = found
    point = geometry.representative_point()
    prefix = "w" if area.from_way() else "r"
    return Record(
        id=f"{prefix}{area.orig_id()}",
        kind=kind,
        name=name or name_en or "",
        name_en=name_en,
        name_ur=name_ur,
        lon=round_coord(point.x),
        lat=round_coord(point.y),
        bbox=round_bbox(geometry.bounds),
        population=None,
        ele=None,
        rank=rank,
    )


def way_river(way) -> RiverWay | None:
    coords = [(n.location.lon, n.location.lat) for n in way.nodes if n.location.valid()]
    if len(coords) < 2:
        return None
    lons = [c[0] for c in coords]
    lats = [c[1] for c in coords]
    length = sum(
        osmium.geom.haversine_distance(
            osmium.osm.Location(*coords[i]), osmium.osm.Location(*coords[i + 1])
        )
        for i in range(len(coords) - 1)
    )
    name, name_en, name_ur = names(way.tags)
    return RiverWay(
        name=name,
        name_en=name_en,
        name_ur=name_ur,
        first=way.nodes[0].ref,
        last=way.nodes[len(way.nodes) - 1].ref,
        bounds=(min(lons), min(lats), max(lons), max(lats)),
        length_km=length / 1000,
        mid=coords[len(coords) // 2],
    )


def river_rank(length_km: float) -> int:
    if length_km >= 500:
        return 2
    if length_km >= 100:
        return 4
    return 6


def river_record(record_id: str, label, ways: list[RiverWay]) -> Record | None:
    name, name_en, name_ur = label
    if name is None and name_en is None:
        return None
    w = min(r.bounds[0] for r in ways)
    s = min(r.bounds[1] for r in ways)
    e = max(r.bounds[2] for r in ways)
    n = max(r.bounds[3] for r in ways)
    length = sum(r.length_km for r in ways)
    # The label point: the middle vertex of the longest piece, so it lies on the river.
    longest = max(ways, key=lambda r: r.length_km)
    return Record(
        id=record_id,
        kind="river",
        name=name or name_en or "",
        name_en=name_en,
        name_ur=name_ur,
        lon=round_coord(longest.mid[0]),
        lat=round_coord(longest.mid[1]),
        bbox=round_bbox((w, s, e, n)),
        population=None,
        ele=None,
        rank=river_rank(length),
    )


class UnionFind:
    def __init__(self) -> None:
        self.parent: dict[int, int] = {}

    def find(self, item: int) -> int:
        self.parent.setdefault(item, item)
        root = item
        while self.parent[root] != root:
            root = self.parent[root]
        while self.parent[item] != root:
            self.parent[item], item = root, self.parent[item]
        return root

    def union(self, a: int, b: int) -> None:
        ra, rb = self.find(a), self.find(b)
        if ra != rb:
            self.parent[max(ra, rb)] = min(ra, rb)


def rivers(collector: Collector) -> list[Record]:
    """A river is an OSM waterway relation, or else a chain of named river ways joined end to end."""
    out: list[Record] = []
    used: set[int] = set()
    for relation_id, label, member_ids in collector.river_relations:
        members = [collector.river_ways[i] for i in member_ids if i in collector.river_ways]
        if not members:
            continue
        used.update(i for i in member_ids if i in collector.river_ways)
        record = river_record(f"r{relation_id}", label, members)
        if record is not None:
            out.append(record)

    joined = UnionFind()
    by_endpoint: dict[tuple[str, int], int] = {}
    loose = {
        way_id: way
        for way_id, way in collector.river_ways.items()
        if way_id not in used and (way.name or way.name_en)
    }
    for way_id, way in loose.items():
        key_name = way.name or way.name_en or ""
        joined.find(way_id)
        for node_ref in (way.first, way.last):
            key = (key_name, node_ref)
            if key in by_endpoint:
                joined.union(way_id, by_endpoint[key])
            else:
                by_endpoint[key] = way_id
    groups: dict[int, list[int]] = {}
    for way_id in loose:
        groups.setdefault(joined.find(way_id), []).append(way_id)
    for root, way_ids in groups.items():
        first = loose[root]
        record = river_record(
            f"w{root}", (first.name, first.name_en, first.name_ur), [loose[i] for i in way_ids]
        )
        if record is not None:
            out.append(record)
    return out


def collect(path: Path, bbox: tuple[float, float, float, float] | None) -> list[Record]:
    collector = Collector(bbox=bbox)
    wkb = osmium.geom.WKBFactory()
    processor = osmium.FileProcessor(str(path)).with_locations().with_areas()
    for obj in processor:
        if isinstance(obj, osmium.osm.Node):
            record = node_record(obj)
            if record is not None:
                collector.add(record)
        elif isinstance(obj, osmium.osm.Area):
            record = area_record(obj, wkb)
            if record is not None and record.id not in collector.seen_area_ids:
                collector.seen_area_ids.add(record.id)
                collector.add(record)
        elif isinstance(obj, osmium.osm.Way):
            tags = obj.tags
            if tags.get("waterway") == "river":
                river = way_river(obj)
                if river is not None:
                    collector.river_ways[obj.id] = river
            elif tags.get("mountain_pass") == "yes":
                coords = [(n.location.lon, n.location.lat) for n in obj.nodes if n.location.valid()]
                name, name_en, name_ur = names(tags)
                if coords and (name or name_en):
                    lon, lat = coords[len(coords) // 2]
                    collector.add(
                        Record(
                            id=f"w{obj.id}",
                            kind="pass",
                            name=name or name_en or "",
                            name_en=name_en,
                            name_ur=name_ur,
                            lon=round_coord(lon),
                            lat=round_coord(lat),
                            bbox=None,
                            population=None,
                            ele=parse_elevation(tags.get("ele")),
                            rank=5,
                        )
                    )
        elif isinstance(obj, osmium.osm.Relation):
            tags = obj.tags
            if tags.get("type") == "waterway" and tags.get("waterway") == "river":
                member_ids = [m.ref for m in obj.members if m.type == "w"]
                collector.river_relations.append((obj.id, names(tags), member_ids))

    for record in rivers(collector):
        collector.add(record)
    return collector.records


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    parser.add_argument("input", type=Path)
    parser.add_argument("output", type=Path)
    parser.add_argument("--bbox", help="keep only features inside W,S,E,N")
    args = parser.parse_args(argv)
    bbox = None
    if args.bbox:
        parts = [float(v) for v in args.bbox.split(",")]
        if len(parts) != 4:
            parser.error("--bbox needs W,S,E,N")
        bbox = (parts[0], parts[1], parts[2], parts[3])

    records = collect(args.input, bbox)
    records.sort(key=lambda r: (r.rank, r.kind, r.name, r.id))
    tmp = args.output.with_name(args.output.name + ".tmp")
    args.output.parent.mkdir(parents=True, exist_ok=True)
    # mtime=0: the same input gives byte-identical output, so its checksum is a version.
    with open(tmp, "wb") as raw, gzip.GzipFile(fileobj=raw, mode="wb", mtime=0) as out:
        for record in records:
            out.write((record.as_json() + "\n").encode("utf-8"))
    tmp.replace(args.output)
    counts: dict[str, int] = {}
    for record in records:
        counts[record.kind] = counts.get(record.kind, 0) + 1
    print(json.dumps({"records": len(records), "kinds": dict(sorted(counts.items()))}), file=sys.stderr)
    return 0


if __name__ == "__main__":
    sys.exit(main())
