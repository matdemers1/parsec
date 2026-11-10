#!/usr/bin/env bash
# Have Bambu Studio's CLI write the project settings for each printer × preset in seed/printer-library.json, so the
# 3MFs Parsec writes carry exactly what Bambu Studio itself would save. Run on the Mac after tools/profiles/flatten.py.
# Note: --export-3mf takes a bare filename; the CLI joins it onto --outputdir.
set -euo pipefail
cd "$(dirname "$0")/../.."
BS=/Applications/BambuStudio.app/Contents/MacOS/BambuStudio
PR=seed/profiles
WORK=$(mktemp -d)
trap 'rm -rf "$WORK"' EXIT
# Any real part will do; the template only keeps the settings. (The CLI rejects tiny hand-written STLs.)
cp "${FILES_DIR:-$HOME/Documents/3D_Models/06_Brick_Millennium_Falcon_Set}/4211445.stl" "$WORK/t.stl"
for printer in $(python3 -c "import json; print(' '.join(p['key'] for p in json.load(open('seed/printer-library.json'))['printers']))"); do
  for preset in strength standard; do
    if ! "$BS" --arrange 1 --load-settings "$PWD/$PR/$printer-machine.json;$PWD/$PR/$printer-$preset.json" \
      --load-filaments "$PWD/$PR/$printer-filament.json" --outputdir "$WORK" --export-3mf "$printer-$preset.3mf" "$WORK/t.stl" >"$WORK/log" 2>&1; then
      echo "FAILED $printer $preset"; tail -3 "$WORK/log"; continue
    fi
    unzip -p "$WORK/$printer-$preset.3mf" Metadata/project_settings.config > "$PR/project-$printer-$preset.json"
    python3 -c "import json,sys; d=json.load(open(sys.argv[1])); print(sys.argv[1], d['printer_settings_id'], '|', d['print_settings_id'], '|', d['filament_settings_id'], 'walls', d['wall_loops'], 'infill', d['sparse_infill_density'])" "$PR/project-$printer-$preset.json"
  done
done
