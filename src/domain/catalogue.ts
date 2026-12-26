import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { Sql } from "../db/index.ts";
import { checked } from "./bookletChecked.ts";
import { falconImporter } from "./importers/falcon.ts";
import { classifyPreset } from "./presets.ts";
import { bounds, chooseDown, features, readStl, volume } from "./stl.ts";

/** The Falcon's Technic pins and axle-pins: 2L, 3L, 1/2, 3/4, long with stop bush, axle-pins. All print with the pin along z. */
export const PINS = ["4121715", "4211807", "4514553", "4143005", "4211483", "6013938", "4140801", "4140806", "4211865", "4206482", "4666579", "6015356", "6089119"];

const PIN_FIT = { scale: [0.95, 0.95, 1] as [number, number, number], note: "Same as the black pin (fit test 2026-11-10 at 250%): 95% across; length kept." };

/** The Falcon's plain Technic axles (2, 3, 4, 5, 6, 7 and 12 long), length along z like the pins. */
export const AXLES = ["4142865", "4211815", "6130007", "370526", "4211639", "370626", "4211805", "370826"];
const AXLE_FIT = { scale: [0.95, 0.95, 1] as [number, number, number], note: "Same as the pins (owner, 2026-11-13): 95% across; length kept." };

/** Clearance fits found by test prints, given to a part when it is first catalogued (a later edit is never overwritten). Same as migrations 007, 008 and 022. */
export const FIT_DEFAULTS: Record<string, { scale: [number, number, number]; note: string }> = {
  ...Object.fromEntries(PINS.map((e) => [e, PIN_FIT])),
  ...Object.fromEntries(AXLES.map((e) => [e, AXLE_FIT])),
  "4121715": { scale: [0.95, 0.95, 1], note: "Pin fit test 2026-11-10 at 250%: 95% across fit best; length kept." },
};

/** Hole allowance in mm, given when first catalogued. Same as migrations 023 and 024: the shrunk pins with an axle hole. */
export const HOLE_DEFAULTS: Record<string, number> = { "4211865": 0.2, "4140801": 0.2, "4140806": 0.2 };

/** Parts printed with no brim, given when first catalogued. Same as migration 009: a brim leaves a lip on a pin's end. */
export const NO_BRIM = new Set(PINS);

/** One row of the "Print order" table in Print Order.md. */
export interface PrintOrderRow {
  n: number;
  page: number;
  steps: string;
  elem: string;
  colour: string;
  qty: number;
  stl: string;
  confidence: string;
}

/**
 * Parse Print Order.md (PARSEC-REQ-012). The booklet matching was done once, by hand and by image;
 * this only reads its result.
 */
export function parsePrintOrder(md: string): { rows: PrintOrderRow[]; unprintable: string[] } {
  const section = md.split("## Print order")[1]?.split("## Appendix A")[0];
  if (!section) throw new Error("Print Order.md: no '## Print order' section");
  const rows: PrintOrderRow[] = [];
  const re =
    /^\|\s*(\d+)\s*\|\s*\*\*p\.(\d+)\*\*(?:\s*<br><sub>([^<]*)<\/sub>)?\s*\|.*?\|\s*`([^`]+)`\s*\|\s*([^|]+?)\s*\|\s*\*\*(\d+)\*\*\s*\|\s*\[([^\]]+)\]\([^)]*\)\s*\|\s*([^|]*?)\s*\|\s*$/;
  for (const line of section.split("\n")) {
    const m = re.exec(line);
    if (!m) continue;
    rows.push({
      n: Number(m[1]),
      page: Number(m[2]),
      steps: (m[3] ?? "").trim(),
      elem: m[4],
      colour: m[5].trim(),
      qty: Number(m[6]),
      stl: m[7],
      confidence: m[8].trim(),
    });
  }
  const appC = md.split("## Appendix C")[1]?.split("## Appendix D")[0] ?? "";
  const listLine = appC.split("\n").find((l) => l.trim().startsWith("`")) ?? "";
  const unprintable = [...listLine.matchAll(/`([^`]+)`/g)].map((m) => m[1]);
  return { rows, unprintable };
}

interface SliceRow {
  elem: string;
  scale: number;
  g?: number;
  sec?: number;
}

/** Find a file case-insensitively (the folder has both .stl and .STL). */
function findFile(dir: string, name: string, listing: string[]): string | null {
  const direct = join(dir, name);
  if (existsSync(direct)) return direct;
  const hit = listing.find((f) => f.toLowerCase() === name.toLowerCase());
  return hit ? join(dir, hit) : null;
}

/**
 * Load the catalogue: Print Order.md from the files folder, every STL measured, sliced numbers from seed/.
 * Re-running is safe: parts are upserted, the owner's preset overrides are kept.
 */
export async function importCatalogue(sql: Sql, projectId: number, filesDir: string, seedDir: string, log = console.log) {
  // Through the importer interface (PARSEC-REQ-024); the v1 rows ride along in `extra`.
  const read = await falconImporter.read(null as never, [join(filesDir, "Print Order.md")], []);
  const { rows, unprintable } = checked({ rows: read.parts.map((p) => p.extra as unknown as PrintOrderRow), unprintable: read.unprintable ?? [] });
  if (rows.length === 0) throw new Error("Print Order.md: no rows parsed");
  const listing = readdirSync(filesDir);

  let measured = 0;
  const parts = rows.map((r) => {
    const path = findFile(filesDir, r.stl, listing);
    if (!path) return { ...r, vol: null, size: null, tris: null, feats: {}, down: "-y", preset: { preset: "strength" as const, rule: "no STL found: defaulted to Strength" } };
    const t = readStl(path);
    const b = bounds(t);
    const vol = volume(t);
    const feats = features(t, b, vol);
    measured++;
    return { ...r, vol, size: b.size, tris: t.length / 9, feats, down: chooseDown(feats), preset: classifyPreset(b.size, feats) };
  });

  await sql.begin(async (tx) => {
    for (const p of parts) {
      await tx`
        insert into parts (project_id, elem, n, colour, qty, page, steps, confidence, stl, vol_mm3, size_x, size_y, size_z, tris, down, features, preset_auto, preset_rule, fit_scale, fit_note, no_brim, hole_mm)
        values (${projectId}, ${p.elem}, ${p.n}, ${p.colour}, ${p.qty}, ${p.page}, ${p.steps}, ${p.confidence}, ${p.stl}, ${p.vol},
          ${p.size?.[0] ?? null}, ${p.size?.[1] ?? null}, ${p.size?.[2] ?? null}, ${p.tris}, ${p.down}, ${tx.json(p.feats as never)}, ${p.preset.preset}, ${p.preset.rule},
          ${FIT_DEFAULTS[p.elem]?.scale ?? null}, ${FIT_DEFAULTS[p.elem]?.note ?? ""}, ${NO_BRIM.has(p.elem)}, ${HOLE_DEFAULTS[p.elem] ?? 0})
        on conflict (project_id, elem) do update set n = excluded.n, colour = excluded.colour, qty = excluded.qty, page = excluded.page,
          steps = excluded.steps, confidence = excluded.confidence, stl = excluded.stl, vol_mm3 = excluded.vol_mm3,
          size_x = excluded.size_x, size_y = excluded.size_y, size_z = excluded.size_z, tris = excluded.tris, down = excluded.down,
          features = excluded.features, preset_auto = excluded.preset_auto, preset_rule = excluded.preset_rule`;
    }
    await tx`delete from unprintable_parts where project_id = ${projectId}`;
    for (const e of unprintable) await tx`insert into unprintable_parts (project_id, elem) values (${projectId}, ${e}) on conflict do nothing`;

    const known = new Set(parts.map((p) => p.elem));
    const files: [string, "strength" | "standard"][] = [
      ["strength_250_300.json", "strength"],
      ["standard_250_300.json", "standard"],
      ["strength_200.json", "strength"],
      // Re-sliced in the orientation Parsec prints in (tools/profiles/reslice.ts); loaded last so it wins.
      ["oriented_250.json", "strength"],
    ];
    for (const [file, defaultPreset] of files) {
      const path = join(seedDir, file);
      if (!existsSync(path)) continue;
      const data = JSON.parse(readFileSync(path, "utf8")) as (SliceRow & { preset?: "strength" | "standard" })[];
      for (const s of data) {
        if (s.g === undefined || s.sec === undefined || !known.has(s.elem)) continue;
        await tx`insert into part_slices (project_id, elem, scale, preset, grams, seconds)
          values (${projectId}, ${s.elem}, ${s.scale}, ${s.preset ?? defaultPreset}, ${s.g}, ${s.sec})
          on conflict (project_id, elem, model, scale, preset) do update set grams = excluded.grams, seconds = excluded.seconds`;
      }
    }
  });
  const [{ pieces }] = await sql<{ pieces: number }[]>`select coalesce(sum(qty), 0)::int as pieces from parts where project_id = ${projectId}`;
  log(`[import] ${parts.length} parts, ${pieces} pieces, ${measured} STLs measured, ${unprintable.length} without STL`);
  return { parts: parts.length, pieces, measured, unprintable: unprintable.length };
}
