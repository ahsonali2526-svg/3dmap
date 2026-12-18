#!/usr/bin/env python3
"""Append one row to the table in SOURCES.md.

Same row format and same lock file as pipeline/terrain/lib.py, so two
pipelines running at once cannot interleave their writes. A row with the same
source and checksum is not added twice, whatever the date: the "Retrieved"
column is the day of the real download, and running the build again on a later
day is not a second retrieval.

usage: sources.py SOURCES.md SOURCE USED_FOR URL LICENCE CHECKSUM [DATE]
"""

import datetime as dt
import fcntl
import sys
from pathlib import Path


def append(path: Path, source: str, used_for: str, url: str, licence: str, checksum: str, date: str) -> bool:
    row = f"| {source} | {used_for} | {url} | {licence} | {date} | `{checksum}` |"
    with open("/tmp/pk3d-sources.lock", "w") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX)
        lines = path.read_text().splitlines()
        for ln in lines:
            cells = [c.strip() for c in ln.strip().strip("|").split("|")]
            if len(cells) >= 6 and (cells[0], cells[5]) == (source, f"`{checksum}`"):
                return False
        start = next(i for i, ln in enumerate(lines) if ln.strip() == "## Table")
        last = start
        for i in range(start + 1, len(lines)):
            if lines[i].startswith("|"):
                last = i
            elif lines[i].strip() and last > start:
                break
        lines.insert(last + 1, row)
        tmp = path.with_suffix(".md.tmp-osm")
        tmp.write_text("\n".join(lines) + "\n")
        tmp.replace(path)
    return True


if __name__ == "__main__":
    if len(sys.argv) not in (7, 8):
        sys.exit(__doc__)
    p, *cells = sys.argv[1:]
    date = cells[5] if len(cells) == 6 else dt.date.today().isoformat()
    added = append(Path(p), *cells[:5], date)
    print("SOURCES.md:", "added" if added else "already listed", cells[0], file=sys.stderr)
