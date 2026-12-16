"""Tests for the PBF blob parsing in planet_extract.py (no network, no osmium).

Run: python3 -m unittest discover -s pipeline/osm/tests
"""

import sys
import unittest
import zlib
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import planet_extract as pe  # noqa: E402


def varint(n: int) -> bytes:
    out = bytearray()
    while True:
        b = n & 0x7F
        n >>= 7
        out.append(b | (0x80 if n else 0))
        if not n:
            return bytes(out)


def ld(field: int, payload: bytes) -> bytes:
    return varint(field << 3 | 2) + varint(len(payload)) + payload


def blob(kind_field: int, pad: int = 0) -> bytes:
    """One OSMData blob whose only primitive group holds `kind_field` (2 dense, 3 ways, 4 relations)."""
    group = ld(kind_field, b"\x08\x01" + b"\x00" * pad)
    block = ld(1, b"") + ld(2, group)
    body = varint(2 << 3) + varint(len(block)) + ld(3, zlib.compress(block))
    header = ld(1, b"OSMData") + varint(3 << 3) + varint(len(body))
    return len(header).to_bytes(4, "big") + header + body


class Parsing(unittest.TestCase):
    def test_varint_round_trip(self):
        for n in (0, 1, 127, 128, 300, 2**31, 2**56 + 5):
            self.assertEqual(pe.varint(varint(n) + b"\xff", 0), (n, len(varint(n))))

    def test_fields_reads_varint_and_bytes(self):
        msg = varint(1 << 3) + varint(150) + ld(2, b"abc")
        self.assertEqual([(n, v) for n, _, v in pe.fields(msg)], [(1, 150), (2, b"abc")])

    def test_blob_kind(self):
        self.assertEqual(pe.blob_kind(blob(2), 0), "node")
        self.assertEqual(pe.blob_kind(blob(3), 0), "way")
        self.assertEqual(pe.blob_kind(blob(4), 0), "relation")

    def test_blob_start_finds_the_first_blob_at_or_after_an_offset(self):
        a, b, c = blob(2, 50), blob(3, 70), blob(4, 10)
        buf = b"\x99" * 13 + a + b + c
        self.assertEqual(pe.blob_start(buf, 0), 13)
        self.assertEqual(pe.blob_start(buf, 13), 13)
        self.assertEqual(pe.blob_start(buf, 14), 13 + len(a))
        self.assertEqual(pe.blob_kind(buf, pe.blob_start(buf, 14)), "way")
        self.assertEqual(pe.blob_start(buf, 13 + len(a) + len(b) + 1), -1)

    def test_blob_start_ignores_the_marker_text_inside_data(self):
        # The marker bytes without a valid 4-byte length in front are not a blob.
        buf = b"\x01\x02\x03\x04" + pe.MARKER + b"junk" + blob(2)
        self.assertEqual(pe.blob_start(buf, 0), 4 + len(pe.MARKER) + 4)

    def test_segments_cover_every_blob_exactly_once(self):
        # Cutting at arbitrary byte offsets must assign each blob to one segment.
        blobs = [blob(2, 30 + 7 * i) for i in range(40)]
        buf = b"".join(blobs)
        for seg in (97, 256, 1000):
            got = []
            for k in range(len(buf) // seg + 1):
                first = pe.blob_start(buf, k * seg)
                last = pe.blob_start(buf, (k + 1) * seg)
                if first < 0 or (0 <= last <= first):
                    continue
                got.append(buf[first:last if last >= 0 else len(buf)])
            self.assertEqual(b"".join(got), buf, f"segment size {seg}")


if __name__ == "__main__":
    unittest.main()
