"""A stand-in Parsec for trying the Home Assistant integration without real printers (PARSEC-T-32.1).

Serves /api/printers/live, its event stream and printer commands for two made-up printers, with the token `dev-token`.
Change a printer with POST /fake/printers/<id> and a JSON body merged into it, for example:

    python3 fake_parsec.py 8899
    curl -X POST localhost:8899/fake/printers/1 -d '{"telemetry": {"state": "RUNNING", "job": {"percent": 40}}}'
    curl -X POST localhost:8899/fake/printers/1 -d '{"connected": false}'
    curl -X POST localhost:8899/fake/drop      # drops every open stream, to test reconnecting

Standard library only. Never point the integration at real printers while developing; use this.
"""

from __future__ import annotations

import json
import queue
import re
import sys
import threading
from datetime import datetime, timezone
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

TOKEN = "dev-token"


def now() -> str:
    return datetime.now(timezone.utc).isoformat().replace("+00:00", "Z")


def telemetry(state: str = "IDLE") -> dict:
    return {
        "state": state,
        "stage": {"code": 255, "label": "Idle", "attention": False},
        "job": {"name": None, "percent": 0, "remainingMin": 0, "layer": 0, "layers": 0, "startedAt": None},
        "temps": {"nozzle": {"current": 26.0, "target": 0}, "bed": {"current": 24.0, "target": 0}, "chamber": None},
        "fans": {"part": 0, "aux": 0, "chamber": 0, "heatbreak": 0},
        "speed": {"level": 2, "name": "Standard", "percent": 100},
        "lights": {"chamber": False, "work": "off"},
        "doorOpen": False,
        "wifiDbm": -48,
        "nozzle": {"diameter": 0.4, "label": "0.4 mm"},
        "ams": {
            "units": [{"id": 0, "name": "AMS", "humidityLevel": 4, "humidity": None, "temp": 24, "trays": [
                {"slot": 0, "empty": False, "type": "PLA", "brand": "PLA Basic", "colour": "#FF6A13", "remain": 80,
                 "weight": 1000, "active": True},
            ]}],
            "external": None,
            "active": {"unit": 0, "slot": 0},
        },
        "hms": [],
        "printError": None,
        "camera": {"liveview": True, "timelapse": False, "recording": False},
        "detection": {"spaghetti": None, "firstLayer": None, "buildPlate": None, "pausesPrint": None, "sensitivity": None},
        "firmware": "01.00.00.00",
        "commandsSigned": False,
        "storage": "ok",
    }


PRINTERS: dict[int, dict] = {
    1: {"id": 1, "code": "alpha", "name": "Alpha", "model": "x1c", "watched": True, "connection": "lan",
        "connected": True, "error": None, "updatedAt": now(), "telemetry": telemetry(), "access": "owner",
        "owner": "Dev"},
    2: {"id": 2, "code": "bravo", "name": "Bravo", "model": "h2s", "watched": True, "connection": "lan",
        "connected": True, "error": None, "updatedAt": now(), "telemetry": telemetry(), "access": "owner",
        "owner": "Dev"},
}
LOCK = threading.Lock()
LISTENERS: list[queue.Queue] = []
COMMANDS: list[dict] = []


def merge(into: dict, patch: dict) -> None:
    for key, value in patch.items():
        if isinstance(value, dict) and isinstance(into.get(key), dict):
            merge(into[key], value)
        else:
            into[key] = value


def push(pid: int | None) -> None:
    for q in list(LISTENERS):
        q.put(pid)


class Handler(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"

    def log_message(self, fmt: str, *args) -> None:
        sys.stderr.write("fake-parsec: " + fmt % args + "\n")

    def _json(self, status: int, body) -> None:
        data = json.dumps(body).encode()
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def _authed(self) -> bool:
        if self.headers.get("Authorization") == f"Bearer {TOKEN}":
            return True
        self._json(401, {"error": "Sign in first"})
        return False

    def _body(self) -> dict:
        n = int(self.headers.get("Content-Length") or 0)
        return json.loads(self.rfile.read(n) or b"{}")

    def do_GET(self) -> None:
        if self.path == "/api/printers/live":
            if self._authed():
                with LOCK:
                    self._json(200, list(PRINTERS.values()))
        elif self.path == "/api/printers/live/stream":
            if self._authed():
                self._stream()
        elif self.path == "/fake/commands":
            self._json(200, COMMANDS)
        else:
            self._json(404, {"error": "Not found"})

    def _stream(self) -> None:
        self.send_response(200)
        self.send_header("Content-Type", "text/event-stream")
        self.send_header("Cache-Control", "no-cache")
        self.send_header("Connection", "close")
        self.end_headers()
        q: queue.Queue = queue.Queue()
        LISTENERS.append(q)

        def send(event: str, data: str) -> None:
            self.wfile.write(f"event: {event}\ndata: {data}\n\n".encode())
            self.wfile.flush()

        try:
            with LOCK:
                first = [json.dumps(p) for p in PRINTERS.values()]
            for p in first:
                send("printer", p)
            while True:
                try:
                    pid = q.get(timeout=25)
                except queue.Empty:
                    send("ping", "")
                    continue
                if pid is None:
                    break
                with LOCK:
                    data = json.dumps(PRINTERS[pid])
                send("printer", data)
        except (BrokenPipeError, ConnectionResetError):
            pass
        finally:
            LISTENERS.remove(q)
            self.close_connection = True

    def do_POST(self) -> None:
        m = re.fullmatch(r"/fake/printers/(\d+)", self.path)
        if m and int(m.group(1)) in PRINTERS:
            pid = int(m.group(1))
            with LOCK:
                merge(PRINTERS[pid], self._body())
                PRINTERS[pid]["updatedAt"] = now()
            push(pid)
            self._json(200, PRINTERS[pid])
            return
        if self.path == "/fake/drop":
            push(None)
            self._json(200, {"dropped": len(LISTENERS)})
            return
        m = re.fullmatch(r"/api/printers/(\d+)/command", self.path)
        if m and self._authed():
            pid, body = int(m.group(1)), self._body()
            if pid not in PRINTERS:
                self._json(404, {"error": "No such printer"})
                return
            COMMANDS.append({"printer": pid, **body})
            if body.get("kind") == "light":
                with LOCK:
                    PRINTERS[pid]["telemetry"]["lights"]["chamber"] = bool(body.get("on"))
                    PRINTERS[pid]["updatedAt"] = now()
                push(pid)
            self._json(200, {"ok": True})
            return
        if not m:
            self._json(404, {"error": "Not found"})


if __name__ == "__main__":
    port = int(sys.argv[1]) if len(sys.argv) > 1 else 8899
    print(f"fake Parsec on http://0.0.0.0:{port}, token {TOKEN}", flush=True)
    ThreadingHTTPServer(("0.0.0.0", port), Handler).serve_forever()
