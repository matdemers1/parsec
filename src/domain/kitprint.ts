import type { Sql } from "../db/index.ts";
import { libraryColours } from "./kits.ts";
import type { Library } from "./library.ts";
import { Forbidden, NotFound, type Project } from "./projects.ts";
import { replan } from "./service.ts";

/**
 * Print N of a kit (PARSEC-REQ-031, PARSEC-T-10.3): the kit's files become the project's parts, read from the library
 * (never copied), kept exactly as modelled, with supports where the file says so and the filament of their colour role.
 * Each container gets its own board section, so the queue prints whole containers in order, and the hardware they need
 * is recorded for the project's shopping list. The same file in the same colour is one part across kits; its count goes up.
 */

export const libraryElem = (fileId: number, filament: string) => `L${fileId}-${filament}`;

export async function printKit(sql: Sql, project: Project, userId: string, input: { library: string; kitId: number; count: number }) {
  if (project.kind === "falcon") throw new Forbidden("the v1 build is the Falcon only; print kits into a project of their own");
  if (Number(project.settings.scale) !== 1) throw new Forbidden(`kits print at 100%, and this project is set to ${Math.round(project.settings.scale * 100)}%`);
  const [lib] = await sql<Library[]>`
    select l.* from libraries l join project_libraries pl on pl.library_id = l.id where pl.project_id = ${project.id} and l.slug = ${input.library}`;
  if (!lib) throw new Forbidden("attach the library to this project first (project Settings → Model libraries)");
  const [kit] = await sql<{ id: number; name: string }[]>`select id, name from kits where id = ${input.kitId} and library_id = ${lib.id}`;
  if (!kit) throw new NotFound("no such kit");
  const items = await sql<{ file_id: number; qty: number; role: "body" | "dark" | "accent"; title: string; path: string; supports: boolean; size_x: number; size_y: number; size_z: number; vol_mm3: number; tris: number }[]>`
    select i.file_id, i.qty, i.role, f.title, f.path, f.supports, f.size_x, f.size_y, f.size_z, f.vol_mm3, f.tris
    from kit_items i join library_files f on f.id = i.file_id where i.kit_id = ${kit.id} order by i.file_id`;
  if (!items.length) throw new Forbidden("this kit has no files");
  const hardware = await sql<{ item: string; qty: number }[]>`select item, qty from kit_hardware where kit_id = ${kit.id}`;
  const colours = libraryColours(lib);
  const names = new Map((await sql<{ code: string; name: string }[]>`select code, name from filaments`).map((f) => [f.code, f.name]));

  const result = await sql.begin(async (tx) => {
    // Same lock as the planner: two prints into one project don't interleave their sections.
    await tx`select pg_advisory_xact_lock(4242, ${project.id})`;
    const [{ n0, page0 }] = await tx<{ n0: number; page0: number }[]>`select coalesce(max(n), 0)::int as n0, coalesce(max(page), 0)::int as page0 from parts where project_id = ${project.id}`;
    let n = n0;
    const elems = new Map<number, string>();
    for (const it of items) {
      const code = colours[it.role];
      const elem = libraryElem(it.file_id, code);
      elems.set(it.file_id, elem);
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
      for (const it of items) await tx`insert into step_parts (step_id, project_id, elem, qty) values (${st.id}, ${project.id}, ${elems.get(it.file_id)!}, ${it.qty})`;
      sections.push(s.id);
    }
    const [p] = await tx<{ id: number }[]>`
      insert into kit_prints (project_id, kit_id, name, count, hardware, sections, user_id)
      values (${project.id}, ${kit.id}, ${kit.name}, ${input.count}, ${tx.json(hardware.map((h) => ({ item: h.item, qty: h.qty * input.count })))}, ${sections}, ${userId})
      returning id`;
    await tx`insert into events (user_id, project_id, action, after) values (${userId}, ${project.id}, 'kit_print', ${tx.json({ kit: kit.name, count: input.count, parts: items.length })})`;
    return { printId: p.id, sections: sections.length, parts: items.length };
  });
  return { ...result, ...(await replan(sql, project.id, userId, `${input.count} × ${kit.name}`)) };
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
