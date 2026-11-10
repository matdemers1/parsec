#!/usr/bin/env bash
# Have Bambu Studio's CLI write the project settings for each printer × preset, so the 3MFs Parsec writes carry
# exactly what Bambu Studio itself would save. Run on the Mac after tools/profiles/flatten.py.
# Note: --export-3mf takes a bare filename; the CLI joins it onto --outputdir.
set -euo pipefail
cd "$(dirname "$0")/../.."
BS=/Applications/BambuStudio.app/Contents/MacOS/BambuStudio
PR=seed/profiles
WORK=$(mktemp -d)
trap 'rm -rf "$WORK"' EXIT
# H2S has no system Strength preset: the H2S Standard preset with the X1C Strength walls and infill.
python3 - "$PR" <<'PY'
import json, sys
pr = sys.argv[1]
s = json.load(open(f"{pr}/h2s-standard.json"))
x = json.load(open(f"{pr}/x1c-strength.json"))
s["wall_loops"] = x["wall_loops"]
s["sparse_infill_density"] = x["sparse_infill_density"]
json.dump(s, open(f"{pr}/h2s-strength.json", "w"), indent=1, sort_keys=True)
print("h2s-strength: wall_loops", s["wall_loops"], "sparse_infill_density", s["sparse_infill_density"])
PY
# Any real part will do; the template only keeps the settings. (The CLI rejects tiny hand-written STLs.)
cp "${FILES_DIR:-$HOME/Documents/3D_Models/06_Brick_Millennium_Falcon_Set}/4211445.stl" "$WORK/t.stl"
for printer in x1c h2s; do
  for preset in strength standard; do
    "$BS" --arrange 1 --load-settings "$PWD/$PR/$printer-machine.json;$PWD/$PR/$printer-$preset.json" \
      --load-filaments "$PWD/$PR/$printer-filament.json" --outputdir "$WORK" --export-3mf "$printer-$preset.3mf" "$WORK/t.stl" >/dev/null 2>&1
    unzip -p "$WORK/$printer-$preset.3mf" Metadata/project_settings.config > "$PR/project-$printer-$preset.json"
    python3 -c "import json,sys; d=json.load(open(sys.argv[1])); print(sys.argv[1], d['printer_settings_id'], '|', d['print_settings_id'], '|', d['filament_settings_id'], 'walls', d['wall_loops'], 'infill', d['sparse_infill_density'])" "$PR/project-$printer-$preset.json"
  done
done
