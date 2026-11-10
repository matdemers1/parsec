"""Parsec's OpenSCAD service (PARSEC-T-11.1): POST {"model": "bin" | "baseplate", "params": {...}} to /render and get
back a binary STL. Only known parameters, each checked against its type and range, reach OpenSCAD (as -D values), so
nothing a caller sends is ever run as code. Stdlib only; internal network, no internet; one render at a time per slot."""
import json
import os
import shutil
import subprocess
import tempfile
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

GEN = os.environ.get("SCAD_GENERATOR", "/gen")
JOBS = int(os.environ.get("SCAD_JOBS", "2"))
TIMEOUT = int(os.environ.get("SCAD_TIMEOUT", "180"))
slots = threading.BoundedSemaphore(JOBS)

# name: (kind, min, max). Ranges keep a render to a sane size and time.
BIN = {
    "gridx": ("int", 1, 12), "gridy": ("int", 1, 12), "gridz": ("num", 1, 30), "gridz_define": ("int", 0, 3),
    "half_grid": ("bool",), "include_lip": ("bool",), "enable_zsnap": ("bool",),
    "divx": ("int", 0, 12), "divy": ("int", 0, 12), "depth": ("num", 0, 200),
    "cut_cylinders": ("bool",), "cd": ("num", 2, 80),
    "style_tab": ("int", 0, 5), "place_tab": ("int", 0, 1), "scoop": ("num", 0, 1),
    "only_corners": ("bool",), "refined_holes": ("bool",), "magnet_holes": ("bool",), "screw_holes": ("bool",),
    "crush_ribs": ("bool",), "chamfer_holes": ("bool",), "printable_hole_top": ("bool",), "enable_thumbscrew": ("bool",),
}
PLATE = {
    "gridx": ("int", 0, 20), "gridy": ("int", 0, 20), "distancex": ("num", 0, 900), "distancey": ("num", 0, 900),
    "fitx": ("num", -1, 1), "fity": ("num", -1, 1), "style_plate": ("int", 0, 4), "style_hole": ("int", 0, 2),
    "enable_magnet": ("bool",), "crush_ribs": ("bool",), "chamfer_holes": ("bool",),
}
MODELS = {"bin": ("gridfinity-rebuilt-bins.scad", BIN), "baseplate": ("gridfinity-rebuilt-baseplate.scad", PLATE)}


def define(name, spec, value):
    kind = spec[0]
    if kind == "bool":
        if not isinstance(value, bool):
            raise ValueError(f"{name}: true or false")
        return f"{name}={'true' if value else 'false'}"
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        raise ValueError(f"{name}: a number")
    if kind == "int" and int(value) != value:
        raise ValueError(f"{name}: a whole number")
    if not spec[1] <= value <= spec[2]:
        raise ValueError(f"{name}: {spec[1]} to {spec[2]}")
    return f"{name}={int(value) if kind == 'int' else float(value)!r}"


def render(model, params):
    if model not in MODELS:
        raise ValueError("model: bin or baseplate")
    src, specs = MODELS[model]
    if not isinstance(params, dict):
        raise ValueError("params: an object")
    args = []
    for name, value in params.items():
        if name not in specs:
            raise ValueError(f"unknown parameter {name}")
        args += ["-D", define(name, specs[name], value)]
    work = tempfile.mkdtemp(prefix="scad-")
    try:
        out = os.path.join(work, "out.stl")
        p = subprocess.run(["openscad", "--backend=manifold", "--export-format", "binstl", "-o", out, *args, src],
                           cwd=GEN, capture_output=True, timeout=TIMEOUT)
        if p.returncode != 0 or not os.path.exists(out):
            tail = (p.stdout + p.stderr).decode("utf-8", "replace").strip().splitlines()[-3:]
            raise RuntimeError(" / ".join(tail) or f"exit {p.returncode}")
        with open(out, "rb") as f:
            return f.read()
    finally:
        shutil.rmtree(work, ignore_errors=True)


class Handler(BaseHTTPRequestHandler):
    def reply(self, code, body, ctype="application/json"):
        raw = body if isinstance(body, bytes) else json.dumps(body).encode()
        self.send_response(code)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(raw)))
        self.end_headers()
        self.wfile.write(raw)

    def do_GET(self):
        if self.path == "/healthz":
            return self.reply(200, {"ok": True, "jobs": JOBS})
        self.reply(404, {"error": "not found"})

    def do_POST(self):
        if self.path != "/render":
            return self.reply(404, {"error": "not found"})
        n = int(self.headers.get("Content-Length") or 0)
        if n <= 0 or n > 64 * 1024:
            return self.reply(413, {"error": "send a small JSON body"})
        try:
            req = json.loads(self.rfile.read(n))
            with slots:
                stl = render(req.get("model"), req.get("params", {}))
        except (ValueError, json.JSONDecodeError) as e:
            return self.reply(400, {"error": str(e)})
        except subprocess.TimeoutExpired:
            return self.reply(422, {"error": f"rendering took over {TIMEOUT}s"})
        except RuntimeError as e:
            return self.reply(422, {"error": str(e)})
        self.reply(200, stl, "model/stl")

    def log_message(self, fmt, *args):
        print("[scad]", fmt % args, flush=True)


if __name__ == "__main__":
    ThreadingHTTPServer(("0.0.0.0", 8797), Handler).serve_forever()
