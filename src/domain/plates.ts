import type { Sql } from "../db/index.ts";
import { bbox, place, problems, rectPoly, type Poly, type Problem } from "../shared/geom.ts";
import { stlPath } from "./assets.ts";
import { footprintCached } from "./footprint.ts";
import { RasterNest } from "./nest.ts";
import { centreNested, NEST_RES, type LayoutItem } from "./planner.ts";
import { Forbidden, NotFound, projectDirs, type Project } from "./projects.ts";
import { ConflictError, projectModel, type PlateRow } from "./service.ts";
import { outside, reachOf, towerSpot, type Span } from "./settings.ts";
import { fitKey, fitMesh, readStl, type Down, type FitScale, type FitZones } from "./stl.ts";

/**
 * Editing plates by hand (PARSEC-T-8.2, PARSEC-T-8.3): rearrange a plate's pieces, move some to another plate or a
 * new one, pin plates. An edited plate is pinned, so a re-plan won't undo the work. Layouts are judged by the same
 * outline checks as the editor (src/shared/geom.ts), and the 3MF is written from the saved layout as is.
 */

/** Pieces may sit closer than the planner's spacing when placed by hand, but never closer than this. */
export const EDIT_MIN_GAP = 1;

export class LayoutProblem extends Error {
  constructor(readonly problems: Problem[]) {
    super(`that layout doesn't work: ${problems.map((p) => (p.kind === "overlap" ? `pieces ${p.i + 1} and ${p.j + 1} touch` : `piece ${p.i + 1} is ${p.kind === "edge" ? "off the bed" : p.kind === "reach" ? "out of the nozzle's reach" : "in the purge zone"}`)).join("; ")}`);
  }
}

/** Footprints (1:1) for these element × resting-side pairs, keyed `elem|down`. */
export async function footprints(sql: Sql, project: Project, pairs: { elem: string; down: Down }[]): Promise<Map<string, Poly[]>> {
  const elems = [...new Set(pairs.map((p) => p.elem))];
  const rows = await sql<{ elem: string; stl: string; fit_scale: FitScale; fit_zones: FitZones; library_file_id: number | null; library_footprint: Poly[] | null; size_x: number; size_y: number }[]>`
    select p.elem, p.stl, p.fit_scale, p.fit_zones, p.library_file_id, f.footprint as library_footprint, p.size_x, p.size_y
    from parts p left join library_files f on f.id = p.library_file_id where p.project_id = ${project.id} and p.elem in ${sql(elems.length ? elems : [""])}`;
  const byElem = new Map(rows.map((r) => [r.elem, r]));
  const dirs = projectDirs(project);
  const out = new Map<string, Poly[]>();
  for (const { elem, down } of pairs) {
    const k = `${elem}|${down}`;
    if (out.has(k)) continue;
    const r = byElem.get(elem);
    if (r?.library_file_id) {
      // Library parts print as modelled; their outline was worked out by the indexer (the app never reads their meshes).
      out.set(k, r.library_footprint ?? [rectPoly(r.size_x, r.size_y)]);
      continue;
    }
    const src = r && stlPath(dirs.files, r.stl);
    if (!r || !src) throw new NotFound(`no STL for ${elem}`);
    out.set(k, footprintCached(dirs.data, elem, down, fitKey(r.fit_scale, r.fit_zones), () => fitMesh(readStl(src), r.fit_scale, r.fit_zones)));
  }
  return out;
}

async function plateFor(sql: Sql, project: Project, id: number): Promise<PlateRow> {
  const [p] = await sql<PlateRow[]>`select * from plates where id = ${id} and project_id = ${project.id}`;
  if (!p) throw new NotFound("no such plate");
  if (p.status !== "queued") throw new Forbidden(`plate ${p.seq} is ${p.status}; only queued plates can be changed`);
  return p;
}

/**
 * A printer's bed for laying out `plate`: a multi-colour plate also keeps the prime tower's corner free (PARSEC-T-22.6),
 * and on a two-nozzle printer every piece stays inside one of the spans in `reach`.
 */
async function printerOf(sql: Sql, id: number, plate: Pick<PlateRow, "filaments">) {
  const [pr] = await sql<{ id: number; code: string; name: string; model: string; bed_x: number; bed_y: number; exclude: { x: number; y: number; w: number; h: number }[] }[]>`
    select id, code, name, model, bed_x, bed_y, exclude from printers where id = ${id}`;
  const bed = { x: pr.bed_x, y: pr.bed_y };
  return { ...pr, bed, reach: reachOf({ model: pr.model, bed }, plate.filaments?.length || 1), exclude: (plate.filaments?.length ?? 0) > 1 ? [...pr.exclude, towerSpot({ model: pr.model, bed })] : pr.exclude };
}

/** Extents of a piece at its angle, from its outline. */
function extents(fp: Poly[], rot: number, scale: number) {
  const b = bbox(place(fp, 0, 0, rot, scale));
  return { w: b.x1 - b.x0, d: b.y1 - b.y0 };
}

const norm = (deg: number) => Math.round((((deg % 360) + 360) % 360) * 100) / 100;

/** Save a rearranged plate: every piece once, each with its new centre and angle. Pins the plate. */
export async function saveLayout(sql: Sql, project: Project, plateId: number, items: { i: number; x: number; y: number; rot: number }[], userId: string | null) {
  const p = await plateFor(sql, project, plateId);
  const seen = new Set(items.map((it) => it.i));
  if (items.length !== p.layout.length || seen.size !== items.length || items.some((it) => !(it.i >= 0 && it.i < p.layout.length)))
    throw new Forbidden("send every piece on the plate exactly once");
  const pr = await printerOf(sql, p.printer_id, p);
  const fps = await footprints(sql, project, p.layout);
  const scale = Number(p.scale);
  const next: LayoutItem[] = p.layout.map((l, i) => {
    const it = items.find((x) => x.i === i)!;
    const rot = norm(it.rot);
    return { ...l, x: it.x, y: it.y, rot, ...extents(fps.get(`${l.elem}|${l.down}`)!, rot, scale) };
  });
  const bad = problems(next.map((l) => ({ outline: place(fps.get(`${l.elem}|${l.down}`)!, l.x, l.y, l.rot, scale) })), pr.bed, pr.exclude, EDIT_MIN_GAP, pr.reach);
  if (bad.length) throw new LayoutProblem(bad);
  await sql.begin(async (tx) => {
    await tx`update plates set layout = ${tx.json(next as never)}, pinned = true, edited_at = now(), downloaded_at = null where id = ${p.id}`;
    await tx`insert into events (user_id, project_id, action, plate_id, before, after) values (${userId}, ${project.id}, 'plate_layout', ${p.id}, ${tx.json({ layout: p.layout } as never)}, ${tx.json({ pieces: next.length })})`;
  });
}

export async function setPinned(sql: Sql, project: Project, plateId: number, pinned: boolean, userId: string | null) {
  const r = await sql`update plates set pinned = ${pinned} where id = ${plateId} and project_id = ${project.id}`;
  if (!r.count) throw new NotFound("no such plate");
  await sql`insert into events (user_id, project_id, action, plate_id, after) values (${userId}, ${project.id}, ${pinned ? "pin" : "unpin"}, ${plateId}, ${sql.json({ pinned })})`;
}

/**
 * Move some of a plate's pieces (by layout index) to another queued plate of the same filament and preset, or to a
 * new plate on the same printer right after this one. They're nested into the free space round what's there; if
 * there's no room, nothing changes. Both plates end up pinned; a plate left empty is removed.
 */
export async function movePieces(sql: Sql, project: Project, fromId: number, idx: number[], toId: number | null, userId: string | null) {
  const src = await plateFor(sql, project, fromId);
  const pick = [...new Set(idx)];
  if (!pick.length || pick.some((i) => !(i >= 0 && i < src.layout.length))) throw new Forbidden("pick pieces on this plate");
  const dst = toId === null ? null : await plateFor(sql, project, toId);
  if (dst && dst.id === src.id) throw new Forbidden("that's the same plate");
  const fils = (p: PlateRow) => (p.filaments?.length ? p.filaments : [p.filament_code]).join("+");
  if (dst && (fils(dst) !== fils(src) || dst.preset !== src.preset)) throw new Forbidden(`plate ${dst.seq} prints a different filament or preset`);
  const { s, parts } = await projectModel(sql, project.id);
  const part = new Map(parts.map((p) => [p.elem, p]));
  const printerId = dst?.printer_id ?? src.printer_id;
  const pr = await printerOf(sql, printerId, src);
  const scale = Number(src.scale);
  const moving = pick.map((i) => src.layout[i]);
  // The pieces rest the way that printer takes them.
  const downs = moving.map((l) => {
    const o = part.get(l.elem)?.fit.on[printerId];
    const only = part.get(l.elem)?.onlyPrinter;
    if (!o) throw new Forbidden(only && only !== printerId ? `${part.get(l.elem)?.name || l.elem} is set to print on another printer` : `${part.get(l.elem)?.name || l.elem} doesn't fit the ${pr.name}`);
    return o.down;
  });
  const keep = dst?.layout ?? [];
  const fps = await footprints(sql, project, [...keep, ...moving.map((l, k) => ({ elem: l.elem, down: downs[k] }))]);
  const there = keep.map((l) => place(fps.get(`${l.elem}|${l.down}`)!, l.x, l.y, l.rot, scale));
  // Two nozzles: what's there has to stay in the reach of the one the new pieces print from too.
  const spans = pr.reach.filter(([from, to]) => there.map(bbox).every((b) => b.x0 >= from - 1e-6 && b.x1 <= to + 1e-6));
  if (!spans.length) throw new ConflictError(`plate ${dst!.seq}'s pieces are spread wider than a nozzle of the ${pr.name} reaches; rearrange it first`);
  const added: LayoutItem[] = [];
  const fill = (span: Span): string | null => {
    added.length = 0;
    const nest = new RasterNest(pr.bed.x, pr.bed.y, [...pr.exclude, ...outside(span, pr.bed)], { spacing: s.spacingMm, res: NEST_RES });
    for (const o of there) nest.occupy(o);
    for (const [k, l] of moving.entries()) {
      const fp = fps.get(`${l.elem}|${downs[k]}`)!.map((q) => q.map(([x, y]) => [x * scale, y * scale] as [number, number]));
      const at = nest.insert(`${project.id}|${l.elem}|${downs[k]}|${scale}|${JSON.stringify(fp)}`, fp);
      if (!at) return l.elem;
      const o = part.get(l.elem)!.fit.on[printerId]!;
      added.push({ elem: l.elem, x: at.x, y: at.y, rot: at.rot, down: downs[k], h: o.h, ...extents(fps.get(`${l.elem}|${downs[k]}`)!, at.rot, scale) });
    }
    return null;
  };
  let noRoom: string | null = null;
  for (const span of spans) if (!(noRoom = fill(span))) break;
  if (noRoom) throw new ConflictError(`no room on ${dst ? `plate ${dst.seq}` : "a new plate"} for ${part.get(noRoom)?.name || noRoom}`);
  if (!dst) centreNested(added, pr.bed, pr.exclude, s.spacingMm / 2, pr.reach);
  const left = src.layout.filter((_, i) => !pick.includes(i));
  const into = [...keep, ...added];
  const totals = (layout: LayoutItem[]) => {
    const items = new Map<string, number>();
    let grams = 0, seconds = 0;
    const colours: string[] = [];
    // A multi-colour plate's grams per filament (PARSEC-T-22.5); null when a part isn't sliced yet.
    let each: number[] | null = src.filaments?.length ? src.filaments.map(() => 0) : null;
    for (const l of layout) {
      const p = part.get(l.elem);
      items.set(l.elem, (items.get(l.elem) ?? 0) + 1);
      grams += p?.est.grams ?? 0;
      seconds += p?.est.seconds ?? 0;
      if (p && !colours.includes(p.colour)) colours.push(p.colour);
      if (each && p?.shares?.length === each.length) p.shares.forEach((sh, i) => (each![i] += sh * p.est.grams));
      else each = null;
    }
    return { items, grams, seconds, colours, each };
  };
  return sql.begin(async (tx) => {
    const write = async (id: number, layout: LayoutItem[]) => {
      const t = totals(layout);
      await tx`update plates set layout = ${tx.json(layout as never)}, pieces = ${layout.length}, grams = ${t.grams}, seconds = ${t.seconds}, lego_colours = ${t.colours},
        filament_grams = ${t.each}, pinned = true, edited_at = now(), downloaded_at = null where id = ${id}`;
      await tx`delete from plate_items where plate_id = ${id}`;
      for (const [elem, count] of t.items) await tx`insert into plate_items (plate_id, project_id, elem, count) values (${id}, ${project.id}, ${elem}, ${count})`;
    };
    let target = dst?.id;
    if (!target) {
      const [{ seq }] = await tx<{ seq: number }[]>`select coalesce(max(seq), 0)::int + 1 as seq from plates where project_id = ${project.id} and printer_id = ${src.printer_id}`;
      // Just after the plate it came from.
      const [{ pos }] = await tx<{ pos: number | null }[]>`
        select min(position)::float as pos from plates where project_id = ${project.id} and printer_id = ${src.printer_id} and status = 'queued' and position > ${src.position}`;
      const [row] = await tx<{ id: number }[]>`
        insert into plates (project_id, printer_id, filament_code, lego_colours, preset, position, seq, scale, grams, seconds, min_page, pieces, layout, step_id, filaments)
        values (${project.id}, ${src.printer_id}, ${src.filament_code}, ${src.lego_colours}, ${src.preset}, ${pos === null ? src.position + 1 : (src.position + pos) / 2}, ${seq},
          ${src.scale}, 0, 0, ${src.min_page}, 0, '[]', ${src.step_id}, ${src.filaments ?? null}) returning id`;
      target = row.id;
    }
    await write(target, into);
    if (left.length) await write(src.id, left);
    else await tx`delete from plates where id = ${src.id}`;
    await tx`insert into events (user_id, project_id, action, plate_id, after) values (${userId}, ${project.id}, 'plate_move', ${src.id}, ${tx.json({ to: target, pieces: moving.map((l) => l.elem) })})`;
    return { from: left.length ? src.id : null, to: target };
  });
}

/** First or last of this project's queue on the printer it's on (PARSEC-T-41.2), and kept there through re-plans. */
async function reorder(sql: Sql, project: Project, p: PlateRow, at: "next" | "last", userId: string | null) {
  return sql.begin(async (tx) => {
    const [{ name, lo, hi }] = await tx<{ name: string; lo: number; hi: number }[]>`
      select pr.name, min(q.position)::float as lo, max(q.position)::float as hi from plates q join printers pr on pr.id = q.printer_id
      where q.project_id = ${project.id} and q.printer_id = ${p.printer_id} and q.status = 'queued' group by pr.name`;
    await tx`update plates set position = ${at === "next" ? lo - 1 : hi + 1}, pinned = true where id = ${p.id}`;
    await tx`insert into events (user_id, project_id, action, plate_id, before, after) values (${userId}, ${project.id}, 'plate_printer', ${p.id},
      ${tx.json({ printerId: p.printer_id, seq: p.seq } as never)}, ${tx.json({ printerId: p.printer_id, seq: p.seq, at } as never)})`;
    return { id: p.id, printerId: p.printer_id, printer: name, seq: p.seq };
  });
}

/**
 * Move a whole queued plate to another of the project's printers (PARSEC-T-8.5): say a small black-and-white plate
 * is queued on the X1C while the H2S has both colours loaded. Its pieces are laid out afresh on that printer's bed,
 * resting the way that printer takes them; if one doesn't fit, or they don't all fit on one bed, nothing changes.
 * The plate takes the next number on that printer, goes to the front of this project's queue there (`at: "next"`) or
 * the back, and is pinned so a re-plan leaves it where it was put.
 */
export async function movePlate(sql: Sql, project: Project, plateId: number, printerId: number, at: "next" | "last", userId: string | null) {
  const p = await plateFor(sql, project, plateId);
  if (p.printer_id === printerId) return reorder(sql, project, p, at, userId);
  const [link] = await sql<{ paused: boolean }[]>`select paused from project_printers where project_id = ${project.id} and printer_id = ${printerId}`;
  if (!link) throw new Forbidden("that printer isn't one of this project's");
  const pr = await printerOf(sql, printerId, p);
  if (link.paused) throw new Forbidden(`${pr.name} is paused for this project; resume it first`);
  const { s, parts } = await projectModel(sql, project.id);
  const part = new Map(parts.map((x) => [x.elem, x]));
  const scale = Number(p.scale);
  const pieces = p.layout.map((l) => {
    const o = part.get(l.elem)?.fit.on[printerId];
    if (!o) throw new Forbidden(`${part.get(l.elem)?.name || l.elem} doesn't fit the ${pr.name}`);
    return { elem: l.elem, o };
  });
  const fps = await footprints(sql, project, pieces.map((x) => ({ elem: x.elem, down: x.o.down })));
  const nest = new RasterNest(pr.bed.x, pr.bed.y, [...pr.exclude, ...outside(pr.reach[0], pr.bed)], { spacing: s.spacingMm, res: NEST_RES });
  // Biggest first, as the planner packs.
  const order = pieces.map((_, i) => i).sort((a, b) => pieces[b].o.w * pieces[b].o.d - pieces[a].o.w * pieces[a].o.d);
  const layout: LayoutItem[] = [];
  for (const i of order) {
    const { elem, o } = pieces[i];
    const fp = fps.get(`${elem}|${o.down}`)!;
    const outline = fp.map((q) => q.map(([x, y]) => [x * scale, y * scale] as [number, number]));
    const spot = nest.insert(`${project.id}|${elem}|${o.down}|${scale}|${JSON.stringify(outline)}`, outline);
    if (!spot) throw new ConflictError(`plate ${p.seq}'s pieces don't all fit on one ${pr.name} bed; move some pieces to another plate first`);
    layout.push({ elem, x: spot.x, y: spot.y, rot: spot.rot, down: o.down, h: o.h, ...extents(fp, spot.rot, scale) });
  }
  centreNested(layout, pr.bed, pr.exclude, s.spacingMm / 2, pr.reach);
  return sql.begin(async (tx) => {
    const [{ seq }] = await tx<{ seq: number }[]>`select coalesce(max(seq), 0)::int + 1 as seq from plates where project_id = ${project.id} and printer_id = ${printerId}`;
    const [{ lo, hi }] = await tx<{ lo: number | null; hi: number | null }[]>`
      select min(position)::float as lo, max(position)::float as hi from plates where project_id = ${project.id} and printer_id = ${printerId} and status = 'queued'`;
    const position = at === "next" ? (lo ?? p.position) - 1 : (hi ?? p.position) + 1;
    await tx`update plates set printer_id = ${printerId}, seq = ${seq}, position = ${position}, layout = ${tx.json(layout as never)}, pinned = true, edited_at = now(), downloaded_at = null where id = ${p.id}`;
    await tx`insert into events (user_id, project_id, action, plate_id, before, after) values (${userId}, ${project.id}, 'plate_printer', ${p.id},
      ${tx.json({ printerId: p.printer_id, seq: p.seq } as never)}, ${tx.json({ printerId, seq, at } as never)})`;
    return { id: p.id, printerId, printer: pr.name, seq };
  });
}

/**
 * After parts change filament (PARSEC-T-6.5), the queued plates a re-plan keeps (pinned, or holding a pinned part)
 * still carry the old one, so the change looked like it did nothing: moving a plate to another printer pins it.
 * Each such plate whose pieces now all print in one filament takes it, keeping its printer, place and pin; one that
 * now mixes filaments is unpinned so the re-plan splits it. Also says which of the parts have pieces already printed
 * or printing, which stay as they are.
 */
export async function followFilament(sql: Sql, projectId: number, elems: string[]) {
  if (!elems.length) return { recoloured: 0, unpinned: 0, printed: [] as string[] };
  // A file taken before the change is the old colour: let the re-plan have those plates.
  await sql`update plates p set downloaded_at = null, hold_until = null where p.project_id = ${projectId} and p.status = 'queued'
    and exists (select 1 from plate_items i where i.plate_id = p.id and i.elem in ${sql(elems)})`;
  const kept = await sql<{ id: number; filament_code: string; codes: string[]; colours: string[] }[]>`
    select p.id, coalesce(array_to_string(p.filaments, '+'), p.filament_code) as filament_code,
      array_agg(distinct coalesce(array_to_string(pt.palette, '+'), pt.filament_code)) as codes, array_agg(distinct pt.colour) as colours
    from plates p join plate_items i on i.plate_id = p.id join parts pt on pt.project_id = p.project_id and pt.elem = i.elem
    where p.project_id = ${projectId} and p.status = 'queued'
      and (p.pinned or exists (select 1 from plate_items j join parts q on q.project_id = j.project_id and q.elem = j.elem where j.plate_id = p.id and q.pinned))
      and exists (select 1 from plate_items k where k.plate_id = p.id and k.elem in ${sql(elems)})
    group by p.id`;
  let recoloured = 0, unpinned = 0;
  for (const p of kept) {
    if (p.codes.length === 1 && p.codes[0]) {
      if (p.codes[0] === p.filament_code) continue;
      // A multi-colour plate's key is its filaments joined with '+' (PARSEC-T-22.5).
      const fils = p.codes[0].split("+");
      await sql`update plates set filament_code = ${fils[0]}, filaments = ${fils.length > 1 ? fils : null}, filament_grams = case when ${fils.length > 1} then filament_grams end, lego_colours = ${p.colours} where id = ${p.id}`;
      recoloured++;
    } else {
      await sql`update plates set pinned = false where id = ${p.id}`;
      unpinned++;
    }
  }
  const printed = await sql<{ name: string }[]>`
    select distinct coalesce(nullif(pt.name, ''), pt.elem) as name from parts pt
    where pt.project_id = ${projectId} and pt.elem in ${sql(elems)}
      and exists (select 1 from plate_items i join plates p on p.id = i.plate_id where i.elem = pt.elem and p.project_id = ${projectId} and p.status in ('printing', 'done'))
    order by 1`;
  return { recoloured, unpinned, printed: printed.map((r) => r.name) };
}
