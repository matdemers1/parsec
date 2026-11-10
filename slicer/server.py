"""Parsec's slicer service (PARSEC-REQ-023): POST a 3MF to /slice, get back the grams and seconds Bambu Studio's CLI
reports for it. Stdlib only. It runs on an internal compose network with no internet; at most SLICER_JOBS slices run at
once and the rest wait their turn. Spike and numbers: docs/SPIKE-T6.1-linux-slicer.md."""
import json
import os
import re
import shutil
import subprocess
import tempfile
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

CLI = os.environ.get("BAMBU_CLI", "/opt/bambu/AppRun")
JOBS = int(os.environ.get("SLICER_JOBS", "2"))
TIMEOUT = int(os.environ.get("SLICER_TIMEOUT", "900"))
MAX_BYTES = 200 * 1024 * 1024
slots = threading.BoundedSemaphore(JOBS)
UNITS = {"d": 86400, "h": 3600, "m": 60, "s": 1}


def slice_3mf(data: bytes) -> dict:
    work = tempfile.mkdtemp(prefix="slice-")
    try:
        src = os.path.join(work, "in.3mf")
        with open(src, "wb") as f:
            f.write(data)
        out = os.path.join(work, "out")
        os.mkdir(out)
        t0 = time.time()
        # The CLI exits non-zero on warnings too; whether it wrote G-code decides.
        p = subprocess.run([CLI, "--slice", "0", "--outputdir", out, src], capture_output=True, timeout=TIMEOUT)
        gcode = next((os.path.join(out, n) for n in os.listdir(out) if n.endswith(".gcode")), None)
        if not gcode:
            tail = (p.stdout + p.stderr).decode("utf-8", "replace").strip().splitlines()[-3:]
            return {"ok": False, "error": " / ".join(tail) or f"exit {p.returncode}"}
        with open(gcode, "r", encoding="utf-8", errors="replace") as f:
            head = f.read(8000)
        g = re.search(r"total filament weight \[g\] : ([\d.]+)", head)
        t = re.search(r"model printing time: ([^;\n]+)", head)
        if not g or not t:
            return {"ok": False, "error": "no weight or time in the G-code header"}
        seconds = sum(int(n) * UNITS[u] for n, u in re.findall(r"(\d+)([dhms])", t.group(1)))
        return {"ok": True, "grams": float(g.group(1)), "seconds": seconds, "wall": round(time.time() - t0, 2)}
    except subprocess.TimeoutExpired:
        return {"ok": False, "error": f"slicing took over {TIMEOUT}s"}
    finally:
        shutil.rmtree(work, ignore_errors=True)


class Handler(BaseHTTPRequestHandler):
    def reply(self, code: int, body: dict):
        raw = json.dumps(body).encode()
        self.send_response(code)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(raw)))
        self.end_headers()
        self.wfile.write(raw)

    def do_GET(self):
        if self.path == "/healthz":
            return self.reply(200, {"ok": True, "jobs": JOBS})
        self.reply(404, {"error": "not found"})

    def do_POST(self):
        if self.path != "/slice":
            return self.reply(404, {"error": "not found"})
        n = int(self.headers.get("Content-Length") or 0)
        if n <= 0 or n > MAX_BYTES:
            return self.reply(413, {"error": "send a 3MF under 200 MB"})
        data = self.rfile.read(n)
        with slots:
            result = slice_3mf(data)
        self.reply(200 if result["ok"] else 422, result)

    def log_message(self, fmt, *args):
        print("[slicer]", fmt % args, flush=True)


if __name__ == "__main__":
    port = int(os.environ.get("PORT", "8796"))
    print(f"[slicer] {CLI}, {JOBS} at a time, on :{port}", flush=True)
    ThreadingHTTPServer(("0.0.0.0", port), Handler).serve_forever()
