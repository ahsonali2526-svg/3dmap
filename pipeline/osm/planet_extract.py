#!/usr/bin/env python3
"""Cut a bounding-box extract out of the OSM planet file without storing the planet.

Why this exists: the Geofabrik Pakistan extract is the simple way to get the
data, but when that host cannot be reached (see README) the only official
copy of OSM on a reachable host is the weekly planet file in the OSM
Foundation's AWS bucket: one 96 GB file, larger than the disk we have.

How it works. A .osm.pbf is a sequence of independent compressed blobs, sorted
nodes -> ways -> relations. The file is cut into fixed 1 GiB byte segments;
each segment is fetched with an HTTP Range request, aligned to blob boundaries
and filtered with osmium, then deleted. Three phases:

  N  every segment that holds nodes: keep nodes inside the bbox, plus (in a
     second output) place nodes of the whole world for low-zoom labels.
  W  every segment that holds ways: keep ways that use a kept node.
  R  every segment that holds relations: keep relations that use a kept
     node or way.

This is osmium's "simple" extract strategy, so ways and relations that cross
the bbox edge are incomplete there. The tile build therefore advertises a
coverage rectangle that lies inside the extract bbox.

Resumable: every finished segment leaves one output file (written under a
temporary name and renamed). Re-running skips them. Nothing else is state.
"""

from __future__ import annotations

import argparse
import concurrent.futures as cf
import json
import mmap
import os
import shutil
import subprocess
import sys
import time
import zlib
from pathlib import Path

MARKER = b"\x0a\x07OSMData\x18"  # BlobHeader: field 1 = "OSMData", then field 3 (datasize)
SEG = 1 << 30
OVERSHOOT = 40 << 20  # a blob is at most 32 MiB by specification
WORLD_PLACES = "n/place=country,state,city,continent,ocean,sea"


def log(msg: str) -> None:
    print(time.strftime("%H:%M:%S"), msg, flush=True)


def run(cmd: list[str], **kw) -> subprocess.CompletedProcess:
    return subprocess.run(cmd, check=True, **kw)


def pipe(script: str) -> None:
    """Run a shell pipeline; any stage failing is an error (pipefail)."""
    subprocess.run(["bash", "-o", "pipefail", "-c", script], check=True)


def fetch_range(url: str, start: int, end: int, dest: Path) -> None:
    """Download bytes [start, end] to dest, resuming a partial file."""
    want = end - start + 1
    for attempt in range(12):
        have = dest.stat().st_size if dest.exists() else 0
        if have == want:
            return
        if have > want:
            dest.unlink()
            have = 0
        with open(dest, "ab") as fh:
            proc = subprocess.run(
                ["curl", "-sS", "--fail", "--connect-timeout", "30", "--max-time", "900",
                 "-r", f"{start + have}-{end}", url],
                stdout=fh, stderr=subprocess.PIPE,
            )
        if proc.returncode != 0:
            log(f"  range {start}+{have} attempt {attempt + 1} failed: "
                f"{proc.stderr.decode(errors='replace').strip()[:160]}")
            time.sleep(min(60, 3 * (attempt + 1)))
    raise RuntimeError(f"could not download range {start}-{end}")


def varint(buf: bytes, i: int) -> tuple[int, int]:
    result = shift = 0
    while True:
        c = buf[i]
        i += 1
        result |= (c & 0x7F) << shift
        shift += 7
        if c < 0x80:
            return result, i


def fields(buf: bytes):
    """Yield (field number, wire type, value) of one protobuf message."""
    i = 0
    while i < len(buf):
        tag, i = varint(buf, i)
        num, wire = tag >> 3, tag & 7
        if wire == 0:
            val, i = varint(buf, i)
        elif wire == 2:
            ln, i = varint(buf, i)
            val = buf[i:i + ln]
            i += ln
        elif wire == 5:
            val = buf[i:i + 4]
            i += 4
        elif wire == 1:
            val = buf[i:i + 8]
            i += 8
        else:
            raise ValueError(f"unsupported wire type {wire}")
        yield num, wire, val


def blob_start(buf: bytes, frm: int) -> int:
    """Offset in buf of the first OSMData blob that starts at or after frm (-1 if none)."""
    pos = max(frm, 0) + 4
    while True:
        m = buf.find(MARKER, pos)
        if m < 0:
            return -1
        if buf[m - 4:m - 1] == b"\x00\x00\x00" and 10 <= buf[m - 1] <= 20 and m - 4 >= frm:
            return m - 4
        pos = m + 1


def blob_kind(buf: bytes, start: int) -> str:
    """'node', 'way' or 'relation' for the OSMData blob at buf[start:]."""
    hlen = int.from_bytes(buf[start:start + 4], "big")
    header = buf[start + 4:start + 4 + hlen]
    size = next(v for n, _, v in fields(header) if n == 3)
    blob = buf[start + 4 + hlen:start + 4 + hlen + size]
    data = None
    for n, _, v in fields(blob):
        if n == 1:
            data = v
        elif n == 3:
            data = zlib.decompress(v)
        elif n in (4, 5, 6, 7):
            raise RuntimeError("blob is not zlib-compressed; this script only reads zlib")
    assert data is not None
    for n, _, group in fields(data):
        if n == 2:  # PrimitiveGroup
            for gn, _, _ in fields(group):
                if gn in (1, 2):
                    return "node"
                if gn == 3:
                    return "way"
                if gn == 4:
                    return "relation"
    raise RuntimeError("empty primitive block")


class Planet:
    def __init__(self, url: str, work: Path, bbox: str, workers: int) -> None:
        self.url, self.work, self.bbox, self.workers = url, work, bbox, workers
        work.mkdir(parents=True, exist_ok=True)
        self.meta_path = work / "meta.json"
        self.meta = json.loads(self.meta_path.read_text()) if self.meta_path.exists() else {}
        self.header = work / "osmheader.bin"

    def save_meta(self) -> None:
        tmp = self.meta_path.with_suffix(".tmp")
        tmp.write_text(json.dumps(self.meta, indent=1))
        tmp.replace(self.meta_path)

    # --- layout of the planet file -------------------------------------------------
    def probe(self) -> None:
        if "size" not in self.meta:
            out = run(["curl", "-sS", "--fail", "-I", self.url], capture_output=True).stdout.decode()
            size = [l.split(":")[1].strip() for l in out.splitlines() if l.lower().startswith("content-length")]
            self.meta["size"] = int(size[-1])
            self.meta["url"] = self.url
            self.save_meta()
        if self.meta.get("url") != self.url:
            sys.exit(f"{self.work} belongs to {self.meta.get('url')}; use a fresh work directory")
        if not self.header.exists():
            tmp = self.work / "head.tmp"
            fetch_range(self.url, 0, (1 << 20) - 1, tmp)
            buf = tmp.read_bytes()
            first = blob_start(buf, 0)
            self.header.write_bytes(buf[:first])
            tmp.unlink()
        for key, kind in (("way_start", "way"), ("relation_start", "relation")):
            if key not in self.meta:
                self.meta[key] = self.find_first(kind)
                self.save_meta()
        log(f"planet {self.meta['size'] / 1e9:.1f} GB; ways from byte {self.meta['way_start']}, "
            f"relations from byte {self.meta['relation_start']}")

    def kind_at(self, offset: int) -> tuple[str, int]:
        tmp = self.work / f"probe-{offset}.tmp"
        end = min(offset + 2 * OVERSHOOT, self.meta["size"]) - 1
        fetch_range(self.url, offset, end, tmp)
        buf = tmp.read_bytes()
        tmp.unlink()
        s = blob_start(buf, 0)
        return blob_kind(buf, s), offset + s

    def find_first(self, kind: str) -> int:
        """Byte offset (to 32 MiB) before which no blob of `kind` starts. Bisection."""
        order = {"node": 0, "way": 1, "relation": 2}
        lo, hi = 0, self.meta["size"] - 3 * OVERSHOOT
        while hi - lo > (32 << 20):
            mid = (lo + hi) // 2
            k, _ = self.kind_at(mid)
            if order[k] >= order[kind]:
                hi = mid
            else:
                lo = mid
        return lo

    # --- one segment ----------------------------------------------------------------
    def segment(self, k: int, tmpdir: Path) -> Path:
        """Fetch segment k and return a file of the whole blobs that start inside it."""
        size = self.meta["size"]
        start, nominal_end = k * SEG, min((k + 1) * SEG, size)
        raw = tmpdir / f"seg-{k:04d}.raw"
        fetch_range(self.url, start, min(nominal_end + OVERSHOOT, size) - 1, raw)
        blobs = tmpdir / f"seg-{k:04d}.blobs"
        # mmap: the segment stays in the page cache instead of this process's memory.
        with open(raw, "rb") as fh, mmap.mmap(fh.fileno(), 0, access=mmap.ACCESS_READ) as buf:
            first = blob_start(buf, 0)
            if nominal_end >= size:
                last = len(buf)
            else:
                last = blob_start(buf, nominal_end - start)
                if last < 0:
                    raise RuntimeError(f"segment {k}: no blob boundary after its end")
        # Keep only the whole blobs, in place: drop the tail, then the head.
        with open(raw, "r+b") as fh:
            fh.truncate(last)
        with open(blobs, "wb") as out:
            run(["tail", "-c", f"+{first + 1}", str(raw)], stdout=out)
        raw.unlink()
        return blobs

    @staticmethod
    def header_len(path: Path) -> int:
        with open(path, "rb") as fh:
            buf = fh.read(1 << 16)
        hlen = int.from_bytes(buf[:4], "big")
        size = next(v for n, _, v in fields(buf[4:4 + hlen]) if n == 3)
        return 4 + hlen + size

    def do_segment(self, phase: str, k: int) -> str:
        outdir = self.work / phase
        out = outdir / f"seg-{k:04d}.osm.pbf"
        if out.exists():
            return f"{phase} {k}: already done"
        t0 = time.time()
        tmpdir = outdir / f"tmp-{k:04d}"
        shutil.rmtree(tmpdir, ignore_errors=True)
        tmpdir.mkdir(parents=True)
        blobs = self.segment(k, tmpdir)
        t1 = time.time()
        part = tmpdir / "out.osm.pbf"
        seg = tmpdir / "seg.osm.pbf"
        with open(seg, "wb") as fh:
            run(["cat", str(self.header), str(blobs)], stdout=fh)
        blobs.unlink()
        if phase == "N":
            pipe(f"osmium extract -b {self.bbox} -s simple '{seg}' -f pbf,pbf_compression=none -o - "
                 f"| osmium cat -F pbf - -t node -o '{part}' --overwrite")
            places = tmpdir / "places.osm.pbf"
            run(["osmium", "tags-filter", str(seg), WORLD_PLACES, "-o", str(places), "--overwrite"])
            places.replace(outdir / f"places-{k:04d}.osm.pbf")
        else:
            # The kept nodes (and, for relations, the kept ways) go in front of the
            # segment so that osmium can tell which of its objects use them. The
            # segment where one object type ends and the next begins holds both,
            # so it is first reduced to the type this phase is about; otherwise
            # the stream would not be in nodes-ways-relations order.
            keep = "way" if phase == "W" else "relation"
            only = tmpdir / "only.osm.pbf"
            run(["osmium", "cat", str(seg), "-t", keep, "-f", "pbf,pbf_compression=none", "-o", str(only), "--overwrite"])
            seg.unlink()
            base = [self.work / "nodes.osm.pbf"] + ([self.work / "ways.osm.pbf"] if phase == "R" else [])
            parts = " ".join([f"'{base[0]}'"] + [f"<(tail -c +{self.header_len(q) + 1} '{q}')" for q in base[1:] + [only]])
            pipe(f"cat {parts} | osmium extract -b {self.bbox} -s simple -F pbf - -f pbf,pbf_compression=none -o - "
                 f"| osmium cat -F pbf - -t {keep} -o '{part}' --overwrite")
        part.replace(out)
        shutil.rmtree(tmpdir, ignore_errors=True)
        return (f"{phase} {k}: fetch {t1 - t0:.0f}s, filter {time.time() - t1:.0f}s, "
                f"{out.stat().st_size / 1e6:.1f} MB")

    def phase(self, name: str, first: int, last: int, workers: int) -> list[Path]:
        outdir = self.work / name
        outdir.mkdir(exist_ok=True)
        todo = list(range(first, last + 1))
        log(f"phase {name}: segments {first}..{last} ({workers} at a time)")
        with cf.ThreadPoolExecutor(workers) as pool:
            for msg in pool.map(lambda k: self.do_segment(name, k), todo):
                log("  " + msg)
        return [outdir / f"seg-{k:04d}.osm.pbf" for k in todo]

    def merge(self, target: Path, cmd: list[str], remove: list[Path] = ()) -> None:
        """Run cmd into target (atomically), then delete the inputs it replaces."""
        if not target.exists():
            tmp = target.with_name(target.name.replace(".osm.pbf", ".tmp.osm.pbf"))
            run(cmd + ["-o", str(tmp), "--overwrite"])
            tmp.replace(target)
        for p in remove:
            if p.is_dir():
                shutil.rmtree(p, ignore_errors=True)
            else:
                p.unlink(missing_ok=True)

    def build(self, output: Path) -> None:
        self.probe()
        size = self.meta["size"]
        k_way, k_rel, k_last = self.meta["way_start"] // SEG, self.meta["relation_start"] // SEG, (size - 1) // SEG
        nodes = self.work / "nodes.osm.pbf"
        if not nodes.exists():
            segs = self.phase("N", 0, k_way, self.workers)
            region = self.work / "nodes-region.osm.pbf"
            self.merge(region, ["osmium", "cat", *map(str, segs)])
            places = self.work / "places-world.osm.pbf"
            self.merge(places, ["osmium", "cat", *[str(p.with_name(p.name.replace("seg-", "places-"))) for p in segs]])
            self.merge(nodes, ["osmium", "merge", str(region), str(places)], [region, places, self.work / "N"])
        ways = self.work / "ways.osm.pbf"
        if not ways.exists():
            segs = self.phase("W", k_way, k_rel, max(1, self.workers // 2))
            self.merge(ways, ["osmium", "cat", *map(str, segs)], [self.work / "W"])
        rels = self.work / "relations.osm.pbf"
        if not rels.exists():
            segs = self.phase("R", k_rel, k_last, max(1, self.workers // 2))
            self.merge(rels, ["osmium", "cat", *map(str, segs)], [self.work / "R"])
        w, s, e, n = self.bbox.split(",")
        self.merge(output, ["osmium", "cat", str(nodes), str(ways), str(rels),
                            "--output-header", f"bbox={w},{s},{e},{n}"], [nodes, ways, rels])
        log(f"wrote {output} ({output.stat().st_size / 1e6:.0f} MB)")


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--url", required=True, help="URL of planet-YYMMDD.osm.pbf (must support Range)")
    ap.add_argument("--bbox", required=True, help="west,south,east,north")
    ap.add_argument("--work", required=True, type=Path, help="state directory (keep it to resume)")
    ap.add_argument("--output", required=True, type=Path)
    ap.add_argument("--workers", type=int, default=8)
    a = ap.parse_args()
    if a.output.exists():
        log(f"{a.output} exists; nothing to do")
        return
    if not shutil.which("osmium"):
        sys.exit("osmium-tool is required (apt-get install osmium-tool)")
    os.environ.setdefault("OSMIUM_POOL_THREADS", "2")
    Planet(a.url, a.work, a.bbox, a.workers).build(a.output)


if __name__ == "__main__":
    main()
