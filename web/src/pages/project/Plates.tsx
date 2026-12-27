import { useMemo, useState, type ReactNode } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Link, useSearchParams } from "react-router-dom";
import { coverage, plateMatches, plateNeeds, type PlateFilter } from "../../../../src/shared/plateFilter.ts";
import { waitsFor, type RoadPlate } from "../../../../src/shared/road.ts";
import { Bar, Empty, Loading, PartThumb, PlatePicture, Swatch } from "../../components/bits.tsx";
import { Menu, MenuItem } from "../../components/dialog.tsx";
import { Icon } from "../../components/icons.tsx";
import { PlateMenu, usePausePrinter, usePlateActs } from "../../components/plates.tsx";
import { PanelLabel, SidePanel } from "../../components/SidePanel.tsx";
import { FilterSelect, SearchField, Tabs } from "../../components/ui.tsx";
import { api, type Plate, type Queue } from "../../lib/api.ts";
import { useToast } from "../../lib/toast.tsx";
import { hours, int, kg, pieces } from "../../lib/format.ts";
import { partName, taken, useParts, usePlates, usePlateWords } from "../../lib/plates.ts";
import { useProject } from "../../lib/project.tsx";
import { shortWhen, useLit, useRoad, useRoadPlates, useWide } from "../../lib/road.ts";
import { atWhen, soft } from "../../lib/today.ts";
import { useStock } from "./stock.ts";

/**
 * A project's plates (PARSEC-T-41.2): a column per printer for a big project, one list for a small one or for one
 * printer, with filters that live in the address. The 3MF is on every plate; the rest is in its menu.
 */

const FIRST = 40;
const GRAMS = [100, 250, 500, 1000];
const HOURS = [1, 3, 6, 12];

export default function Plates() {
  const { canEdit, isOwner, to } = useProject();
  const q = usePlates();
  const road = useRoad();
  const at = useRoadPlates();
  const words = usePlateWords();
  const wide = useWide();
  const [params, setParams] = useSearchParams();
  const [asked, setAsked] = useState(false);
  const [showDone, setShowDone] = useState(false);
  // On a phone the filters fold behind a button.
  const [filters, setFilters] = useState(false);
  const set = (change: Record<string, string | null>) => {
    const next = new URLSearchParams(params);
    for (const [k, v] of Object.entries(change)) {
      if (v) next.set(k, v);
      else next.delete(k);
    }
    setParams(next, { replace: true });
  };
  const num = (k: string) => (Number(params.get(k)) > 0 ? Number(params.get(k)) : null);
  const filter: PlateFilter = { filament: params.get("filament"), maxGrams: num("max"), maxHours: num("hours"), fitsLoaded: params.get("fits") === "1" };
  const find = (params.get("q") ?? "").trim().toLowerCase();
  const filtering = !!(filter.filament || filter.maxGrams || filter.maxHours || filter.fitsLoaded || find);
  const printers = useMemo(() => q.data?.printers ?? [], [q.data]);
  const code = printers.some((p) => p.code === params.get("printer")) ? params.get("printer")! : "";
  const byTime = useMemo(() => (a: Plate, b: Plate) => (at.get(a.id)?.end ?? "9").localeCompare(at.get(b.id)?.end ?? "9"), [at]);
  const fits = (p: Plate, pr: Queue) => plateMatches(p, filter, pr.loaded ?? null) && (!find || `plate ${p.seq} ${p.filament.name} ${words(p)} ${p.items.map((i) => i.elem).join(" ")}`.toLowerCase().includes(find));
  const pick = Number(params.get("plate")) || null;

  if (!q.data) return <Loading q={q} what="the plates" />;
  if (!printers.length)
    return (
      <Empty title="No printers on this project yet" action={isOwner ? <Link className="btn-primary" to={to("/settings")}>Choose printers</Link> : undefined}>
        {isOwner ? "Pick which of your printers it may use, and its plates are planned." : "The owner chooses them in the project's settings."}
      </Empty>
    );

  const total = printers.reduce((a, p) => a + p.printing.length + p.queued.length, 0);
  const shown = code ? printers.filter((p) => p.code === code) : printers;
  const columns = !code && printers.length > 1 && total > 16;
  const all = shown.flatMap((pr) => [...pr.printing, ...pr.queued].filter((p) => !filtering || fits(p, pr)));
  const list = code ? all : [...all].sort((a, b) => (a.status === b.status ? byTime(a, b) : a.status === "printing" ? -1 : 1));
  const done = shown.flatMap((p) => p.recent).filter((p) => !filtering || fits(p, shown.find((x) => x.id === p.printerId)!)).sort((a, b) => (b.doneAt ?? "").localeCompare(a.doneAt ?? ""));
  const everything = printers.flatMap((p) => [...p.printing, ...p.queued, ...p.recent]);
  const picked = everything.find((p) => p.id === pick) ?? (columns ? undefined : list[0]);
  const open = (p: Plate) => (setAsked(true), set({ plate: String(p.id) }));
  const close = () => (setAsked(false), set({ plate: null }));

  return (
    <div className="space-y-4">
      <Callouts />
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2.5">
        {printers.length > 1 && (
          <Tabs
            label="Printer"
            value={code}
            onChange={(v) => set({ printer: v, plate: null })}
            tabs={[{ id: "", label: wide ? "All printers" : "All" }, ...printers.map((p) => ({ id: p.code, label: `${p.name} ${p.printing.length + p.queued.length || ""}`.trim() }))]}
          />
        )}
        <button className="btn-ghost sm:hidden" aria-expanded={filters} onClick={() => setFilters((v) => !v)}>
          <Icon name="filter" className="h-4 w-4" />
          Filter
        </button>
        <div className={`${filters || filtering ? "flex" : "hidden"} w-full flex-wrap gap-2.5 sm:contents`}>
          <Filters printers={shown} filter={filter} set={set} />
        </div>
        {(total > 12 || find) && <SearchField className="w-full sm:ml-auto sm:w-52" value={params.get("q") ?? ""} onChange={(v) => set({ q: v })} placeholder="Find a plate" />}
      </div>
      {filtering && (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
          <span className="font-semibold">
            {int(all.length)} of {int(shown.reduce((a, p) => a + p.printing.length + p.queued.length, 0))} plates {all.length === 1 ? "fits" : "fit"}
          </span>
          {filter.fitsLoaded && !columns && shown.length === 1 && <span className="text-fg-secondary">{loadedText(shown[0])}</span>}
          <button className="btn-quiet btn-sm -ml-1.5" onClick={() => set({ filament: null, max: null, hours: null, fits: null, q: null })}>
            Clear filters
          </button>
        </div>
      )}
      {columns ? (
        <>
          <div className={`grid grid-cols-1 items-start gap-4 lg:grid-cols-2 ${printers.length > 2 ? "xl:grid-cols-3" : ""}`}>
            {printers.map((pr) => (
              <Column key={pr.id} pr={pr} plates={[...pr.printing, ...pr.queued].filter((p) => !filtering || fits(p, pr))} at={at} words={words} filtering={!!filter.fitsLoaded} picked={asked ? pick : null} onPick={open} onMore={() => set({ printer: pr.code })} printers={printers} />
            ))}
          </div>
          {asked && picked && <PlateSheet plate={picked} printers={printers} onClose={close} />}
        </>
      ) : (
        <div className="flex items-start gap-5">
          <div className="min-w-0 flex-1">
            {code && <Status pr={shown[0]} at={at} />}
            {list.length === 0 && <p className="px-4 py-6 text-sm text-fg-muted">{filtering ? "No plate fits these filters." : road.data && road.data.pieces >= road.data.of && road.data.of > 0 ? "Every plate is printed." : "No plates to print."}</p>}
            <Rows plates={list} at={at} words={words} one={!!code} picked={wide || asked ? picked?.id : undefined} onPick={open} printers={printers} />
            {done.length > 0 && (
              <>
                <button className="flex items-center gap-2 px-4 py-3.5 text-sm text-fg-secondary hover:text-fg" aria-expanded={showDone} onClick={() => setShowDone((v) => !v)}>
                  <Icon name="chevron" className={`h-4 w-4 transition-transform ${showDone ? "rotate-90" : ""}`} />
                  {int(code || filtering ? done.length : Math.max(done.length, road.data?.done ?? 0))} finished {done.length === 1 ? "plate" : "plates"}
                </button>
                {showDone && <Rows plates={done} at={at} words={words} one={!!code} picked={wide || asked ? picked?.id : undefined} onPick={open} printers={printers} />}
              </>
            )}
          </div>
          {picked && (wide || asked) && <PlateSheet plate={picked} printers={printers} onClose={close} asked={asked} />}
        </div>
      )}
      {!canEdit && <p className="text-xs text-fg-muted">Only people on this project can print or change its plates.</p>}
    </div>
  );
}

// ---------- filters ----------

function Filters({ printers, filter, set }: { printers: Queue[]; filter: PlateFilter; set: (c: Record<string, string | null>) => void }) {
  const filaments = new Map<string, string>();
  for (const pr of printers) for (const p of [...pr.printing, ...pr.queued]) for (const f of p.filaments?.length ? p.filaments : [p.filament]) filaments.set(f.code, f.name);
  // A filament from a bookmark that no plate uses any more still shows as chosen.
  if (filter.filament && !filaments.has(filter.filament)) filaments.set(filter.filament, filter.filament);
  const names = [...filaments].sort((a, b) => a[1].localeCompare(b[1]));
  const reports = printers.some((pr) => pr.loaded);
  const upTo = (list: number[], v: number | null | undefined) => [...new Set([...list, ...(v ? [v] : [])])].sort((a, b) => a - b);
  return (
    <>
      {reports && (
        <button className="chip h-10 !rounded-xl" aria-pressed={!!filter.fitsLoaded} onClick={() => set({ fits: filter.fitsLoaded ? null : "1" })} title="Plates the spools in the printer can print now, with a tenth to spare">
          Fits what's loaded
        </button>
      )}
      {names.length > 1 || filter.filament ? (
        // Two kinds can share a colour's name: tell them apart by code.
        <FilterSelect label="Filament" value={filter.filament ?? ""} onChange={(v) => set({ filament: v })} options={[{ id: "", label: "Any filament" }, ...names.map(([id, n]) => ({ id, label: names.filter((x) => x[1] === n).length > 1 ? `${n} (${id})` : n }))]} />
      ) : null}
      <FilterSelect label="Longest" value={String(filter.maxHours ?? "")} onChange={(v) => set({ hours: v })} options={[{ id: "", label: "Any length" }, ...upTo(HOURS, filter.maxHours).map((h) => ({ id: String(h), label: `Under ${h} ${h === 1 ? "hour" : "hours"}` }))]} />
      <FilterSelect label="Heaviest" value={String(filter.maxGrams ?? "")} onChange={(v) => set({ max: v })} options={[{ id: "", label: "Any weight" }, ...upTo(GRAMS, filter.maxGrams).map((g) => ({ id: String(g), label: `Under ${kg(g)}` }))]} />
    </>
  );
}

const loadedText = (pr: Queue) => (pr.loaded?.length ? `Loaded: ${pr.loaded.map((s) => `${soft(s.filament)}${s.grams === null ? "" : ` ${s.grams} g`}`).join(", ")}` : pr.loaded ? "Nothing with a tag is loaded." : "This printer doesn't say what's loaded.");

// ---------- what stands in the way ----------

export function Callout({ title, children, action }: { title: ReactNode; children?: ReactNode; action?: ReactNode }) {
  return (
    <div className="card flex flex-wrap items-center gap-x-4 gap-y-3 px-5 py-4">
      <Icon name="alert" className="h-5 w-5 shrink-0 text-status-warn" />
      <div className="min-w-[min(100%,14rem)] flex-1">
        <div className="text-[15px] font-semibold">{title}</div>
        {children && <div className="text-sm text-fg-secondary">{children}</div>}
      </div>
      {action && <div className="flex flex-wrap gap-2">{action}</div>}
    </div>
  );
}

function Callouts() {
  const { to, canEdit, isOwner, info } = useProject();
  const road = useRoad().data;
  const stock = useStock(canEdit).data;
  const parts = useParts().data;
  if (!canEdit || !road) return null;
  const waits = road.plates.filter((p) => p.waits);
  const missing = (stock ?? []).filter((s) => s.short && waits.some((p) => p.filaments.includes(s.code)));
  const say = (code: string) => {
    const list = waits.filter((p) => p.filaments.includes(code));
    return list.length === 1 ? `Plate ${list[0].seq} is` : `${list.length} plates are`;
  };
  const big = (parts?.parts ?? []).filter((p) => p.needsSplit && p.printed < p.qty);
  const paused = (info?.printers ?? []).filter((p) => p.paused);
  const late = info?.dueDate && road.finish && new Date(road.finish) > new Date(`${info.dueDate}T23:59:59`);
  return (
    <>
      <Stopped />
      {missing.length > 0 && (
        <Callout
          title={missing.length === 1 ? `${say(missing[0].code)} waiting for ${soft(missing[0].name)}` : `${waits.length} plates are waiting for filament`}
          action={
            <>
              <Link className="btn-ghost" to={to(missing.length === 1 ? `/stock?filament=${encodeURIComponent(missing[0].code)}` : "/stock")}>
                Use another color
              </Link>
              {isOwner && (
                <Link className="btn-ghost" to="/filament/buy">
                  What to buy
                </Link>
              )}
            </>
          }
        >
          {missing.map((s) => {
            const by = road.runsOut.find((r) => r.code === s.code);
            return (
              <span key={s.code} className="block">
                {missing.length > 1 && `${s.name}: `}
                {missing.length > 1 ? "the" : "The"} next ones need {kg(s.needNext)}, and {isOwner ? "you have" : "the shelf has"} {kg(s.onHand)}.{by && Date.parse(by.at) > Date.now() + 600_000 ? ` Have it by ${atWhen(by.at)} to lose no time.` : ""}
              </span>
            );
          })}
        </Callout>
      )}
      {late && (
        <Callout title="It finishes after it's due" action={isOwner && <Link className="btn-ghost" to="/projects">Print order</Link>}>
          It goes first on the printers until it's back on time. {isOwner ? "Move it up your list to keep it there." : ""}
        </Callout>
      )}
      {big.length > 0 && (
        <Callout title={`${big.length} ${big.length === 1 ? "kind of piece is" : "kinds of piece are"} too big for the printers`} action={<Link className="btn-ghost" to={to("/parts?show=look")}>See {big.length === 1 ? "it" : "them"}</Link>}>
          They stay out of the plates until they're split.
        </Callout>
      )}
      {paused.length > 0 && isOwner && <Paused printers={paused} />}
    </>
  );
}

/** A watched printer stopped before its plate was done: only a person can say whether it failed. */
function Stopped() {
  const { base } = useProject();
  const printers = usePlates().data?.printers ?? [];
  const acts = usePlateActs();
  const qc = useQueryClient();
  const toast = useToast();
  const fine = useMutation({
    mutationFn: (id: number) => api(`${base}/plates/${id}/dismiss`, { method: "POST" }),
    onSettled: () => qc.invalidateQueries(),
    onError: (e) => toast({ text: (e as Error).message, tone: "bad" }),
  });
  return printers.map((pr) => {
    const p = pr.live?.ask && pr.printing.find((x) => x.id === pr.live!.ask!.plateId);
    return p ? (
      <Callout
        key={pr.id}
        title={`Did plate ${p.seq} fail?`}
        action={
          <>
            <button className="btn-white" disabled={acts.busy} onClick={() => acts.mark(p, "failed")}>
              Yes, it failed
            </button>
            <button className="btn-ghost" disabled={fine.isPending} onClick={() => fine.mutate(p.id)}>
              No, it's fine
            </button>
          </>
        }
      >
        {pr.name} stopped before it finished.
      </Callout>
    ) : null;
  });
}

function Paused({ printers }: { printers: { id: number; name: string }[] }) {
  const pause = usePausePrinter();
  return (
    <Callout
      title={`${printers.map((p) => p.name).join(" and ")} ${printers.length === 1 ? "sits" : "sit"} this project out`}
      action={printers.map((p) => (
        <button key={p.id} className="btn-ghost" disabled={pause.isPending} onClick={() => pause.mutate({ id: p.id, pause: false })}>
          {pause.isPending ? "Planning…" : `Use ${printers.length > 1 ? p.name : "it"} again`}
        </button>
      ))}
    >
      New plates go to the other printers.
    </Callout>
  );
}

// ---------- the lists ----------

type At = Map<number, RoadPlate>;
export type Words = ReturnType<typeof usePlateWords>;

/** "tomorrow" in the middle of a line; the days keep their capital. */
const lower = (t: string) => t.replace(/^(Tomorrow|Yesterday)/, (d) => d.toLowerCase());

/** Where a plate stands, in a few words and a colour. */
function standing(p: Plate, at: At, first?: boolean, day?: boolean): { text: string; tone: string } {
  const r = at.get(p.id);
  const when = (t: string) => shortWhen(t, day);
  if (p.status === "done") return { text: p.doneAt ? `Done ${lower(when(p.doneAt))}` : "Done", tone: p.failedAt?.length ? "text-status-bad" : "text-fg-secondary" };
  if (p.status === "printing") return { text: r?.end && Date.parse(r.end) > Date.now() ? `Done ${lower(when(r.end))}` : "Printing", tone: "text-status-good" };
  if (r?.waits) return { text: `Needs ${soft(p.filament.name)}`, tone: "text-status-warn" };
  if (taken(p)) return { text: "Downloaded", tone: "text-status-good" };
  if (first) return { text: r?.start && Date.parse(r.start) > Date.now() + 600_000 ? `Next, ${lower(when(r.start))}` : "Next", tone: "text-fg" };
  return { text: r?.start ? when(r.start) : "Not planned", tone: "text-fg-secondary" };
}

const Colours = ({ p, small }: { p: Plate; small?: boolean }) => (
  <span className="flex shrink-0 items-center gap-1">
    {(p.filaments ?? [p.filament]).slice(0, 4).map((f, i) => (
      <Swatch key={i} hex={f.hex} label={f.name} size={small ? "h-[11px] w-[11px] !rounded-[3px]" : "h-3 w-3"} />
    ))}
  </span>
);

/** The plate's file, or the window that starts it, as a button on its row. */
function Take({ p, acts, className = "btn-ghost btn-sm" }: { p: Plate; acts: ReturnType<typeof usePlateActs>; className?: string }) {
  const { canEdit } = useProject();
  if (!canEdit || p.status !== "queued") return null;
  const got = taken(p);
  return (
    <button className={className} title={got ? `Get plate ${p.seq}'s 3MF again` : `Get plate ${p.seq}'s 3MF`} aria-label={`Get plate ${p.seq}'s 3MF`} onClick={(e) => (e.stopPropagation(), acts.file(p))}>
      <Icon name={got ? "check" : "download"} className={`h-4 w-4 ${got ? "text-status-good" : ""}`} />
      3MF
    </button>
  );
}

export function Rows({ plates, at, words, one, picked, onPick, printers, first: some = FIRST }: { first?: number; plates: Plate[]; at: At; words: Words; one: boolean; picked?: number; onPick: (p: Plate) => void; printers: Queue[] }) {
  const [n, setN] = useState(some);
  const { slug } = useProject();
  const acts = usePlateActs();
  const seen = new Set<number>();
  return (
    <>
      <ul className="space-y-0.5">
        {plates.slice(0, n).map((p) => {
          const first = p.status === "queued" && !seen.has(p.printerId) && !at.get(p.id)?.waits;
          if (first) seen.add(p.printerId);
          const s = standing(p, at, first);
          const after = at.get(p.id)?.after;
          const ahead = after?.reduce((a, x) => a + x.plates, 0) ?? 0;
          return (
            <li key={p.id} className={`flex cursor-pointer items-center gap-3 rounded-[14px] px-3 py-2 sm:gap-4 sm:px-4 ${picked === p.id ? "bg-surface-control" : "hover:bg-surface-raised"}`} onClick={() => onPick(p)}>
              <PlatePicture plate={{ id: p.id, slug: slug!, hex: p.filament.hex }} className="h-11 w-11 !bg-transparent" dim={p.status === "done"} />
              <div className="min-w-0 flex-1">
                <button className="block max-w-full truncate text-left text-[15px] font-semibold" aria-current={picked === p.id || undefined} onClick={(e) => (e.stopPropagation(), onPick(p))}>
                  Plate {p.seq}
                </button>
                <div className="truncate text-[13px] text-fg-secondary">
                  {words(p)}
                  <span className="sm:hidden">, {hours(p.hours)}</span>
                </div>
              </div>
              <div className="hidden w-28 shrink-0 items-center gap-2 lg:flex xl:w-auto min-[1420px]:w-28">
                <Colours p={p} />
                <span className="truncate text-sm xl:hidden min-[1420px]:inline">{p.filaments && p.filaments.length > 1 ? `${p.filaments.length} colors` : p.filament.name}</span>
              </div>
              <div className="hidden w-14 shrink-0 text-sm tabular text-fg-secondary md:block lg:hidden 2xl:block">{kg(p.grams)}</div>
              <div className="hidden w-[72px] shrink-0 text-sm font-medium tabular sm:block">{hours(p.hours)}</div>
              <div className={`w-[7.5rem] shrink-0 text-right sm:w-[10.5rem] text-[13px] font-medium sm:text-left sm:text-sm ${s.tone}`}>
                <span className="hidden truncate sm:block">{s.text}</span>
                <span className="block truncate sm:hidden">{standing(p, at, first, true).text}</span>
                {!one && <span className="block truncate text-[13px] font-normal text-fg-muted">{p.printerName}</span>}
                {p.failCount > 0 && p.status !== "done" && <span className="block text-xs text-status-bad">Failed {p.failCount === 1 ? "once" : `${p.failCount} times`}</span>}
                {p.status === "queued" && !taken(p) && after && (
                  <span className="block truncate text-xs font-normal text-fg-muted" title={waitsFor(after)}>
                    After {int(ahead)} other {ahead === 1 ? "plate" : "plates"}
                  </span>
                )}
                {p.pinned && p.status === "queued" && <span className="block text-xs text-fg-muted">Kept as it is</span>}
              </div>
              <div className="-mr-1 hidden w-[7.25rem] shrink-0 items-center justify-end gap-1 sm:flex" onClick={(e) => e.stopPropagation()}>
                <Take p={p} acts={acts} />
                {p.status === "done" && acts.pending(p) && (
                  <button className="btn-ghost btn-sm" onClick={() => acts.check(p)}>
                    Check it
                  </button>
                )}
                <PlateMenu plate={p} printers={printers} />
              </div>
            </li>
          );
        })}
      </ul>
      {plates.length > n && (
        <button className="btn-quiet ml-2 mt-1" onClick={() => setN((v) => v + 100)}>
          {int(plates.length - n)} more
        </button>
      )}
    </>
  );
}

/** What a printer is doing for this project, in a line. */
function status(pr: Queue, at: At): { text: string; pct: number | null; tone?: string } {
  const now = pr.printing[0];
  if (now) {
    const end = at.get(now.id)?.end;
    const l = pr.live?.plateId === now.id && pr.live.connected ? pr.live : null;
    const ran = now.startedAt ? (100 * (Date.now() - Date.parse(now.startedAt))) / (now.hours * 3600_000) : 0;
    const paused = l?.state === "PAUSE";
    return { text: `Plate ${now.seq}${paused ? " is paused" : end && Date.parse(end) > Date.now() ? `, done ${atWhen(end)}` : ", should be done"}`, pct: l?.percent ?? Math.min(99, Math.max(1, ran)), tone: paused ? "text-status-warn" : undefined };
  }
  if (pr.unable) return { text: `Left out: ${pr.unable}`, pct: null, tone: "text-status-warn" };
  if (pr.paused) return { text: "Sits this project out", pct: null, tone: "text-status-warn" };
  const first = pr.queued.map((p) => at.get(p.id)?.start).filter((x): x is string => !!x).sort()[0];
  if (pr.busyElsewhere) return { text: `Busy with ${pr.busyElsewhere.project}${first ? ` until ${atWhen(first)}` : ""}`, pct: null };
  if (!pr.queued.length) return { text: "Nothing left to print here", pct: null };
  return { text: first ? (Date.parse(first) < Date.now() + 600_000 ? "Free now" : `Starts ${atWhen(first)}`) : "Nothing planned", pct: null };
}

function Status({ pr, at }: { pr: Queue; at: At }) {
  const s = status(pr, at);
  return (
    <div className="mb-3 flex items-center gap-3 px-4">
      <span className={`text-sm ${s.tone ?? "text-fg-secondary"}`}>{s.text}</span>
      {s.pct !== null && <Bar value={s.pct} of={100} className="h-1 max-w-40" />}
      <span className="ml-auto">
        <PrinterMenu pr={pr} />
      </span>
    </div>
  );
}

function PrinterMenu({ pr }: { pr: Queue }) {
  const { isOwner, canEdit } = useProject();
  const pause = usePausePrinter();
  if (!canEdit) return null;
  return (
    <Menu label={`More for ${pr.name}`} className="icon-btn -my-2" trigger={<Icon name="more" className="h-[18px] w-[18px]" />}>
      <MenuItem href={`/printers/${pr.code}`}>Open {pr.name}</MenuItem>
      {isOwner && (
        <MenuItem disabled={pause.isPending} hint={pr.paused ? "Plates come back to it" : "Its plates go to the other printers"} onClick={() => pause.mutate({ id: pr.id, pause: !pr.paused })}>
          {pr.paused ? "Use it for this project again" : "Leave it out of this project"}
        </MenuItem>
      )}
    </Menu>
  );
}

function Column({ pr, plates, at, words, filtering, picked, onPick, onMore, printers }: { pr: Queue; plates: Plate[]; at: At; words: Words; filtering: boolean; picked: number | null; onPick: (p: Plate) => void; onMore: () => void; printers: Queue[] }) {
  const acts = usePlateActs();
  const { slug } = useProject();
  const s = status(pr, at);
  const queued = plates.filter((p) => p.status === "queued");
  const SHOW = 7;
  return (
    <section id={pr.code} className="card min-w-0 px-2.5 pb-3 pt-4" aria-label={pr.name}>
      <div className="flex items-center gap-2 pl-3 pr-1">
        <h2 className="min-w-0 flex-1 truncate text-[17px] font-semibold">{pr.name}</h2>
        <span className="text-[13px] text-fg-muted">{int(queued.length)} left</span>
        <PrinterMenu pr={pr} />
      </div>
      <div className="mb-3 space-y-2 px-3 pt-1">
        <p className={`truncate text-sm ${s.tone ?? "text-fg-secondary"}`} title={s.text}>
          {s.text}
        </p>
        <Bar value={s.pct ?? 0} of={100} className="h-1" />
        {filtering && <p className="text-[13px] text-fg-muted">{loadedText(pr)}</p>}
      </div>
      <ul className="space-y-0.5">
        {queued.slice(0, SHOW).map((p, i) => (
          <li key={p.id} className={`flex cursor-pointer items-center gap-3 rounded-[14px] py-2 pl-3 pr-2 ${picked === p.id || (i === 0 && !filtering) ? "bg-surface-control" : "hover:bg-surface-sunken"}`} onClick={() => onPick(p)}>
            <PlatePicture plate={{ id: p.id, slug: slug!, hex: p.filament.hex }} className="h-9 w-9 !bg-transparent" />
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-2">
                <button className="truncate text-[15px] font-semibold" onClick={(e) => (e.stopPropagation(), onPick(p))}>
                  Plate {p.seq}
                </button>
                <Colours p={p} small />
              </div>
              {at.get(p.id)?.waits && <div className="truncate text-[13px] font-medium text-status-warn sm:hidden">Needs {soft(p.filament.name)}</div>}
              <div className={`truncate text-[13px] text-fg-secondary ${at.get(p.id)?.waits ? "hidden sm:block" : ""}`} title={words(p)}>
                {pieces(p.pieces)}, {hours(p.hours)}
                {filtering && pr.loaded && coverage(p, pr.loaded) === "unknown" && <span className="text-status-warn"> · amount not known</span>}
              </div>
            </div>
            {at.get(p.id)?.waits && <span className="hidden truncate text-[13px] font-medium text-status-warn sm:inline">Needs {soft(p.filament.name)}</span>}
            <Take p={p} acts={acts} className={`btn-ghost btn-sm ${i === 0 && !filtering ? "!bg-surface-selected" : ""}`} />
            <span className="-ml-2 -mr-1" onClick={(e) => e.stopPropagation()}>
              <PlateMenu plate={p} printers={printers} />
            </span>
          </li>
        ))}
      </ul>
      {!queued.length && <p className="px-3 py-3 text-sm text-fg-muted">{filtering ? "Nothing here fits." : "Nothing waiting."}</p>}
      {queued.length > SHOW && (
        <button className="mt-1 flex items-center gap-1.5 px-3 py-2 text-sm text-fg-secondary hover:text-fg" onClick={onMore}>
          {int(queued.length - SHOW)} more <Icon name="chevron" className="h-4 w-4" />
        </button>
      )}
    </section>
  );
}

// ---------- the plate that's picked ----------

function PlateSheet({ plate: p, printers, onClose, asked = true }: { plate: Plate; printers: Queue[]; onClose: () => void; asked?: boolean }) {
  const wide = useWide();
  const { to, canEdit, falcon, slug } = useProject();
  const at = useRoadPlates();
  const after = at.get(p.id)?.after;
  const acts = usePlateActs();
  const parts = useParts().data;
  const stock = useStock(canEdit).data;
  useLit([p.id]);
  const part = new Map((parts?.parts ?? []).map((x) => [x.elem, x]));
  const pr = printers.find((x) => x.id === p.printerId);
  const s = standing(p, at);
  const items = [...p.items].sort((a, b) => b.count - a.count);
  const sup = items.filter((i) => part.get(i.elem)?.supports).length;
  const uses = plateNeeds(p);
  const names = p.filaments ?? [p.filament];
  const enough = (code: string, need: number) => {
    if (p.status !== "queued") return null;
    const spool = pr?.loaded?.filter((l) => l.filamentCode === code).sort((a, b) => (b.grams ?? 0) - (a.grams ?? 0))[0];
    if (spool) return spool.grams === null ? "Loaded" : `${spool.grams} g loaded, ${spool.grams >= need ? "enough" : "not enough"}`;
    const row = stock?.find((x) => x.code === code);
    if (!row?.tracked) return null;
    return `${kg(Math.max(0, row.onHand))} on the shelf${row.onHand < need ? ", not enough" : ""}`;
  };
  const row = "flex w-full items-center gap-3 rounded-xl bg-surface-sunken px-3 py-2 text-left";
  const body = (
    <>
      <div className="flex items-start gap-2 pr-10 lg:pr-0">
        <div className="min-w-0 flex-1">
          <h2 className="text-xl font-semibold">Plate {p.seq}</h2>
          <p className="text-sm text-fg-secondary">
            {hours(p.hours)} on {p.printerName}
          </p>
        </div>
      </div>
      <Link to={to(`/plates/${p.id}`)} aria-label={`Open plate ${p.seq}`} className="mt-3 block">
        <PlatePicture plate={{ id: p.id, slug: slug!, hex: p.filament.hex }} bed className="h-44 w-full rounded-2xl" />
      </Link>
      <p className={`mt-3 text-sm font-medium ${s.tone}`}>
        {s.text}
        {p.pinned && p.status === "queued" && <span className="font-normal text-fg-secondary">. Kept as it is</span>}
      </p>
      {p.status === "queued" && after && <p className="mt-1 text-[13px] text-fg-secondary">{waitsFor(after)}</p>}
      <PanelLabel>On this plate</PanelLabel>
      <div className="space-y-1.5">
        {items.slice(0, 4).map((i) => (
          <Link key={i.elem} to={to(`/parts?piece=${encodeURIComponent(i.elem)}`)} className={`${row} hover:bg-surface-control`}>
            <PartThumb elem={i.elem} size={32} className="!bg-transparent" v={part.get(i.elem)?.hex ?? ""} />
            <span className="min-w-0 flex-1">
              <span className="block truncate text-sm font-medium">{partName(part.get(i.elem), i.elem)}</span>
              <span className="block text-[13px] text-fg-secondary">{pieces(i.count)}</span>
            </span>
            <Icon name="chevron" className="h-4 w-4 text-fg-muted" />
          </Link>
        ))}
        {items.length > 4 && (
          <Link to={to(`/plates/${p.id}`)} className="block px-1 pt-1 text-sm text-fg-secondary hover:text-fg">
            {items.length - 4} more kinds
          </Link>
        )}
      </div>
      <PanelLabel>Uses</PanelLabel>
      <div className="space-y-1.5">
        {uses.map((u, i) => {
          const have = enough(u.code, u.grams);
          return (
            <Link key={i} to={to(`/stock?filament=${encodeURIComponent(u.code)}`)} className={`${row} hover:bg-surface-control`}>
              <Swatch hex={names[i]?.hex ?? "#888888"} size="h-6 w-6 !rounded-lg" />
              <span className="min-w-0 flex-1">
                <span className="block truncate text-sm font-medium">
                  {names[i]?.name}, {kg(u.grams)}
                </span>
                {have && <span className={`block text-[13px] ${have.includes("not enough") ? "text-status-warn" : "text-fg-secondary"}`}>{have}</span>}
              </span>
              <Icon name="chevron" className="h-4 w-4 text-fg-muted" />
            </Link>
          );
        })}
      </div>
      <dl className="mt-4 space-y-1 text-[13px]">
        <Fact k="Strength" v={p.preset === "strength" ? "Strong" : "Standard"} />
        <Fact k="Supports" v={sup ? `On ${sup} ${sup === 1 ? "kind" : "kinds"} of piece` : "None"} />
        {falcon ? <Fact k="For" v={`Page ${p.minPage}`} /> : p.step && <Fact k="For" v={p.step.name} />}
        {p.failCount > 0 && <Fact k="Failed before" v={p.failCount === 1 ? "Once" : `${p.failCount} times`} />}
      </dl>
      {canEdit && (
        <div className="mt-5 flex flex-wrap gap-2">
          {p.status === "queued" && (
            <button className="btn-white flex-1" onClick={() => acts.go(p)}>
              <Icon name={acts.starts(p) ? "play" : "download"} className="h-4 w-4" />
              {acts.starts(p) ? "Start it" : "Get the 3MF"}
            </button>
          )}
          {p.status === "done" && (
            <button className={`${acts.pending(p) ? "btn-white" : "btn-ghost"} flex-1`} onClick={() => acts.check(p)}>
              {acts.pending(p) ? "Check the pieces" : "Something failed"}
            </button>
          )}
          {p.status === "printing" && (
            <Link className="btn-ghost flex-1" to={to(`/plates/${p.id}`)}>
              Open it
            </Link>
          )}
          {p.status === "queued" && (
            <Link className="btn-ghost" to={to(`/plates/${p.id}/arrange`)}>
              <Icon name="grid" className="h-4 w-4" />
              Rearrange
            </Link>
          )}
          <PlateMenu plate={p} printers={printers} inside="panel" className="btn-ghost px-3" />
        </div>
      )}
    </>
  );
  return (
    <SidePanel label={`Plate ${p.seq}`} asked={asked || !wide} onClose={onClose}>
      {body}
    </SidePanel>
  );
}

const Fact = ({ k, v }: { k: string; v: string }) => (
  <div className="flex justify-between gap-3">
    <dt className="text-fg-secondary">{k}</dt>
    <dd className="font-medium">{v}</dd>
  </div>
);
