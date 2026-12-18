"""SOURCES.md rows are written once per retrieval (stdlib only).

Run: python3 -m unittest discover -s pipeline/osm/tests
"""

import sys
import tempfile
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import sources  # noqa: E402

HEAD = "# Sources\n\n## Table\n\n| Source | Used for | URL | Licence | Retrieved | Checksum |\n| - | - | - | - | - | - |\n\n## Font licence\n"


class SourcesTest(unittest.TestCase):
    def setUp(self) -> None:
        self.dir = tempfile.TemporaryDirectory()
        self.md = Path(self.dir.name) / "SOURCES.md"
        self.md.write_text(HEAD)

    def tearDown(self) -> None:
        self.dir.cleanup()

    def rows(self) -> list[str]:
        return [ln for ln in self.md.read_text().splitlines() if ln.startswith("| ") and "Used for" not in ln and not ln.startswith("| - ")]

    def test_same_source_on_a_later_day_is_not_a_second_retrieval(self) -> None:
        args = ("OSM planet", "basemaps", "https://example.org/planet", "ODbL 1.0", "sha256:aa")
        self.assertTrue(sources.append(self.md, *args, "2026-12-15"))
        self.assertFalse(sources.append(self.md, *args, "2026-12-16"))
        self.assertEqual(len(self.rows()), 1)
        self.assertIn("| 2026-12-15 |", self.rows()[0])

    def test_new_bytes_get_a_new_row_and_the_rest_of_the_file_stays(self) -> None:
        self.assertTrue(sources.append(self.md, "OSM planet", "b", "u", "ODbL 1.0", "sha256:aa", "2026-12-15"))
        self.assertTrue(sources.append(self.md, "OSM planet", "b", "u", "ODbL 1.0", "sha256:bb", "2026-12-22"))
        self.assertEqual(len(self.rows()), 2)
        self.assertTrue(self.md.read_text().endswith("## Font licence\n"))


if __name__ == "__main__":
    unittest.main()
