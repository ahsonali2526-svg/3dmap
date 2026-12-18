"""Resumable downloads with verification, and the SOURCES.md writer."""

from __future__ import annotations

import datetime as dt
import fcntl
import hashlib
import os
import ssl
import time
import urllib.error
import urllib.request
from pathlib import Path

from config import REPO

SOURCES_MD = REPO / "SOURCES.md"
_UA = "pk3d-terrain-pipeline/1.0"


def _ctx() -> ssl.SSLContext:
    return ssl.create_default_context(cafile=os.environ.get("SSL_CERT_FILE") or None)


def md5_file(path: Path) -> str:
    h = hashlib.md5()  # noqa: S324 - S3 ETag comparison, not security
    with open(path, "rb") as f:
        for chunk in iter(lambda: f.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


def sha256_file(path: Path) -> str:
    h = hashlib.sha256()
    with open(path, "rb") as f:
        for chunk in iter(lambda: f.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


def sha256_text(text: str) -> str:
    return hashlib.sha256(text.encode()).hexdigest()


def build_id(done_log: Path) -> str:
    """Fingerprint of a tile build, written into layer.json / tilejson.json as "build".

    The API puts a hash of those files into the tile addresses, which are served as
    immutable for a year. Without this field a rebuild with the same coverage (a new
    colour ramp, a meshing change) left both files byte-identical, so browsers kept the
    old tiles. The done log lists every finished block with its tile count and bytes,
    and its modification time changes whenever a block is (re)built; rewriting only the
    description (--layer-only, --tilejson-only) leaves it alone, so the address too.
    """
    if not done_log.exists():
        return "none"
    h = hashlib.sha256(done_log.read_bytes())
    h.update(str(done_log.stat().st_mtime_ns).encode())
    return h.hexdigest()[:16]


class NotFound(Exception):
    pass


def download(url: str, dest: Path, *, retries: int = 5, verify_md5_etag: bool = True) -> dict:
    """Download url to dest unless a verified copy exists. Returns {size, etag, md5?, fetched}.

    Verification: byte size must equal Content-Length; when the ETag is a plain MD5 (S3
    single-part upload) the MD5 of the file must match it. A partial file is never left
    under the final name (download goes to dest + '.part', then an atomic rename).
    """
    dest.parent.mkdir(parents=True, exist_ok=True)
    meta_path = dest.with_name(dest.name + ".meta")
    if dest.exists() and meta_path.exists():
        size, etag = meta_path.read_text().split()
        if dest.stat().st_size == int(size):
            return {"size": int(size), "etag": etag, "fetched": False}
    last: Exception | None = None
    for attempt in range(retries):
        try:
            req = urllib.request.Request(url, headers={"User-Agent": _UA})
            part = dest.with_name(dest.name + ".part")
            with urllib.request.urlopen(req, timeout=120, context=_ctx()) as r:
                length = r.headers.get("Content-Length")
                etag = (r.headers.get("ETag") or "-").strip('"')
                with open(part, "wb") as f:
                    while chunk := r.read(1 << 20):
                        f.write(chunk)
            size = part.stat().st_size
            if length is not None and size != int(length):
                raise OSError(f"short read {size} != {length}")
            is_md5 = len(etag) == 32 and all(c in "0123456789abcdef" for c in etag)
            if verify_md5_etag and is_md5 and md5_file(part) != etag:
                raise OSError("MD5 does not match ETag")
            part.replace(dest)
            meta_path.write_text(f"{size} {etag}\n")
            return {"size": size, "etag": etag, "fetched": True}
        except urllib.error.HTTPError as e:
            if e.code in (403, 404):
                raise NotFound(url) from e
            last = e
        except Exception as e:  # noqa: BLE001 - retried
            last = e
        time.sleep(2 * (attempt + 1))
    raise RuntimeError(f"download failed: {url}: {last}")


def atomic_write_bytes(path: Path, data: bytes) -> None:
    """Write a file so that it is either absent, the old version, or complete."""
    tmp = path.with_name(f"{path.name}.tmp{os.getpid()}")
    with open(tmp, "wb") as f:
        f.write(data)
        f.flush()
        os.fsync(f.fileno())
    tmp.replace(path)


def atomic_write_text(path: Path, text: str) -> None:
    atomic_write_bytes(path, text.encode())


def atomic_save_npy(path: Path, array) -> None:
    """np.save under a temporary name, then rename: an interrupted run never leaves a
    truncated .npy that the next run would take for a finished one."""
    import numpy as np

    tmp = path.with_name(f"{path.name}.tmp{os.getpid()}")
    with open(tmp, "wb") as f:
        np.save(f, array)
        f.flush()
        os.fsync(f.fileno())
    tmp.replace(path)


def append_source(
    *,
    source: str,
    used_for: str,
    url: str,
    licence: str,
    checksum: str,
    date: str | None = None,
    fetched: bool = True,
    sources_md: Path | None = None,
) -> bool:
    """Record one retrieval in the table in SOURCES.md. Returns True when a row was added.

    The "Retrieved" column must be the day the bytes were really downloaded, so:
    * ``fetched=False`` (every file was already on disk) adds a row only when this
      source + checksum has never been recorded, e.g. because an earlier run was
      interrupted between the download and this call;
    * a source + checksum that is already listed is never listed again, whatever the
      date: re-running the pipeline on a later day does not invent a second retrieval.
    """
    path = sources_md or SOURCES_MD
    date = date or dt.date.today().isoformat()
    row = f"| {source} | {used_for} | {url} | {licence} | {date} | `{checksum}` |"
    with open("/tmp/pk3d-sources.lock", "w") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX)
        lines = path.read_text().splitlines()
        key = (source, f"`{checksum}`")
        for ln in lines:
            cells = [c.strip() for c in ln.strip().strip("|").split("|")]
            if len(cells) >= 6 and (cells[0], cells[5]) == key:
                return False
        if not fetched:
            print(f"SOURCES.md: no row for an existing download; recording it now: {source[:60]}", flush=True)
        start = next(i for i, ln in enumerate(lines) if ln.strip() == "## Table")
        last = max(i for i in range(start, len(lines)) if lines[i].startswith("|") and all(
            lines[j].startswith("|") or not lines[j].strip() for j in range(start + 1, i)))
        lines.insert(last + 1, row)
        atomic_write_text(path, "\n".join(lines) + "\n")
    return True
