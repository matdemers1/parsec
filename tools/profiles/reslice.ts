// Re-slice every part in the orientation Parsec prints it (studs up, or on its widest face), one piece per
// 3MF written by Parsec's own writer, with Bambu Studio's CLI. Output: seed/oriented_<scale>.json.
// usage: tsx tools/profiles/reslice.ts [scale=2.5] [jobs=6]
import { execFile } from "node:child_process";
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { config } from "../../src/config.ts";
import { parsePrintOrder } from "../../src/domain/catalogue.ts";
import { orientationFor } from "../../src/domain/fit.ts";
import { DEFAULT_SETTINGS, type Preset, type Printer } from "../../src/domain/settings.ts";
import { bounds, chooseDown, features, readStl, volume } from "../../src/domain/stl.ts";
import { write3mf } from "../../src/domain/threemf.ts";
const run = promisify(execFile);
const BS = "/Applications/BambuStudio.app/Contents/MacOS/BambuStudio";
const scale = Number(process.argv[2] ?? 2.5);
const jobs = Number(process.argv[3] ?? 6);
const s = { ...DEFAULT_SETTINGS, scale };
const dir = config.filesDir;
const ls = readdirSync(dir);
const { rows } = parsePrintOrder(readFileSync(join(dir, "Print Order.md"), "utf8"));
const work = mkdtempSync(join(tmpdir(), "parsec-reslice-"));
type Out = { elem: string; scale: number; preset: Preset; printer: Printer; down: string; g?: number; sec?: number; err?: string };
const tasks: (() => Promise<Out>)[] = [];
for (const r of rows) {
  const f = ls.find((x) => x.toLowerCase() === r.stl.toLowerCase());
  if (!f) continue;
  for (const preset of ["strength", "standard"] as const) {
    tasks.push(async () => {
      const tris = readStl(join(dir, f));
      const b = bounds(tris);
      const down = chooseDown(features(tris, b, volume(tris)));
      const printer: Printer = orientationFor(b.size, down, scale, s.beds.x1c) ? "x1c" : "h2s";
      const o = orientationFor(b.size, down, scale, s.beds[printer]);
      if (!o) return { elem: r.elem, scale, preset, printer, down, err: "fits no bed" };
      const d = join(work, `${r.elem}-${preset}`);
      mkdirSync(d);
      writeFileSync(join(d, "p.3mf"), write3mf({ printer, preset, scale, filament: { name: "x", hex: "#808080" }, bedType: "Textured PEI Plate", pieces: [{ elem: r.elem, x: s.beds[printer].x / 2, y: s.beds[printer].y / 2, h: o.h, rot: 0, down: o.down }], meshes: new Map([[r.elem, tris]]), title: r.elem }, "seed"));
      try {
        await run(BS, ["--slice", "0", "--outputdir", d, join(d, "p.3mf")], { timeout: 900_000, maxBuffer: 64 << 20 });
      } catch {
        // The CLI exits non-zero on warnings too; the gcode decides.
      }
      const gcode = readdirSync(d).find((x) => x.endsWith(".gcode"));
      if (!gcode) return { elem: r.elem, scale, preset, printer, down: o.down, err: "no gcode" };
      const head = readFileSync(join(d, gcode), "utf8").slice(0, 6000);
      rmSync(d, { recursive: true });
      const g = Number(/total filament weight \[g\] : ([\d.]+)/.exec(head)?.[1]);
      const t = /model printing time: ([^;]+);/.exec(head)?.[1] ?? "";
      const sec = [...t.matchAll(/(\d+)([dhms])/g)].reduce((a, m) => a + Number(m[1]) * { d: 86400, h: 3600, m: 60, s: 1 }[m[2] as "d"], 0);
      return { elem: r.elem, scale, preset, printer, down: o.down, g, sec };
    });
  }
}
const out: Out[] = [];
let next = 0, done = 0;
await Promise.all(Array.from({ length: jobs }, async () => {
  while (next < tasks.length) {
    const t = tasks[next++];
    out.push(await t());
    if (++done % 50 === 0) console.log(`${done}/${tasks.length}`);
  }
}));
out.sort((a, b) => a.elem.localeCompare(b.elem) || a.preset.localeCompare(b.preset));
writeFileSync(`seed/oriented_${scale * 100}.json`, JSON.stringify(out, null, 0).replace(/},{/g, "},\n{"));
const ok = out.filter((o) => o.g !== undefined);
console.log(`done: ${ok.length}/${out.length} sliced, errors: ${out.filter((o) => o.err).map((o) => `${o.elem}/${o.preset}: ${o.err}`).join(", ")}`);
rmSync(work, { recursive: true, force: true });
