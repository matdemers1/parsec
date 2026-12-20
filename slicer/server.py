"""Parsec's slicer service (PARSEC-REQ-023): POST a 3MF to /slice, get back the grams and seconds Bambu Studio's CLI
reports for it. Stdlib only. It runs on an internal compose network with no internet; at most SLICER_JOBS slices run at
once. A job that finds every slot taken gets 503 {"busy": true} at once, and /healthz says how many slots are free, so
the app can try another slicer instead of queuing a 200 MB body behind a long job (PARSEC-T-25.5). Spike and numbers:
docs/SPIKE-T6.1-linux-slicer.md.

It also answers from the Bambu Studio it ships with (PARSEC-T-22.1): GET /catalog lists every printer and nozzle, its
process presets and the filament presets that fit it; POST /template has the CLI write the project settings for a
printer, process and list of filaments, which Parsec puts in the 3MFs it writes. The same two run from the command line
(`python3 server.py catalog`, `python3 server.py template < request.json`) for a Bambu Studio on a Mac."""
import json
import os
import re
import shutil
import struct
import subprocess
import sys
import tempfile
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

CLI = os.environ.get("BAMBU_CLI", "/opt/bambu/AppRun")
JOBS = int(os.environ.get("SLICER_JOBS", "2"))
TIMEOUT = int(os.environ.get("SLICER_TIMEOUT", "900"))
MAX_BYTES = 200 * 1024 * 1024
slots = threading.BoundedSemaphore(JOBS)
busy_lock = threading.Lock()
running = 0


class Busy(Exception):
    pass


class Slot:
    """One of the JOBS slots, or Busy at once when none is free (PARSEC-T-25.5)."""

    def __enter__(self):
        global running
        if not slots.acquire(blocking=False):
            raise Busy()
        with busy_lock:
            running += 1

    def __exit__(self, *exc):
        global running
        with busy_lock:
            running -= 1
        slots.release()
UNITS = {"d": 86400, "h": 3600, "m": 60, "s": 1}


def find_profiles() -> str | None:
    """Bambu Studio's system profiles for Bambu printers: BAMBU_PROFILES, else wherever the CLI's install keeps them."""
    if os.environ.get("BAMBU_PROFILES"):
        return os.environ["BAMBU_PROFILES"]
    roots = [os.path.dirname(os.path.realpath(CLI)), "/opt/bambu"]
    # A Mac app: Contents/MacOS/BambuStudio -> Contents/Resources/profiles/BBL.
    roots.append(os.path.join(os.path.dirname(os.path.dirname(os.path.realpath(CLI))), "Resources"))
    for root in roots:
        for dp, dirs, files in os.walk(root):
            if os.path.basename(dp) == "profiles" and "BBL.json" in files and os.path.isdir(os.path.join(dp, "BBL")):
                return os.path.join(dp, "BBL")
            dirs[:] = [d for d in dirs if d not in ("BBL", "locale", "images", "web", "fonts", "shaders")]
    return None


class Profiles:
    """Bambu Studio's system presets, each flattened through its `inherits` chain on first use."""

    def __init__(self, root: str):
        self.root = root
        self.files = {}
        self.raw = {}
        self.flats = {}
        for kind in ("machine", "process", "filament"):
            out = {}
            for dp, _, fs in os.walk(os.path.join(root, kind)):
                for f in fs:
                    if f.endswith(".json"):
                        # By the preset's own name: some ("Bambu Support For PA/PET @base") can't be file names.
                        path = os.path.join(dp, f)
                        with open(path) as fh:
                            d = json.load(fh)
                        name = d.get("name") or f[:-5]
                        out[name] = path
                        self.raw[(kind, name)] = d
            self.files[kind] = out
        with open(os.path.join(root, "..", "BBL.json")) as f:
            self.version = json.load(f).get("version")

    def get(self, kind: str, name: str) -> dict:
        key = (kind, name)
        if key not in self.raw:
            with open(self.files[kind][name]) as f:
                self.raw[key] = json.load(f)
        return self.raw[key]

    def flat(self, kind: str, name: str) -> dict:
        key = (kind, name)
        if key not in self.flats:
            d = self.get(kind, name)
            base = dict(self.flat(kind, d["inherits"])) if d.get("inherits") else {}
            base.update(d)
            base.pop("inherits", None)
            self.flats[key] = base
        return self.flats[key]

    def instances(self, kind: str) -> list[str]:
        return sorted(n for n in self.files[kind] if self.get(kind, n).get("instantiation") == "true")


_profiles: Profiles | None = None


def profiles() -> Profiles:
    global _profiles
    if _profiles is None:
        root = find_profiles()
        if not root:
            raise RuntimeError("no Bambu Studio profiles found: set BAMBU_PROFILES")
        _profiles = Profiles(root)
    return _profiles


def first(v):
    return v[0] if isinstance(v, list) and v else v


def num(v, default=0.0):
    try:
        return float(first(v))
    except (TypeError, ValueError):
        return default


def catalog() -> dict:
    """Every Bambu printer and nozzle Bambu Studio has, with its process presets (and which are Parsec's Standard and
    Strength) and the filament preset of each filament line that fits it; then each filament line's facts."""
    P = profiles()
    processes = [(n, P.flat("process", n)) for n in P.instances("process")]
    filaments = [(n, P.flat("filament", n)) for n in P.instances("filament")]
    # The X1C's Strength walls and infill, for printers and nozzles with no Strength preset of their own (flatten.py did this too).
    x1c = P.flat("process", "0.20mm Strength @BBL X1C")
    strength_fill = {"wall_loops": x1c["wall_loops"], "sparse_infill_density": x1c["sparse_infill_density"]}
    machines = {}
    lines = {}
    for name in P.instances("machine"):
        m = P.flat("machine", name)
        model = m.get("printer_model", "")
        if not model.startswith("Bambu Lab") or not name.endswith(" nozzle"):
            continue
        nozzle = num(m.get("nozzle_diameter"), 0.4)
        procs = sorted(((n, num(p.get("layer_height"))) for n, p in processes if name in p.get("compatible_printers", [])), key=lambda x: (x[1], x[0]))
        # Parsec's two presets at a layer of half the nozzle (0.20 mm for a 0.4), else the nearest Standard.
        target = round(nozzle / 2, 2)
        std = [n for n, h in procs if " Standard @" in n]
        # Plain "Strength" only, as seed/printer-library.json has it ("Balanced Strength" is another preset).
        stg = [n for n, h in procs if re.match(r"^[\d.]+mm Strength @", n)]
        pick = lambda ns: min(ns, key=lambda n: (abs(dict(procs)[n] - target), n)) if ns else None
        standard, strength = pick(std), pick(stg)
        if not standard:
            continue
        fits = {}
        for fname, f in filaments:
            if name not in f.get("compatible_printers", []):
                continue
            line = fname.split(" @")[0]
            fits.setdefault(line, fname)
            if line not in lines:
                lines[line] = {
                    "id": f.get("filament_id", ""),
                    "type": first(f.get("filament_type")) or "",
                    "vendor": first(f.get("filament_vendor")) or "",
                    "density": num(f.get("filament_density"), 1.24),
                    "cost": num(f.get("filament_cost")),
                    "hrc": num(f.get("required_nozzle_HRC")),
                    "support": first(f.get("filament_is_support")) == "1",
                    "soluble": first(f.get("filament_soluble")) == "1",
                    "temp": num(f.get("nozzle_temperature")),
                }
        machines[name] = {
            "model": model,
            "nozzle": nozzle,
            "extruders": len(m.get("nozzle_diameter") or [1]),
            "processes": [{"name": n, "layer": h} for n, h in procs],
            "standard": standard,
            "strength": strength,
            "strengthFill": None if strength else strength_fill,
            "filaments": dict(sorted(fits.items())),
        }
    return {"version": P.version, "machines": machines, "lines": dict(sorted(lines.items()))}


def cube_stl(path: str):
    """A 20 mm cube: the CLI needs a model to write a project, and the template keeps only the settings."""
    v = [(0, 0, 0), (20, 0, 0), (20, 20, 0), (0, 20, 0), (0, 0, 20), (20, 0, 20), (20, 20, 20), (0, 20, 20)]
    f = [(0, 2, 1), (0, 3, 2), (4, 5, 6), (4, 6, 7), (0, 1, 5), (0, 5, 4), (1, 2, 6), (1, 6, 5), (2, 3, 7), (2, 7, 6), (3, 0, 4), (3, 4, 7)]
    b = bytearray(80) + struct.pack("<I", len(f))
    for t in f:
        b += struct.pack("<3f", 0, 0, 0) + b"".join(struct.pack("<3f", *v[i]) for i in t) + b"\0\0"
    with open(path, "wb") as out:
        out.write(b)


def template(req: dict) -> dict:
    """The project settings Bambu Studio itself saves for a machine, a process and filaments (one per filament slot),
    with `overrides` laid over the process (the Strength walls and infill a printer without a Strength preset gets)."""
    P = profiles()
    machine, process, fils = req.get("machine"), req.get("process"), req.get("filaments") or []
    if machine not in P.files["machine"] or process not in P.files["process"]:
        raise ValueError(f"unknown machine or process: {machine} / {process}")
    if not fils or len(fils) > 16 or any(f not in P.files["filament"] for f in fils):
        raise ValueError("give 1 to 16 known filament presets")
    work = tempfile.mkdtemp(prefix="template-")
    try:
        paths = {}

        def dump(kind, name, extra=None):
            if (kind, name) not in paths:
                d = dict(P.flat(kind, name))
                d.update(extra or {})
                p = os.path.join(work, f"{kind}-{len(paths)}.json")
                with open(p, "w") as f:
                    json.dump(d, f)
                paths[(kind, name)] = p
            return paths[(kind, name)]

        m = dump("machine", machine)
        pr = dump("process", process, {k: v for k, v in (req.get("overrides") or {}).items() if isinstance(v, (str, list))})
        fs = ";".join(dump("filament", n) for n in fils)
        out = os.path.join(work, "out")
        os.mkdir(out)
        cube_stl(os.path.join(work, "cube.stl"))
        # --export-3mf takes a bare name joined onto --outputdir, and the CLI writes its temporary file in its working directory.
        p = subprocess.run([CLI, "--arrange", "1", "--load-settings", f"{m};{pr}", "--load-filaments", fs, "--outputdir", out, "--export-3mf", "t.3mf", os.path.join(work, "cube.stl")],
                           cwd=out, capture_output=True, timeout=TIMEOUT)
        path = os.path.join(out, "t.3mf")
        if not os.path.exists(path):
            tail = (p.stdout + p.stderr).decode("utf-8", "replace").strip().splitlines()[-3:]
            raise ValueError(" / ".join(tail) or f"exit {p.returncode}")
        import zipfile
        with zipfile.ZipFile(path) as z:
            return json.loads(z.read("Metadata/project_settings.config"))
    finally:
        shutil.rmtree(work, ignore_errors=True)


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
        # The CLI keeps a temporary file in its working directory: each job gets its own, or two at once collide.
        p = subprocess.run([CLI, "--slice", "0", "--outputdir", out, src], cwd=out, capture_output=True, timeout=TIMEOUT)
        gcode = next((os.path.join(out, n) for n in os.listdir(out) if n.endswith(".gcode")), None)
        if not gcode:
            tail = (p.stdout + p.stderr).decode("utf-8", "replace").strip().splitlines()[-3:]
            return {"ok": False, "error": " / ".join(tail) or f"exit {p.returncode}"}
        with open(gcode, "r", encoding="utf-8", errors="replace") as f:
            head = f.read(8000)
        # One weight per filament, comma-separated, on a multi-filament plate (PARSEC-T-22.5).
        g = re.search(r"total filament weight \[g\] : ([\d.,]+)", head)
        t = re.search(r"model printing time: ([^;\n]+)", head)
        if not g or not t:
            return {"ok": False, "error": "no weight or time in the G-code header"}
        each = [float(x) for x in g.group(1).split(",") if x]
        seconds = sum(int(n) * UNITS[u] for n, u in re.findall(r"(\d+)([dhms])", t.group(1)))
        return {"ok": True, "grams": round(sum(each), 2), "each": each, "seconds": seconds, "wall": round(time.time() - t0, 2)}
    except subprocess.TimeoutExpired:
        return {"ok": False, "error": f"slicing took over {TIMEOUT}s"}
    finally:
        shutil.rmtree(work, ignore_errors=True)


def export_3mf(data: bytes) -> tuple[bytes | None, str | None]:
    """Slice and return the printable 3MF (PARSEC-T-17.5): the project with Metadata/plate_1.gcode inside, which a
    printer can start. The CLI writes its temporary file in its working directory, so that has to be the output one."""
    work = tempfile.mkdtemp(prefix="export-")
    try:
        src = os.path.join(work, "in.3mf")
        with open(src, "wb") as f:
            f.write(data)
        out = os.path.join(work, "out")
        os.mkdir(out)
        p = subprocess.run([CLI, "--slice", "0", "--outputdir", out, "--export-3mf", "sliced.3mf", src], cwd=out, capture_output=True, timeout=TIMEOUT)
        path = os.path.join(out, "sliced.3mf")
        if not os.path.exists(path):
            tail = (p.stdout + p.stderr).decode("utf-8", "replace").strip().splitlines()[-3:]
            return None, " / ".join(tail) or f"exit {p.returncode}"
        with open(path, "rb") as f:
            return f.read(), None
    except subprocess.TimeoutExpired:
        return None, f"slicing took over {TIMEOUT}s"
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
            return self.reply(200, {"ok": True, "jobs": JOBS, "free": JOBS - running})
        if self.path == "/catalog":
            try:
                return self.reply(200, catalog())
            except Exception as e:  # noqa: BLE001 - the caller falls back to its own seed profiles
                return self.reply(503, {"error": str(e)})
        self.reply(404, {"error": "not found"})

    def do_POST(self):
        try:
            return self.post()
        except Busy:
            return self.reply(503, {"ok": False, "busy": True, "error": "every slot is busy; try another slicer or again shortly"})

    def post(self):
        if self.path == "/template":
            n = int(self.headers.get("Content-Length") or 0)
            try:
                req = json.loads(self.rfile.read(n) if 0 < n < 1 << 16 else b"{}")
                with Slot():
                    return self.reply(200, template(req))
            except (ValueError, subprocess.TimeoutExpired) as e:
                return self.reply(422, {"error": str(e)})
        if self.path not in ("/slice", "/export"):
            return self.reply(404, {"error": "not found"})
        n = int(self.headers.get("Content-Length") or 0)
        if n <= 0 or n > MAX_BYTES:
            return self.reply(413, {"error": "send a 3MF under 200 MB"})
        data = self.rfile.read(n)
        if self.path == "/export":
            with Slot():
                out, error = export_3mf(data)
            if out is None:
                return self.reply(422, {"ok": False, "error": error})
            self.send_response(200)
            self.send_header("Content-Type", "model/3mf")
            self.send_header("Content-Length", str(len(out)))
            self.end_headers()
            self.wfile.write(out)
            return
        with Slot():
            result = slice_3mf(data)
        self.reply(200 if result["ok"] else 422, result)

    def log_message(self, fmt, *args):
        print("[slicer]", fmt % args, flush=True)


if __name__ == "__main__":
    # Command-line use, for a Bambu Studio on a Mac (src/domain/slicing.ts cliBackend): JSON out, request JSON in.
    if len(sys.argv) > 1 and sys.argv[1] == "catalog":
        json.dump(catalog(), sys.stdout)
        sys.exit(0)
    if len(sys.argv) > 1 and sys.argv[1] == "template":
        try:
            json.dump(template(json.load(sys.stdin)), sys.stdout)
        except ValueError as e:
            print(str(e), file=sys.stderr)
            sys.exit(2)
        sys.exit(0)
    port = int(os.environ.get("PORT", "8796"))
    print(f"[slicer] {CLI}, {JOBS} at a time, on :{port}", flush=True)
    ThreadingHTTPServer(("0.0.0.0", port), Handler).serve_forever()
