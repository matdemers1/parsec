"""Build Parsec's printer library from Bambu Studio's system profiles (PARSEC-REQ-021): every Bambu printer with a
0.4 nozzle, its bed, height and excluded zones, and its 0.20mm Strength/Standard presets and a filament preset per
material (PLA Basic, PETG HF: PARSEC-T-13.1), flattened (resolving `inherits`) into seed/profiles/ for the 3MF writer. Printers with no system Strength preset get their
Standard preset with the X1C Strength walls and infill. Run on a Mac with Bambu Studio installed:
python3 tools/profiles/flatten.py, then tools/profiles/make-templates.sh."""
import json, os

ROOT = "/Applications/BambuStudio.app/Contents/Resources/profiles/BBL"
OUT = os.path.join(os.path.dirname(__file__), "..", "..", "seed", "profiles")
# The owner's two printers keep the keys their plates and filenames already use.
KEYS = {"Bambu Lab X1 Carbon": "x1c", "Bambu Lab H2S": "h2s"}
# Material -> (filament preset prefix, file suffix). PLA Basic keeps the unsuffixed names it always had.
MATERIALS = {"pla-basic": ("Bambu PLA Basic @", ""), "petg-hf": ("Bambu PETG HF @", "-petg-hf")}


def index(kind):
    out = {}
    for dp, _, fs in os.walk(os.path.join(ROOT, kind)):
        for f in fs:
            if f.endswith(".json"):
                out[f[:-5]] = os.path.join(dp, f)
    return out


FILES = {k: index(k) for k in ("machine", "process", "filament")}
RAW = {k: {n: json.load(open(p)) for n, p in v.items()} for k, v in FILES.items()}


def flat(kind, name):
    d = RAW[kind][name]
    base = flat(kind, d["inherits"]) if d.get("inherits") else {}
    base.update(d)
    base.pop("inherits", None)
    return base


def compatible(kind, machine, test):
    return sorted(n for n, d in RAW[kind].items() if machine in d.get("compatible_printers", []) and test(n))


def rect(points):
    xs = [float(p.split("x")[0]) for p in points]
    ys = [float(p.split("x")[1]) for p in points]
    return {"x": min(xs), "y": min(ys), "w": max(xs) - min(xs), "h": max(ys) - min(ys)}


os.makedirs(OUT, exist_ok=True)
x1c_strength = flat("process", "0.20mm Strength @BBL X1C")
library = []
for machine in sorted(n for n in RAW["machine"] if n.endswith(" 0.4 nozzle") and RAW["machine"][n].get("instantiation") == "true"):
    m = flat("machine", machine)
    model = m["printer_model"]
    key = KEYS.get(model) or model.replace("Bambu Lab ", "").lower().replace(" ", "-")
    strength = compatible("process", machine, lambda n: n.startswith("0.20mm Strength @"))
    standard = compatible("process", machine, lambda n: n.startswith("0.20mm Standard @"))
    filaments = {m: compatible("filament", machine, lambda n, pre=pre: n.startswith(pre)) for m, (pre, _) in MATERIALS.items()}
    if not standard or not all(filaments.values()):
        print("skip", machine, "(no Standard preset or a filament preset is missing)", {m: bool(f) for m, f in filaments.items()})
        continue
    filament = filaments["pla-basic"]
    std = flat("process", standard[0])
    if strength:
        stg = flat("process", strength[0])
    else:
        stg = dict(std)
        stg["wall_loops"] = x1c_strength["wall_loops"]
        stg["sparse_infill_density"] = x1c_strength["sparse_infill_density"]
    out = [("machine", m), ("standard", std), ("strength", stg)]
    out += [(f"filament{MATERIALS[mat][1]}", flat("filament", names[0])) for mat, names in filaments.items()]
    for suffix, d in out:
        json.dump(d, open(os.path.join(OUT, f"{key}-{suffix}.json"), "w"), indent=1, sort_keys=True)
    area = rect(m["printable_area"])
    library.append({
        "key": key,
        "model": model,
        "name": model.replace("Bambu Lab ", ""),
        "bed": {"x": area["w"], "y": area["h"], "z": float(m["printable_height"])},
        "exclude": [rect(m["bed_exclude_area"])] if len(m.get("bed_exclude_area") or []) >= 3 else [],
        "nozzle": float(m["nozzle_diameter"][0]),
        "extruders": len(m["nozzle_diameter"]),
        "presets": {
            "machine": machine,
            "strength": strength[0] if strength else f"{standard[0]} (X1C Strength walls and infill)",
            "standard": standard[0],
            "filament": filament[0],
            "filaments": {mat: names[0] for mat, names in filaments.items()},
        },
    })
    print(key, model, library[-1]["bed"], library[-1]["exclude"], library[-1]["presets"]["strength"])

version = json.load(open(os.path.join(ROOT, "..", "BBL.json"))).get("version")
json.dump({"bambu_profiles_version": version, "printers": library}, open(os.path.join(OUT, "..", "printer-library.json"), "w"), indent=1)
