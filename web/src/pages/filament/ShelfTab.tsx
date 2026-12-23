import { memo, useEffect, useMemo, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { Empty } from "../../components/bits.tsx";
import { Menu, MenuItem, Switch, useAsk } from "../../components/dialog.tsx";
import { FilterMenu, filterRow } from "../../components/FilterMenu.tsx";
import { Icon } from "../../components/icons.tsx";
import { Spool } from "../../components/Spool.tsx";
import { SearchField, Segmented } from "../../components/ui.tsx";
import type { Shelf, ShelfFilament, Spool as SpoolRow } from "../../lib/api.ts";
import { date, kg } from "../../lib/format.ts";
import { usePrintersLive } from "../../lib/printers.ts";
import { inShort } from "../../lib/road.ts";
import { byColour, byKind, coloursOf, FAMILIES, familyOf, finds, fullness, inAmount, inColour, kindAndMaker, liveSpools, madeBy, placeSpools, spoolsOf, standing, useShelfActs, whereLoaded, type Amount, type Family, type ShelfFilter, type Where } from "../../lib/shelf.ts";
import { familyWord } from "../../../../src/shared/colour.ts";

export type Group = "kind" | "maker" | "colour";
export const GROUPS: { id: Group; label: string }[] = [
  { id: "kind", label: "Kind" },
  { id: "maker", label: "Maker" },
  { id: "colour", label: "Color" },
];
const AMOUNTS: { id: Exclude<Amount, "">; label: string }[] = [
  { id: "short", label: "Short for what's planned" },
  { id: "half", label: "Under half a spool" },
  { id: "one", label: "Only one spool" },
  { id: "idle", label: "Nothing planned for it" },
  { id: "gone", label: "All used up" },
];
/** Each colour's range, light to dark, for its dot. */
const DOTS: Record<Family, [string, string]> = {
  White: ["#ffffff", "#efe7da"],
  Gray: ["#d6d8d9", "#5f6367"],
  Black: ["#3a3a3a", "#000000"],
  Brown: ["#e3cda4", "#5b3a22"],
  Red: ["#ff5a4a", "#8f1420"],
  Orange: ["#ffb066", "#e2560a"],
  Yellow: ["#fff06a", "#e0a012"],
  Green: ["#b6d84a", "#0d6b46"],
  Blue: ["#16c0bb", "#1c2f8f"],
  Purple: ["#b79cf0", "#4a2a80"],
  Pink: ["#fbc6d0", "#d61f78"],
};

const list = (v: string | null) => (v ? v.split("|") : []);

/** Your shelf (PARSEC-T-43.1): a row for each colour with its real rolls, against what its plates need. */
export function ShelfTab({ shelf, canEdit, group }: { shelf: Shelf; canEdit: boolean; group: Group }) {
  const [params, setParams] = useSearchParams();
  const [open, setOpen] = useState<Record<string, boolean>>({});
  const [row, setRow] = useState<string | null>(() => params.get("open"));
  const live = usePrintersLive();
  const [find, setFind] = useState(params.get("q") ?? "");
  const f: ShelfFilter = {
    find,
    kinds: list(params.get("kind")),
    makers: list(params.get("maker")),
    amount: (AMOUNTS.find((a) => a.id === params.get("amount"))?.id ?? "") as Amount,
    colour: FAMILIES.find((c) => c.toLowerCase() === params.get("colour")) ?? null,
    exact: params.get("only") === "1",
  };
  const lowest = params.get("sort") === "low";
  const set = (patch: Record<string, string | null>) =>
    setParams(
      (p) => {
        for (const [k, v] of Object.entries(patch)) if (v) p.set(k, v);
        else p.delete(k);
        return p;
      },
      { replace: true },
    );
  // The address follows the search, so coming back from a project finds the same list.
  useEffect(() => {
    const t = setTimeout(() => (params.get("q") ?? "") !== find && set({ q: find || null }), 300);
    return () => clearTimeout(t);
  }, [find]);
  const clear = () => {
    setFind("");
    setParams({}, { replace: true });
  };

  const all = shelf.filaments;
  const where = useMemo(() => whereLoaded(all, live.data ?? []), [all, live.data]);
  const spools = useMemo(() => new Map(all.map((x) => [x.code, liveSpools(shelf.spools, x.code)])), [all, shelf.spools]);
  const hits = all.filter((x) => (!f.kinds.length || f.kinds.includes(x.kind)) && (!f.makers.length || f.makers.includes(x.maker)) && inAmount(x, f.amount) && inColour(x, f.colour, f.exact) && finds(x, shelf.spools, f.find));
  const real = all.filter((x) => inAmount(x, ""));
  const kinds = [...new Set(real.map((x) => x.kind))].sort(byKind);
  const makers = [...new Set(real.map((x) => x.maker))].sort((a, b) => Number(b === "Bambu Lab") - Number(a === "Bambu Lab") || real.filter((x) => x.maker === b).length - real.filter((x) => x.maker === a).length);
  const filtered = f.kinds.length > 0 || f.makers.length > 0 || !!f.amount || !!f.colour || !!f.find.trim();

  const rows = (items: ShelfFilament[], sub: (x: ShelfFilament) => string) =>
    items.map((x) => <FilamentRow key={x.code} f={x} sub={sub(x)} spools={spools.get(x.code)!} ordered={shelf.orders.filter((o) => o.code === x.code).length} where={where.get(x.code)} open={row === x.code} onOpen={() => setRow(row === x.code ? null : x.code)} canEdit={canEdit} empties={row === x.code ? shelf.spools.filter((s) => s.code === x.code && s.status === "empty") : NONE} />);

  const total = (l: ShelfFilament[]) => l.reduce((a, x) => a + x.onHand, 0);
  const said = f.find.trim() ? familyWord(f.find.trim()) : null;
  /** Looked for by colour or amount, so sorted by that rather than put away by kind. */
  const flat = lowest || !!f.colour || !!f.find.trim() || !!f.amount;
  let body;
  if (!hits.length)
    body = (
      <div className="border-t border-edge pt-6">
        <Empty title="Nothing like that on your shelf" action={<button className="btn-ghost" onClick={clear}>Clear the filters</button>}>
          {f.find.trim() ? "Search takes a color, a maker, a kind, a spool's number or a word from its note." : "Take a filter off to see more."}
        </Empty>
      </div>
    );
  else if (lowest || f.amount === "short" || f.amount === "half") {
    const low = [...hits].sort((a, b) => a.onHand - b.onHand);
    const parts: [string, ShelfFilament[]][] = [
      ["Short for what's planned", low.filter((x) => standing(x).state === "short")],
      ["Under half a spool", low.filter((x) => standing(x).state !== "short" && x.onHand < 500)],
      ["The rest", low.filter((x) => standing(x).state !== "short" && x.onHand >= 500)],
    ];
    body = (
      <>
        <Found title="Lowest first" sub={`${coloursOf(hits.length)}, ${kg(total(hits))}`} onClear={clear} />
        {parts.map(
          ([title, items]) =>
            items.length > 0 && (
              <section key={title} className="mt-3 first-of-type:mt-0" aria-label={title}>
                <h3 className="flex items-baseline gap-2.5 px-2 pb-1 text-[17px] font-semibold">
                  {title} <span className="text-sm font-normal text-fg-secondary">{coloursOf(items.length)}</span>
                </h3>
                {rows(items, kindAndMaker)}
              </section>
            ),
        )}
      </>
    );
  } else if (flat) {
    const sorted = [...hits].sort((a, b) => (f.colour ? byColour(a, b) : byKind(a.kind, b.kind) || byColour(a, b)));
    const title = f.colour ? (f.exact ? f.colour : `${f.colour}, and close to it`) : said ? `${hits.length === 1 ? "1" : hits.length} ${said.toLowerCase()}${hits.length === 1 ? "" : "s"}` : f.amount ? AMOUNTS.find((a) => a.id === f.amount)!.label : `${coloursOf(hits.length)}`;
    body = (
      <>
        <Found title={title} sub={`${f.colour || f.amount ? `${coloursOf(hits.length)}, ` : ""}${kg(total(hits))} on ${spoolsOf(hits.reduce((a, x) => a + x.spools, 0))}`} onClear={clear}>
          {f.colour && <Segmented label="How close" options={[{ id: "near", label: `Close to ${f.colour.toLowerCase()}` }, { id: "only", label: `Only ${f.colour.toLowerCase()}` }]} value={f.exact ? "only" : "near"} onChange={(v) => set({ only: v === "only" ? "1" : null })} />}
        </Found>
        {rows(sorted, kindAndMaker)}
      </>
    );
  } else {
    const key = (x: ShelfFilament) => (group === "kind" ? x.kind : group === "maker" ? x.maker : familyOf(x.hex));
    const names = group === "kind" ? kinds : group === "maker" ? makers : [...FAMILIES];
    const groups = names.map((name) => ({ name: name as string, items: hits.filter((x) => key(x) === name).sort((a, b) => (group === "kind" ? 0 : byKind(a.kind, b.kind)) || byColour(a, b)) })).filter((g) => g.items.length);
    let shown = 0;
    body = (
      <>
        {filtered && <Found title={f.makers.length && !f.makers.includes("Bambu Lab") && f.makers.length === makers.length - 1 ? "Only other makers" : "Filtered"} sub={`${hits.length} of ${coloursOf(real.length)}, ${kg(total(hits))}`} onClear={clear} />}
        {groups.map((g, i) => {
          // The first one open to start with; with a filter on, as many as make one screen or two.
          const first = filtered ? shown < 24 : i === 0 && matchMedia("(min-width: 640px)").matches;
          shown += g.items.length;
          const on = open[`${group}:${g.name}`] ?? first;
          return (
            <Section key={g.name} name={g.name} items={g.items} spools={spools} open={on} onOpen={() => setOpen({ ...open, [`${group}:${g.name}`]: !on })}>
              {on && rows(g.items, group === "kind" ? madeBy : group === "maker" ? (x) => x.line : kindAndMaker)}
            </Section>
          );
        })}
      </>
    );
  }

  const count = (test: (x: ShelfFilament) => boolean) => all.filter(test).length;
  return (
    <div>
      <div className="mb-4 flex flex-wrap items-center gap-2">
        <SearchField className="w-full sm:w-72" value={find} onChange={setFind} placeholder="Color, maker, kind or number" label="Find filament by color, maker, kind, note or spool number" />
        <div className="-mx-4 flex gap-2 overflow-x-auto px-4 [scrollbar-width:none] sm:mx-0 sm:px-0 [&::-webkit-scrollbar]:hidden">
          <FilterMenu any="Any kind" many="kinds" options={kinds.map((k) => ({ id: k, label: k, n: count((x) => x.kind === k && inAmount(x, "")) }))} value={f.kinds} onChange={(v) => set({ kind: v.join("|") })} />
          {makers.length > 1 && (
            <FilterMenu
              any="Any maker"
              many="makers"
              options={makers.map((m) => ({ id: m, label: m, n: count((x) => x.maker === m && inAmount(x, "")) }))}
              value={f.makers}
              onChange={(v) => set({ maker: v.join("|") })}
              foot={makers.includes("Bambu Lab") && makers.length > 2 ? (close) => <button type="button" className={filterRow} onClick={() => (set({ maker: makers.filter((m) => m !== "Bambu Lab").join("|") }), close())}>Everyone but Bambu Lab</button> : undefined}
            />
          )}
          <FilterMenu
            one
            any="Any amount"
            many=""
            options={AMOUNTS.map((a) => ({ ...a, n: count((x) => inAmount(x, a.id)) })).filter((a) => a.n > 0 || a.id === f.amount)}
            value={f.amount ? [f.amount] : []}
            onChange={(v) => set({ amount: v[0] ?? null })}
            foot={() => (
              <div className={`${filterRow} justify-between hover:bg-transparent`}>
                Lowest first
                <Switch on={lowest} label="Lowest first" onChange={(v) => set({ sort: v ? "low" : null })} />
              </div>
            )}
          />
        </div>
        <div className="-mx-1 flex w-full gap-1 overflow-x-auto max-sm:justify-between max-sm:gap-0 py-0.5 [scrollbar-width:none] xl:ml-auto xl:w-auto [&::-webkit-scrollbar]:hidden" role="group" aria-label="Color">
          {FAMILIES.map((c) => (
            <button key={c} type="button" title={c} aria-label={c} aria-pressed={f.colour === c} onClick={() => set({ colour: f.colour === c ? null : c.toLowerCase(), only: null })} className={`grid h-[30px] w-[30px] shrink-0 place-items-center rounded-full border-2 sm:coarse:h-9 sm:coarse:w-9 ${f.colour === c ? "border-fg" : "border-transparent hover:border-edge-strong"}`}>
              <span className="filament-edge h-5 w-5 rounded-full" style={{ background: `linear-gradient(135deg, ${DOTS[c][0]} 8%, ${DOTS[c][1]} 92%)` }} />
            </button>
          ))}
        </div>
      </div>
      {body}
    </div>
  );
}
const NONE: SpoolRow[] = [];

function Found({ title, sub, onClear, children }: { title: string; sub: string; onClear: () => void; children?: React.ReactNode }) {
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-2 border-t border-edge px-2 pb-3 pt-4">
      <h2 className="flex min-w-0 flex-1 basis-48 flex-wrap items-baseline gap-x-2.5 text-xl font-semibold" aria-live="polite">
        {title} <span className="text-sm font-normal text-fg-secondary">{sub}</span>
      </h2>
      {children}
      <button type="button" className="btn-quiet btn-sm" onClick={onClear}>
        Clear the filter
      </button>
    </div>
  );
}

/** Colours that go together. Closed, it's a line of their rolls. */
function Section({ name, items, spools, open, onOpen, children }: { name: string; items: ShelfFilament[]; spools: Map<string, SpoolRow[]>; open: boolean; onOpen: () => void; children: React.ReactNode }) {
  const low = items.filter((x) => standing(x).state === "short").length;
  const needed = items.some((x) => x.needAll >= 0.5);
  return (
    <section className={`border-t border-edge ${open ? "pb-3 pt-2" : ""}`} aria-label={name}>
      <button type="button" aria-expanded={open} onClick={onOpen} className={`flex w-full flex-wrap items-center gap-x-3.5 gap-y-2 rounded-2xl px-2 text-left hover:bg-surface-raised lg:flex-nowrap lg:pr-3.5 ${open ? "min-h-[44px]" : "min-h-[64px] py-3"}`}>
        <Icon name="chevron" className={`h-4 w-4 shrink-0 text-fg-muted transition-transform ${open ? "rotate-90" : ""}`} />
        <span className="flex min-w-0 flex-1 items-baseline gap-2.5 lg:w-[336px] lg:flex-none">
          <span className="truncate text-lg font-semibold">{name}</span>
          <span className="whitespace-nowrap text-[13px] text-fg-secondary">
            {coloursOf(items.length)}, {kg(items.reduce((a, x) => a + x.onHand, 0))}
          </span>
        </span>
        <span className="flex min-w-0 max-lg:order-last max-lg:w-full max-lg:pl-7 lg:flex-1">
          {open
            ? needed && (
                <span className="flex items-center gap-2 text-[13px] text-fg-muted lg:ml-[106px]">
                  <span className="h-4 w-[3px] rounded-full bg-fg" /> what your plates need
                </span>
              )
            : (
                <span className="flex flex-wrap gap-[3px]">
                  {items.map((x) => (
                    <Spool key={x.code} hex={x.hex} size={items.length > 24 ? 24 : 34} left={Math.max(0, ...spools.get(x.code)!.map(fullness))} label={x.name} />
                  ))}
                </span>
              )}
        </span>
        {low > 0 && <span className="whitespace-nowrap text-[13px] text-status-warn">{low} running low</span>}
      </button>
      {children}
    </section>
  );
}

const paint = (f: ShelfFilament) => (/Silk|Metal/.test(f.kind) ? `linear-gradient(90deg, transparent 32%, rgb(255 255 255 / 0.55) 50%, transparent 68%), ${f.hex}` : f.hex);

/** How full its rolls are, with a mark at what its plates need. Amber is what's missing. */
function NeedBar({ f, need, thin }: { f: ShelfFilament; need: number; thin?: boolean }) {
  const cap = Math.max(f.spools * 1000, need, f.onHand, 1);
  const at = (100 * need) / cap;
  return (
    <span className={`relative block w-full ${thin ? "h-3.5" : "h-5"}`} aria-hidden>
      <span className={`absolute inset-x-0 top-1/2 block -translate-y-1/2 overflow-hidden rounded-full bg-surface-control ${thin ? "h-1.5" : "h-3"}`}>
        {need > f.onHand && <span className="absolute inset-y-0 left-0 bg-status-warn/40" style={{ width: `${at}%` }} />}
        {f.onHand >= 1 && <span className="filament-edge absolute inset-y-0 left-0 rounded-full" style={{ width: `${Math.max(2, (100 * f.onHand) / cap)}%`, background: paint(f) }} />}
      </span>
      {need >= 0.5 && (
        <span className="absolute inset-y-0 w-[7px] rounded bg-surface-canvas p-0.5 py-0" style={{ left: `clamp(0px, calc(${at}% - 3.5px), calc(100% - 7px))` }}>
          <span className="block h-full w-[3px] rounded-full bg-fg" />
        </span>
      )}
    </span>
  );
}

function Stand({ f, ordered, inline }: { f: ShelfFilament; ordered: number; inline?: boolean }) {
  const s = standing(f);
  const way = ordered ? `${ordered} on the way` : null;
  const [big, small, tone] =
    s.state === "short" ? [`${kg(s.short)} short`, `${kg(s.need)} needed${s.by ? ` by ${inShort(s.by)}` : ""}`, "text-status-warn"]
    : s.state === "later" ? [f.onHand < 1 ? `Needed ${inShort(s.by!, true)}` : `Lasts to ${inShort(s.by!, true)}`, `${kg(s.need)} needed in all`, "text-fg-secondary"]
    : s.state === "enough" ? [`${kg(s.spare)} spare`, `${kg(s.need)} needed`, "text-status-good"]
    : [null, "Nothing planned", ""];
  if (inline) return <span className={`whitespace-nowrap text-xs tabular ${big ? tone : "text-fg-muted"}`}>{way ?? big ?? (f.spools ? spoolsOf(f.spools) : "none left")}</span>;
  return (
    <span className="w-[176px] shrink-0 text-right tabular">
      {big && <span className={`block truncate text-sm font-semibold ${tone}`}>{big}</span>}
      <span className={`block truncate text-[13px] ${big || way ? "text-fg-secondary" : "text-fg-muted"}`}>{way ?? small}</span>
    </span>
  );
}

function Pile({ f, spools, wide }: { f: ShelfFilament; spools: SpoolRow[]; wide?: boolean }) {
  // The fullest say what there is; one empty roll when there's none.
  const show = [...spools].sort((a, b) => fullness(b) - fullness(a)).slice(0, wide ? 3 : 2);
  const size = wide ? (show.length > 2 ? 33 : 44) : show.length > 1 ? 36 : 42;
  return (
    <span className={`flex shrink-0 items-center gap-0.5 ${wide ? "w-[122px]" : "w-[78px]"}`}>
      {show.length ? show.map((s) => <Spool key={s.id} hex={f.hex} size={size} left={fullness(s)} />) : <Spool hex={f.hex} size={size} left={0} />}
      {spools.length > show.length && <span className="ml-0.5 text-xs text-fg-secondary">+{spools.length - show.length}</span>}
    </span>
  );
}

interface RowProps {
  f: ShelfFilament;
  sub: string;
  spools: SpoolRow[];
  empties: SpoolRow[];
  ordered: number;
  where: Where[] | undefined;
  open: boolean;
  onOpen: () => void;
  canEdit: boolean;
}

const FilamentRow = memo(
  function FilamentRow({ f, sub, spools, empties, ordered, where, open, onOpen, canEdit }: RowProps) {
    const s = standing(f);
    const need = s.state === "idle" ? 0 : s.need;
    const amount = f.onHand >= 1 ? kg(f.onHand) : "None";
    return (
      <div className={open ? "my-1.5 rounded-[20px] bg-surface-raised pb-4 pt-1" : ""} id={`f-${f.code}`}>
        <button type="button" aria-expanded={open} onClick={onOpen} className={`flex w-full items-center gap-3 rounded-[14px] px-2 text-left lg:gap-3.5 lg:pr-3.5 ${open ? "" : "hover:bg-surface-raised"}`}>
          <Icon name="chevron" className={`hidden h-4 w-4 shrink-0 text-fg-muted transition-transform lg:block ${open ? "rotate-90" : ""}`} />
          <span className="hidden min-h-[54px] min-w-0 flex-1 items-center gap-3.5 lg:flex">
            <Pile f={f} spools={spools} wide />
            <span className="w-[200px] shrink-0">
              <span className="block truncate text-[15px] font-semibold">{f.name}</span>
              <span className="block truncate text-[13px] text-fg-secondary" title={sub}>{sub}</span>
            </span>
            <span className="w-[84px] shrink-0 tabular">
              <span className="block text-[15px] font-semibold">{amount}</span>
              <span className="block text-[13px] text-fg-secondary">{f.spools ? spoolsOf(f.spools) : "no spools"}</span>
            </span>
            <span className="min-w-0 max-w-[460px] flex-1">
              <NeedBar f={f} need={need} />
            </span>
            <span className="ml-auto">
              <Stand f={f} ordered={ordered} />
            </span>
          </span>
          <span className="flex min-h-[66px] min-w-0 flex-1 items-center gap-3 lg:hidden">
            <Pile f={f} spools={spools} />
            <span className="min-w-0 flex-1">
              <span className="flex items-baseline justify-between gap-2">
                <span className="truncate text-[15px] font-semibold">{f.name}</span>
                <span className="shrink-0 text-sm font-semibold tabular">{amount}</span>
              </span>
              <span className="flex items-baseline justify-between gap-2">
                <span className="truncate text-[13px] text-fg-secondary">{sub}</span>
                <Stand f={f} ordered={ordered} inline />
              </span>
              <NeedBar f={f} need={need} thin />
            </span>
          </span>
        </button>
        {open && <Opened f={f} spools={spools} empties={empties} where={where} canEdit={canEdit} />}
      </div>
    );
  },
  (a, b) => a.f === b.f && a.sub === b.sub && a.spools === b.spools && a.ordered === b.ordered && a.open === b.open && a.where === b.where && a.canEdit === b.canEdit && (!b.open || a.empties.length === b.empties.length),
);

/** One colour's spools, what they're for, and what to do with them. */
function Opened({ f, spools, empties, where, canEdit }: { f: ShelfFilament; spools: SpoolRow[]; empties: SpoolRow[]; where: Where[] | undefined; canEdit: boolean }) {
  const [gone, setGone] = useState(false);
  const [every, setEvery] = useState(false);
  const placed = placeSpools(spools.filter((s) => s.status === "open"), where ?? []);
  // A stack of the same sealed box is one card until you want them apart.
  const same = new Map<string, SpoolRow[]>();
  for (const s of spools) if (s.status === "sealed" && s.left >= s.grams) same.set(`${s.note}|${s.grams}`, [...(same.get(`${s.note}|${s.grams}`) ?? []), s]);
  const most = [...same.values()].sort((a, b) => b.length - a.length)[0] ?? [];
  const stack = most.length > 2 && !every ? most : [];
  const cards = spools.filter((s) => !stack.includes(s));
  const loose = (where ?? []).filter((w) => ![...placed.values()].includes(w));
  return (
    <div className="px-2.5 lg:px-3.5">
      <div className="grid gap-2.5 pt-2 sm:grid-cols-2 xl:grid-cols-3">
        {cards.map((s) => (
          <SpoolCard key={s.id} f={f} s={s} where={placed.get(s.id)} canEdit={canEdit} />
        ))}
        {stack.length > 0 && <Stack f={f} spools={stack} canEdit={canEdit} onEvery={() => setEvery(true)} />}
      </div>
      {gone && (
        <div className="mt-2.5 grid gap-2.5 sm:grid-cols-2 xl:grid-cols-3">
          {empties.map((s) => (
            <SpoolCard key={s.id} f={f} s={s} canEdit={canEdit} />
          ))}
        </div>
      )}
      <div className="flex flex-wrap items-center gap-x-5 gap-y-2.5 px-1 pt-3.5 text-sm text-fg-secondary">
        <span className="min-w-0 flex-1 basis-72">
          {f.unassigned >= 1 ? (
            <span className="flex items-start gap-2">
              <Icon name="alert" className="mt-0.5 h-4 w-4 shrink-0 text-status-warn" />
              {kg(f.unassigned)} printed when the count said none was left. Weigh a spool to put it right.
            </span>
          ) : loose.length ? (
            `Loaded in ${[...new Set(loose.map((w) => w.printer))].join(" and ")}.`
          ) : !spools.length ? (
            "None on the shelf."
          ) : null}
        </span>
        {empties.length > 0 && (
          <button type="button" className="hover:text-fg" aria-expanded={gone} onClick={() => setGone(!gone)}>
            {gone ? "Hide the empty ones" : `${empties.length} empty`}
          </button>
        )}
        {f.projects.length > 0 && (
          <span className="min-w-0">
            Used by{" "}
            {f.projects.slice(0, 3).map((p, i) => (
              <span key={p.slug}>
                {i > 0 && ", "}
                <Link className="font-semibold text-fg hover:underline" to={`/p/${p.slug}/stock`} title={`${p.plates} ${p.plates === 1 ? "plate" : "plates"}, ${kg(p.needAll)}`}>
                  {p.name}
                </Link>
              </span>
            ))}
            {f.projects.length > 3 && ` and ${f.projects.length - 3} more`}
          </span>
        )}
        {canEdit && (
          <Link className="btn-ghost btn-sm" to={`/filament/add?code=${encodeURIComponent(f.code)}`}>
            <Icon name="plus" className="h-4 w-4" />
            Add a spool
          </Link>
        )}
      </div>
    </div>
  );
}

const LINK = "text-[13px] font-semibold hover:underline disabled:opacity-50";

function SpoolCard({ f, s, where, canEdit }: { f: ShelfFilament; s: SpoolRow; where?: Where; canEdit: boolean }) {
  const { confirm, prompt } = useAsk();
  const a = useShelfActs();
  const empty = s.status === "empty";
  const left = Math.max(0, s.left);
  const weigh = async () => {
    const v = await prompt({
      title: `Weigh spool ${s.id}`,
      label: "What's left on it",
      hint: "Without the empty spool itself.",
      unit: "g",
      number: true,
      action: "Save",
      value: String(Math.round(left)),
      check: (x) => !(x !== "" && Number.isFinite(Number(x)) && Number(x) >= 0 && Number(x) <= 10_000) && "A number of grams, up to 10,000",
    });
    if (v !== null) a.spool.mutate({ id: s.id, grams: Number(v), say: `Spool ${s.id} has ${kg(Number(v))} left` });
  };
  const note = async () => {
    const v = await prompt({ title: `A note on spool ${s.id}`, label: "Note", value: s.note, action: "Save", hint: "Where it is, or what to watch for. You can search for it." });
    if (v !== null) a.spool.mutate({ id: s.id, note: v.trim().slice(0, 200), say: "Note saved" });
  };
  const remove = async () => (await confirm({ title: `Remove spool ${s.id}?`, body: "For one added by mistake. One you've used up is empty instead, so its history stays.", action: "Remove it", bad: true })) && a.remove.mutate(s.id);
  const mark = (status: SpoolRow["status"], say: string) => a.spool.mutate({ id: s.id, status, say });
  const busy = a.spool.isPending || a.remove.isPending;
  const line = [where && `In ${where.printer}`, empty && s.emptiedAt && `Emptied ${date(s.emptiedAt)}`, s.note, !where && !s.note && !empty && (s.plates ? `${s.plates} ${s.plates === 1 ? "plate" : "plates"} printed` : `Added ${date(s.addedAt)}`)].filter(Boolean).join(". ");
  return (
    <div className={`flex items-center gap-3.5 rounded-2xl bg-surface-sunken p-3.5 ${empty ? "opacity-70" : ""}`}>
      <Spool hex={f.hex} size={76} left={empty ? 0 : fullness(s)} className="max-sm:h-14 max-sm:w-14" />
      <div className="min-w-0 flex-1">
        <div className="truncate text-[15px] font-semibold">
          Spool {s.id}
          {s.status !== "open" && `, ${s.status}`}
        </div>
        <div className="truncate text-[13px] text-fg-secondary" title={line}>
          {line}
        </div>
        {!empty && (
          <div className="mt-1 text-sm text-fg-secondary">
            <span className="font-semibold text-fg tabular">{kg(left)}</span> left
          </div>
        )}
        {canEdit && (
          <div className="mt-1.5 flex flex-wrap items-center gap-x-3.5 gap-y-1">
            {empty ? (
              <button type="button" className={LINK} disabled={busy} onClick={() => mark("open", `Spool ${s.id} isn't empty after all`)}>
                Not empty after all
              </button>
            ) : s.status === "sealed" ? (
              <button type="button" className={LINK} disabled={busy} onClick={() => mark("open", `Spool ${s.id} is open`)}>
                Open it
              </button>
            ) : (
              <button type="button" className={LINK} disabled={busy} onClick={weigh}>
                Weigh
              </button>
            )}
            {s.status === "open" && (
              <button type="button" className={LINK} disabled={busy} onClick={() => mark("empty", `Spool ${s.id} is empty`)}>
                It's empty
              </button>
            )}
            {s.status === "sealed" && (
              <button type="button" className={LINK} disabled={busy} onClick={note}>
                {s.note ? "Edit note" : "Add a note"}
              </button>
            )}
            <Menu label={`More for spool ${s.id}`} className="icon-btn !h-6 !w-6" trigger={<Icon name="more" className="h-4 w-4" />}>
              {s.status !== "sealed" && <MenuItem onClick={() => void note()}>{s.note ? "Edit the note" : "Add a note"}</MenuItem>}
              {s.status === "sealed" && <MenuItem onClick={() => void weigh()}>Weigh it</MenuItem>}
              {s.status === "sealed" && <MenuItem onClick={() => mark("empty", `Spool ${s.id} is empty`)}>It's empty</MenuItem>}
              {s.status === "open" && s.plates === 0 && <MenuItem onClick={() => mark("sealed", `Spool ${s.id} is sealed`)}>It's still sealed</MenuItem>}
              <MenuItem bad disabled={s.plates > 0} hint={s.plates > 0 ? "Plates have printed from it" : "Added by mistake"} onClick={() => void remove()}>
                Remove it
              </MenuItem>
            </Menu>
          </div>
        )}
      </div>
    </div>
  );
}

function Stack({ f, spools, canEdit, onEvery }: { f: ShelfFilament; spools: SpoolRow[]; canEdit: boolean; onEvery: () => void }) {
  const a = useShelfActs();
  return (
    <div className="flex items-center gap-3.5 rounded-2xl bg-surface-sunken p-3.5">
      <Spool hex={f.hex} size={76} left={1} className="max-sm:h-14 max-sm:w-14" />
      <div className="min-w-0 flex-1">
        <div className="truncate text-[15px] font-semibold">{spools.length} more, sealed</div>
        <div className="truncate text-[13px] text-fg-secondary">
          {spools[0].note ? `${spools[0].note}. ` : ""}Spools {spools[0].id} to {spools[spools.length - 1].id}
        </div>
        <div className="mt-1 text-sm text-fg-secondary">
          <span className="font-semibold text-fg tabular">{kg(spools.reduce((x, s) => x + s.left, 0))}</span> in all
        </div>
        <div className="mt-1.5 flex flex-wrap gap-x-3.5 gap-y-1">
          {canEdit && (
            <button type="button" className={LINK} disabled={a.spool.isPending} onClick={() => a.spool.mutate({ id: spools[0].id, status: "open", say: `Spool ${spools[0].id} is open` })}>
              Open one
            </button>
          )}
          <button type="button" className={LINK} onClick={onEvery}>
            Show each
          </button>
        </div>
      </div>
    </div>
  );
}
