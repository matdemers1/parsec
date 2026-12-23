import { rmSync } from "node:fs";
import { basename, join } from "node:path";
import type { Sql } from "../db/index.ts";
import { stlPath } from "./assets.ts";
import { falconImporter } from "./importers/falcon.ts";
import { folderImporter } from "./importers/folder.ts";
import { threemfImporter } from "./importers/threemf.ts";
import type { ImportedPart, Importer, ManifestFilament } from "./importers/types.ts";
import { defaultFilament, ensureColour, isLegacy, materialName, scopedColour } from "./materials.ts";
import { nearestFilament } from "./importers/threemf.ts";
import { COLOUR_WARN } from "../shared/colour.ts";
import { zipImporter } from "./importers/zip.ts";
import { Forbidden, NotFound, projectById, projectDirs, type Project } from "./projects.ts";
import { registerWork, runWork } from "../work/jobs.ts";
import { replan } from "./service.ts";
import { ensureSlices, forgetSlices } from "./slicing.ts";
import { placeImported } from "./steps.ts";
import { bounds, DOWNS, largestFaceDown, readStl, volume, type Down } from "./stl.ts";
import type { Preset } from "./settings.ts";
import { BRAND } from "../brand.ts";

/**
 * The import pipeline (PARSEC-REQ-022, PARSEC-T-6.3). An importer reads the chosen files into a part list; each part
 * is measured and auto-oriented (largest flat face down) and lands as a *draft* part (parts.import_id set): the planner
 * ignores drafts, but the slice queue doesn't, so the review screen fills in with grams and hours sliced on Nebula
 * while the user fixes names, quantities, presets, filament and orientation. Commit makes them real and re-plans;
 * discard deletes them.
 */

export const IMPORTERS: Importer[] = [threemfImporter, zipImporter, folderImporter, falconImporter];


/** Where an import's models came from (PARSEC-T-12.2): a model page, its designer and license, for credit. */
export interface ImportSource {
  url: string;
  title?: string;
  designer?: string;
  license?: string;
}

/** An import sent through a drop-off link (PARSEC-REQ-032), with the sender's note. */
export interface SentVia {
  shareLinkId: number;
  note: string;
}

/**
 * Reads files into a draft import. On hosted the reading (a 3MF can be a gigabyte of mesh XML) runs on the worker, off
 * the web's event loop (PARSEC-T-25.3); everywhere else it runs here, as before.
 */
export function createDraft(sql: Sql, project: Project, userId: string | null, paths: string[], source?: ImportSource | null, via?: SentVia): Promise<Draft> {
  return runWork<Draft>(sql, "import", { paths, source: source ?? null, via: via ?? null }, { projectId: project.id, userId });
}
type Draft = Awaited<ReturnType<typeof createDraftNow>>;
registerWork("import", async (sql, job) => {
  const project = await projectById(sql, job.projectId!);
  if (!project) throw new NotFound("that project is gone");
  return createDraftNow(sql, project, job.userId, job.input.paths as string[], job.input.source as ImportSource | null, (job.input.via as SentVia | null) ?? undefined);
});

async function createDraftNow(sql: Sql, project: Project, userId: string | null, paths: string[], source?: ImportSource | null, via?: SentVia) {
  if (project.kind === "falcon") throw new Forbidden("the v1 build imports from Print Order.md (parsec import)");
  const known = new Set((await sql<{ path: string }[]>`select path from project_files where project_id = ${project.id}`).map((r) => r.path));
  const missing = paths.filter((p) => !known.has(p));
  if (missing.length) throw new NotFound(`not in this project's files: ${missing.slice(0, 3).join(", ")}`);
  // Colours land with whoever imports, or the project's owner for a drop-off link (PARSEC-T-22.2).
  const [owner] = await sql<{ user_id: string }[]>`select user_id from project_members where project_id = ${project.id} and role = 'owner' order by created_at limit 1`;
  const colourOwner = userId ?? owner?.user_id ?? null;
  const filaments = await sql<ManifestFilament[]>`
    select code, name, hex, material from filaments
    where owner_id is null or owner_id in (select user_id from project_members where project_id = ${project.id})`;
  const ctx = { sql, project, userId, filaments, material: project.material };
  const parts: ImportedPart[] = [];
  const warnings: string[] = [];
  const used: string[] = [];
  for (const imp of IMPORTERS.filter((i) => i.id !== "falcon")) {
    const mine = imp.pick(paths).filter((p) => !used.includes(p));
    if (!mine.length) continue;
    used.push(...mine);
    const r = await imp.read(ctx, mine, paths);
    parts.push(...r.parts);
    warnings.push(...r.warnings);
  }
  const skipped = paths.filter((p) => !used.includes(p));
  if (skipped.length) warnings.push(`no importer reads ${skipped.join(", ")}`);
  if (!parts.length) throw new Forbidden(["nothing to import", ...warnings].join("; "));

  // Already committed from the same file: leave it be.
  const existing = new Set((await sql<{ stl: string }[]>`select stl from parts where project_id = ${project.id} and import_id is null`).map((r) => r.stl));
  const keys = new Set((await sql<{ elem: string }[]>`select elem from parts where project_id = ${project.id}`).map((r) => r.elem));
  const sections = [...new Set(parts.map((p) => p.section))];
  const [{ n0, page0 }] = await sql<{ n0: number; page0: number }[]>`
    select coalesce(max(n), 0)::int as n0, coalesce(max(page), 0)::int as page0 from parts where project_id = ${project.id}`;
  const [imp] = await sql<{ id: number }[]>`
    insert into imports (project_id, user_id, importer, warnings, source, paths, share_link_id, note)
    values (${project.id}, ${userId}, ${[...new Set(IMPORTERS.filter((i) => i.pick(paths).length).map((i) => i.id))].join("+")}, ${sql.json(warnings)}, ${source ? sql.json(source as never) : null},
      ${paths}, ${via?.shareLinkId ?? null}, ${via?.note ?? ""}) returning id`;
  let n = n0;
  // A part with no colour prints in the material's Black, made if the material has no colours yet.
  let fallback: string | null = null;
  const fallbackColour = async () => (fallback ??= (await defaultFilament(sql, project.material, { projectId: project.id })) ?? (await ensureColour(sql, project.material, "#000000", colourOwner, "Black")));
  for (const p of parts) {
    if (existing.has(p.stl)) {
      warnings.push(`${p.stl} is already in the project, so it was skipped`);
      continue;
    }
    const path = stlPath(projectDirs(project).files, p.stl);
    if (!path) {
      warnings.push(`${p.stl}: file missing`);
      continue;
    }
    let tris;
    try {
      tris = readStl(path);
    } catch {
      warnings.push(`${p.stl}: not an STL ${BRAND.name} can read`);
      continue;
    }
    if (tris.length === 0) {
      warnings.push(`${basename(p.stl)} has no shape in it, so it was skipped`);
      continue;
    }
    // The file's colour, as a colour of the project's material: matched by the importer, else added (PARSEC-T-22.2).
    const filament = p.filament ?? (p.sourceColour ? await ensureColour(sql, project.material, p.sourceColour, colourOwner) : await fallbackColour());
    // A multi-colour piece's other slots (PARSEC-T-22.4): the nearest colour of the material, or the file's own, added.
    let palette: string[] | null = null;
    if (p.palette && p.palette.length > 1 && p.paint) {
      palette = [filament];
      for (const hex of p.palette.slice(1)) {
        const near = nearestFilament(hex, filaments, project.material);
        palette.push(near && (isLegacy(project.material) || near.distance <= COLOUR_WARN) ? near.code : await ensureColour(sql, project.material, hex, colourOwner));
      }
    }
    const b = bounds(tris);
    const down = p.down ?? largestFaceDown(tris, b.size);
    let key = p.key;
    for (let i = 2; keys.has(key); i++) key = `${p.key}-${i}`;
    keys.add(key);
    await sql`
      insert into parts (project_id, import_id, elem, n, name, colour, qty, page, steps, stl, vol_mm3, size_x, size_y, size_z, tris, down, preset_auto, preset_rule, filament_code,
        fixed_down, supports, no_brim, cutter_stl, source_colour, palette, source_palette, paint)
      values (${project.id}, ${imp.id}, ${key}, ${++n}, ${p.name}, '', ${p.qty}, ${page0 + 1 + sections.indexOf(p.section)}, ${p.section}, ${p.stl},
        ${volume(tris)}, ${b.size[0]}, ${b.size[1]}, ${b.size[2]}, ${tris.length / 9}, ${down}, ${p.preset ?? "standard"},
        ${p.preset ? "set by the manifest" : "generic part: Standard unless you pick Strength"}, ${filament},
        ${p.fixedDown ?? false}, ${p.supports ?? false}, ${p.noBrim ?? false}, ${p.cutterStl ?? null}, ${p.sourceColour ?? null},
        ${palette}, ${palette ? p.palette! : null}, ${palette ? p.paint! : null})`;
  }
  await syncColours(sql, project.id);
  await sql`update imports set warnings = ${sql.json(warnings)} where id = ${imp.id}`;
  await ensureSlices(sql, project.id);
  return draft(sql, project, imp.id);
}

/** Generic parts are 'coloured' by their filament's name, so progress by colour reads as progress by filament. */
async function syncColours(sql: Sql, projectId: number) {
  await sql`update parts p set colour = f.name from filaments f where p.project_id = ${projectId} and f.code = p.filament_code and p.colour <> f.name`;
}

export async function draft(sql: Sql, project: Project, id: number) {
  const [imp] = await sql<{ id: number; importer: string; status: string; warnings: string[]; created_at: Date; source: ImportSource | null }[]>`
    select id, importer, status, warnings, created_at, source from imports where id = ${id} and project_id = ${project.id}`;
  if (!imp) throw new NotFound("no such import");
  const parts = await sql<{ elem: string; name: string; qty: number; steps: string; stl: string; size_x: number; size_y: number; size_z: number; down: Down; preset: Preset; filament_code: string }[]>`
    select elem, name, qty, steps, stl, size_x, size_y, size_z, down, coalesce(preset_override, preset_auto) as preset, filament_code
    from parts where project_id = ${project.id} and import_id = ${id} order by n`;
  return { id: imp.id, importer: imp.importer, status: imp.status, warnings: imp.warnings, createdAt: imp.created_at, source: imp.source, elems: parts.map((p) => p.elem) };
}

export interface DraftEdit {
  name?: string;
  qty?: number;
  preset?: Preset;
  filament?: string;
  down?: Down;
  section?: string;
  supports?: boolean;
  noBrim?: boolean;
}

/** Edit a draft part. A new orientation drops its slices and queues new ones. */
export async function editDraftPart(sql: Sql, project: Project, importId: number, elem: string, e: DraftEdit) {
  const [p] = await sql<{ down: Down; supports: boolean; no_brim: boolean }[]>`select down, supports, no_brim from parts where project_id = ${project.id} and import_id = ${importId} and elem = ${elem}`;
  if (!p) throw new NotFound("no such draft part");
  if (e.down && !DOWNS.includes(e.down)) throw new Forbidden("bad orientation");
  if (e.filament) {
    const f = await scopedColour(sql, e.filament, { projectId: project.id }, project.material);
    if (!f) throw new Forbidden(`unknown filament: not a ${materialName(project.material)} colour code`);
  }
  await sql`
    update parts set
      name = coalesce(${e.name ?? null}, name),
      qty = coalesce(${e.qty ?? null}, qty),
      preset_override = coalesce(${e.preset ?? null}, preset_override),
      filament_code = coalesce(${e.filament ?? null}, filament_code),
      palette = case when palette is null or ${e.filament ?? null}::text is null then palette else array_cat(array[${e.filament ?? null}::text], palette[2:]) end,
      down = coalesce(${e.down ?? null}, down),
      fixed_down = fixed_down or ${e.down !== undefined},
      supports = coalesce(${e.supports ?? null}, supports),
      no_brim = coalesce(${e.noBrim ?? null}, no_brim),
      steps = coalesce(${e.section ?? null}, steps)
    where project_id = ${project.id} and elem = ${elem}`;
  if (e.section !== undefined) await renumberSections(sql, project.id, importId);
  if (e.filament) await syncColours(sql, project.id);
  if ((e.down && e.down !== p.down) || (e.supports !== undefined && e.supports !== p.supports) || (e.noBrim !== undefined && e.noBrim !== p.no_brim)) {
    await forgetSlices(sql, project.id, elem);
    await ensureSlices(sql, project.id);
  }
}

/** A colour for some of a draft's pieces: those the file gave `colour` (null: none), the ones named, or all of them. */
export interface DraftFilament {
  code: string;
  colour?: string | null;
  elems?: string[];
  /** With `elems`: which colour of a piece with several, 1 for its main one. */
  slot?: number;
}

/**
 * Sets filaments on a draft (PARSEC-T-42.1). Only the draft's pieces change and nothing is planned, so a project
 * somebody is adding files to stays as it is until they do. One colour for everything also drops what was painted on.
 */
export async function setDraftFilaments(sql: Sql, project: Project, importId: number, changes: DraftFilament[]) {
  const names = new Map<string, string>();
  for (const { code } of changes) {
    const f = names.has(code) ? null : await scopedColour(sql, code, { projectId: project.id }, project.material);
    if (!f && !names.has(code)) throw new Forbidden(`unknown filament: not a ${materialName(project.material)} colour code`);
    if (f) names.set(code, f.name);
  }
  const recut = await sql.begin(async (tx) => {
    const rows = await tx<{ elem: string; filament_code: string; palette: string[] | null; source_colour: string | null; source_palette: string[] | null }[]>`
      select elem, filament_code, palette, source_colour, source_palette from parts where project_id = ${project.id} and import_id = ${importId} for update`;
    const out: string[] = [];
    // Pieces by what they end up as, so a file with thousands takes a statement per colour, not per piece.
    const plain = new Map<string, string[]>();
    for (const r of rows) {
      const full = r.source_palette ?? null;
      const was = r.palette ?? [r.filament_code];
      let now = was;
      const slots = () => (full && now.length !== full.length ? full.map(() => now[0]) : [...now]);
      for (const c of changes) {
        if (c.elems) {
          if (!c.elems.includes(r.elem)) continue;
          const at = (c.slot ?? 1) - 1;
          const next = at > 0 ? slots() : [...now];
          if (at >= next.length) throw new Forbidden(`${r.elem} prints in ${next.length} colour${next.length === 1 ? "" : "s"}`);
          next[at] = c.code;
          now = next;
        } else if (c.colour === undefined) now = [c.code];
        else if (full && c.colour !== null) {
          if (!full.some((h) => same(h, c.colour!))) continue;
          const next = slots();
          full.forEach((h, i) => same(h, c.colour!) && (next[i] = c.code));
          now = next;
        } else if ((c.colour === null && r.source_colour === null) || (c.colour !== null && r.source_colour !== null && same(r.source_colour, c.colour))) now = [c.code];
      }
      if (now.length === was.length && now.every((x, i) => x === was[i])) continue;
      if (now.length === 1 && was.length === 1) plain.set(now[0], [...(plain.get(now[0]) ?? []), r.elem]);
      else {
        if (now.length !== was.length) out.push(r.elem);
        await tx`update parts set filament_code = ${now[0]}, colour = ${names.get(now[0]) ?? sql`colour`}, palette = ${now.length > 1 ? now : null} where project_id = ${project.id} and elem = ${r.elem}`;
      }
    }
    for (const [code, elems] of plain) await tx`update parts set filament_code = ${code}, colour = ${names.get(code)!} where project_id = ${project.id} and elem = any(${elems}::text[])`;
    return out;
  });
  await syncColours(sql, project.id);
  // A piece that gained or lost its painted colours prints differently.
  for (const elem of recut) await forgetSlices(sql, project.id, elem);
  if (recut.length) await ensureSlices(sql, project.id);
}
const same = (a: string, b: string) => a.slice(0, 7).toLowerCase() === b.slice(0, 7).toLowerCase();

/** Whose model it is, for credit; null when nobody says. */
export async function setDraftSource(sql: Sql, project: Project, importId: number, source: ImportSource | null) {
  await sql`update imports set source = ${source ? sql.json(source as never) : null} where id = ${importId} and project_id = ${project.id}`;
}

/** Sections are build order: each distinct section in a draft gets its own page number after what's committed. */
async function renumberSections(sql: Sql, projectId: number, importId: number) {
  const [{ page0 }] = await sql<{ page0: number }[]>`select coalesce(max(page), 0)::int as page0 from parts where project_id = ${projectId} and import_id is null`;
  const rows = await sql<{ steps: string }[]>`select steps, min(n) as first from parts where project_id = ${projectId} and import_id = ${importId} group by steps order by first`;
  for (const [i, r] of rows.entries()) await sql`update parts set page = ${page0 + 1 + i} where project_id = ${projectId} and import_id = ${importId} and steps = ${r.steps}`;
}

/** Remove parts from a draft (unticked on the review screen). */
export async function dropDraftParts(sql: Sql, project: Project, importId: number, elems: string[]) {
  await sql`delete from parts where project_id = ${project.id} and import_id = ${importId} and elem in ${sql(elems)}`;
}

/** Pictures of the plates a draft would make, kept while it is one. */
export const draftDir = (project: Project, importId: number) => join(projectDirs(project).data, "drafts", String(importId));

export async function commitDraft(sql: Sql, project: Project, importId: number, userId: string | null) {
  const [{ n }] = await sql<{ n: number }[]>`select count(*)::int as n from parts where project_id = ${project.id} and import_id = ${importId}`;
  if (n === 0) throw new Forbidden("nothing left in this import to commit");
  // Onto the board first (it reads the draft's sections), then out of draft.
  await placeImported(sql, project.id, importId);
  await sql`update parts set from_import = import_id, import_id = null where project_id = ${project.id} and import_id = ${importId}`;
  await sql`update imports set status = 'committed', committed_at = now() where id = ${importId}`;
  rmSync(draftDir(project, importId), { recursive: true, force: true });
  await sql`insert into events (user_id, project_id, action, after) values (${userId}, ${project.id}, 'import', ${sql.json({ import: importId, parts: n })})`;
  return replan(sql, project.id, userId, `import ${importId}`);
}

/** The models a project took from elsewhere, newest first, with the parts each import committed. */
export async function sources(sql: Sql, projectId: number) {
  return sql<{ id: number; source: ImportSource; committedAt: Date; parts: number }[]>`
    select i.id, i.source, i.committed_at as "committedAt", coalesce((e.after->>'parts')::int, 0) as parts
    from imports i left join events e on e.project_id = i.project_id and e.action = 'import' and (e.after->>'import')::int = i.id
    where i.project_id = ${projectId} and i.status = 'committed' and i.source is not null order by i.committed_at desc`;
}

export async function discardDraft(sql: Sql, project: Project, importId: number) {
  await sql`delete from parts where project_id = ${project.id} and import_id = ${importId}`;
  await sql`update imports set status = 'discarded' where id = ${importId} and project_id = ${project.id}`;
  rmSync(draftDir(project, importId), { recursive: true, force: true });
}
