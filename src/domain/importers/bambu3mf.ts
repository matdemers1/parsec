import { compose, growF, growU, join, thin, tightestTurn, turnAndSettle, type Matrix, type Mesh } from "../meshtools.ts";
import type { ZipSource } from "../zipread.ts";

/**
 * Reading a 3MF into placed pieces, a model file at a time (PARSEC-T-6.4). Bambu Studio and Orca projects
 * (Metadata/model_settings.config) carry more than meshes, and the import keeps it:
 * - each piece as the designer laid it on the plate (the build item's rotation), so it prints that way up;
 * - its colour (the object's extruder, matched to a filament later), supports and brim;
 * - negative parts (a cut connector's hole) as a cutter mesh beside the piece, written back as a Bambu negative part;
 * - the plate it sat on, by name.
 * Plain 3MFs give each object in its own frame, for the import to orient as it does STLs.
 * Memory stays near one object's mesh: files are inflated as they stream, meshes go into flat typed arrays, and a file's
 * meshes are dropped once every piece using them is done.
 */

interface Component {
  path: string;
  id: string;
  m: Matrix | null;
}
interface ObjectDef {
  name: string;
  mesh?: Mesh;
  components: Component[];
}
interface Item {
  id: string;
  m: Matrix | null;
}
export interface ParsedModel {
  objects: Map<string, ObjectDef>;
  items: Item[];
  meta: Record<string, string>;
  /** Some triangles carry painted colours (paint_color), which a one-colour part can't keep. */
  painted: boolean;
}

const unescapeXml = (s: string) => s.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'").replace(/&amp;/g, "&");
/** An attribute's value from a tag's attribute text. */
function attr(s: string, name: string): string | undefined {
  const i = s.indexOf(` ${name}="`);
  if (i < 0) return undefined;
  const from = i + name.length + 3;
  return s.slice(from, s.indexOf('"', from));
}
const matrix = (s: string | undefined): Matrix | null => (s ? s.trim().split(/\s+/).map(Number) : null);

/** One model file, tag by tag as it streams in. */
export async function parseModel(chunks: AsyncIterable<string>, path: string): Promise<ParsedModel> {
  const objects = new Map<string, ObjectDef>();
  const items: Item[] = [];
  const meta: Record<string, string> = {};
  let painted = false;
  let cur: { id: string; def: ObjectDef; v: ReturnType<typeof growF>; t: ReturnType<typeof growU> } | null = null;
  const tag = /<(\/?)([A-Za-z:]+)([^>]*)>([^<]*)/g;
  const handle = (region: string) => {
    tag.lastIndex = 0;
    for (let m = tag.exec(region); m; m = tag.exec(region)) {
      const [, close, name, a, text] = m;
      if (name === "vertex" && cur) {
        cur.v.push(Number(attr(a, "x")));
        cur.v.push(Number(attr(a, "y")));
        cur.v.push(Number(attr(a, "z")));
      } else if (name === "triangle" && cur) {
        cur.t.push(Number(attr(a, "v1")));
        cur.t.push(Number(attr(a, "v2")));
        cur.t.push(Number(attr(a, "v3")));
        if (!painted && a.includes("paint_color=")) painted = true;
      } else if (name === "object") {
        if (close) {
          if (cur) {
            if (cur.t.n) cur.def.mesh = { v: cur.v.done(), t: cur.t.done() };
            objects.set(cur.id, cur.def);
          }
          cur = null;
        } else {
          const id = attr(a, "id")!;
          cur = { id, def: { name: unescapeXml(attr(a, "name") ?? ""), components: [] }, v: growF(), t: growU() };
          if (a.trimEnd().endsWith("/")) {
            objects.set(id, cur.def);
            cur = null;
          }
        }
      } else if (name === "component" && cur) {
        cur.def.components.push({ path: attr(a, "p:path") ?? path, id: attr(a, "objectid")!, m: matrix(attr(a, "transform")) });
      } else if (name === "item" && !close) {
        if (attr(a, "printable") !== "0") items.push({ id: attr(a, "objectid")!, m: matrix(attr(a, "transform")) });
      } else if (name === "metadata" && !close && !cur) {
        const key = attr(a, "name");
        if (key) meta[key] = unescapeXml(text);
      }
    }
  };
  let carry = "";
  for await (const chunk of chunks) {
    const buf = carry + chunk;
    const cut = buf.lastIndexOf("<");
    if (cut <= 0) {
      carry = buf;
      continue;
    }
    handle(buf.slice(0, cut));
    carry = buf.slice(cut);
  }
  handle(carry + "<");
  return { objects, items, meta, painted };
}

/** What Bambu Studio's model_settings.config says about each object and plate. */
export interface BambuSettings {
  objects: Map<string, { name: string; extruder: number | null; meta: Record<string, string>; parts: Map<string, { subtype: string; extruder: number | null }> }>;
  plates: Map<string, { plate: number; name: string }>;
}

export function parseModelSettings(xml: string): BambuSettings {
  const objects: BambuSettings["objects"] = new Map();
  for (const o of xml.matchAll(/<object id="(\d+)">([\s\S]*?)<\/object>/g)) {
    const [head, ...partBlocks] = o[2].split(/<part\b/);
    const meta: Record<string, string> = {};
    for (const m of head.matchAll(/<metadata key="([^"]+)" value="([^"]*)"/g)) meta[m[1]] = unescapeXml(m[2]);
    const parts = new Map<string, { subtype: string; extruder: number | null }>();
    for (const p of partBlocks) {
      const id = /^\s*id="(\d+)"/.exec(p)?.[1];
      if (!id) continue;
      const ex = /<metadata key="extruder" value="(\d+)"/.exec(p)?.[1];
      parts.set(id, { subtype: /subtype="([^"]+)"/.exec(p)?.[1] ?? "normal_part", extruder: ex ? Number(ex) : null });
    }
    objects.set(o[1], { name: meta.name ?? "", extruder: meta.extruder ? Number(meta.extruder) : null, meta, parts });
  }
  const plates: BambuSettings["plates"] = new Map();
  for (const p of xml.matchAll(/<plate>([\s\S]*?)<\/plate>/g)) {
    const plate = Number(/<metadata key="plater_id" value="(\d+)"/.exec(p[1])?.[1] ?? 0);
    const name = unescapeXml(/<metadata key="plater_name" value="([^"]*)"/.exec(p[1])?.[1] ?? "").trim();
    for (const oi of p[1].matchAll(/<metadata key="object_id" value="(\d+)"/g)) plates.set(oi[1], { plate, name });
  }
  return { objects, plates };
}

export interface PlacedPiece {
  /** The object's id in the 3MF. */
  id: string;
  name: string;
  /** Times the build places it. */
  qty: number;
  plate: { plate: number; name: string } | null;
  mesh: Mesh;
  /** Negative parts, in the mesh's frame. */
  cutter: Mesh | null;
  /** True for Bambu/Orca projects: the mesh is as laid on the plate (Z up, turned to its tightest footprint). */
  laidOut: boolean;
  /** The object's filament colour (#RRGGBB), from its extruder. */
  colour: string | null;
  supports: boolean | null;
  noBrim: boolean;
  triangles: { before: number; after: number; cell: number | null; error: { rms: number; worst: number } | null };
  notes: string[];
}

/** Triangles a piece keeps before it's thinned (a 0.4 mm nozzle can't show more on a desk-sized part). */
export const PIECE_TRIS = Number(process.env.IMPORT_MAX_TRIS ?? 600_000);

/** Every placed piece of a 3MF, one at a time. */
export async function* readPieces(zip: ZipSource, budget = PIECE_TRIS): AsyncGenerator<PlacedPiece, { meta: Record<string, string>; warnings: string[] }> {
  const mainPath = zip.names.includes("3D/3dmodel.model") ? "3D/3dmodel.model" : zip.names.find((n) => /^3D\/[^/]+\.model$/i.test(n));
  if (!mainPath) throw new Error("no 3D/3dmodel.model inside; not a 3MF?");
  const warnings: string[] = [];
  const main = await parseModel(zip.chunks(mainPath), `/${mainPath}`);
  const settingsXml = await zip.text("Metadata/model_settings.config");
  const settings = settingsXml ? parseModelSettings(settingsXml) : null;
  let project: Record<string, unknown> = {};
  try {
    project = JSON.parse((await zip.text("Metadata/project_settings.config")) ?? "{}");
  } catch {
    // Not a Bambu project's settings: no colours or supports to carry over.
  }
  const colours = Array.isArray(project.filament_colour) ? (project.filament_colour as string[]) : [];
  const projectSupports = project.enable_support === "1" || project.enable_support === true;
  const projectNoBrim = project.brim_type === "no_brim";
  const laidOut = settings !== null;

  // Which files each placed object needs; files are parsed as needed and dropped once nothing left needs them.
  const models = new Map<string, ParsedModel>([[`/${mainPath}`, main]]);
  const placements = new Map<string, Item[]>();
  for (const it of main.items) placements.set(it.id, [...(placements.get(it.id) ?? []), it]);
  const filesOf = (id: string) => [...new Set((main.objects.get(id)?.components ?? []).map((c) => c.path))];
  const order = [...placements.keys()].sort((a, b) => (filesOf(a)[0] ?? "").localeCompare(filesOf(b)[0] ?? ""));
  const remaining = new Map<string, number>();
  for (const id of order) for (const f of filesOf(id)) remaining.set(f, (remaining.get(f) ?? 0) + 1);
  const load = async (path: string) => {
    let m = models.get(path);
    if (!m) {
      const name = path.replace(/^\//, "");
      if (!zip.names.includes(name)) return null;
      m = await parseModel(zip.chunks(name), path);
      models.set(path, m);
      if (m.painted) main.painted = true;
    }
    return m;
  };
  // Leaves of an object: every mesh under it, with the matrix that places it in the object's frame.
  const leaves = async (path: string, id: string, m: Matrix | null, depth: number, out: { mesh: Mesh; m: Matrix | null; top: string }[], top: string | null) => {
    if (depth > 8) return;
    const model = await load(path);
    const def = model?.objects.get(id);
    if (!def) return;
    if (def.mesh) out.push({ mesh: def.mesh, m, top: top ?? id });
    for (const c of def.components) await leaves(c.path, c.id, compose(c.m, m), depth + 1, out, top ?? (depth === 0 ? c.id : null));
  };

  for (const id of order) {
    const items = placements.get(id)!;
    const info = settings?.objects.get(id);
    const out: { mesh: Mesh; m: Matrix | null; top: string }[] = [];
    await leaves(`/${mainPath}`, id, null, 0, out, null);
    const notes: string[] = [];
    const body = out.filter((l) => (info?.parts.get(l.top)?.subtype ?? "normal_part") === "normal_part");
    const negatives = out.filter((l) => info?.parts.get(l.top)?.subtype === "negative_part");
    const skipped = out.length - body.length - negatives.length;
    if (skipped) notes.push(`${skipped} modifier or support part${skipped > 1 ? "s" : ""} left out`);
    const place = laidOut ? items[0].m : null;
    const at = (l: (typeof out)[number]) => ({ mesh: l.mesh, m: place ? compose(l.m, [...place.slice(0, 9), 0, 0, 0]) : l.m });
    let mesh = body.length ? join(body.map(at)) : null;
    let cutter = negatives.length ? join(negatives.map(at)) : null;
    // The joined copies are all that's needed now: let the file's meshes go before thinning.
    out.length = 0;
    body.length = 0;
    negatives.length = 0;
    for (const f of filesOf(id)) {
      const n = (remaining.get(f) ?? 1) - 1;
      remaining.set(f, n);
      if (n <= 0 && f !== `/${mainPath}`) models.delete(f);
    }
    if (!mesh || mesh.t.length === 0) {
      warnings.push(`object ${id}${info?.name ? ` (${info.name})` : ""} has no mesh; skipped`);
      continue;
    }
    if (laidOut) turnAndSettle(mesh, tightestTurn(mesh.v), cutter ? [cutter] : []);
    const before = mesh.t.length / 3;
    const thinned = thin(mesh, budget);
    mesh = thinned.mesh;
    if (thinned.cell)
      notes.push(
        `thinned from ${before.toLocaleString("en-US")} to ${(mesh.t.length / 3).toLocaleString("en-US")} triangles (${thinned.cell} mm cells; surface within ${thinned.error!.rms.toFixed(3)} mm on average, ${thinned.error!.worst.toFixed(2)} mm at worst)`,
      );
    if (cutter && cutter.t.length / 3 > budget) cutter = thin(cutter, budget).mesh;
    // Colour: the object's extruder, unless its parts disagree.
    const partExtruders = [...new Set(body.map((l) => info?.parts.get(l.top)?.extruder ?? info?.extruder ?? null).filter((e): e is number => e !== null))];
    if (partExtruders.length > 1) notes.push(`its parts use ${partExtruders.length} filaments; printed in one`);
    const extruder = partExtruders[0] ?? info?.extruder ?? (laidOut ? 1 : null);
    const colour = extruder && colours[extruder - 1] ? colours[extruder - 1].slice(0, 7).toUpperCase() : null;
    const sup = info?.meta.enable_support;
    yield {
      id,
      name: info?.name || main.objects.get(id)?.name || `object ${id}`,
      qty: items.length,
      plate: settings?.plates.get(id) ?? null,
      mesh,
      cutter,
      laidOut,
      colour,
      supports: laidOut ? (sup !== undefined ? sup === "1" : projectSupports) : null,
      noBrim: (info?.meta.brim_type ?? (projectNoBrim ? "no_brim" : "")) === "no_brim",
      triangles: { before, after: mesh.t.length / 3, cell: thinned.cell, error: thinned.error },
      notes,
    };
  }
  if (main.painted) warnings.push("some pieces have painted colours; each is printed in its object's colour");
  return { meta: main.meta, warnings };
}
