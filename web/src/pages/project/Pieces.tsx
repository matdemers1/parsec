import { useMemo, useState, type ReactNode } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Link, useSearchParams } from "react-router-dom";
import { Bar, Empty, Loading, PartThumb, PlatePicture, Swatch } from "../../components/bits.tsx";
import { ChangeColour } from "../../components/ChangeColour.tsx";
import { Menu, MenuItem, useAsk } from "../../components/dialog.tsx";
import { Icon } from "../../components/icons.tsx";
import { PanelLabel, SidePanel } from "../../components/SidePanel.tsx";
import { FilterSelect, SearchField, Tabs } from "../../components/ui.tsx";
import { api, type Part, type Plate } from "../../lib/api.ts";
import { hours, int, kg, pieces } from "../../lib/format.ts";
import { partName, useParts, usePlates, type PartsReport } from "../../lib/plates.ts";
import { useProject } from "../../lib/project.tsx";
import { inShort, shortWhen, useLit, useRoadPlates, useWide } from "../../lib/road.ts";
import { soft } from "../../lib/today.ts";
import { useToast } from "../../lib/toast.tsx";
import { CountWindow, sideName, SideWindow, SizeWindow, usePiece } from "./pieceWindows.tsx";
import { useStock } from "./stock.ts";

/**
 * A project's pieces (PARSEC-T-41.3): what's left of each kind, which plates it's on and when, and everything about how
 * it prints. A list for a small project, pictures by section (or booklet page) for a big one. The filters live in the
 * address, as the plates' do.
 */

type Show = "todo" | "printed" | "look" | "all";
/** More kinds than this get pictures in groups instead of one list. */
const BIG = 24;

/** The plates each kind is on, soonest first. */
function usePiecePlates() {
  const q = usePlates();
  const at = useRoadPlates();
  return useMemo(() => {
    const m = new Map<string, Plate[]>();
    for (const pr of q.data?.printers ?? []) for (const p of [...pr.printing, ...pr.queued]) for (const i of p.items) m.set(i.elem, [...(m.get(i.elem) ?? []), p]);
    for (const l of m.values()) l.sort((a, b) => (at.get(a.id)?.end ?? "9").localeCompare(at.get(b.id)?.end ?? "9"));
    return m;
  }, [q.data, at]);
}

const left = (p: Part) => Math.max(0, p.qty - p.printed);
const total = (l: Part[]) => l.reduce((a, p) => a + p.qty, 0);
const odd = (p: Part) => (p.needsSplit && left(p) > 0) || p.confidence !== "";

export default function Pieces() {
  const { falcon, canEdit, to } = useProject();
  const q = useParts();
  const wide = useWide();
  const [params, setParams] = useSearchParams();
  const [asked, setAsked] = useState(false);
  const [filters, setFilters] = useState(false);
  const on = usePiecePlates();
  const set = (change: Record<string, string | null>) => {
    const next = new URLSearchParams(params);
    for (const [k, v] of Object.entries(change)) {
      if (v) next.set(k, v);
      else next.delete(k);
    }
    setParams(next, { replace: true });
  };
  // A part that was deleted but is still on old plates stays as a row with no pieces.
  const all = useMemo(() => (q.data?.parts ?? []).filter((p) => p.qty > 0), [q.data]);
  if (!q.data) return <Loading q={q} what="the pieces" />;
  if (!all.length && !q.data.unprintable.length)
    return (
      <Empty title="No pieces yet" action={canEdit ? <Link className="btn-primary" to={to("/import")}>Add files</Link> : undefined}>
        Add a 3MF, STLs or something from your library, and its pieces show up here.
      </Empty>
    );

  const big = all.length > BIG;
  const look = all.filter(odd).length + q.data.unprintable.length;
  const todo = all.filter((p) => left(p) > 0).length;
  const asks = params.get("show") as Show | null;
  const show: Show = asks && ["todo", "printed", "look", "all"].includes(asks) ? asks : big && todo ? "todo" : "all";
  const find = (params.get("q") ?? "").trim().toLowerCase();
  const colour = params.get("colour") ?? "";
  const printer = params.get("printer") ?? "";
  const how = params.get("how") ?? "";
  const order = params.get("order") ?? "";
  const narrowed = !!(find || colour || printer || how);
  const test = (p: Part) =>
    (!find || `${p.elem} ${p.name} ${p.colour}`.toLowerCase().includes(find)) &&
    (!colour || p.colour === colour || !!p.palette?.some((f) => f.name === colour)) &&
    (!printer || (on.get(p.elem) ?? []).some((x) => x.printer === printer)) &&
    (!how || HOW.find((h) => h.id === how)?.test(p, q.data.printers.length) !== false);
  const inShow = (p: Part) => (show === "todo" ? left(p) > 0 : show === "printed" ? left(p) === 0 : true);
  const list = all.filter((p) => test(p) && inShow(p)).sort(ORDERS.find((o) => o.id === order)?.by ?? (big ? (a, b) => a.page - b.page || a.n - b.n : (a, b) => Number(left(a) === 0) - Number(left(b) === 0) || a.n - b.n));
  const pick = params.get("piece");
  const picked = all.find((p) => p.elem === pick) ?? list[0];
  const open = (p: Part) => (setAsked(true), set({ piece: p.elem }));
  const colours = [...new Set(all.flatMap((p) => p.palette?.map((f) => f.name) ?? [p.colour]))].sort();
  const hows = HOW.filter((h) => all.some((p) => h.test(p, q.data.printers.length)) || h.id === how);

  return (
    <div className="space-y-4">
      {(big || look > 0) && (
        <Tabs
          label="Which pieces"
          value={show}
          onChange={(v) => set({ show: v === (big && todo ? "todo" : "all") ? null : v, piece: null })}
          tabs={[
            { id: "todo", label: wide ? `To print ${int(todo)}` : `To print` },
            { id: "printed", label: wide ? `Printed ${int(all.length - todo)}` : "Printed" },
            ...(look > 0 ? [{ id: "look" as const, label: wide ? `Needs a look ${int(look)}` : "Needs a look" }] : []),
            { id: "all", label: wide ? `All ${int(all.length)}` : "All" },
          ]}
        />
      )}
      {show !== "look" && (all.length > 8 || narrowed) && (
        <div className="flex flex-wrap items-center gap-2.5">
          <SearchField className="min-w-0 flex-1 sm:w-60 sm:flex-none" value={params.get("q") ?? ""} onChange={(v) => set({ q: v })} placeholder={falcon ? "Find a part number" : "Find a piece"} />
          <button className="btn-ghost sm:hidden" aria-expanded={filters} onClick={() => setFilters((v) => !v)}>
            <Icon name="filter" className="h-4 w-4" />
            Filter
          </button>
          <div className={`${filters || colour || printer || how || order ? "flex" : "hidden"} w-full flex-wrap gap-2.5 sm:contents`}>
            {colours.length > 1 && <FilterSelect label="Color" value={colour} onChange={(v) => set({ colour: v })} options={[{ id: "", label: "Any color" }, ...colours.map((c) => ({ id: c, label: c }))]} />}
            {q.data.printers.length > 1 && <FilterSelect label="Printer" value={printer} onChange={(v) => set({ printer: v })} options={[{ id: "", label: "Any printer" }, ...q.data.printers.map((p) => ({ id: p.code, label: p.name }))]} />}
            {hows.length > 0 && <FilterSelect label="How it prints" value={how} onChange={(v) => set({ how: v })} options={[{ id: "", label: "However it prints" }, ...hows.map((h) => ({ id: h.id, label: h.label }))]} />}
            <FilterSelect label="Order" value={order} onChange={(v) => set({ order: v })} options={[{ id: "", label: "In build order" }, ...ORDERS.map((o) => ({ id: o.id, label: o.label }))]} />
          </div>
          {narrowed && (
            <span className="flex items-center gap-1 text-sm text-fg-secondary">
              {int(list.length)} {list.length === 1 ? "kind" : "kinds"}, {pieces(total(list))}
              <button className="btn-quiet btn-sm" onClick={() => set({ q: null, colour: null, printer: null, how: null })}>
                Clear
              </button>
            </span>
          )}
        </div>
      )}
      {show === "look" ? (
        <Look data={q.data} parts={all} onOpen={open} />
      ) : (
        <div className="flex items-start gap-5">
          <div className="min-w-0 flex-1">
            {!list.length && <p className="px-4 py-6 text-sm text-fg-muted">{narrowed ? "No piece fits these filters." : show === "printed" ? "Nothing is printed yet." : "Every piece is printed."}</p>}
            {big ? <Groups list={list} flat={!!order} open={narrowed} picked={wide || asked ? picked?.elem : undefined} onOpen={open} /> : <Rows list={list} on={on} picked={wide || asked ? picked?.elem : undefined} onOpen={open} />}
          </div>
          {picked && (wide || asked || pick) && <PieceSheet part={picked} data={q.data} plates={on.get(picked.elem) ?? []} asked={asked || !!pick} onClose={() => (setAsked(false), set({ piece: null }))} />}
        </div>
      )}
      {show === "look" && asked && picked && pick && !wide && <PieceSheet part={picked} data={q.data} plates={on.get(picked.elem) ?? []} asked onClose={() => (setAsked(false), set({ piece: null }))} />}
    </div>
  );
}

const HOW: { id: string; label: string; test: (p: Part, printers: number) => boolean }[] = [
  { id: "strong", label: "Strong", test: (p) => p.preset === "strength" },
  { id: "standard", label: "Standard strength", test: (p) => p.preset === "standard" },
  { id: "supports", label: "With supports", test: (p) => p.supports },
  { id: "size", label: "Not at full size", test: (p) => !!p.fitScale || !!p.fitZones || p.holeMm !== 0 },
  { id: "some", label: "Only fits some printers", test: (p, n) => !p.needsSplit && p.printers.length < n },
];
const ORDERS: { id: string; label: string; by: (a: Part, b: Part) => number }[] = [
  { id: "left", label: "Most left first", by: (a, b) => left(b) - left(a) },
  { id: "heavy", label: "Heaviest first", by: (a, b) => b.grams - a.grams },
  { id: "name", label: "By name", by: (a, b) => partName(a).localeCompare(partName(b), undefined, { numeric: true }) },
];

// ---------- a small project: one list ----------

/** Where a kind stands: printed, when the last of it is done, or what it waits for. */
function standing(p: Part, plates: Plate[], at: ReturnType<typeof useRoadPlates>, day?: boolean): { text: string; tone: string } {
  if (left(p) === 0) return { text: "Printed", tone: "text-status-good" };
  if (p.needsSplit) return { text: "Too big", tone: "text-status-warn" };
  const wait = plates.find((x) => at.get(x.id)?.waits);
  if (wait) return { text: `Needs ${soft(wait.filament.name)}`, tone: "text-status-warn" };
  const end = plates.map((x) => at.get(x.id)?.end).filter((x): x is string => !!x).sort().at(-1);
  return end ? { text: shortWhen(end, day), tone: "text-fg" } : { text: "Not planned", tone: "text-fg-muted" };
}

const onText = (plates: Plate[]) => (plates.length === 0 ? "" : plates.length === 1 ? `Plate ${plates[0].seq}` : plates.length === 2 ? `Plates ${plates[0].seq} and ${plates[1].seq}` : `${plates.length} plates`);

function Dots({ p }: { p: Part }) {
  if (p.qty > 10) return <Bar value={p.printed} of={p.qty} className="h-1.5 w-20" />;
  return (
    <span className="flex gap-1" aria-hidden>
      {Array.from({ length: p.qty }, (_, i) => (
        <span key={i} className={`h-2 w-2 rounded-full ${i < p.printed ? "bg-status-good" : "bg-edge-strong"}`} />
      ))}
    </span>
  );
}

const Colours = ({ p }: { p: Part }) => (
  <span className="flex min-w-0 items-center gap-2">
    <span className="flex shrink-0 gap-1">
      {(p.palette ?? [{ code: "", name: p.colour, hex: p.hex }]).slice(0, 4).map((f, i) => (
        <Swatch key={i} hex={f.hex} label={f.name} size="h-3 w-3" />
      ))}
    </span>
    <span className="truncate text-sm">{p.palette ? `${p.palette.length} colors` : p.colour}</span>
  </span>
);

function Rows({ list, on, picked, onOpen }: { list: Part[]; on: Map<string, Plate[]>; picked?: string; onOpen: (p: Part) => void }) {
  const at = useRoadPlates();
  const { falcon } = useProject();
  return (
    <ul className="space-y-0.5">
      {list.map((p) => {
        const plates = on.get(p.elem) ?? [];
        const s = standing(p, plates, at);
        return (
          <li key={p.elem} className={`flex cursor-pointer items-center gap-3 rounded-[14px] px-3 py-2 sm:gap-4 sm:px-4 ${picked === p.elem ? "bg-surface-control" : "hover:bg-surface-raised"}`} onClick={() => onOpen(p)}>
            <PartThumb elem={p.elem} name={partName(p)} size={48} className="!bg-transparent !p-0" v={falcon ? "" : `${p.hex}${p.down}`} />
            <div className="min-w-0 flex-1">
              <button className="line-clamp-2 max-w-full break-words text-left text-[15px] font-semibold leading-snug" title={partName(p)} aria-current={picked === p.elem || undefined} onClick={(e) => (e.stopPropagation(), onOpen(p))}>
                {partName(p)}
              </button>
              <div className="text-[13px] text-fg-secondary tabular">
                {int(p.printed)} of {int(p.qty)} printed
              </div>
            </div>
            <div className="hidden w-32 shrink-0 md:block xl:w-20 2xl:w-32">
              <Dots p={p} />
            </div>
            <div className="hidden w-32 shrink-0 sm:block">
              <Colours p={p} />
            </div>
            <div className="hidden w-32 shrink-0 truncate text-sm text-fg-secondary 2xl:block">{onText(plates)}</div>
            <div className={`w-[7rem] shrink-0 text-right text-[13px] font-medium sm:w-[8.5rem] sm:text-sm ${s.tone}`}>
              <span className="hidden sm:inline">{s.text}</span>
              <span className="sm:hidden">{standing(p, plates, at, true).text}</span>
            </div>
          </li>
        );
      })}
    </ul>
  );
}

// ---------- a big one: pictures, by section or page ----------

function Groups({ list, flat, open, picked, onOpen }: { list: Part[]; flat: boolean; open: boolean; picked?: string; onOpen: (p: Part) => void }) {
  const { falcon } = useProject();
  const [state, setState] = useState<Map<string, boolean>>(new Map());
  const [n, setN] = useState(120);
  if (flat)
    return (
      <>
        <Tiles list={list.slice(0, n)} picked={picked} onOpen={onOpen} />
        {list.length > n && (
          <button className="btn-quiet mt-2" onClick={() => setN((v) => v + 240)}>
            {int(list.length - n)} more
          </button>
        )}
      </>
    );
  const groups = new Map<string, Part[]>();
  for (const p of list) {
    const k = falcon ? `Page ${p.page}` : p.steps;
    groups.set(k, [...(groups.get(k) ?? []), p]);
  }
  // The first few open, the rest a line each, so the page starts short however many there are.
  let shown = 0;
  return (
    <div className="space-y-1">
      {[...groups].map(([name, parts]) => {
        const auto = open ? shown < 200 : shown < 20;
        const isOpen = state.get(name) ?? auto;
        if (isOpen) shown += parts.length;
        const go = parts.reduce((a, p) => a + left(p), 0);
        return (
          <section key={name} className={isOpen ? "pb-4" : ""}>
            <button className="flex w-full items-baseline gap-2.5 rounded-lg py-2 text-left" aria-expanded={isOpen} onClick={() => setState(new Map(state).set(name, !isOpen))}>
              <Icon name="chevron" className={`h-4 w-4 shrink-0 self-center text-fg-muted transition-transform ${isOpen ? "rotate-90" : ""}`} />
              <span className="truncate text-[17px] font-semibold">{name}</span>
              <span className="truncate text-[13px] text-fg-secondary">
                {falcon && parts[0].steps ? `${parts[0].steps.replace("–", " to ")}, ` : ""}
                {!isOpen && `${int(parts.length)} ${parts.length === 1 ? "kind" : "kinds"}, `}
                {go ? `${pieces(go)} to go` : "all printed"}
              </span>
            </button>
            {isOpen && <Tiles list={parts} picked={picked} onOpen={onOpen} />}
          </section>
        );
      })}
    </div>
  );
}

function Tiles({ list, picked, onOpen }: { list: Part[]; picked?: string; onOpen: (p: Part) => void }) {
  const { falcon } = useProject();
  return (
    <ul className="grid grid-cols-[repeat(auto-fill,minmax(132px,1fr))] gap-3 [content-visibility:auto]">
      {list.map((p) => (
        <li key={p.elem}>
          <button className={`block w-full rounded-2xl p-3 text-left ${picked === p.elem ? "bg-surface-selected" : "bg-surface-raised hover:bg-surface-control"}`} aria-current={picked === p.elem || undefined} onClick={() => onOpen(p)}>
            <PartThumb elem={p.elem} name={partName(p)} size={84} className="mx-auto !bg-transparent !p-0" v={falcon ? "" : `${p.hex}${p.down}`} />
            {!falcon && <span className="mt-2 block truncate text-[13px] font-medium">{partName(p)}</span>}
            <span className={`flex items-baseline justify-between gap-2 ${falcon ? "mt-2" : ""}`}>
              <span className="text-sm font-semibold tabular">{left(p) === 0 ? <span className="text-status-good">{int(p.qty)} printed</span> : p.printed ? `${int(p.printed)} of ${int(p.qty)}` : int(p.qty)}</span>
              {falcon && <span className="truncate font-mono text-[11px] text-fg-muted">{p.elem}</span>}
              {p.needsSplit && <Icon name="alert" className="h-3.5 w-3.5 self-center text-status-warn" />}
            </span>
            {p.printed > 0 && left(p) > 0 && <Bar value={p.printed} of={p.qty} className="mt-1.5 h-1" />}
          </button>
        </li>
      ))}
    </ul>
  );
}

// ---------- needs a look ----------

/** What to do with a piece too big for every printer. The booklet's build takes no parts of its own, so its halves print from Bambu Studio. */
const split = (falcon: boolean) => (falcon ? "Get the STL, already at the size it prints, then cut it and print it in Bambu Studio." : "Get the STL, already at the size it prints, cut it in Bambu Studio, then add the parts.");

function Look({ data, parts, onOpen }: { data: PartsReport; parts: Part[]; onOpen: (p: Part) => void }) {
  const { files, falcon, canEdit } = useProject();
  const [every, setEvery] = useState(false);
  const [pages, setPages] = useState(false);
  const big = parts.filter((p) => p.needsSplit && left(p) > 0);
  const unsure = parts.filter((p) => p.confidence !== "");
  const none = data.unprintable;
  const block = (title: string, sub: string, children: ReactNode) => (
    <section>
      <h2 className="text-[17px] font-semibold">{title}</h2>
      <p className="mb-3 max-w-2xl text-sm text-fg-secondary">{sub}</p>
      {children}
    </section>
  );
  if (!big.length && !unsure.length && !none.length) return <p className="py-6 text-sm text-fg-muted">Nothing needs a look.</p>;
  return (
    <div className="max-w-3xl space-y-8 pt-1">
      {big.length > 0 &&
        block(
          `${big.length} ${big.length === 1 ? "kind is" : "kinds are"} too big for your printers`,
          `${pieces(big.reduce((a, p) => a + left(p), 0))}. They stay out of the plates. ${split(falcon)}`,
          <ul className="space-y-2">
            {big.map((p) => (
              <li key={p.elem} className="card flex items-center gap-4 px-4 py-3">
                <PartThumb elem={p.elem} name={partName(p)} size={48} className="!bg-transparent !p-0" v={falcon ? "" : p.hex} />
                <div className="min-w-0 flex-1">
                  <button className="block max-w-full truncate text-left text-[15px] font-semibold" onClick={() => onOpen(p)}>
                    {falcon ? `Part ${p.elem}` : partName(p)}
                  </button>
                  <div className="truncate text-[13px] text-fg-secondary">
                    {pieces(left(p))}, {Math.round(Math.max(...p.size))} mm long{falcon ? `, page ${p.page}` : ""}
                  </div>
                </div>
                {canEdit && (
                  <a className="btn-ghost btn-sm" href={`${files}/stl/${encodeURIComponent(p.elem)}.stl?size=print`}>
                    <Icon name="download" className="h-4 w-4" />
                    <span className="hidden sm:inline">Get the </span>STL
                  </a>
                )}
              </li>
            ))}
          </ul>,
        )}
      {none.length > 0 &&
        block(
          `${none.length} ${none.length === 1 ? "kind has" : "kinds have"} no file`,
          "Nothing here can print them, so they're in none of the counts.",
          <div className="flex flex-wrap gap-2">
            {none.slice(0, every ? undefined : 8).map((e) => (
              <span key={e} className="rounded-lg bg-surface-raised px-2.5 py-1 font-mono text-xs">
                {e}
              </span>
            ))}
            {none.length > 8 && !every && (
              <button className="rounded-lg px-2.5 py-1 text-xs text-fg-secondary hover:text-fg" onClick={() => setEvery(true)}>
                {none.length - 8} more
              </button>
            )}
          </div>,
        )}
      {unsure.length > 0 &&
        block(
          `${unsure.length} ${unsure.length === 1 ? "kind has" : "kinds have"} a page number we aren't sure of`,
          "They still print. They may come a little early or late.",
          pages ? (
            <Tiles list={unsure} onOpen={onOpen} />
          ) : (
            <button className="btn-ghost btn-sm" onClick={() => setPages(true)}>
              See all {unsure.length}
            </button>
          ),
        )}
    </div>
  );
}

// ---------- the piece that's picked ----------

/** A word of how it prints that opens what else it could be. */
const Word = ({ label, children, items }: { label: string; children: ReactNode; items: ReactNode }) => (
  <Menu label={label} trigger={children} className={WORD}>
    {items}
  </Menu>
);

function PieceSheet({ part: p, data, plates, asked, onClose }: { part: Part; data: PartsReport; plates: Plate[]; asked: boolean; onClose: () => void }) {
  const { to, slug, base, files, falcon, canEdit } = useProject();
  const wide = useWide();
  const at = useRoadPlates();
  const stock = useStock(canEdit).data;
  const save = usePiece();
  const qc = useQueryClient();
  const toast = useToast();
  const { confirm } = useAsk();
  const [win, setWin] = useState<"count" | "colour" | "size" | "side" | null>(null);
  const [every, setEvery] = useState(false);
  useLit(plates.map((x) => x.id));
  const name = partName(p);
  const change = (c: Parameters<typeof save.mutate>[0]["change"], say: string) => save.mutate({ elem: p.elem, change: c, say });
  const del = useMutation({
    mutationFn: () => api<{ plates: number; removed: number; kept: number }>(`${base}/parts/${encodeURIComponent(p.elem)}`, { method: "DELETE" }),
    onSuccess: (r) => {
      toast({ text: r.kept ? `${pieces(r.removed)} of ${name} came out. The ${r.kept} printing or printed stay.` : `${name} is deleted. ${int(r.plates)} plates left.`, tone: "good" });
      void qc.invalidateQueries({ queryKey: [base] });
      onClose();
    },
    onError: (e) => toast({ text: (e as Error).message, tone: "bad" }),
  });
  const askDelete = async () =>
    (await confirm({
      title: `Delete ${name}?`,
      body: p.printed ? `The ${left(p)} not printed yet come off the plates. What's printed stays.` : `${p.qty === 1 ? "It comes" : `All ${p.qty} come`} off the plates and out of the build steps.`,
      action: "Delete it",
      bad: true,
    })) && del.mutate();
  const others = data.printers.filter((x) => !p.printers.includes(x.code));
  const only = data.printers.find((x) => x.code === p.printer);
  const long = Math.max(...p.size);
  const status = left(p) === 0 ? "all printed" : p.printed ? `${int(p.printed)} of ${int(p.qty)} printed` : p.qty === 2 ? "neither printed yet" : p.qty === 1 ? "not printed yet" : "none printed yet";
  const uses = p.palette?.map((f, i) => ({ ...f, grams: p.grams * (p.shares?.[i] ?? 1 / p.palette!.length) })) ?? [{ code: p.filament ?? "", name: p.colour, hex: p.hex, grams: p.grams }];
  const row = "flex w-full items-center gap-3 rounded-xl bg-surface-sunken px-3 py-2 text-left";
  const size = p.fitScale ? (new Set(p.fitScale).size === 1 ? `${Math.round(p.fitScale[0] * 1000) / 10}% size` : `${p.fitScale.map((v) => Math.round(v * 1000) / 10).join(" × ")}%`) : p.fitZones ? "full size, pins smaller" : "full size";
  return (
    <SidePanel label={name} asked={asked || !wide} onClose={onClose}>
      <h2 className="truncate pr-10 text-xl font-semibold lg:pr-0" title={name}>
        {falcon ? `Part ${p.elem}` : name}
      </h2>
      <p className="text-sm text-fg-secondary">
        {pieces(p.qty)}, {status}
        {falcon ? `, page ${p.page}` : ""}
      </p>
      <PartThumb elem={p.elem} name={name} size={176} className="mx-auto mt-3 !bg-transparent !p-0" v={falcon ? "" : `${p.hex}${p.down}`} />
      <p className="mt-2 text-center text-[13px] text-fg-muted tabular">
        {p.size.map((v) => Math.round(v)).join(" × ")} mm, {p.estSource === "sliced" ? "" : "about "}
        {hours(p.hours)} each
      </p>

      {plates.length > 0 && (
        <>
          <PanelLabel>Prints on</PanelLabel>
          <div className="space-y-1.5">
            {plates.slice(0, every ? undefined : 3).map((x) => {
              const n = x.items.filter((i) => i.elem === p.elem).reduce((a, i) => a + i.count, 0);
              const r = at.get(x.id);
              return (
                <Link key={x.id} to={to(`/plates/${x.id}`)} className={`${row} hover:bg-surface-control`}>
                  <PlatePicture plate={{ id: x.id, slug: slug!, hex: x.filament.hex }} className="h-8 w-8 !bg-transparent" />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-medium">Plate {x.seq}</span>
                    <span className={`block truncate text-[13px] ${r?.waits ? "text-status-warn" : "text-fg-secondary"}`}>
                      {pieces(n)}, {x.status === "printing" ? "printing" : r?.waits ? `needs ${soft(x.filament.name)}` : r?.end ? inShort(r.end) : x.printerName}
                    </span>
                  </span>
                  <Icon name="chevron" className="h-4 w-4 text-fg-muted" />
                </Link>
              );
            })}
            {plates.length > 3 && !every && (
              <button className="px-1 pt-1 text-sm text-fg-secondary hover:text-fg" onClick={() => setEvery(true)}>
                {plates.length - 3} more plates
              </button>
            )}
          </div>
        </>
      )}
      {left(p) > 0 && p.needsSplit && <p className="mt-3 text-[13px] text-status-warn">Too big for every printer here, at {Math.round(long)} mm. {split(falcon)}</p>}
      {!p.needsSplit && !only && others.length > 0 && (
        <p className="mt-2 text-[13px] text-fg-secondary">
          Too big for {others.map((x) => x.name).join(" and ")}
        </p>
      )}

      <PanelLabel>Uses</PanelLabel>
      <div className="space-y-1.5">
        {uses.map((u, i) => {
          const s = stock?.find((x) => x.code === u.code);
          return (
            <Link key={i} to={to(u.code ? `/stock?filament=${encodeURIComponent(u.code)}` : "/stock")} className={`${row} hover:bg-surface-control`}>
              <Swatch hex={u.hex} size="h-6 w-6 !rounded-lg" />
              <span className="min-w-0 flex-1">
                <span className="block truncate text-sm font-medium">
                  {u.name}, {kg(u.grams)} each
                </span>
                {s?.tracked && <span className={`block text-[13px] ${s.short ? "text-status-warn" : "text-fg-secondary"}`}>{kg(Math.max(0, s.onHand))} on the shelf</span>}
              </span>
              <Icon name="chevron" className="h-4 w-4 text-fg-muted" />
            </Link>
          );
        })}
      </div>

      <PanelLabel>How it prints</PanelLabel>
      {canEdit ? (
        <div className="flex flex-wrap items-center gap-x-1.5 gap-y-2 text-sm text-fg-secondary" aria-busy={save.isPending}>
          <Word
            label="Strength"
            items={
              <>
                <MenuItem hint="More walls and infill" disabled={p.preset === "strength"} onClick={() => change({ preset: "strength" }, `${name} prints strong`)}>
                  Strong
                </MenuItem>
                <MenuItem hint="Quicker, less filament" disabled={p.preset === "standard"} onClick={() => change({ preset: "standard" }, `${name} prints at standard strength`)}>
                  Standard
                </MenuItem>
                {p.presetOverridden && (
                  <MenuItem hint={p.presetRule || undefined} onClick={() => change({ preset: null }, `${name} prints as the project does`)}>
                    As the project does
                  </MenuItem>
                )}
              </>
            }
          >
            {p.preset === "strength" ? "Strong" : "Standard"}
          </Word>
          <span>at</span>
          <button className={WORD} title={p.fitNote || undefined} onClick={() => setWin("size")}>
            {size}
          </button>
          <span>with</span>
          <button className={WORD} onClick={() => setWin("size")}>
            {p.holeMm ? `holes ${p.holeMm > 0 ? "+" : "−"}${Math.abs(p.holeMm)} mm` : "normal holes"}
          </button>
          <Word
            label="Supports"
            items={
              <>
                <MenuItem disabled={!p.supports} onClick={() => change({ supports: false }, `${name} prints without supports`)}>
                  No supports
                </MenuItem>
                <MenuItem hint="Tree supports, wherever it overhangs" disabled={p.supports} onClick={() => change({ supports: true }, `${name} prints with supports`)}>
                  Supports
                </MenuItem>
              </>
            }
          >
            {p.supports ? "supports" : "no supports"}
          </Word>
          <span>and</span>
          <Word
            label="Brim"
            items={
              <>
                <MenuItem hint="Where Bambu Studio thinks it needs one" disabled={!p.noBrim} onClick={() => change({ noBrim: false }, `${name} gets a brim when it needs one`)}>
                  An automatic brim
                </MenuItem>
                <MenuItem hint="No lip left on its edge" disabled={p.noBrim} onClick={() => change({ noBrim: true }, `${name} prints with no brim`)}>
                  No brim
                </MenuItem>
              </>
            }
          >
            {p.noBrim ? "no brim" : "an automatic brim"}
          </Word>
          {!p.library && (
            <button className={WORD} onClick={() => setWin("side")}>
              {sideName(p.down)}
            </button>
          )}
          {data.printers.length > 1 && (
            <>
              <span>on</span>
              <Word
                label="Printer"
                items={
                  <>
                    <MenuItem hint="Whichever is free first" disabled={!only} onClick={() => change({ printerId: null }, `${name} prints on any printer`)}>
                      Any printer
                    </MenuItem>
                    {data.printers
                      .filter((x) => only || p.printers.includes(x.code))
                      .map((x) => (
                        <MenuItem key={x.id} disabled={only?.id === x.id} onClick={() => change({ printerId: x.id }, `${name} prints on ${x.name}`)}>
                          Only {x.name}
                        </MenuItem>
                      ))}
                  </>
                }
              >
                {only ? `${only.name} only` : "any printer"}
              </Word>
            </>
          )}
        </div>
      ) : (
        <p className="text-sm">
          {p.preset === "strength" ? "Strong" : "Standard"}, at {size}, {p.supports ? "with supports" : "no supports"}.
        </p>
      )}
      {p.fitNote && <p className="mt-2 text-[13px] text-fg-muted">{p.fitNote}</p>}

      {canEdit && (
        <>
          <div className="mt-5 grid grid-cols-2 gap-2">
            <button className="btn-ghost" onClick={() => setWin("count")}>
              <Icon name="plus" className="h-4 w-4" />
              Print more
            </button>
            <button className="btn-ghost" onClick={() => setWin("colour")}>
              <Icon name="swap" className="h-4 w-4" />
              Color
            </button>
          </div>
          <div className="mt-3 flex flex-wrap gap-x-5 gap-y-2 text-sm text-fg-secondary">
            <a className="inline-flex items-center gap-1.5 hover:text-fg" href={`${files}/stl/${encodeURIComponent(p.elem)}.stl?size=print`}>
              <Icon name="download" className="h-4 w-4" />
              STL file
            </a>
            {falcon && (
              <a className="inline-flex items-center gap-1.5 hover:text-fg" href={`${files}/thumbs/${p.elem}.png`} target="_blank" rel="noreferrer">
                <Icon name="external" className="h-4 w-4" />
                Booklet picture
              </a>
            )}
            {!falcon && left(p) > 0 && (
              <button className="inline-flex items-center gap-1.5 hover:text-status-bad" disabled={del.isPending} onClick={askDelete}>
                <Icon name="trash" className="h-4 w-4" />
                Delete
              </button>
            )}
          </div>
        </>
      )}
      {win === "count" && <CountWindow part={p} onClose={() => setWin(null)} />}
      {win === "size" && <SizeWindow part={p} onClose={() => setWin(null)} />}
      {win === "side" && <SideWindow part={p} onClose={() => setWin(null)} />}
      {win === "colour" && <ChangeColour part={p} onClose={() => setWin(null)} />}
    </SidePanel>
  );
}

const WORD = "rounded-[10px] bg-surface-control px-2.5 py-1 text-sm font-semibold text-fg hover:bg-surface-selected";
