#!/usr/bin/env python3
"""Tiny static server for checking the terrain outputs locally (not for production).

  /terrain/...         quantized-mesh tiles + layer.json  (Content-Encoding: gzip on *.terrain)
  /terrain-relief/...  shaded-relief XYZ tiles + tilejson.json
  /cesium/...          CesiumJS build unpacked by 07_check_cesium.sh
  /                    pipeline/terrain/check/index.html
"""

from __future__ import annotations

import argparse
import mimetypes
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

import config as C

ROUTES = {
    "/terrain/": C.OUT_MESH,
    "/terrain-relief/": C.OUT_RELIEF,
    "/cesium/": C.WORK / "cesium" / "package" / "Build" / "Cesium",
    "/": Path(__file__).parent / "check",
}


class Handler(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"

    def do_GET(self) -> None:  # noqa: N802
        path = self.path.split("?", 1)[0]
        for prefix, root in ROUTES.items():
            if path.startswith(prefix):
                rel = path[len(prefix):] or "index.html"
                f = (root / rel).resolve()
                if root.resolve() not in f.parents or not f.is_file():
                    break
                data = f.read_bytes()
                self.send_response(200)
                if f.suffix == ".terrain":
                    self.send_header("Content-Type", "application/vnd.quantized-mesh")
                    self.send_header("Content-Encoding", "gzip")
                else:
                    self.send_header("Content-Type", mimetypes.guess_type(f.name)[0] or "application/octet-stream")
                self.send_header("Content-Length", str(len(data)))
                self.send_header("Access-Control-Allow-Origin", "*")
                self.end_headers()
                self.wfile.write(data)
                return
        self.send_response(404)
        self.send_header("Content-Length", "0")
        self.end_headers()

    def log_message(self, *args: object) -> None:
        pass


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("--port", type=int, default=8791)
    a = ap.parse_args()
    print(f"http://127.0.0.1:{a.port}/", flush=True)
    ThreadingHTTPServer(("127.0.0.1", a.port), Handler).serve_forever()
