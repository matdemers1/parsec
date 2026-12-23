import { useEffect, useMemo, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { Dialog, DialogActions, Menu, MenuItem, useAsk } from "../../components/dialog.tsx";
import { Icon } from "../../components/icons.tsx";
import { Spool } from "../../components/Spool.tsx";
import type { Shelf, ShelfFilament } from "../../lib/api.ts";
import { ago, kg } from "../../lib/format.ts";
import { daysUntil, inShort } from "../../lib/road.ts";
import { fullName, liveSpools, fullness, needIn, SPAN_DAYS, spoolsOf, toBuy, useShelfActs, type Span } from "../../lib/shelf.ts";
import { soft } from "../../lib/today.ts";
import { useToast } from "../../lib/toast.tsx";

const DAY = 86400_000;
const FOR: Record<Span, string> = { weeks: "for the next two weeks", month: "for the next month", all: "for everything planned" };

export interface ToBuy {
  f: ShelfFilament;
  /** When each spool is needed, the ones on the way already taken off. */
  by: (string | null)[];
  ordered: number;
}

/** What to buy for a span, the one that runs out first on top, and what's on the way. */
export function buyList(s: Shelf, span: Span, now = Date.now()): { buy: ToBuy[]; way: ToBuy[]; enough: ShelfFilament[] } {
  const count = new Map<string, number>();
  for (const o of s.orders) count.set(o.code, (count.get(o.code) ?? 0) + 1);
  const rows = s.filaments.map((f) => ({ f, by: toBuy(f, span, count.get(f.code) ?? 0, now), ordered: count.get(f.code) ?? 0 }));
  const first = (r: ToBuy) => (r.by.length ? (r.by[0] ? Date.parse(r.by[0]) : 9e15) : 9e16);
  return {
    buy: rows.filter((r) => r.by.length).sort((a, b) => first(a) - first(b)),
    way: rows.filter((r) => r.ordered),
    enough: rows.filter((r) => !r.by.length && !r.ordered && r.f.needAll >= 0.5).map((r) => r.f).sort((a, b) => (Date.parse(a.buyBy[0] ?? "") || 9e15) - (Date.parse(b.buyBy[0] ?? "") || 9e15) || b.needAll - a.needAll),
  };
}

const sum = (l: ToBuy[]) => l.reduce((a, r) => a + r.by.length, 0);
/** "today", "tomorrow", "Mon" or "Jan 6", for the middle of a sentence. */
const day = (at: string) => (daysUntil(at) <= 0 ? "today" : inShort(at, true));
const byDay = (at: string) => (daysUntil(at) <= 0 ? "today" : `by ${day(at)}`);
const dateOnly = (at: string) => new Date(at).toLocaleDateString(undefined, { month: "long", day: "numeric" });

/** The page's name and line on this tab. */
export function buyHead(s: Shelf, span: Span): { title: string; sub: string } {
  const { buy, way } = buyList(s, span);
  const n = sum(buy);
  const soon = span === "weeks" ? n : sum(buyList(s, "weeks").buy);
  if (!n && way.length) return { title: `${spoolsOf(s.orders.length)} on the way`, sub: "Nothing else to buy." };
  if (!n) return { title: "Nothing to buy", sub: s.filaments.some((f) => f.needAll >= 0.5) ? `You have enough ${FOR[span]}.` : "Nothing is planned." };
  const way_ = way.length ? ` ${spoolsOf(s.orders.length)} on the way.` : "";
  if (span !== "weeks") return { title: span === "all" ? `${spoolsOf(n)} to finish everything` : `${spoolsOf(n)} for the next month`, sub: `${soon === 0 ? "None" : soon === n ? "All" : `Only ${soon}`} of them ${soon === 1 ? "is" : "are"} for the next two weeks.${way_}` };
  const parts = buy.slice(0, 2).map((r) => `${r.by.length} ${soft(r.f.name)} ${r.f.kind}${r.by[0] ? ` ${byDay(r.by[0])}` : ""}`);
  return { title: `Buy ${spoolsOf(n)}`, sub: `${parts.join(" and ")}${buy.length > 2 ? `, and ${buy.length - 2} more ${buy.length === 3 ? "color" : "colors"}` : ""}. That covers the next two weeks.${way_}` };
}

/** To buy (PARSEC-T-43.2): how many spools of what and by when, and the ones on the way. */
export function BuyTab({ shelf, span, canEdit }: { shelf: Shelf; span: Span; canEdit: boolean }) {
  const [params] = useSearchParams();
  const lit = params.get("for");
  const { buy, way, enough } = useMemo(() => buyList(shelf, span), [shelf, span]);
  const [more, setMore] = useState(false);
  const [ordering, setOrdering] = useState<"new" | "change" | null>(null);
  useEffect(() => {
    if (lit) document.getElementById(`buy-${lit}`)?.scrollIntoView({ block: "center" });
  }, [lit]);
  const some = more || enough.length <= 7 ? enough : enough.slice(0, 6);
  if (!buy.length && !way.length && !enough.length)
    return <p className="rounded-[20px] bg-surface-raised px-6 py-8 text-sm text-fg-secondary">When a project has plates to print, what they need shows here with how much of it you have.</p>;
  return (
    <div className="grid items-start gap-x-9 gap-y-6 lg:grid-cols-[minmax(0,1fr)_340px]">
      <div className="min-w-0 space-y-6 max-lg:order-last">
        {buy.length > 0 && (
          <Group title="Buy these" sub="the one that runs out first is on top">
            {buy.map((r) => (
              <Row key={r.f.code} f={r.f} span={span} shelf={shelf} lit={lit === r.f.code} tone="text-status-warn" says={r.by[0] ? `${r.by.length} ${r.by.length > 1 && span === "all" ? `from ${day(r.by[0])}` : byDay(r.by[0])}` : `${r.by.length} when you can`} />
            ))}
          </Group>
        )}
        {way.length > 0 && (
          <Group title="On the way" sub={`ordered ${ago(shelf.orders[0].orderedAt)}`}>
            {way.map((r) => (
              <Row key={r.f.code} f={r.f} span={span} shelf={shelf} lit={lit === r.f.code && !r.by.length} says={r.f.buyBy[0] ? `${r.ordered}, needed ${inShort(r.f.buyBy[0])}` : `${r.ordered} on the way`} tone="text-fg-secondary">
                {canEdit && <WayMenu r={r} onChange={() => setOrdering("change")} />}
              </Row>
            ))}
          </Group>
        )}
        {enough.length > 0 && (
          <Group title="You have enough" sub={FOR[span]}>
            {some.map((f) => (
              <Row key={f.code} f={f} span={span} shelf={shelf} lit={lit === f.code} tone={f.buyBy.length ? "text-fg-secondary" : "text-status-good"} says={f.buyBy.length ? (f.buyBy[0] ? `${f.onHand < 1 ? "Needed" : "Lasts to"} ${day(f.buyBy[0])}` : "Lasts a while") : `${kg(f.onHand - f.needAll)} spare`} />
            ))}
            {some.length < enough.length && (
              <button type="button" className="btn-quiet btn-sm mt-1" onClick={() => setMore(true)}>
                <Icon name="chevron" className="h-4 w-4" />
                {enough.length - some.length} more colors, all enough
              </button>
            )}
          </Group>
        )}
      </div>
      {buy.length > 0 ? <ListPanel buy={buy} span={span} shelf={shelf} canEdit={canEdit} onOrdered={() => setOrdering("new")} /> : way.length > 0 && <WayPanel way={way} shelf={shelf} canEdit={canEdit} />}
      {ordering && <OrderWindow rows={ordering === "new" ? buy.map((r) => ({ f: r.f, n: r.by.length })) : way.map((r) => ({ f: r.f, n: r.ordered }))} change={ordering === "change"} onClose={() => setOrdering(null)} />}
    </div>
  );
}

function Group({ title, sub, children }: { title: string; sub: string; children: React.ReactNode }) {
  return (
    <section aria-label={title}>
      <h2 className="flex flex-wrap items-baseline gap-x-2.5 px-2 pb-1.5 text-[17px] font-semibold">
        {title} <span className="text-sm font-normal text-fg-muted">{sub}</span>
      </h2>
      {children}
    </section>
  );
}

function Row({ f, span, shelf, says, tone, lit, children }: { f: ShelfFilament; span: Span; shelf: Shelf; says: string; tone: string; lit: boolean; children?: React.ReactNode }) {
  const need = needIn(f, span);
  const plates = f.projects.length === 1 ? `${f.projects[0].name}, ${f.plates} ${f.plates === 1 ? "plate" : "plates"}` : f.projects.length ? f.projects.map((p) => p.name).join(", ") : "Nothing planned";
  const full = Math.max(0, ...liveSpools(shelf.spools, f.code).map(fullness));
  return (
    <div id={`buy-${f.code}`} className={`flex flex-wrap items-center gap-x-4 gap-y-1.5 rounded-2xl px-2 py-2.5 sm:flex-nowrap ${lit ? "bg-surface-raised" : ""}`}>
      <Spool hex={f.hex} size={42} left={full} />
      <div className="min-w-0 flex-1 basis-40 sm:basis-0">
        <div className="truncate text-[15px] font-semibold" title={fullName(f)}>
          {f.name} <span className="font-normal text-fg-secondary">{f.line === `${f.kind} Basic` ? f.kind : f.line}</span>
        </div>
        <div className="truncate text-[13px] text-fg-secondary" title={plates}>
          {plates}
        </div>
      </div>
      <div className="min-w-0 max-sm:order-last max-sm:w-full max-sm:pl-[60px] sm:w-[216px] sm:shrink-0">
        <div className="h-2.5 overflow-hidden rounded-full bg-surface-control">
          {f.onHand >= 1 && <div className="filament-edge h-full rounded-full" style={{ width: `${need > 0 ? Math.max(3, Math.min(100, (100 * f.onHand) / need)) : 100}%`, background: f.hex }} />}
        </div>
        <div className="mt-1 truncate text-[13px] text-fg-secondary tabular">
          {need >= 0.5 ? `Needs ${kg(need)}` : "Needs none yet"}, you have {f.onHand >= 1 ? kg(f.onHand) : "none"}
        </div>
      </div>
      <div className={`shrink-0 whitespace-nowrap text-right text-sm font-medium tabular sm:w-[150px] ${tone}`}>{says}</div>
      {children}
    </div>
  );
}

function WayMenu({ r, onChange }: { r: ToBuy; onChange: () => void }) {
  const a = useShelfActs();
  return (
    <Menu label={`${fullName(r.f)} on the way`} className="icon-btn" trigger={<Icon name="more" className="h-4 w-4" />}>
      <MenuItem onClick={() => a.arrived.mutate([r.f.code])}>{r.ordered === 1 ? "It's here" : "They're here"}</MenuItem>
      <MenuItem onClick={onChange}>Change how many</MenuItem>
      <MenuItem bad onClick={() => a.ordered.mutate([{ code: r.f.code, count: 0 }])}>
        Not ordered after all
      </MenuItem>
    </Menu>
  );
}

const PANEL = "rounded-[22px] bg-surface-raised p-6 lg:sticky lg:top-6";

function ListPanel({ buy, span, shelf, canEdit, onOrdered }: { buy: ToBuy[]; span: Span; shelf: Shelf; canEdit: boolean; onOrdered: () => void }) {
  const toast = useToast();
  const n = sum(buy);
  const now = Date.now();
  const copy = async (rows: { f: ShelfFilament; by: (string | null)[] }[]) => {
    const text = rows.map((r) => `${r.by.length} × ${r.f.maker} ${r.f.line} ${r.f.name}${r.f.custom ? "" : ` (${r.f.code})`}, 1 kg${r.by[0] ? `, ${byDay(r.by[0])}` : ""}`).join("\n");
    try {
      await navigator.clipboard.writeText(text);
      toast({ text: `Copied ${spoolsOf(rows.reduce((a, r) => a + r.by.length, 0))}`, tone: "good" }, 3000);
    } catch {
      toast({ text: "The browser didn't allow copying.", tone: "bad" });
    }
  };
  // A long list reads as spools by date: how many now, how many later.
  const until = [SPAN_DAYS.weeks, SPAN_DAYS.month].map((d) => now + d * DAY);
  const split = (from: number, to: number) => buy.map((r) => ({ f: r.f, by: r.by.filter((b) => (b ? Date.parse(b) : Infinity) > from && (b ? Date.parse(b) : Infinity) <= to) })).filter((r) => r.by.length);
  const last = buy.flatMap((r) => r.by).filter(Boolean).sort().at(-1);
  const periods = [
    { title: "In the next two weeks", rows: split(-Infinity, until[0]) },
    { title: `Then by ${dateOnly(new Date(until[1]).toISOString())}`, rows: split(until[0], until[1]) },
    { title: last && Date.parse(last) > until[1] ? `Later, to ${dateOnly(last)}` : "Later", rows: split(until[1], Infinity) },
  ].filter((p) => p.rows.length);
  const long = n > 12 && periods.length > 1;
  const later = span === "all" ? 0 : sum(buyList(shelf, "all").buy) - n;
  const next = buyList(shelf, "all").buy.flatMap((r) => r.by.slice(buy.find((b) => b.f === r.f)?.by.length ?? 0).map((by) => ({ f: r.f, by }))).filter((x) => x.by).sort((a, b) => a.by!.localeCompare(b.by!))[0];
  return (
    <aside className={PANEL} aria-label="To buy">
      <h2 className="text-xl font-semibold">To buy</h2>
      <p className="mt-0.5 text-sm text-fg-secondary">{spoolsOf(n)}, 1 kg each</p>
      {long ? (
        <dl className="mt-4 space-y-3.5">
          {periods.map((p) => (
            <div key={p.title}>
              <dt className="flex justify-between gap-3 text-sm font-semibold">
                {p.title} <span className="tabular">{p.rows.reduce((a, r) => a + r.by.length, 0)}</span>
              </dt>
              <dd className="mt-1 text-sm text-fg-secondary">{p.rows.map((r) => `${r.by.length} ${soft(r.f.name)}${r.f.kind === "PLA" ? "" : ` ${r.f.kind}`}`).join(", ")}</dd>
            </div>
          ))}
        </dl>
      ) : (
        <ul className="mt-4 space-y-3">
          {buy.map((r) => (
            <li key={r.f.code} className="flex items-center gap-3">
              <Spool hex={r.f.hex} size={34} left={1} />
              <span className="min-w-0 flex-1">
                <span className="block truncate text-sm font-semibold">{fullName(r.f)}</span>
                <span className="block truncate text-[13px] text-fg-secondary">{r.by[0] ? `by ${new Date(r.by[0]).toLocaleDateString(undefined, { weekday: "long", month: "long", day: "numeric" })}` : "no date yet"}</span>
              </span>
              <span className="text-base font-semibold tabular">{r.by.length}</span>
            </li>
          ))}
        </ul>
      )}
      <div className="mt-5 space-y-2.5">
        <button type="button" className="btn-primary btn-lg w-full" onClick={() => void copy(buy)}>
          <Icon name="copy" className="h-5 w-5" />
          Copy the list
        </button>
        {long && periods[0].title.startsWith("In the next") && (
          <button type="button" className="btn-ghost btn-lg w-full" onClick={() => void copy(periods[0].rows)}>
            Copy only the next {periods[0].rows.reduce((a, r) => a + r.by.length, 0)}
          </button>
        )}
        {canEdit && (
          <button type="button" className={long ? "btn-quiet w-full" : "btn-ghost btn-lg w-full"} onClick={onOrdered}>
            I ordered these
          </button>
        )}
      </div>
      {later > 0 && next && (
        <p className="mt-5 border-t border-edge pt-4 text-[13px] leading-relaxed text-fg-secondary">
          <span className="block font-semibold text-fg">{later} more after that</span>
          The next is {fullName(next.f)}, by {dateOnly(next.by!)}.
        </p>
      )}
    </aside>
  );
}

function WayPanel({ way, shelf, canEdit }: { way: ToBuy[]; shelf: Shelf; canEdit: boolean }) {
  const a = useShelfActs();
  const { confirm } = useAsk();
  const n = shelf.orders.length;
  return (
    <aside className={PANEL} aria-label="On the way">
      <h2 className="text-xl font-semibold">On the way</h2>
      <p className="mt-0.5 text-sm text-fg-secondary">
        {spoolsOf(n)}, ordered {ago(shelf.orders[0].orderedAt)}
      </p>
      <ul className="mt-4 space-y-3">
        {way.map((r) => (
          <li key={r.f.code} className="flex items-center gap-3">
            <Spool hex={r.f.hex} size={34} left={1} />
            <span className="min-w-0 flex-1">
              <span className="block truncate text-sm font-semibold">{fullName(r.f)}</span>
              <span className="block truncate text-[13px] text-fg-secondary">{r.f.buyBy[0] ? `needed ${inShort(r.f.buyBy[0])}` : "to have some in"}</span>
            </span>
            <span className="text-base font-semibold tabular">{r.ordered}</span>
          </li>
        ))}
      </ul>
      {canEdit && (
        <div className="mt-5 space-y-2.5">
          <button type="button" className="btn-primary btn-lg w-full" disabled={a.arrived.isPending} onClick={() => a.arrived.mutate(undefined)}>
            <Icon name="box" className="h-5 w-5" />
            {n === 1 ? "It's here, add it" : "They're here, add them"}
          </button>
          <button
            type="button"
            className="btn-ghost btn-lg w-full"
            disabled={a.ordered.isPending}
            onClick={async () => (await confirm({ title: "Not ordered after all?", body: `${n === 1 ? "The spool goes" : `All ${n} spools go`} back on the list to buy.`, action: "Take the order off" })) && a.ordered.mutate(way.map((r) => ({ code: r.f.code, count: 0 })))}
          >
            Not ordered after all
          </button>
        </div>
      )}
      <p className="mt-4 text-[13px] text-fg-muted">Scanning a box ticks it off too.</p>
    </aside>
  );
}

/** How many of each were ordered: what the list said, unless you bought more or fewer. */
function OrderWindow({ rows, change, onClose }: { rows: { f: ShelfFilament; n: number }[]; change: boolean; onClose: () => void }) {
  const a = useShelfActs();
  const [n, setN] = useState<Record<string, number>>(() => Object.fromEntries(rows.map((r) => [r.f.code, r.n])));
  const total = Object.values(n).reduce((x, y) => x + y, 0);
  const act = change ? a.ordered : a.order;
  const save = () => {
    const items = rows.map((r) => ({ code: r.f.code, count: n[r.f.code] }));
    if (change) a.ordered.mutate(items, { onSuccess: onClose });
    else a.order.mutate(items.filter((i) => i.count > 0), { onSuccess: onClose });
  };
  return (
    <Dialog title={change ? "What's on the way" : "What did you order?"} sub="They count as on the way until you scan them or say they're here." width="sm" busy={act.isPending} onClose={onClose}>
      <ul className="-mr-2 max-h-[50vh] space-y-1 overflow-y-auto pr-2">
        {rows.map(({ f }) => (
          <li key={f.code} className="flex items-center gap-3 py-1.5">
            <Spool hex={f.hex} size={32} left={1} />
            <span className="min-w-0 flex-1 truncate text-sm font-medium">{fullName(f)}</span>
            <Stepper value={n[f.code]} onChange={(v) => setN({ ...n, [f.code]: v })} label={fullName(f)} />
          </li>
        ))}
      </ul>
      <DialogActions>
        <button type="button" className="btn-ghost" onClick={onClose}>
          Cancel
        </button>
        <button type="button" className="btn-primary" disabled={act.isPending || (!change && !total)} onClick={save}>
          {change ? "Save" : `${spoolsOf(total)} on the way`}
        </button>
      </DialogActions>
    </Dialog>
  );
}

export function Stepper({ value, onChange, label, min = 0, max = 200 }: { value: number; onChange: (n: number) => void; label: string; min?: number; max?: number }) {
  const b = "grid h-9 w-9 place-items-center rounded-lg text-lg leading-none text-fg-secondary hover:bg-surface-control hover:text-fg disabled:opacity-40";
  return (
    <span className="inline-flex items-center rounded-xl bg-surface-sunken p-0.5" role="group" aria-label={label}>
      <button type="button" className={b} aria-label={`Fewer ${label}`} disabled={value <= min} onClick={() => onChange(value - 1)}>
        −
      </button>
      <input className="w-9 bg-transparent text-center text-sm font-semibold tabular focus:outline-none" inputMode="numeric" aria-label={`How many ${label}`} value={value} onChange={(e) => onChange(Math.max(min, Math.min(max, Number(e.target.value.replace(/\D/g, "")) || 0)))} />
      <button type="button" className={b} aria-label={`More ${label}`} disabled={value >= max} onClick={() => onChange(value + 1)}>
        +
      </button>
    </span>
  );
}
