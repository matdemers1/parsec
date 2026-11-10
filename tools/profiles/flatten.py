"""Flatten Bambu Studio system presets (resolving `inherits`) into seed/profiles/ for the 3MF writer.
Run on a Mac with Bambu Studio installed: python3 tools/profiles/flatten.py"""
import json, os
ROOT = "/Applications/BambuStudio.app/Contents/Resources/profiles/BBL"
OUT = os.path.join(os.path.dirname(__file__), "..", "..", "seed", "profiles")

def find(kind, name):
    for dp, _, fs in os.walk(os.path.join(ROOT, kind)):
        if name + ".json" in fs:
            return os.path.join(dp, name + ".json")
    raise SystemExit(f"missing {kind}/{name}")

def flat(kind, name):
    d = json.load(open(find(kind, name)))
    base = flat(kind, d["inherits"]) if d.get("inherits") else {}
    base.update(d)
    base.pop("inherits", None)
    return base

PRESETS = {
    "x1c-machine": ("machine", "Bambu Lab X1 Carbon 0.4 nozzle"),
    "x1c-strength": ("process", "0.20mm Strength @BBL X1C"),
    "x1c-standard": ("process", "0.20mm Standard @BBL X1C"),
    "x1c-filament": ("filament", "Bambu PLA Basic @BBL X1C"),
    "h2s-machine": ("machine", "Bambu Lab H2S 0.4 nozzle"),
    "h2s-standard": ("process", "0.20mm Standard @BBL H2S"),
    "h2s-filament": ("filament", "Bambu PLA Basic @BBL H2S"),
}
os.makedirs(OUT, exist_ok=True)
version = json.load(open(os.path.join(ROOT, "..", "BBL.json"))).get("version")
for key, (kind, name) in PRESETS.items():
    d = flat(kind, name)
    json.dump(d, open(os.path.join(OUT, key + ".json"), "w"), indent=1, sort_keys=True)
    print(key, name, len(d))
json.dump({"bambu_profiles_version": version, "presets": {k: v[1] for k, v in PRESETS.items()}}, open(os.path.join(OUT, "index.json"), "w"), indent=1)
