import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { basename, join } from "node:path";
import { strFromU8, unzipSync } from "fflate";
import { projectDirs } from "../projects.ts";
import { writeStl } from "../stl.ts";
import { addGeneratedFile } from "../uploads.ts";
import { keyFor, type ImportedPart, type Importer } from "./types.ts";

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

export const threemfImporter: Importer = {
  id: "3mf",
  label: "3MF project",
  pick: (paths) => paths.filter((p) => /\.3mf$/i.test(p)),
  async read(ctx, paths) {
    const warnings: string[] = [];
    const parts: ImportedPart[] = [];
    for (const file of paths) {
      const r = read3mf(readFileSync(join(projectDirs(ctx.project).files, file)));
      if (!r) {
        warnings.push(`${file}: no 3D/3dmodel.model inside; not a 3MF?`);
        continue;
      }
      for (const id of r.missing) warnings.push(`${file}: object ${id} has no mesh; skipped`);
      const stem = file.replace(/\.3mf$/i, "");
      const byMesh = new Map<string, ImportedPart>();
      for (const o of r.objects) {
        const section = o.plate !== null ? `${basename(stem)} plate ${o.plate}` : basename(stem);
        const hash = createHash("sha256").update(new Uint8Array(o.mesh.buffer)).digest("hex") + section;
        const same = byMesh.get(hash);
        if (same) {
          same.qty += o.qty;
          continue;
        }
        const name = o.name.replace(/\.(stl|obj|step|3mf)$/i, "").slice(0, 120);
        const stl = await addGeneratedFile(ctx.sql, ctx.project, ctx.userId, `${stem}/${name.replace(/[^\w .-]+/g, "_")}.stl`, writeStl(o.mesh, name));
        const part = { key: keyFor(`${stem}/${name}-${o.id}`), name, stl, qty: o.qty, section };
        byMesh.set(hash, part);
        parts.push(part);
      }
    }
    return { parts, warnings };
  },
};
