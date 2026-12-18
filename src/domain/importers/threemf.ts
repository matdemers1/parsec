import { createHash } from "node:crypto";
import { basename, join } from "node:path";
import { strFromU8, strToU8, unzipSync } from "fflate";
import { projectDirs } from "../projects.ts";
import { writeStl } from "../stl.ts";
import { addGeneratedFile } from "../uploads.ts";
import { type Material, isLegacy, materialName } from "../materials.ts";
import { soup } from "../meshtools.ts";
import { openZip } from "../zipread.ts";
import { readPieces, type PlacedPiece } from "./bambu3mf.ts";
import { keyFor, type ImportedPart, type Importer, type ManifestFilament } from "./types.ts";

/**
 * A 3MF (PARSEC-T-6.4): every distinct object becomes a part (its mesh written out as an STL), its quantity is how many
 * times the build places it (copies that are separate objects with the same mesh count as one part), and a Bambu
 * project's plates become sections. Works for plain 3MFs and Bambu/Prusa projects
 * whose objects are components in separate model files.
 */

const attr = (tag: string, name: string) => new RegExp(`\\b${name.replace(":", "\\:")}="([^"]*)"`).exec(tag)?.[1];

/** 3MF row-vector transform (12 numbers) applied to a point. */
function transform(m: number[] | null, x: number, y: number, z: number): [number, number, number] {
  if (!m) return [x, y, z];
  return [x * m[0] + y * m[3] + z * m[6] + m[9], x * m[1] + y * m[4] + z * m[7] + m[10], x * m[2] + y * m[5] + z * m[8] + m[11]];
}
const parseMatrix = (s: string | undefined) => (s ? s.trim().split(/\s+/).map(Number) : null);
/** m2 after m1 (row vectors: p · m1 · m2). */
function compose(m1: number[] | null, m2: number[] | null): number[] | null {
  if (!m1) return m2;
  if (!m2) return m1;
  const a = (r: number, c: number) => (r < 3 ? m1[r * 3 + c] : m1[9 + c]);
  const b = (r: number, c: number) => m2[r * 3 + c];
  const out: number[] = [];
  for (let r = 0; r < 4; r++) for (let c = 0; c < 3; c++) out.push(a(r, 0) * b(0, c) + a(r, 1) * b(1, c) + a(r, 2) * b(2, c) + (r === 3 ? m2[9 + c] : 0));
  return out;
}

interface ObjectDef {
  name: string;
  mesh?: Float32Array;
  components: { path: string; id: string; m: number[] | null }[];
}

function readModel(xml: string): Map<string, ObjectDef> {
  const out = new Map<string, ObjectDef>();
  for (const m of xml.matchAll(/<object\b([^>]*)>([\s\S]*?)<\/object>/g)) {
    const id = attr(m[1], "id")!;
    const name = attr(m[1], "name") ?? "";
    const body = m[2];
    const def: ObjectDef = { name, components: [] };
    // One tag at a time into flat arrays: a Bambu tray's mesh is half a million triangles in a 50 MB file.
    const verts: number[] = [];
    for (const v of body.matchAll(/<vertex\b([^>]*)\/>/g)) verts.push(Number(attr(v[1], "x")), Number(attr(v[1], "y")), Number(attr(v[1], "z")));
    if (verts.length) {
      const idx: number[] = [];
      for (const tr of body.matchAll(/<triangle\b([^>]*)\/>/g)) idx.push(Number(attr(tr[1], "v1")), Number(attr(tr[1], "v2")), Number(attr(tr[1], "v3")));
      const t = new Float32Array(idx.length * 3);
      idx.forEach((v, i) => {
        t[i * 3] = verts[v * 3];
        t[i * 3 + 1] = verts[v * 3 + 1];
        t[i * 3 + 2] = verts[v * 3 + 2];
      });
      def.mesh = t;
    }
    for (const c of body.matchAll(/<component\b([^>]*)\/>/g)) def.components.push({ path: attr(c[1], "p:path") ?? "", id: attr(c[1], "objectid")!, m: parseMatrix(attr(c[1], "transform")) });
    out.set(id, def);
  }
  return out;
}

/** Every triangle of an object, components flattened, in the object's own frame. */
function flatten(files: Record<string, Uint8Array>, models: Map<string, Map<string, ObjectDef>>, path: string, id: string, m: number[] | null, out: number[], depth = 0) {
  if (depth > 8) return;
  let model = models.get(path);
  if (!model) {
    const raw = files[path.replace(/^\//, "")];
    if (!raw) return;
    model = readModel(strFromU8(raw));
    models.set(path, model);
  }
  const def = model.get(id);
  if (!def) return;
  if (def.mesh) for (let i = 0; i < def.mesh.length; i += 3) out.push(...transform(m, def.mesh[i], def.mesh[i + 1], def.mesh[i + 2]));
  for (const c of def.components) flatten(files, models, c.path || path, c.id, compose(c.m, m), out, depth + 1);
}

export interface ThreemfObject {
  id: string;
  name: string;
  /** Times the build places it (unprintable items left out). */
  qty: number;
  /** Its Bambu/Orca plate, if the file says. */
  plate: number | null;
  /** Every triangle in the object's own frame, components flattened. */
  mesh: Float32Array;
  /** The first build item's transform: how the object sits on the plate. */
  placed: number[] | null;
}

/** Every placed object of a 3MF, and its metadata (Title, Designer, License…). Objects without a mesh are skipped. */
export function read3mf(raw: Uint8Array): { meta: Record<string, string>; objects: ThreemfObject[]; missing: string[] } | null {
  const files = unzipSync(raw, { filter: (f) => /\.(model|config)$/i.test(f.name) && f.originalSize < 512 * 2 ** 20 });
  const main = files["3D/3dmodel.model"];
  if (!main) return null;
  const mainXml = strFromU8(main);
  const models = new Map<string, Map<string, ObjectDef>>([["/3D/3dmodel.model", readModel(mainXml)]]);
  const meta: Record<string, string> = {};
  for (const m of mainXml.matchAll(/<metadata name="([^"]+)">([^<]*)<\/metadata>/g)) meta[m[1]] = unescape(m[2]);
  // Build items: how many times each object is placed.
  const count = new Map<string, number>();
  const placed = new Map<string, number[] | null>();
  for (const it of mainXml.matchAll(/<item\b([^>]*)\/>/g)) {
    const id = attr(it[1], "objectid")!;
    if (attr(it[1], "printable") === "0") continue;
    count.set(id, (count.get(id) ?? 0) + 1);
    if (!placed.has(id)) placed.set(id, parseMatrix(attr(it[1], "transform")));
  }
  // Bambu/Orca projects: which plate each object sits on, and its name.
  const plateOf = new Map<string, number>();
  const nameOf = new Map<string, string>();
  const settings = files["Metadata/model_settings.config"];
  if (settings) {
    const xml = strFromU8(settings);
    for (const o of xml.matchAll(/<object id="(\d+)">([\s\S]*?)<\/object>/g)) {
      const n = /<metadata key="name" value="([^"]*)"/.exec(o[2])?.[1];
      if (n) nameOf.set(o[1], unescape(n));
    }
    for (const p of xml.matchAll(/<plate>([\s\S]*?)<\/plate>/g)) {
      const plate = Number(/<metadata key="plater_id" value="(\d+)"/.exec(p[1])?.[1] ?? 0);
      for (const oi of p[1].matchAll(/<metadata key="object_id" value="(\d+)"/g)) plateOf.set(oi[1], plate);
    }
  }
  const objects: ThreemfObject[] = [];
  const missing: string[] = [];
  for (const [id, qty] of count) {
    const tris: number[] = [];
    flatten(files, models, "/3D/3dmodel.model", id, null, tris);
    if (!tris.length) {
      missing.push(id);
      continue;
    }
    const name = nameOf.get(id) || models.get("/3D/3dmodel.model")!.get(id)?.name || `object ${id}`;
    objects.push({ id, name, qty, plate: plateOf.get(id) ?? null, mesh: Float32Array.from(tris), placed: placed.get(id) ?? null });
  }
  return { meta, objects, missing };
}

const unescape = (s: string) => s.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'").replace(/&amp;/g, "&");

/** A mesh as its transform's rotation leaves it (the translation is dropped: callers put it on the bed themselves). */
export function rotated(t: Float32Array, m: number[] | null): Float32Array {
  if (!m) return t;
  const out = new Float32Array(t.length);
  for (let i = 0; i < t.length; i += 3) out.set(transform([...m.slice(0, 9), 0, 0, 0], t[i], t[i + 1], t[i + 2]), i);
  return out;
}

/** sRGB #RRGGBB to CIE L*a*b* (D65). */
function lab(hex: string): [number, number, number] {
  const lin = [1, 3, 5].map((i) => {
    const c = parseInt(hex.slice(i, i + 2), 16) / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  const xyz = [
    (0.4124 * lin[0] + 0.3576 * lin[1] + 0.1805 * lin[2]) / 0.95047,
    0.2126 * lin[0] + 0.7152 * lin[1] + 0.0722 * lin[2],
    (0.0193 * lin[0] + 0.1192 * lin[1] + 0.9505 * lin[2]) / 1.08883,
  ].map((v) => (v > 0.008856 ? Math.cbrt(v) : 7.787 * v + 16 / 116));
  return [116 * xyz[1] - 16, 500 * (xyz[0] - xyz[1]), 200 * (xyz[1] - xyz[2])];
}

/** How far apart two colours look (CIEDE2000 ΔE): about 2 is just noticeable, over 10 is plainly another colour. */
export function colourDistance(x: string, y: string): number {
  const [L1, a1, b1] = lab(x), [L2, a2, b2] = lab(y);
  const rad = Math.PI / 180;
  const C1 = Math.hypot(a1, b1), C2 = Math.hypot(a2, b2), Cm = (C1 + C2) / 2;
  const G = 0.5 * (1 - Math.sqrt(Cm ** 7 / (Cm ** 7 + 25 ** 7)));
  const a1p = (1 + G) * a1, a2p = (1 + G) * a2;
  const C1p = Math.hypot(a1p, b1), C2p = Math.hypot(a2p, b2);
  const h = (b: number, a: number) => (b === 0 && a === 0 ? 0 : (Math.atan2(b, a) / rad + 360) % 360);
  const h1 = h(b1, a1p), h2 = h(b2, a2p);
  const dL = L2 - L1, dC = C2p - C1p;
  let dh = h2 - h1;
  if (C1p * C2p === 0) dh = 0;
  else if (dh > 180) dh -= 360;
  else if (dh < -180) dh += 360;
  const dH = 2 * Math.sqrt(C1p * C2p) * Math.sin((dh / 2) * rad);
  const Lm = (L1 + L2) / 2, Cmp = (C1p + C2p) / 2;
  let hm = h1 + h2;
  if (C1p * C2p !== 0) hm = Math.abs(h1 - h2) > 180 ? (h1 + h2 + (h1 + h2 < 360 ? 360 : -360)) / 2 : (h1 + h2) / 2;
  const T = 1 - 0.17 * Math.cos((hm - 30) * rad) + 0.24 * Math.cos(2 * hm * rad) + 0.32 * Math.cos((3 * hm + 6) * rad) - 0.2 * Math.cos((4 * hm - 63) * rad);
  const SL = 1 + (0.015 * (Lm - 50) ** 2) / Math.sqrt(20 + (Lm - 50) ** 2), SC = 1 + 0.045 * Cmp, SH = 1 + 0.015 * Cmp * T;
  const RT = -2 * Math.sqrt(Cmp ** 7 / (Cmp ** 7 + 25 ** 7)) * Math.sin(60 * Math.exp(-(((hm - 275) / 25) ** 2)) * rad);
  return Math.sqrt((dL / SL) ** 2 + (dC / SC) ** 2 + (dH / SH) ** 2 + RT * (dC / SC) * (dH / SH));
}

/** Over this ΔE the import says which filament stood in for a colour. */
export const COLOUR_WARN = 10;

/** The filament of `material` that looks nearest a colour (#RRGGBB), and how far off it is (ΔE). */
export function nearestFilament(hex: string, filaments: ManifestFilament[], material: Material): { code: string; name: string; hex: string; distance: number } | null {
  let best: { code: string; name: string; hex: string; distance: number } | null = null;
  for (const f of filaments) {
    if ((f.material ?? "pla-basic") !== material || !f.hex) continue;
    const d = colourDistance(hex, f.hex);
    if (!best || d < best.distance) best = { code: f.code, name: f.name, hex: f.hex, distance: d };
  }
  return best;
}

/** Names a tool made up ("body.obj_3_A" after a cut, "object 12") say less than the plate the piece sits on. */
const madeUp = (name: string) => /\.(stl|obj|step|stp|3mf|amf)_/i.test(name) || /^object \d+$/i.test(name) || !name.trim();
/** A bare file name ("brust.obj"): the plate's name reads better when the piece has the plate to itself. */
const fileName = (name: string) => /\.(stl|obj|step|stp|3mf|amf)$/i.test(name);

export const threemfImporter: Importer = {
  id: "3mf",
  label: "3MF project",
  pick: (paths) => paths.filter((p) => /\.3mf$/i.test(p)),
  async read(ctx, paths) {
    const warnings: string[] = [];
    const parts: (ImportedPart & { plate: number })[] = [];
    for (const file of paths) {
      let zip;
      try {
        zip = openZip(join(projectDirs(ctx.project).files, file));
      } catch (e) {
        warnings.push(`${file}: ${(e as Error).message}`);
        continue;
      }
      const stem = file.replace(/\.3mf$/i, "");
      const pieces: { piece: Omit<PlacedPiece, "mesh" | "cutter">; stl: string; cutterStl?: string; hash: string; paint?: string }[] = [];
      let title: string | undefined;
      try {
        const it = readPieces(zip);
        for (let r = await it.next(); ; r = await it.next()) {
          if (r.done) {
            warnings.push(...r.value.warnings.map((w) => `${file}: ${w}`));
            title = (r.value.meta.Title ?? "").trim();
            break;
          }
          const { mesh, cutter, ...piece } = r.value;
          const paintJson = piece.paint ? JSON.stringify(piece.paint) : null;
          const hash = createHash("sha256")
            .update(new Uint8Array(mesh.v.buffer, mesh.v.byteOffset, mesh.v.byteLength))
            .update(new Uint8Array(mesh.t.buffer, mesh.t.byteOffset, mesh.t.byteLength))
            .update(paintJson ? `${paintJson}${piece.palette!.join()}` : "")
            .digest("hex");
          const safe = (piece.name || `object ${piece.id}`).replace(/\.(stl|obj|step|3mf)$/i, "").replace(/[^\w .-]+/g, "_").slice(0, 100);
          const stl = await addGeneratedFile(ctx.sql, ctx.project, ctx.userId, `${stem}/${safe}-${piece.id}.stl`, writeStl(soup(mesh), safe));
          const cutterStl = cutter ? await addGeneratedFile(ctx.sql, ctx.project, ctx.userId, `${stem}/cutters/${safe}-${piece.id}.stl`, writeStl(soup(cutter), `${safe} cutter`)) : undefined;
          // Painted triangles go beside the STL, by triangle index (PARSEC-T-22.4).
          const paint = paintJson ? await addGeneratedFile(ctx.sql, ctx.project, ctx.userId, `${stem}/paint/${safe}-${piece.id}.paint.json`, strToU8(paintJson)) : undefined;
          pieces.push({ piece, stl, cutterStl, hash, paint });
        }
      } catch (e) {
        warnings.push(`${file}: ${(e as Error).message}`);
        continue;
      } finally {
        zip.close();
      }
      // A plate named after the file's title (as Parsec's own plate files are) is as good as unnamed.
      for (const { piece } of pieces) if (piece.plate && title && piece.plate.name === title) piece.plate = { ...piece.plate, name: "" };
      const onPlate = new Map<number, number>();
      for (const { piece } of pieces) if (piece.plate) onPlate.set(piece.plate.plate, (onPlate.get(piece.plate.plate) ?? 0) + 1);
      const nth = new Map<number, number>();
      const far = new Map<string, { f: { name: string; hex: string }; pieces: string[] }>();
      const byMesh = new Map<string, ImportedPart>();
      for (const { piece, stl, cutterStl, hash, paint } of [...pieces].sort((a, b) => (a.piece.plate?.plate ?? 0) - (b.piece.plate?.plate ?? 0) || Number(a.piece.id) - Number(b.piece.id))) {
        const plate = piece.plate;
        const section = plate ? (plate.name ? `Plate ${plate.plate}: ${plate.name}` : `${basename(stem)} plate ${plate.plate}`) : basename(stem);
        let name = piece.name.replace(/\.(stl|obj|step|3mf)$/i, "");
        const alone = (onPlate.get(plate?.plate ?? -1) ?? 0) === 1;
        if (plate?.name && (madeUp(piece.name) || (alone && fileName(piece.name)))) {
          const i = (nth.get(plate.plate) ?? 0) + 1;
          nth.set(plate.plate, i);
          name = (onPlate.get(plate.plate) ?? 1) > 1 ? `${plate.name} ${i}` : plate.name;
        }
        const same = byMesh.get(hash + section);
        if (same) {
          same.qty += piece.qty;
          continue;
        }
        let filament: string | undefined;
        if (piece.colour) {
          const f = nearestFilament(piece.colour, ctx.filaments, ctx.material);
          // A material with no Bambu colour list takes the file's own colour when nothing close is there (imports.ts adds it).
          if (f && (isLegacy(ctx.material) || f.distance <= COLOUR_WARN)) {
            filament = f.code;
            if (f.distance > COLOUR_WARN) far.set(piece.colour, { f, pieces: [...(far.get(piece.colour)?.pieces ?? []), name] });
          }
        }
        for (const n of piece.notes) warnings.push(`${name}: ${n}`);
        const part: ImportedPart & { plate: number } = {
          key: keyFor(`${stem}/${name}-${piece.id}`),
          name: name.slice(0, 120),
          stl,
          qty: piece.qty,
          section,
          filament,
          ...(piece.colour ? { sourceColour: piece.colour.slice(0, 7).toUpperCase() } : {}),
          plate: plate?.plate ?? 0,
          ...(piece.laidOut ? { down: "-z" as const, fixedDown: true } : {}),
          ...(piece.supports !== null ? { supports: piece.supports } : {}),
          ...(piece.noBrim ? { noBrim: true } : {}),
          ...(cutterStl ? { cutterStl } : {}),
          ...(paint && piece.palette ? { paint, palette: piece.palette } : {}),
        };
        byMesh.set(hash + section, part);
        parts.push(part);
      }
      for (const [colour, { f, pieces: names }] of far)
        warnings.push(
          `${colour} has no close ${materialName(ctx.material)}; ${names.length === 1 ? names[0] : `${names.length} pieces (${names.slice(0, 3).join(", ")}${names.length > 3 ? "…" : ""})`} will print in ${f.name} (${f.hex}): change it if another suits better`,
        );
    }
    return { parts: parts.map(({ plate: _plate, ...p }) => p), warnings };
  },
};
