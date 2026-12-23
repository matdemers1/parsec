import type { Sql } from "../db/index.ts";
import type { Filament } from "./colours.ts";
import { libraryColours } from "./kits.ts";
import type { Library } from "./library.ts";
import { colourScope, materialFilaments, sameColour } from "./materials.ts";
import { createProject, Forbidden, NotFound, type Project } from "./projects.ts";
import { replan } from "./service.ts";

/**
 * Add N of a kit to a project (PARSEC-REQ-031, PARSEC-T-10.3), as a group of its own (PARSEC-T-10.6): the kit's files become the project's parts, read from the library
 * (never copied), kept exactly as modelled, with supports where the file says so and the filament of their colour role.
 * Each container gets its own board section, so the queue prints whole containers in order, and the hardware they need
 * is recorded for the project's shopping list. The same file in the same colour is one part across kits; its count goes up.
 */

export const libraryElem = (fileId: number, filament: string) => `L${fileId}-${filament}`;

export async function printKit(sql: Sql, project: Project, userId: string, input: { library: string; kitId: number; count: number; start?: boolean }) {
  const start = input.start ?? true;
  if (project.kind === "falcon") throw new Forbidden("the v1 build is the Falcon only; print kits into a project of their own");
  if (Number(project.settings.scale) !== 1) throw new Forbidden(`kits print at 100%, and this project is set to ${Math.round(project.settings.scale * 100)}%`);
  let [lib] = await sql<Library[]>`
    select l.* from libraries l join project_libraries pl on pl.library_id = l.id where pl.project_id = ${project.id} and l.slug = ${input.library}`;
  if (!lib) {
    // The library's owner adding to a project they own: attach it on the way (what Settings → Model libraries does).
    [lib] = await sql<Library[]>`
      select l.* from libraries l where l.slug = ${input.library} and l.owner_id = ${userId}
        and exists (select 1 from project_members m where m.project_id = ${project.id} and m.user_id = ${userId} and m.role = 'owner')`;
    if (!lib) throw new Forbidden("attach the library to this project first (project Settings → Model libraries)");
    await sql`insert into project_libraries (project_id, library_id) values (${project.id}, ${lib.id}) on conflict do nothing`;
  }
  const [kit] = await sql<{ id: number; name: string }[]>`select id, name from kits where id = ${input.kitId} and library_id = ${lib.id}`;
  if (!kit) throw new NotFound("no such kit");
  const items = await sql<{ file_id: number; qty: number; role: "body" | "dark" | "accent"; title: string; path: string; supports: boolean; size_x: number; size_y: number; size_z: number; vol_mm3: number; tris: number }[]>`
    select i.file_id, i.qty, i.role, f.title, f.path, f.supports, f.size_x, f.size_y, f.size_z, f.vol_mm3, f.tris
    from kit_items i join library_files f on f.id = i.file_id where i.kit_id = ${kit.id} order by i.file_id`;
  if (!items.length) throw new Forbidden("this kit has no files");
  const hardware = await sql<{ item: string; qty: number }[]>`select item, qty from kit_hardware where kit_id = ${kit.id}`;
  // The project's colours, and the library owner's (its colour roles may be colours they added) (PARSEC-T-23.3).
  const all = await sql<(Filament & { material: string })[]>`
    select code, name, hex, material from filaments where ${colourScope(sql, { projectId: project.id })} or owner_id = ${lib.owner_id}`;
  const names = new Map(all.map((f) => [f.code, f.name]));
  // Colour roles are set in one material (the designer's, PLA Basic); a project in another prints the same colours in its own.
  const palette = await materialFilaments(sql, project.material, { projectId: project.id });
  const colours = Object.fromEntries(
    Object.entries(libraryColours(lib)).map(([role, code]) => {
      const f = all.find((x) => x.code === code);
      return [role, f && f.material !== project.material ? (sameColour(f, palette)?.code ?? code) : code];
    }),
  ) as ReturnType<typeof libraryColours>;

  const result = await sql.begin(async (tx) => {
    // Same lock as the planner: two prints into one project don't interleave their sections.
    await tx`select pg_advisory_xact_lock(4242, ${project.id})`;
    const [{ n0, page0 }] = await tx<{ n0: number; page0: number }[]>`select coalesce(max(n), 0)::int as n0, coalesce(max(page), 0)::int as page0 from parts where project_id = ${project.id}`;
    let n = n0;
    // A file in two colour roles is two parts, unless both roles are the same filament.
    const each = new Map<string, number>();
    for (const it of items) {
      const code = colours[it.role];
      const elem = libraryElem(it.file_id, code);
      each.set(elem, (each.get(elem) ?? 0) + it.qty);
      const add = it.qty * input.count;
      const r = await tx`update parts set qty = qty + ${add} where project_id = ${project.id} and elem = ${elem}`;
      if (r.count) continue;
      await tx`
        insert into parts (project_id, elem, n, name, colour, qty, page, steps, stl, vol_mm3, size_x, size_y, size_z, tris, down, preset_auto, preset_rule, filament_code,
          library_file_id, fixed_down, supports)
        values (${project.id}, ${elem}, ${++n}, ${it.title}, ${names.get(code) ?? code}, ${add}, ${page0 + 1}, ${kit.name}, ${it.path}, ${it.vol_mm3}, ${it.size_x}, ${it.size_y}, ${it.size_z},
          ${it.tris}, '-z', 'standard', 'kit part: standard settings, as the designer set it up', ${code}, ${it.file_id}, true, ${it.supports})`;
    }
    // One section per container, numbered on from any of the same kit already here.
    const [{ k0 }] = await tx<{ k0: number }[]>`select count(*)::int as k0 from sections where project_id = ${project.id} and name like ${`${kit.name} #%`}`;
    const [{ pos0 }] = await tx<{ pos0: number }[]>`select coalesce(max(position), 0)::float as pos0 from sections where project_id = ${project.id}`;
    const sections: number[] = [];
    for (let i = 1; i <= input.count; i++) {
      const [s] = await tx<{ id: number }[]>`insert into sections (project_id, name, position) values (${project.id}, ${`${kit.name} #${k0 + i}`}, ${pos0 + i}) returning id`;
      const [st] = await tx<{ id: number }[]>`insert into build_steps (project_id, section_id, position, name) values (${project.id}, ${s.id}, 1, 'Print and assemble') returning id`;
      for (const [elem, qty] of each) await tx`insert into step_parts (step_id, project_id, elem, qty) values (${st.id}, ${project.id}, ${elem}, ${qty})`;
      sections.push(s.id);
    }
    const [p] = await tx<{ id: number }[]>`
      insert into kit_prints (project_id, kit_id, name, count, hardware, sections, user_id, status, started_at)
      values (${project.id}, ${kit.id}, ${kit.name}, ${input.count}, ${tx.json(hardware.map((h) => ({ item: h.item, qty: h.qty * input.count })))}, ${sections}, ${userId},
        ${start ? "printing" : "waiting"}, ${start ? new Date() : null})
      returning id`;
    await tx`insert into events (user_id, project_id, action, after) values (${userId}, ${project.id}, 'kit_print', ${tx.json({ kit: kit.name, count: input.count, parts: items.length })})`;
    return { printId: p.id, sections: sections.length, parts: items.length };
  });
  // A waiting group changes nothing in the queue until it's started.
  if (!start) return { ...result, plates: null };
  return { ...result, ...(await replan(sql, project.id, userId, `${input.count} × ${kit.name}`)) };
}

/**
 * A kit straight into a new project of its own (PARSEC-T-10.6): made at 100% on your printers, with the library
 * attached, so its members can open the files. Only the library's owner can attach it, so only they can do this.
 */
export async function printKitNewProject(sql: Sql, userId: string, lib: Library, input: { name: string; kitId: number; count: number; start?: boolean }) {
  if (lib.owner_id !== userId) throw new Forbidden("only the library's owner can make a project with it; ask them to attach it to one of yours");
  const project = await createProject(sql, userId, { name: input.name });
  await sql`insert into project_libraries (project_id, library_id) values (${project.id}, ${lib.id})`;
  await sql`insert into events (user_id, project_id, action, after) values (${userId}, ${project.id}, 'libraries', ${sql.json([lib.slug])})`;
  return { project: { slug: project.slug, name: project.name }, ...(await printKit(sql, project, userId, { library: lib.slug, kitId: input.kitId, count: input.count, start: input.start })) };
}

export interface KitGroup {
  id: number;
  name: string;
  count: number;
  status: "waiting" | "printing" | "printed";
  /** Started groups, in the order they print. */
  order: number | null;
  pieces: number;
  plates: { queued: number; printing: number; done: number };
  hardware: { item: string; qty: number }[];
  /** Nothing of it is printed or printing, so it can still be taken out. */
  removable: boolean;
}

/** A project's kit groups: waiting ones, then started ones in the order they print, with their plates so far. */
export async function kitGroups(sql: Sql, projectId: number): Promise<KitGroup[]> {
  const rows = await sql<{ id: number; name: string; count: number; status: "waiting" | "printing"; sections: number[]; hardware: { item: string; qty: number }[]; pieces: number; queued: number; printing: number; done: number }[]>`
    select k.id, k.name, k.count, k.status, k.sections, k.hardware,
      (select coalesce(sum(sp.qty), 0)::int from build_steps b join step_parts sp on sp.step_id = b.id where b.section_id = any(k.sections)) as pieces,
      count(p.id) filter (where p.status = 'queued')::int as queued, count(p.id) filter (where p.status = 'printing')::int as printing,
      count(p.id) filter (where p.status = 'done')::int as done
    from kit_prints k
    left join build_steps b on b.section_id = any(k.sections)
    left join plates p on p.step_id = b.id
    where k.project_id = ${projectId}
    group by k.id order by k.started_at nulls last, k.id`;
  let order = 0;
  return rows.map((r) => ({
    id: r.id,
    name: r.name,
    count: r.count,
    status: r.status === "printing" && r.done > 0 && r.queued === 0 && r.printing === 0 ? "printed" : r.status,
    order: r.status === "printing" ? ++order : null,
    pieces: r.pieces,
    plates: { queued: r.queued, printing: r.printing, done: r.done },
    hardware: r.hardware,
    removable: r.printing === 0 && r.done === 0,
  }));
}

async function groupOf(sql: Sql, projectId: number, id: number) {
  const [g] = await sql<{ id: number; name: string; status: string; sections: number[]; kit_id: number; count: number }[]>`
    select id, name, status, sections, kit_id, count from kit_prints where id = ${id} and project_id = ${projectId}`;
  if (!g) throw new NotFound("no such kit group");
  return g;
}

/** Start a group (it goes to the back of the queue) or put it back to waiting (its queued plates come out). */
export async function setGroupStatus(sql: Sql, project: Project, userId: string, id: number, status: "waiting" | "printing") {
  const g = await groupOf(sql, project.id, id);
  if (g.status === status) return { plates: null };
  await sql`update kit_prints set status = ${status}, started_at = ${status === "printing" ? new Date() : null} where id = ${id}`;
  await sql`insert into events (user_id, project_id, action, after) values (${userId}, ${project.id}, ${status === "printing" ? "kit_start" : "kit_pause"}, ${sql.json({ group: g.name })})`;
  return replan(sql, project.id, userId, `${status === "printing" ? "start" : "pause"} ${g.name}`);
}

/**
 * Take a group out of the project: its sections, and its pieces from the parts. Not once any of it is printing or printed.
 * The pieces it added come out even when its steps were deleted first (they sat in Unassigned), though never below what
 * other steps still use.
 */
export async function removeGroup(sql: Sql, project: Project, userId: string, id: number) {
  const g = await groupOf(sql, project.id, id);
  await sql.begin(async (tx) => {
    await tx`select pg_advisory_xact_lock(4242, ${project.id})`;
    const [busy] = await tx`
      select 1 from plates p join build_steps b on b.id = p.step_id where b.section_id = any(${g.sections}::int[]) and p.status <> 'queued' limit 1`;
    if (busy) throw new Forbidden(`some of ${g.name} is printing or printed, so it stays; put it back to waiting instead`);
    const take = new Map<string, number>();
    for (const u of await tx<{ elem: string; qty: number }[]>`
      select sp.elem, sum(sp.qty)::int as qty from build_steps b join step_parts sp on sp.step_id = b.id where b.section_id = any(${g.sections}::int[]) group by sp.elem`)
      take.set(u.elem, u.qty);
    // What the kit put in, by its files, for pieces no longer in its steps.
    for (const k of await tx<{ elem: string; qty: number }[]>`
      select pt.elem, i.qty * ${g.count}::int as qty from kit_items i join parts pt on pt.project_id = ${project.id} and pt.library_file_id = i.file_id where i.kit_id = ${g.kit_id}
        and not exists (select 1 from kit_items o where o.kit_id = i.kit_id and o.file_id = i.file_id and o.role <> i.role)`)
      take.set(k.elem, Math.max(take.get(k.elem) ?? 0, k.qty));
    // Its queued plates go (the re-plan below redoes the rest), then its sections, steps and counts.
    await tx`delete from plates p using build_steps b where b.id = p.step_id and b.section_id = any(${g.sections}::int[]) and p.status = 'queued'`;
    await tx`delete from sections where id = any(${g.sections}::int[]) and project_id = ${project.id}`;
    for (const [elem, n] of take)
      await tx`update parts set qty = greatest(qty - ${n}, (select coalesce(sum(qty), 0)::int from step_parts where project_id = ${project.id} and elem = ${elem}))
        where project_id = ${project.id} and elem = ${elem}`;
    await tx`delete from kit_prints where id = ${id}`;
    await tx`insert into events (user_id, project_id, action, after) values (${userId}, ${project.id}, 'kit_remove', ${tx.json({ group: g.name })})`;
  });
  const r = await replan(sql, project.id, userId, `remove ${g.name}`);
  await dropEmptyParts(sql, project.id);
  return r;
}

/** Parts down to no pieces and on no plate (the re-plan has just taken them off the queued ones) leave the project. */
export async function dropEmptyParts(sql: Sql, projectId: number) {
  await sql`delete from parts pt where pt.project_id = ${projectId} and pt.qty = 0 and pt.import_id is null
    and not exists (select 1 from plate_items i where i.project_id = pt.project_id and i.elem = pt.elem)`;
}

/** Everything the project's kits need from the hardware shop, and what was printed. */
export async function projectHardware(sql: Sql, projectId: number) {
  const prints = await sql<{ id: number; name: string; count: number; hardware: { item: string; qty: number }[]; created_at: Date }[]>`
    select id, name, count, hardware, created_at from kit_prints where project_id = ${projectId} order by id`;
  const totals = new Map<string, number>();
  for (const p of prints) for (const h of p.hardware) totals.set(h.item, (totals.get(h.item) ?? 0) + h.qty);
  return {
    prints: prints.map((p) => ({ id: p.id, name: p.name, count: p.count, at: p.created_at })),
    totals: [...totals].map(([item, qty]) => ({ item, qty })).sort((a, b) => a.item.localeCompare(b.item)),
  };
}
