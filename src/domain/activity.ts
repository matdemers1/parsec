import type { Sql } from "../db/index.ts";
import { pieces } from "../shared/format.ts";
import type { ActivityItem, ActivityKind } from "../shared/activity.ts";
import { materialName, type Material } from "./materials.ts";
import { UNDO_WINDOW_MS } from "./service.ts";

/** A project's activity in plain words (PARSEC-T-41.5): what printed, what people wrote, what they changed. */

/** What a plate went through. Everything else that isn't bookkeeping is a change someone made. */
const PRINTS = ["start", "done", "failed", "not_started", "printed_again", "reprint", "runout_print", "runout_cancel"];
/** Left out: said by another line (a post, a check on its plate), or the planner's own notes. */
const QUIET = ["replan", "undo", "post", "check_in"];

interface Row {
  id: number;
  at: Date;
  action: string;
  plate: { id: number; seq: number; pieces: number; hex: string | null; status: string; checked: boolean; outcome: string | null } | null;
  printer: string | null;
  before: Record<string, unknown> | null;
  after: Record<string, unknown> | null;
  undone: boolean;
  latest: boolean;
  by: string | null;
}

const many = (n: number, one: string, more = `${one}s`) => `${n.toLocaleString("en-US")} ${n === 1 ? one : more}`;

/** One event as a sentence. `who` starts the ones a person did; `name` turns a part's number into its name. */
export function sentence(r: Pick<Row, "action" | "after" | "before" | "printer" | "by"> & { plate: Pick<NonNullable<Row["plate"]>, "seq" | "pieces" | "outcome"> | null }, name: (elem: string) => string): { title: string; detail: string } {
  const who = r.by ?? "Someone";
  const a = r.after ?? {};
  const str = (k: string) => String(a[k] ?? "");
  const n = Number(a["n"] ?? a["qty"] ?? a["count"] ?? 0);
  const plate = r.plate ? `Plate ${r.plate.seq}` : "A plate";
  const on = r.printer ? ` on ${r.printer}` : "";
  const did = (title: string, detail = "") => ({ title: `${who} ${title}`, detail });
  switch (r.action) {
    case "start":
      return { title: `${plate} started${on}`, detail: r.plate ? pieces(r.plate.pieces) : "" };
    case "done":
      return { title: `${plate} finished${on}`, detail: r.plate ? `${pieces(r.plate.pieces)}${r.plate.outcome === "good" ? ", all good" : r.plate.outcome === "some" ? ", some failed" : ""}` : "" };
    case "failed":
      return { title: `${plate} failed${on}`, detail: "It went back to the front of the line" };
    case "not_started":
      return { title: `${plate} went back in line`, detail: `${r.printer ?? "The printer"} began another print, so this one wasn't on it` };
    case "printed_again":
      return { title: `Plate ${str("plate")} was printed again`, detail: str("answer") === "more" ? "More were needed, so the copy counts" : str("answer") === "replace" ? "In place of one that came out bad" : "Just an extra" };
    case "reprint":
      return { title: `${pieces(Number(a["to"] ?? 0))} of ${name(str("elem"))} to print again`, detail: `From plate ${Number(/#0*(\d+)/.exec(str("plate"))?.[1] ?? 0) || str("plate")}` };
    case "runout_print":
      return did(`added ${str("title")} to use up a spool`, Number(a["count"]) > 1 ? `${a["count"]} of them` : "");
    case "runout_cancel":
      return did("took a plate that uses up a spool out of the line");
    case "project_created":
      return did("started this project");
    case "project_setup_done":
      return did("finished setting it up");
    case "project_updated": {
      const parts: string[] = [];
      if ("name" in a) parts.push(`renamed it to ${str("name")}`);
      if ("dueDate" in a) parts.push(a["dueDate"] ? "set the due date" : "took the due date off");
      if ("public" in a) parts.push(a["public"] ? "made its page public" : "made it private");
      if ("archived" in a) parts.push(a["archived"] ? "finished the project" : "brought it back");
      return did(parts.join(", ") || "changed the project", a["dueDate"] ? new Date(`${str("dueDate")}T12:00:00Z`).toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric", timeZone: "UTC" }) : "");
    }
    case "material":
      return did(`changed it to ${materialName(str("material") as Material)}`, r.before?.["material"] ? `It was ${materialName(String(r.before["material"]) as Material)}` : "");
    case "import":
      return did("added files", many(Number(a["parts"] ?? 0), "kind of piece", "kinds of piece"));
    case "drop_off":
      return { title: `${str("name")} sent files`, detail: many((a["files"] as unknown[] | undefined)?.length ?? 1, "file") };
    case "share_link_created":
      return did(`made a drop-off link for ${str("name")}`);
    case "share_link_changed":
      return a["on"] ? did(`turned ${str("name")}'s drop-off link back on`) : did(`changed when ${str("name")}'s drop-off link ends`);
    case "share_link_revoked":
      return did("turned a drop-off link off");
    case "invite_used":
      return did("joined the project");
    case "member_role":
      return did("changed who's on the project");
    case "stages":
      return did("changed what happens after printing", Array.isArray(r.after) ? (r.after as string[]).join(", ") : "");
    case "stage_advance":
      return did(`marked ${pieces(Number(a["moved"] ?? 0))} ${str("stage").toLowerCase()}`);
    case "stage_count":
      return did(`counted ${n} of ${name(str("elem"))} ${str("stage").toLowerCase()}`);
    case "step_mark":
      return did(`marked ${str("step") || "a step"} ${str("stage").toLowerCase()}`);
    case "step_unmark":
      return did(`took ${str("step") || "a step"} back`, `It was ${str("stage").toLowerCase()}`);
    case "part_qty":
      return did(`changed how many ${name(str("elem"))} to print`, `${r.before?.["qty"] ?? "?"} to ${n}`);
    case "part_pin":
      return did(a["pinned"] ? `keeps ${name(str("elem"))} the way it prints` : `lets ${name(str("elem"))} change again`);
    case "part_supports":
      return did(`changed the supports on ${name(str("elem"))}`);
    case "part_remove":
      return did(`took ${pieces(n)} of ${name(str("elem"))} out`);
    case "part_delete":
      return did(`deleted ${name(str("elem"))}`, Number(a["kept"]) ? `${pieces(Number(a["kept"]))} already printed` : "");
    case "colours_confirmed":
      return did("looked over the colors");
    case "libraries":
      return did("changed which libraries it uses");
    case "kit_print":
      return did(`added ${Number(a["count"]) > 1 ? `${a["count"]} × ` : ""}${str("kit")}`, many(Number(a["parts"] ?? 0), "kind of piece", "kinds of piece"));
    case "kit_start":
      return did(`started printing ${str("group")}`);
    case "kit_pause":
      return did(`made ${str("group")} wait`);
    case "kit_remove":
      return did(`took ${str("group")} out`);
    case "plate_layout":
      return did(`rearranged ${plate.toLowerCase()}`, pieces(Number(a["pieces"] ?? 0)));
    case "plate_move":
      return did("moved pieces to another plate", pieces((a["pieces"] as unknown[] | undefined)?.length ?? 0));
    case "plate_printer":
      return did(`moved ${plate.toLowerCase()}`, `${a["at"] === "last" ? "Last" : "Next"} in line${on}`);
    case "pin":
      return did(`kept ${plate.toLowerCase()} as it is`);
    case "unpin":
      return did(`let ${plate.toLowerCase()} be planned again`);
    case "replan":
      return did("changed how its plates are planned", many(Number(a["plates"] ?? 0), "plate") + " left");
  }
  return did(r.action.replaceAll("_", " "));
}

export async function projectActivity(sql: Sql, projectId: number, opts: { kind: ActivityKind; before?: Date; limit: number; /** Someone who works on it: events show, not only posts. */ editor: boolean }): Promise<{ items: ActivityItem[]; more: string | null }> {
  const { kind, before, limit } = opts;
  const wantsEvents = opts.editor && kind !== "posts";
  const rows = wantsEvents
    ? await sql<Row[]>`
        select e.id::int, e.at, e.action, e.before, e.after, e.undone_at is not null as undone, pr.name as printer,
          coalesce(nullif(u.display_name, ''), split_part(u.email, '@', 1)) as by,
          case when p.id is not null then json_build_object('id', p.id, 'seq', p.seq, 'pieces', p.pieces, 'hex', f.hex, 'status', p.status, 'checked', p.checked_at is not null, 'outcome', p.outcome) end as plate,
          not exists (select 1 from events l where l.plate_id = e.plate_id and l.id > e.id and l.undone_at is null and l.action <> 'undo') as latest
        from events e left join plates p on p.id = e.plate_id left join printers pr on pr.id = p.printer_id left join filaments f on f.code = p.filament_code left join users u on u.id = e.user_id
        where e.project_id = ${projectId} and (not (e.action = any(${QUIET})) or (e.action = 'replan' and e.after->>'reason' like 'settings %'))
          ${kind === "prints" ? sql`and e.action = any(${PRINTS})` : kind === "changes" ? sql`and not (e.action = any(${PRINTS}))` : sql``}
          ${before ? sql`and date_trunc('milliseconds', e.at) < ${before}` : sql``}
        order by e.at desc, e.id desc limit ${limit + 1}`
    : [];
  const posts =
    kind === "all" || kind === "posts"
      ? await sql<{ id: number; at: Date; title: string; body: string; photos: ActivityItem["photos"]; by: string | null }[]>`
          select p.id, p.at, p.title, p.body, p.photos,
            (select coalesce(nullif(u.display_name, ''), split_part(u.email, '@', 1)) from events e join users u on u.id = e.user_id
              where e.project_id = p.project_id and e.action = 'post' and (e.after->>'id')::int = p.id limit 1) as by
          from posts p where p.project_id = ${projectId} ${before ? sql`and date_trunc('milliseconds', p.at) < ${before}` : sql``} order by p.at desc, p.id desc limit ${limit + 1}`
      : [];
  const elems = [...new Set(rows.map((r) => r.after?.["elem"]).filter((e): e is string => typeof e === "string"))];
  const names = new Map(elems.length ? (await sql<{ elem: string; name: string | null }[]>`select elem, name from parts where project_id = ${projectId} and elem = any(${elems})`).map((p) => [p.elem, p.name || p.elem]) : []);
  const stepIds = [...new Set(rows.map((r) => r.after?.["stepId"]).filter((s): s is number => typeof s === "number"))];
  const steps = new Map(stepIds.length ? (await sql<{ id: number; name: string }[]>`select id, name from build_steps where project_id = ${projectId} and id = any(${stepIds})`).map((s) => [s.id, s.name]) : []);
  const now = Date.now();
  const items: ActivityItem[] = [
    ...rows.map((r) => {
      const step = steps.get(Number(r.after?.["stepId"]));
      const words = sentence(step ? { ...r, after: { ...r.after, step } } : r, (e) => names.get(e) ?? e);
      const print = PRINTS.includes(r.action);
      return {
        key: `e${r.id}`,
        id: r.id,
        at: new Date(r.at).toISOString(),
        kind: print ? ("print" as const) : ("change" as const),
        action: r.action,
        ...words,
        by: r.by,
        plate: r.plate ? { id: r.plate.id, seq: r.plate.seq, hex: r.plate.hex, pieces: r.plate.pieces, printer: r.printer ?? "" } : null,
        undone: r.undone,
        undoable: !r.undone && r.latest && ["start", "done", "failed"].includes(r.action) && now - new Date(r.at).getTime() < UNDO_WINDOW_MS,
        // Only its latest finish asks how it came out.
        ask: r.action === "done" && !r.undone && r.latest && r.plate?.status === "done" && !r.plate.checked,
      };
    }),
    ...posts.map((p) => ({ key: `p${p.id}`, id: p.id, at: new Date(p.at).toISOString(), kind: "post" as const, action: "post", title: p.title, detail: p.body, by: opts.editor ? p.by : null, plate: null, undone: false, undoable: false, ask: false, photos: p.photos })),
  ].sort((a, b) => (a.at < b.at ? 1 : a.at > b.at ? -1 : b.id - a.id));
  if (items.length <= limit) return { items, more: null };
  // The next page starts before this one's last moment, so everything from one moment stays on one page.
  const cut = items[limit].at;
  const page = items.slice(0, limit).filter((x) => x.at !== cut);
  const kept = page.length ? page : items.slice(0, limit);
  return { items: kept, more: kept.at(-1)!.at };
}
