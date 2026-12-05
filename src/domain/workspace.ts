import type { Sql } from "../db/index.ts";
import { listProjects, type Priority } from "./projects.ts";
import { userPrinters } from "./printers.ts";
import { overview } from "./service.ts";
import { projectStock } from "./shelf.ts";

/**
 * The workshop at a glance (PARSEC-T-16.3): every project a user belongs to, the printers they own, and a ranked list of
 * what needs them next. Built from each project's own overview and stock, so it agrees with the project pages.
 */

export type ProjectStatus = "waiting" | "done" | "paused" | "blocked" | "at_risk" | "on_track";
export type Severity = "bad" | "warn" | "info";

export interface Attention {
  id: string;
  kind: "ask" | "idle" | "finishing" | "short" | "paused" | "late" | "too_big" | "empty";
  severity: Severity;
  title: string;
  detail: string;
  /** When it happens, for "finishing" (ISO); the page says it in local time. */
  at?: string;
  projectId: number | null;
  printerId: number | null;
  action: { label: string; to: string } | null;
}

interface PlateBrief {
  id: number;
  seq: number;
  printerId: number;
  projectId: number;
  slug: string;
  project: string;
  filamentCode: string;
  filament: string;
  hex: string;
  pieces: number;
  grams: number;
  seconds: number;
  startedAt: Date | null;
}

const PRIORITY_ORDER = `case pj.priority when 'high' then 0 when 'normal' then 1 else 2 end`;

async function plates(sql: Sql, where: ReturnType<Sql>, order: ReturnType<Sql>, limit?: number): Promise<PlateBrief[]> {
  return sql<PlateBrief[]>`
    select p.id, p.seq, p.printer_id as "printerId", pj.id as "projectId", pj.slug, pj.name as project, p.filament_code as "filamentCode",
      coalesce(f.name, p.filament_code) as filament, coalesce(f.hex, '#888888') as hex, p.pieces, p.grams, p.seconds, p.started_at as "startedAt"
    from plates p join projects pj on pj.id = p.project_id left join filaments f on f.code = p.filament_code
    where ${where} order by ${order} ${limit ? sql`limit ${limit}` : sql``}`;
}

/** Due date (YYYY-MM-DD) vs. estimated finish (ISO): late when it finishes after the end of the due day. */
const lateFor = (due: string | null, eta: string) => due !== null && new Date(eta).getTime() > new Date(`${due}T23:59:59`).getTime();

export async function workspace(sql: Sql, userId: string) {
  const all = (await listProjects(sql, userId)).filter((p) => p.role);
  const active = all.filter((p) => !p.archivedAt);
  const printers = await userPrinters(sql, userId);
  const printerIds = printers.map((p) => p.id);
  const printerName = new Map(printers.map((p) => [p.id, p.name]));

  // ---------- projects ----------
  const cards = [];
  const shortByCode = new Map<string, { code: string; name: string; hex: string; need: number; onHand: number; projects: { id: number; slug: string; name: string }[] }>();
  for (const p of active) {
    const o = await overview(sql, p.id);
    const stock = await projectStock(sql, p.id);
    const short = stock.filter((s) => s.short);
    for (const s of short) {
      const e = shortByCode.get(s.code) ?? { code: s.code, name: s.name, hex: s.hex, need: 0, onHand: s.onHand, projects: [] };
      e.need += s.needNext;
      e.projects.push({ id: p.id, slug: p.slug, name: p.name });
      shortByCode.set(s.code, e);
    }
    const done = o.progress.of > 0 && o.progress.pieces >= o.progress.of;
    const pausedOn = o.printers.filter((pr) => pr.paused).map((pr) => ({ id: pr.id, name: pr.name }));
    const allPaused = o.printers.length > 0 && pausedOn.length === o.printers.length;
    const late = !done && lateFor(p.dueDate, o.eta.date);
    const status: ProjectStatus = o.progress.of === 0 ? "waiting" : done ? "done" : allPaused ? "paused" : short.length ? "blocked" : late ? "at_risk" : "on_track";
    cards.push({
      id: p.id,
      slug: p.slug,
      name: p.name,
      kind: p.kind,
      public: p.public,
      material: p.material,
      role: p.role,
      priority: p.priority as Priority,
      rank: p.rank,
      dueDate: p.dueDate,
      status,
      late,
      progress: { pieces: o.progress.pieces, of: o.progress.of, percent: o.progress.percent },
      eta: o.progress.of > 0 && !done ? o.eta.date : null,
      printerHoursLeft: o.eta.remainingPrinterHours,
      printers: o.printers.map((pr) => ({ id: pr.id, name: pr.name, paused: pr.paused, queued: pr.queued.n, printing: pr.printing.n, hours: (pr.queued.seconds + pr.printing.seconds) / 3600 })),
      pausedOn,
      short: short.map((s) => ({ code: s.code, name: s.name, hex: s.hex, need: s.needNext, onHand: s.onHand })),
      tooBig: o.needsSplit.length,
    });
  }

  // ---------- printers ----------
  const printing = printerIds.length ? await plates(sql, sql`p.printer_id = any(${printerIds}::int[]) and p.status = 'printing'`, sql`p.printer_id`) : [];
  // What each printer prints next, for now: the first queued plate of the highest-priority project that isn't paused there.
  // The Schedule (PARSEC-T-16.5) will decide this properly, batching by filament across projects.
  const next = new Map<number, PlateBrief[]>();
  for (const id of printerIds) {
    next.set(
      id,
      await plates(
        sql,
        sql`p.printer_id = ${id} and p.status = 'queued' and pj.archived_at is null
          and not exists (select 1 from project_printers pp where pp.project_id = p.project_id and pp.printer_id = ${id} and pp.paused)`,
        sql`${sql.unsafe(PRIORITY_ORDER)}, pj.rank, p.position`,
        3,
      ),
    );
  }
  const live = printerIds.length
    ? await sql<{ printer_id: number; connected: boolean; state: string | null; percent: number | null; remaining_min: number | null; prompt: string | null; prompt_plate_id: number | null; updated_at: Date }[]>`
        select s.printer_id, s.connected, s.state, s.percent, s.remaining_min, s.prompt, s.prompt_plate_id, s.updated_at from printer_status s
        where s.printer_id = any(${printerIds}::int[]) and exists (select 1 from printer_lan l where l.printer_id = s.printer_id and l.enabled)`
    : [];
  const liveBy = new Map(live.map((l) => [l.printer_id, l]));
  const pausedRows = printerIds.length
    ? await sql<{ printer_id: number; project_id: number; slug: string; name: string }[]>`
        select pp.printer_id, pj.id as project_id, pj.slug, pj.name from project_printers pp join projects pj on pj.id = pp.project_id
        where pp.paused and pp.printer_id = any(${printerIds}::int[]) and pj.archived_at is null order by pj.rank`
    : [];
  const finishAt = (p: PlateBrief) => {
    const l = liveBy.get(p.printerId);
    if (l?.connected && l.remaining_min !== null) return new Date(l.updated_at.getTime() + l.remaining_min * 60_000);
    return p.startedAt ? new Date(p.startedAt.getTime() + p.seconds * 1000) : null;
  };
  const brief = (p: PlateBrief) => ({ id: p.id, seq: p.seq, projectId: p.projectId, slug: p.slug, project: p.project, filamentCode: p.filamentCode, filament: p.filament, hex: p.hex, pieces: p.pieces, grams: p.grams, hours: p.seconds / 3600 });
  const printerCards = printers.map((pr) => {
    const now = printing.find((p) => p.printerId === pr.id) ?? null;
    const l = liveBy.get(pr.id);
    const end = now ? finishAt(now) : null;
    const started = now?.startedAt ? now.startedAt.getTime() : null;
    const progress = l?.connected && l.percent !== null ? l.percent / 100 : started && end ? Math.min(0.99, Math.max(0, (Date.now() - started) / (end.getTime() - started))) : null;
    return {
      id: pr.id,
      code: pr.code,
      name: pr.name,
      model: pr.model,
      bed: pr.bed,
      watched: !!l,
      connected: l?.connected ?? false,
      printing: now ? { ...brief(now), startedAt: now.startedAt, finishAt: end?.toISOString() ?? null, progress } : null,
      next: (next.get(pr.id) ?? []).map(brief),
      pausedFor: pausedRows.filter((r) => r.printer_id === pr.id).map((r) => ({ id: r.project_id, slug: r.slug, name: r.name })),
    };
  });

  // ---------- what needs you, worst first ----------
  const attention: Attention[] = [];
  for (const pr of printerCards) {
    const l = liveBy.get(pr.id);
    if (l?.prompt === "failed" && l.prompt_plate_id) {
      const [pl] = await plates(sql, sql`p.id = ${l.prompt_plate_id}`, sql`p.id`);
      if (pl)
        attention.push({ id: `ask-${pr.id}`, kind: "ask", severity: "bad", title: `${pr.name} stopped early`, detail: `Did ${pl.project} #${pl.seq} fail?`, projectId: pl.projectId, printerId: pr.id, action: { label: "Answer", to: `/p/${pl.slug}/plates/${pl.id}` } });
    }
    const up = pr.next[0];
    if (!pr.printing && up) {
      attention.push({ id: `idle-${pr.id}`, kind: "idle", severity: "warn", title: `${pr.name} is free`, detail: `Next: ${up.project} #${up.seq} in ${up.filament}`, projectId: up.projectId, printerId: pr.id, action: { label: "Start it", to: `/p/${up.slug}/plates/${up.id}` } });
    } else if (pr.printing?.finishAt && new Date(pr.printing.finishAt).getTime() < Date.now() - 10 * 60_000 && !l?.connected) {
      // Past its estimated finish and nobody's said: probably done and waiting on the bed.
      const p = pr.printing;
      attention.push({
        id: `overdue-${pr.id}`,
        kind: "finishing",
        severity: "warn",
        title: `${pr.name} should be done`,
        detail: `${p.project} #${p.seq} was due off the bed${up ? `; next is ${up.project} #${up.seq}` : ""}. Mark it done or failed`,
        at: p.finishAt ?? undefined,
        projectId: p.projectId,
        printerId: pr.id,
        action: { label: "Mark it", to: `/p/${p.slug}/plates/${p.id}` },
      });
    } else if (pr.printing?.finishAt && new Date(pr.printing.finishAt).getTime() - Date.now() < 12 * 3600_000) {
      const swap = up && up.filamentCode !== pr.printing.filamentCode;
      attention.push({
        id: `finishing-${pr.id}`,
        kind: "finishing",
        severity: "info",
        title: `${pr.name} frees up`,
        detail: up ? `Next: ${up.project} #${up.seq}${swap ? `; swap ${pr.printing.filament} for ${up.filament}` : ` in ${up.filament}`}` : "Nothing queued after this plate",
        at: pr.printing.finishAt,
        projectId: pr.printing.projectId,
        printerId: pr.id,
        action: up ? { label: swap ? "Plan swap" : "See plate", to: `/p/${up.slug}/plates/${up.id}` } : null,
      });
    }
  }
  for (const s of shortByCode.values()) {
    const missing = Math.max(0, s.need - s.onHand);
    attention.push({
      id: `short-${s.code}`,
      kind: "short",
      severity: "bad",
      title: `${s.name}: ${kgText(missing)} short`,
      detail: `${s.projects.map((p) => p.name).join(", ")} ${s.projects.length > 1 ? "need" : "needs"} ${kgText(s.need)} soon; the shelf has ${kgText(s.onHand)}`,
      projectId: s.projects[0]?.id ?? null,
      printerId: null,
      action: { label: "Open shelf", to: "/filament" },
    });
  }
  for (const r of pausedRows) {
    if (!active.some((p) => p.id === r.project_id)) continue;
    attention.push({ id: `paused-${r.printer_id}-${r.project_id}`, kind: "paused", severity: "warn", title: `${printerName.get(r.printer_id)} is paused for ${r.name}`, detail: `${r.name}'s plates skip it until you resume`, projectId: r.project_id, printerId: r.printer_id, action: { label: "Resume", to: `/p/${r.slug}/queues` } });
  }
  for (const c of cards) {
    if (c.late && c.eta && c.dueDate)
      attention.push({ id: `late-${c.id}`, kind: "late", severity: "warn", title: `${c.name} finishes after it's due`, detail: `Due ${c.dueDate}; at this pace it finishes ${c.eta.slice(0, 10)}`, projectId: c.id, printerId: null, action: { label: "Raise priority", to: `/p/${c.slug}/settings` } });
    if (c.tooBig > 0 && c.status !== "done")
      attention.push({ id: `too-big-${c.id}`, kind: "too_big", severity: "warn", title: `${c.tooBig} ${c.tooBig === 1 ? "part is" : "parts are"} too big for any printer`, detail: `${c.name}: split them or mark them bought`, projectId: c.id, printerId: null, action: { label: "Open parts", to: `/p/${c.slug}/parts` } });
    if (c.status === "waiting" && c.role !== "view")
      attention.push({ id: `empty-${c.id}`, kind: "empty", severity: "info", title: `${c.name} has no parts yet`, detail: "Import files or share a drop-off link", projectId: c.id, printerId: null, action: { label: "Import files", to: `/p/${c.slug}/import` } });
  }
  const rank: Record<Severity, number> = { bad: 0, warn: 1, info: 2 };
  const kindRank: Attention["kind"][] = ["ask", "short", "idle", "paused", "late", "finishing", "too_big", "empty"];
  attention.sort((a, b) => rank[a.severity] - rank[b.severity] || kindRank.indexOf(a.kind) - kindRank.indexOf(b.kind));

  return { projects: cards, archived: all.filter((p) => p.archivedAt).map((p) => ({ id: p.id, slug: p.slug, name: p.name, archivedAt: p.archivedAt })), printers: printerCards, attention };
}

function kgText(g: number) {
  return g >= 1000 ? `${(g / 1000).toFixed(1)} kg` : `${Math.round(g)} g`;
}

/**
 * Every queued plate on the user's printers, grouped by project in priority order (PARSEC-T-16.3). Read-only: it shows
 * each project's own queue as planned today. The merged, swap-aware timeline is PARSEC-T-16.5.
 */
export async function schedule(sql: Sql, userId: string, limit = 40) {
  const printers = await userPrinters(sql, userId);
  const out = [];
  const shortCache = new Map<number, Set<string>>();
  const shortFor = async (projectId: number) => {
    let s = shortCache.get(projectId);
    if (!s) shortCache.set(projectId, (s = new Set((await projectStock(sql, projectId)).filter((r) => r.short).map((r) => r.code))));
    return s;
  };
  for (const pr of printers) {
    const [now] = await plates(sql, sql`p.printer_id = ${pr.id} and p.status = 'printing'`, sql`p.id`);
    const projects = await sql<{ id: number; slug: string; name: string; priority: Priority; rank: number; paused: boolean; queued: number; seconds: number }[]>`
      select pj.id, pj.slug, pj.name, pj.priority, pj.rank, coalesce(pp.paused, false) as paused, count(*)::int as queued, sum(p.seconds)::float8 as seconds
      from plates p join projects pj on pj.id = p.project_id left join project_printers pp on pp.project_id = p.project_id and pp.printer_id = p.printer_id
      where p.printer_id = ${pr.id} and p.status = 'queued' and pj.archived_at is null
      group by pj.id, pp.paused order by ${sql.unsafe(PRIORITY_ORDER)}, pj.rank`;
    const lanes = [];
    for (const pj of projects) {
      const short = await shortFor(pj.id);
      const list = await plates(sql, sql`p.printer_id = ${pr.id} and p.project_id = ${pj.id} and p.status = 'queued'`, sql`p.position`, limit);
      lanes.push({
        projectId: pj.id,
        slug: pj.slug,
        project: pj.name,
        priority: pj.priority,
        paused: pj.paused,
        queued: pj.queued,
        hours: pj.seconds / 3600,
        plates: list.map((p) => ({ id: p.id, seq: p.seq, filamentCode: p.filamentCode, filament: p.filament, hex: p.hex, pieces: p.pieces, grams: p.grams, hours: p.seconds / 3600, short: short.has(p.filamentCode) })),
      });
    }
    out.push({
      id: pr.id,
      code: pr.code,
      name: pr.name,
      printing: now ? { id: now.id, seq: now.seq, projectId: now.projectId, slug: now.slug, project: now.project, filament: now.filament, hex: now.hex, startedAt: now.startedAt, hours: now.seconds / 3600 } : null,
      projects: lanes,
    });
  }
  return { printers: out };
}
