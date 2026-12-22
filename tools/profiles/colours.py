"""Bambu's colour list for every Bambu filament line (PARSEC-T-22.2): seed/bambu-colours.json, from the Bambu Studio
on this Mac. Bambu Studio ships the list its own filament colour picker shows
(profiles/BBL/filament/filaments_color_codes.json: product code, filament id, English name, hex). Each colour is filed
under the filament line whose presets carry that filament id ("GFA01" -> "Bambu PLA Matte"), the same line names the
slicer's catalogue uses (slicer/server.py). Gradient and multi-colour filaments keep their first colour as the hex and
all of them in `hexes`. Run on a Mac with Bambu Studio installed: python3 tools/profiles/colours.py [profiles/BBL folder]."""
import json, os, sys

ROOT = sys.argv[1] if len(sys.argv) > 1 else "/Applications/BambuStudio.app/Contents/Resources/profiles/BBL"
OUT = os.path.join(os.path.dirname(__file__), "..", "..", "seed", "bambu-colours.json")
KIND = {"单色": "single", "渐变色": "gradient", "多拼色": "multi"}


def hex6(h):
    """'#FF6A13FF' -> '#FF6A13'."""
    return "#" + h.lstrip("#")[:6].upper()


def lines_by_id():
    """Filament id -> the Bambu filament lines whose presets carry it (by the preset's name up to ' @')."""
    raw = {}
    for dp, _, fs in os.walk(os.path.join(ROOT, "filament")):
        for f in fs:
            if f.endswith(".json") and f != "filaments_color_codes.json":
                with open(os.path.join(dp, f)) as fh:
                    d = json.load(fh)
                raw[d.get("name") or f[:-5]] = d

    def get(name, key):
        d = raw.get(name)
        while d is not None:
            if key in d:
                return d[key]
            d = raw.get(d.get("inherits", ""))
        return None

    out = {}
    for name in raw:
        line = name.split(" @")[0]
        fid = get(name, "filament_id")
        if line.startswith("Bambu ") and fid:
            out.setdefault(fid, set()).add(line)
    return out


def main():
    with open(os.path.join(ROOT, "..", "BBL.json")) as f:
        version = json.load(f)["version"]
    with open(os.path.join(ROOT, "filament", "filaments_color_codes.json")) as f:
        codes = json.load(f)["data"]
    ids = lines_by_id()
    lines, skipped = {}, set()
    for c in codes:
        fid = c["fila_id"]
        names = sorted(ids.get(fid, ()))
        if len(names) != 1:
            skipped.add(f"{fid} {c['fila_type']} ({', '.join(names) or 'no Bambu preset'})")
            continue
        hexes = [hex6(h) for h in c["fila_color"]]
        colour = {"code": c["fila_color_code"], "name": c["fila_color_name"]["en"].strip(), "hex": hexes[0]}
        kind = KIND.get(c["fila_color_type"], "single")
        if kind != "single":
            colour["kind"] = kind
            colour["hexes"] = hexes
        lines.setdefault(names[0], {"id": fid, "colours": []})["colours"].append(colour)
    for line in lines.values():
        line["colours"].sort(key=lambda c: c["name"].lower())
        # One name per line: a repeated name gets its product code, so each stays pickable.
        count = {}
        for c in line["colours"]:
            count[c["name"].lower()] = count.get(c["name"].lower(), 0) + 1
        for c in line["colours"]:
            if count[c["name"].lower()] > 1:
                c["name"] = f"{c['name']} ({c['code']})"
    out = {
        "source": f"Bambu Studio {version} resources/profiles/BBL/filament/filaments_color_codes.json, filed by filament id under the line whose presets carry it",
        "lines": dict(sorted(lines.items())),
    }
    with open(OUT, "w") as f:
        json.dump(out, f, indent=1, ensure_ascii=False)
        f.write("\n")
    n = sum(len(v["colours"]) for v in lines.values())
    print(f"{n} colours in {len(lines)} lines -> {os.path.normpath(OUT)}")
    for s in sorted(skipped):
        print(f"  skipped {s}: needs exactly one Bambu line with that filament id")


main()
