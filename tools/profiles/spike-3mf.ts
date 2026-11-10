// PARSEC-T-0.6 spike: write a 3MF of N copies of one part, arranged by the planner's packer, for a printer and preset.
// usage: tsx scripts/spike-3mf.ts <elem> <count> <x1c|h2s> <strength|standard> <out.3mf>
import { readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { config } from "../../src/config.ts";
import { MaxRects } from "../../src/domain/pack.ts";
import { orientationFor } from "../../src/domain/fit.ts";
import { BED_EXCLUDE } from "../../src/domain/planner.ts";
import { DEFAULT_SETTINGS, type Preset, type Printer } from "../../src/domain/settings.ts";
import { bounds, chooseDown, features, readStl, volume } from "../../src/domain/stl.ts";
import { write3mf, type ThreeMfPiece } from "../../src/domain/threemf.ts";
const [elem, countS, printer, preset, out] = process.argv.slice(2) as [string, string, Printer, Preset, string];
const s = DEFAULT_SETTINGS;
const f = readdirSync(config.filesDir).find((x) => x.toLowerCase() === `${elem}.stl`)!;
const tris = readStl(join(config.filesDir, f));
const b = bounds(tris);
const down = chooseDown(features(tris, b, volume(tris)));
const bed = s.beds[printer];
const o = orientationFor(b.size, down, s.scale, bed)!;
const half = s.spacingMm / 2;
const packer = new MaxRects(bed.x - s.spacingMm, bed.y - s.spacingMm, BED_EXCLUDE[printer].map((r) => ({ x: r.x - half, y: r.y - half, w: r.w + s.spacingMm, h: r.h + s.spacingMm })));
const pieces: ThreeMfPiece[] = [];
for (let i = 0; i < Number(countS); i++) {
  const spot = packer.insert(o.w + s.spacingMm, o.d + s.spacingMm);
  if (!spot) break;
  pieces.push({ elem, x: half + spot.x + spot.w / 2, y: half + spot.y + spot.h / 2, h: o.h, rot: spot.rotated ? 90 : 0, down: o.down });
}
writeFileSync(out, write3mf({ printer, preset, scale: s.scale, filament: { name: "Silver", hex: "#A6A9AA" }, bedType: "Textured PEI Plate", pieces, meshes: new Map([[elem, tris]]), title: `spike ${elem} x${pieces.length}` }, "seed"));
console.log(`${out}: ${pieces.length} x ${elem}, down ${o.down}, footprint ${o.w.toFixed(1)}x${o.d.toFixed(1)} h ${o.h.toFixed(1)}`);
