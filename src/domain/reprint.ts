import { readFileSync } from "node:fs";
import type { Sql } from "../db/index.ts";
import type { KitCard, KitRole, WhenOnPrinter } from "../shared/library.ts";
import { ensureRender, stlPath } from "./assets.ts";
import { dispatch, type Lane } from "./dispatch.ts";
import { DEFAULT_RATES } from "./estimate.ts";
import { orientationFor } from "./fit.ts";
import { createDraft, discardDraft } from "./imports.ts";
import { libraryColours } from "./kits.ts";
import { visibleLibraries } from "./library.ts";
import type { Material } from "./materials.ts";
import { createProject, Forbidden, listProjects, NotFound, projectById, projectDirs, type Project } from "./projects.ts";
import { addItem, itemFiles } from "./runout.ts";
import { projectModel } from "./service.ts";
import { fitBed } from "./settings.ts";
import { fitMesh, readStl, writeStl, type FitScale, type FitZones } from "./stl.ts";
import { addGeneratedFile } from "./uploads.ts";
import { health, settleFinish, timelines } from "./workspace.ts";
import { paces } from "./pace.ts";

/** The Library's first page (PARSEC-P-44): the prints you make again, and every kit you can see, with what's needed to pick one. */

export interface ItemUse {
  id: number;
  /** How many have been printed. */
  printed: number;
  lastAt: Date | null;
  lastFilament: { code: string; name: string; hex: string; material: Material } | null;
}

/** How often each common print has been printed, and in what last. */
export async function itemUse(sql: Sql, userId: string): Promise<Map<number, ItemUse>> {
  // A print's pieces are copies of its parts in a filament (`<elem>-<code>`), so its first part's copies count it.
  const rows = await sql<{ id: number; printed: number; last_at: Date | null; code: string | null; name: string | null; hex: string | null; material: Material | null }[]>`
    with first as (
      select i.id, t.project_id, t.parts->0->>'elem' as elem, greatest(1, (t.parts->0->>'qty')::int) as qty
      from runout_items i join runout_templates t on t.item_id = i.id where i.owner_id = ${userId}
    ), made as (
      select f.id, pi.count::float / f.qty as n, coalesce(p.done_at, p.started_at) as at, pa.filament_code as code
      from first f join parts pa on pa.project_id = f.project_id and pa.elem = f.elem || '-' || pa.filament_code
      join plate_items pi on pi.project_id = pa.project_id and pi.elem = pa.elem join plates p on p.id = pi.plate_id and p.status = 'done'
    ), latest as (select distinct on (id) id, at, code from made order by id, at desc nulls last)
    select m.id, round(sum(m.n))::int as printed, l.at as last_at, l.code, fi.name, fi.hex, fi.material
    from made m join latest l on l.id = m.id left join filaments fi on fi.code = l.code group by m.id, l.at, l.code, fi.name, fi.hex, fi.material`;
  return new Map(rows.map((r) => [r.id, { id: r.id, printed: r.printed, lastAt: r.last_at, lastFilament: r.code && r.name ? { code: r.code, name: r.name, hex: r.hex!, material: r.material! } : null }]));
}

/** Its biggest piece, drawn in a colour. */
export async function itemPicture(sql: Sql, userId: string, itemId: number, hex: string): Promise<string | null> {
  const [t] = await sql<{ project_id: number; elem: string; stl: string; down: never }[]>`
    select t.project_id, p.elem, p.stl, p.down from runout_templates t join runout_items i on i.id = t.item_id
    join parts p on p.project_id = t.project_id and p.elem in (select x->>'elem' from jsonb_array_elements(t.parts) x)
    where i.id = ${itemId} and i.owner_id = ${userId} order by t.project_id, p.size_x * p.size_y * p.size_z desc limit 1`;
  if (!t) throw new NotFound("no such common print");
  const dirs = projectDirs((await projectById(sql, t.project_id))!);
  return ensureRender(dirs.files, dirs.data, t.elem, t.stl, hex, { down: t.down });
}

/**
 * When a common print would go on each of your printers if you put it next in line now: its lane added to the same
 * queues the schedule is made from, so the time said before is the time the schedule gives after.
 */
export async function whenNext(sql: Sql, userId: string, itemId: number, count: number, material: Material): Promise<WhenOnPrinter[]> {
  const [t] = await sql<{ project_id: number; parts: { elem: string; qty: number }[] }[]>`
    select t.project_id, t.parts from runout_templates t join runout_items i on i.id = t.item_id join projects p on p.id = t.project_id
    where i.id = ${itemId} and i.owner_id = ${userId} and p.material = ${material}`;
  if (!t) throw new NotFound("no such common print");
  const model = await projectModel(sql, t.project_id);
  const byElem = new Map(model.parts.map((p) => [p.elem, p]));
  const parts = t.parts.flatMap((x) => (byElem.has(x.elem) ? [{ p: byElem.get(x.elem)!, qty: x.qty * count }] : []));
  const seconds = parts.reduce((a, x) => a + x.p.est.seconds * x.qty, 0), grams = parts.reduce((a, x) => a + x.p.est.grams * x.qty, 0);
  const pieces = parts.reduce((a, x) => a + x.qty, 0);

  const active = (await listProjects(sql, userId, { runout: true })).filter((p) => p.role && !p.archivedAt);
  const h = await health(sql, active);
  await settleFinish(sql, userId, h);
  const tl = await timelines(sql, userId, h, { horizonHours: 24 * 30, maxPlates: 3 });
  const pace = await paces(sql, tl.map((x) => x.printer.id));
  return tl
    .filter((x) => x.printer.access === "owner")
    .flatMap((x) => {
      const bed = fitBed(x.printer);
      // About how many plates it takes: by the room the pieces need, with the gap round each.
      let room = 0;
      for (const { p, qty } of parts) {
        const o = orientationFor(p.size, p.down, 1, fitBed(x.printer, p.palette?.length), p.fixedDown);
        if (!o) return [];
        room += (o.w + 6) * (o.d + 6) * qty;
      }
      const n = Math.max(1, Math.min(pieces, Math.ceil(room / (bed.x * bed.y * 0.85))));
      const lane: Lane = {
        projectId: -1, slug: "", project: "", late: false, rank: -1, first: true, material,
        plates: Array.from({ length: n }, (_, i) => ({ id: -1 - i, seq: 0, filamentCode: "", filament: "", hex: "", seconds: (seconds / n) * (pace.get(x.printer.id)?.factor ?? 1), grams: grams / n, pieces: Math.ceil(pieces / n), short: false })),
      };
      const d = dispatch({ ...x.input, lanes: [lane, ...x.input.lanes], maxPlates: n + 1 });
      const mine = d.slots.filter((s) => s.projectId === -1);
      if (!mine.length) return [];
      const was = x.slots[0], now = was && d.slots.find((s) => s.plate.id === was.id);
      return [{
        printerId: x.printer.id,
        start: new Date(mine[0].start).toISOString(),
        end: new Date(mine[mine.length - 1].end).toISOString(),
        before: was ? { project: was.project, slug: was.slug, seq: was.seq, start: new Date(now?.start ?? mine[mine.length - 1].end).toISOString() } : null,
      }];
    });
}

/** A common print's files put in a project as an import to look over: a new project of its own when none is named. */
export async function itemToProject(sql: Sql, userId: string, itemId: number, into: { project: Project } | { name: string; material?: Material }) {
  const { title, files } = await itemFiles(sql, userId, itemId);
  const project = "project" in into ? into.project : await createProject(sql, userId, { name: into.name.trim() || title, material: into.material, setup: true });
  if (project.kind === "falcon") throw new Forbidden("that project only prints its own booklet");
  const paths: string[] = [];
  for (const f of files) paths.push(await addGeneratedFile(sql, project, userId, f.name, new Uint8Array(readFileSync(f.path))));
  const d = await createDraft(sql, project, userId, [...new Set(paths)]);
  if (!d.elems.length) {
    await discardDraft(sql, project, d.id);
    throw new Forbidden(["nothing in it to print", ...d.warnings].join("; "));
  }
  return { slug: project.slug, name: project.name, setup: project.setup, importId: d.id };
}

/** A project's piece, at the size it prints there, onto the common prints. */
export async function pieceToItem(sql: Sql, project: Project, userId: string, elem: string, title?: string): Promise<number> {
  const [p] = await sql<{ name: string; stl: string; library_file_id: number | null; fit_scale: number[] | null; fit_zones: FitZones }[]>`
    select name, stl, library_file_id, fit_scale, fit_zones from parts where project_id = ${project.id} and elem = ${elem} and import_id is null`;
  if (!p) throw new NotFound("no such piece");
  if (p.library_file_id) throw new Forbidden("that piece comes from a model set, whose files stay in the Library; make a kit of it there");
  const path = stlPath(projectDirs(project).files, p.stl);
  if (!path) throw new NotFound("that piece's file is missing");
  const { s } = await projectModel(sql, project.id);
  const fit = p.fit_scale ?? [1, 1, 1];
  const mesh = fitMesh(readStl(path), fit.map((v) => v * s.scale) as unknown as FitScale, p.fit_zones);
  const name = (title ?? "").trim() || p.name;
  return addItem(sql, userId, `${name.replace(/[^A-Za-z0-9 ._()-]+/g, " ").trim() || "Piece"}.stl`, new Uint8Array(writeStl(mesh)), name);
}

export interface FileEstimate {
  grams: number;
  seconds: number;
  sliced: boolean;
}

/** What library files weigh and take: from any slice made of them, else from the model's size, as a new project would say. */
export async function fileEstimates(sql: Sql, ids: number[]): Promise<Map<number, FileEstimate>> {
  if (!ids.length) return new Map();
  const rows = await sql<{ id: number; vol: number | null; grams: number | null; seconds: number | null }[]>`
    select f.id, f.vol_mm3 as vol, s.grams, s.seconds from library_files f left join (
      select p.library_file_id as id, avg(x.grams)::float as grams, avg(x.seconds)::float as seconds from parts p join part_slices x on x.project_id = p.project_id and x.elem = p.elem
      where p.library_file_id = any(${ids}::int[]) and x.scale = 1 and x.preset = 'standard' group by p.library_file_id
    ) s on s.id = f.id where f.id = any(${ids}::int[])`;
  const rate = DEFAULT_RATES.standard;
  return new Map(rows.map((r) => [r.id, r.grams !== null ? { grams: r.grams, seconds: r.seconds!, sliced: true } : { grams: (r.vol ?? 0) * rate.gramsPerMm3, seconds: (r.vol ?? 0) * rate.secondsPerMm3, sliced: false }]));
}

const ROLES = ["body", "dark", "accent"] as const;

/** Every kit in the model sets this person can see. */
export async function allKits(sql: Sql, userId: string): Promise<KitCard[]> {
  const libs = await visibleLibraries(sql, userId);
  if (!libs.length) return [];
  const byLib = new Map(libs.map((l) => [l.id, l]));
  const kits = await sql<{ id: number; library_id: number; owner_id: string; name: string; checks: number }[]>`
    select id, library_id, owner_id, name, jsonb_array_length(checks) as checks from kits where library_id = any(${[...byLib.keys()]}::int[]) order by name`;
  if (!kits.length) return [];
  const ids = kits.map((k) => k.id);
  const items = await sql<{ kit_id: number; file_id: number; qty: number; role: KitRole["role"]; vol: number | null; x: number | null; y: number | null; z: number | null }[]>`
    select i.kit_id, i.file_id, i.qty, i.role, f.vol_mm3 as vol, f.size_x as x, f.size_y as y, f.size_z as z from kit_items i join library_files f on f.id = i.file_id where i.kit_id = any(${ids}::int[]) order by f.vol_mm3 desc nulls last, f.id`;
  const est = await fileEstimates(sql, [...new Set(items.map((i) => i.file_id))]);
  const printers = await sql<{ id: number; x: number; y: number; z: number }[]>`select id, bed_x as x, bed_y as y, bed_z as z from printers where owner_id = ${userId} order by id`;
  // Only what went into projects this person can open.
  const prints = await sql<{ kit_id: number; printed: number; slug: string; name: string; at: Date }[]>`
    select distinct on (k.kit_id) k.kit_id, sum(k.count) over (partition by k.kit_id)::int as printed, p.slug, p.name, coalesce(k.started_at, k.created_at) as at
    from kit_prints k join projects p on p.id = k.project_id
    where k.kit_id = any(${ids}::int[]) and k.status = 'printing' and p.id in (select project_id from project_access where user_id = ${userId})
    order by k.kit_id, coalesce(k.started_at, k.created_at) desc`;
  const used = new Map(prints.map((p) => [p.kit_id, p]));
  const colours = new Map(libs.map((l) => [l.id, libraryColours(l)]));
  const codes = [...new Set([...colours.values()].flatMap((c) => Object.values(c)))];
  const fil = new Map((await sql<{ code: string; name: string; hex: string }[]>`select code, name, hex from filaments where code = any(${codes}::text[])`).map((f) => [f.code, f]));
  return kits.map((k) => {
    const lib = byLib.get(k.library_id)!, mine = items.filter((i) => i.kit_id === k.id), use = used.get(k.id);
    const sum = (f: (e: FileEstimate) => number) => mine.reduce((a, i) => a + f(est.get(i.file_id)!) * i.qty, 0);
    return {
      id: k.id,
      name: k.name,
      library: { slug: lib.slug, name: lib.name },
      mine: k.owner_id === userId || lib.owner_id === userId,
      parts: mine.length,
      pieces: mine.reduce((a, i) => a + i.qty, 0),
      checks: k.checks,
      files: [...new Set(mine.map((i) => i.file_id))].slice(0, 4),
      roles: ROLES.flatMap((role) => {
        const pieces = mine.filter((i) => i.role === role).reduce((a, i) => a + i.qty, 0);
        const code = colours.get(lib.id)![role], f = fil.get(code);
        return pieces ? [{ role, code, name: f?.name ?? code, hex: f?.hex ?? "#888888", pieces }] : [];
      }),
      grams: sum((e) => e.grams),
      hours: sum((e) => e.seconds) / 3600,
      sliced: mine.length > 0 && mine.every((i) => est.get(i.file_id)!.sliced),
      // As modeled: a piece can turn on the bed, not tip over.
      printers: printers.filter((b) => mine.every((i) => i.x === null || (i.z! <= b.z && ((i.x <= b.x && i.y! <= b.y) || (i.x <= b.y && i.y! <= b.x))))).map((b) => b.id),
      printed: use?.printed ?? 0,
      lastProject: use ? { slug: use.slug, name: use.name, at: use.at.toISOString() } : null,
    };
  });
}
