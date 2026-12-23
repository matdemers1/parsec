import { useQueries } from "@tanstack/react-query";
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { Link, Navigate, useNavigate, useSearchParams } from "react-router-dom";
import { Empty, Loading, PlatePicture, Spinner } from "../../components/bits.tsx";
import { useFlow } from "../../components/CheckIn.tsx";
import { Menu, MenuItem, Switch } from "../../components/dialog.tsx";
import { FilterMenu } from "../../components/FilterMenu.tsx";
import { Icon } from "../../components/icons.tsx";
import { SidePanel } from "../../components/SidePanel.tsx";
import { Spool } from "../../components/Spool.tsx";
import { PageHead, SearchField, Segmented } from "../../components/ui.tsx";
import { api, type AmsSpool, type CommonItem, type CommonPlate, type CommonView } from "../../lib/api.ts";
import { putAway, readAway, spoolKey, fitting, useCommon, useCommonActions } from "../../lib/common.ts";
import { hours, int, kg, plateNo } from "../../lib/format.ts";
import { count, inserts, mb, modelFinds, sizeMm, useKits, useLibraries, whereFits, type KitCard, type LibFile, type LibraryData, type LibrarySummary } from "../../lib/library.ts";
import { usePrintersLive } from "../../lib/printers.ts";
import { inShort } from "../../lib/road.ts";
import { useSession } from "../../lib/session.tsx";
import { FAMILIES, familyOf, type Family } from "../../lib/shelf.ts";
import { soft } from "../../lib/today.ts";
import { useSchedule } from "../../lib/workspace.ts";
import { Fold, PrintPicture, Thumb, useFolds } from "./bits.tsx";
import { costLine, estimateOf, printedLine, PrintPanel, shortMaterial } from "./PrintPanel.tsx";
import { ModelWindow } from "./ModelWindow.tsx";

type Length = "short" | "mid" | "long";
const LENGTHS: { id: Length; label: string; is: (h: number) => boolean }[] = [
  { id: "short", label: "Under an hour", is: (h) => h < 1 },
  { id: "mid", label: "1 to 4 hours", is: (h) => h >= 1 && h < 4 },
  { id: "long", label: "4 hours or more", is: (h) => h >= 4 },
];

/** The Library (PARSEC-P-44): what you print again, kits, and model sets, in one place. */
export function LibraryHome() {
  const { signedIn, can } = useSession();
  const nav = useNavigate();
  const [params, setParams] = useSearchParams();
  const common = useCommon(signedIn);
  const kits = useKits(signedIn);
  const libs = useLibraries();
  const [find, setFind] = useState(params.get("q") ?? "");
  const [asked, setAsked] = useState(false);
  const folds = useFolds("parsec.library.folds");
  const [tab, setTab] = useState<"prints" | "kits" | "sets">("prints");
  const using = params.get("use") !== null;
  const set = (patch: Record<string, string | null>) =>
    setParams(
      (p) => {
        for (const [k, v] of Object.entries(patch)) if (v !== null) p.set(k, v);
        else p.delete(k);
        return p;
      },
      { replace: true },
    );
  useEffect(() => {
    const t = setTimeout(() => (params.get("q") ?? "") !== find && set({ q: find || null }), 300);
    return () => clearTimeout(t);
  }, [find]);

  if (!signedIn) return <Empty title="Library">Sign in to see your library.</Empty>;
  // Links from before common prints were part of the Library.
  if (params.get("tab") === "runout") return <Navigate to="/filament/printers" replace />;
  if (!common.data || !kits.data || !libs.data) return <Loading q={[common, kits, libs]} what="your library" />;
  const d = common.data;
  const maker = can("common.print");
  const grid = libs.data.find((l) => l.profile === "gridfinity");
  const len = LENGTHS.find((l) => l.id === params.get("length"));
  const pid = Number(params.get("printer")) || null;
  const colour = FAMILIES.find((c) => c.toLowerCase() === params.get("color")) ?? null;
  const filtered = !!len || !!pid || !!colour;

  const items = [...d.items].sort((a, b) => b.printed - a.printed || Date.parse(b.lastAt ?? b.createdAt) - Date.parse(a.lastAt ?? a.createdAt));
  const fitItem = (i: CommonItem) => {
    const e = estimateOf(i);
    return (!len || (!!e && len.is(e.hours))) && (!pid || Object.values(i.est).some((x) => x?.printers.includes(pid))) && (!colour || (!!i.lastFilament && familyOf(i.lastFilament.hex) === colour));
  };
  const fitKit = (k: KitCard) => (!len || len.is(k.hours)) && (!pid || k.printers.includes(pid)) && (!colour || k.roles.some((r) => familyOf(r.hex) === colour));
  const prints = items.filter(fitItem), kitList = kits.data.filter(fitKit);
  const open = items.find((i) => i.id === Number(params.get("print")));
  const show = (id: number | null) => (setAsked(id !== null), set({ print: id === null ? null : String(id) }));

  const says = [
    items.length > 0 && `${count(items.length, "thing")} you print again`,
    kits.data.length > 0 && count(kits.data.length, "kit"),
    libs.data.length > 0 && count(libs.data.length, "model set"),
  ].filter(Boolean) as string[];
  const sub = says.length ? `${says.length > 1 ? `${says.slice(0, -1).join(", ")} and ${says[says.length - 1]}` : says[0]}.` : "Prints you make again, kits and sets of models.";

  const mayMake = can("library.edit");
  const page = (
    <div className="min-w-0 flex-1 space-y-5">
      <div className="flex flex-wrap items-center gap-2.5">
        <SearchField className="w-full lg:w-[21rem]" value={find} onChange={setFind} placeholder="Pen cup, drawer, anything to print" label="Search the Library" />
        {!using && (
          <>
            <FilterMenu one any="Any length" many="" options={LENGTHS.map(({ id, label }) => ({ id, label, n: items.filter((i) => ((e) => e && LENGTHS.find((l) => l.id === id)!.is(e.hours))(estimateOf(i))).length }))} value={len ? [len.id] : []} onChange={([v]) => set({ length: v ?? null })} />
            <PrinterFilter value={pid} onChange={(v) => set({ printer: v })} />
            <ColourFilter items={items} kits={kits.data} value={colour} onChange={(v) => set({ color: v })} />
          </>
        )}
        {maker && d.spools.length > 0 && (
          <label className="ml-auto flex cursor-pointer items-center gap-2.5 text-sm max-sm:hidden">
            <Switch label="Uses up a spool" on={using} onChange={(on) => (setFind(""), set({ use: on ? "1" : null, print: null, q: null }))} />
            Uses up a spool
          </label>
        )}
      </div>
      {!using && d.plates.length > 0 && !find.trim() && <InLine plates={d.plates} items={items} />}
      {using ? (
        <UseUp d={d} onBack={() => set({ use: null })} />
      ) : find.trim() ? (
        <Found find={find.trim()} items={items.filter(fitItem)} kits={kitList} libs={libs.data} grid={grid} onPrint={show} />
      ) : (
        <>
          <div className="sm:hidden">
            <Segmented label="What to show" value={tab} onChange={setTab} options={[{ id: "prints", label: "Print again" }, { id: "kits", label: "Kits" }, { id: "sets", label: "Sets" }]} />
          </div>
          <div className={tab === "prints" ? "" : "max-sm:hidden"}>
            {maker && <UseUpRow d={d} onOpen={() => set({ use: "1" })} />}
            <Fold name="Print again" note={items.length ? (filtered ? `${prints.length} of ${items.length}` : `${items.length}${items.some((i) => i.printed) ? ", the ones you print most are first" : ""}`) : undefined} open={folds.isOpen("prints")} onOpen={() => folds.flip("prints")}>
              {prints.length ? (
                <ul className="grid grid-cols-2 gap-3 sm:grid-cols-[repeat(auto-fill,minmax(10.5rem,1fr))]">
                  {prints.map((i) => (
                    <li key={i.id}>
                      <button type="button" aria-pressed={open?.id === i.id} onClick={() => show(open?.id === i.id ? null : i.id)} className={`w-full rounded-[18px] p-2.5 text-left ${open?.id === i.id ? "bg-surface-selected" : "bg-surface-raised hover:bg-surface-control"}`}>
                        <PrintPicture item={i} className="aspect-[4/3] w-full rounded-xl" />
                        <span className="mt-2.5 block truncate px-1 text-[15px] font-semibold">{i.title}</span>
                        <span className="block truncate px-1 pb-0.5 text-[13px] text-fg-secondary tabular">{costLine(i)}</span>
                      </button>
                    </li>
                  ))}
                </ul>
              ) : items.length ? (
                <p className="px-2 text-sm text-fg-secondary">None of them. Take a filter off to see more.</p>
              ) : (
                <Empty title="Nothing here yet" action={maker && <Link className="btn-primary" to="/library/add">Add a print</Link>}>
                  {maker ? "Add something you print over and over, like a storage bin. Then it's one button to print it again, on any printer in any color." : "When a project you're on uses a model set, it shows up here."}
                </Empty>
              )}
            </Fold>
          </div>
          <div className={tab === "kits" ? "" : "max-sm:hidden"}>
            {(kits.data.length > 0 || libs.data.length > 0) && (
              <Fold name="Kits" note={`${filtered && kits.data.length ? `${kitList.length} of ` : ""}${kits.data.length || "None yet"}, everything one drawer or box needs`} open={folds.isOpen("kits")} onOpen={() => folds.flip("kits")}>
                <Kits kits={kitList} />
                {!kits.data.length && <p className="px-2 text-sm text-fg-secondary">Open a model set to make one, or {grid && can("kits.edit") ? <Link className="link" to={`/library/${grid.slug}/plan`}>plan a drawer</Link> : "ask whoever keeps it"}.</p>}
              </Fold>
            )}
            {!libs.data.length && <p className="px-2 text-sm text-fg-secondary sm:hidden">Kits are made from a model set.</p>}
          </div>
          <div className={tab === "sets" ? "" : "max-sm:hidden"}>
            {libs.data.length > 0 ? (
              <Fold name="Model sets" note={`${libs.data.length}, with ${count(libs.data.reduce((a, l) => a + l.files, 0), "file")}`} open={folds.isOpen("sets")} onOpen={() => folds.flip("sets")}>
                <Sets libs={libs.data} />
              </Fold>
            ) : (
              <p className="px-2 text-sm text-fg-secondary sm:hidden">No model sets yet.</p>
            )}
          </div>
        </>
      )}
    </div>
  );
  return (
    <div className="space-y-5">
      <PageHead title="Library" sub={sub} back={undefined}>
        {grid && mayMake && (
          <>
            <Link className="btn-ghost max-sm:hidden" to={`/library/${grid.slug}/bin`}>
              <Icon name="box" className="h-4 w-4" />
              Make a bin
            </Link>
            <Link className="btn-ghost max-sm:hidden" to={`/library/${grid.slug}/plan`}>
              <Icon name="grid" className="h-4 w-4" />
              Plan a drawer
            </Link>
          </>
        )}
        {maker && (
          <Link className={`btn-ghost ${grid && mayMake ? "max-sm:hidden" : ""}`} to="/library/add">
            <Icon name="plus" className="h-4 w-4" />
            Add a print
          </Link>
        )}
        {grid && mayMake && (
          <span className="sm:hidden">
            <Menu label="Add to the Library" className="btn-ghost" trigger={<><Icon name="plus" className="h-4 w-4" /> Add</>}>
              {maker && <MenuItem onClick={() => nav("/library/add")}>Add a print</MenuItem>}
              <MenuItem onClick={() => nav(`/library/${grid.slug}/bin`)}>Make a bin</MenuItem>
              <MenuItem onClick={() => nav(`/library/${grid.slug}/plan`)}>Plan a drawer</MenuItem>
            </Menu>
          </span>
        )}
      </PageHead>
      <div className="flex items-start gap-6">
        {page}
        {open && !using && (
          <SidePanel label={open.title} asked={asked || !!params.get("print")} onClose={() => show(null)}>
            <PanelClose onClose={() => show(null)} />
            <PrintPanel key={open.id} item={open} d={d} onClose={() => show(null)} />
          </SidePanel>
        )}
      </div>
    </div>
  );
}

/** The card beside a list has its own close button; a sheet already comes with one. */
const PanelClose = ({ onClose }: { onClose: () => void }) => (
  <button type="button" className="icon-btn float-right -mr-2 -mt-1 hidden min-[1120px]:inline-grid" aria-label="Close" onClick={onClose}>
    <Icon name="close" className="h-4 w-4" />
  </button>
);

function PrinterFilter({ value, onChange }: { value: number | null; onChange: (v: string | null) => void }) {
  const live = usePrintersLive();
  const mine = (live.data ?? []).filter((p) => p.access === "owner");
  if (mine.length < 2) return null;
  return <FilterMenu one any="Any printer" many="" options={mine.map((p) => ({ id: String(p.id), label: `Fits ${p.name}` }))} value={value ? [String(value)] : []} onChange={([v]) => onChange(v ?? null)} />;
}

function ColourFilter({ items, kits, value, onChange }: { items: CommonItem[]; kits: KitCard[]; value: Family | null; onChange: (v: string | null) => void }) {
  const n = new Map<Family, number>();
  for (const f of [...items.flatMap((i) => (i.lastFilament ? [[familyOf(i.lastFilament.hex)]] : [])), ...kits.map((k) => [...new Set(k.roles.map((r) => familyOf(r.hex)))])].flat()) n.set(f, (n.get(f) ?? 0) + 1);
  if (n.size < 2 && !value) return null;
  return <FilterMenu one any="Any color" many="" options={FAMILIES.filter((c) => n.has(c)).map((c) => ({ id: c, label: c, n: n.get(c) }))} value={value ? [value] : []} onChange={([v]) => onChange(v ? v.toLowerCase() : null)} />;
}

export function Kits({ kits }: { kits: KitCard[] }) {
  return (
    <ul className="grid grid-cols-1 gap-3 sm:grid-cols-[repeat(auto-fill,minmax(19rem,1fr))]">
      {kits.map((k) => (
        <li key={k.id}>
          <Link to={`/library/${k.library.slug}/kits/${k.id}`} className="card block h-full p-4 hover:bg-surface-control">
            <span className="flex gap-2">
              {k.files.map((f) => (
                <Thumb key={f} slug={k.library.slug} id={f} className="h-[52px] w-[52px] rounded-[13px]" />
              ))}
            </span>
            <span className="mt-3 block truncate text-[15px] font-semibold">{k.name}</span>
            <span className="flex flex-wrap items-baseline justify-between gap-x-3 text-[13px] text-fg-secondary">
              <span className="tabular">
                {count(k.pieces, "piece")}, {count(k.roles.length, "filament")}
              </span>
              {k.checks > 0 ? <span className="text-status-warn">{k.checks} to check</span> : <span className="text-fg-muted">{k.printed ? printedLine(k.printed) : "Not printed yet"}</span>}
            </span>
          </Link>
        </li>
      ))}
    </ul>
  );
}

function Sets({ libs }: { libs: LibrarySummary[] }) {
  const all = useQueries({ queries: libs.map((l) => ({ queryKey: ["library", l.slug], queryFn: () => api<LibraryData>(`/api/libraries/${l.slug}`), staleTime: 60_000 })) });
  return (
    <ul className="grid grid-cols-1 gap-3 sm:grid-cols-[repeat(auto-fill,minmax(24rem,1fr))]">
      {libs.map((l, i) => {
        const d = all[i].data;
        // One of each kind of part, to say what's in it.
        const seen = new Set<string>();
        const some = (d?.files ?? []).filter((f) => f.type === "stl" && !seen.has(f.part ?? f.title) && seen.add(f.part ?? f.title)).slice(0, 6);
        const added = inserts(d).length, manuals = (d?.files ?? []).filter((f) => f.type === "doc").length;
        return (
          <li key={l.slug}>
            <Link to={`/library/${l.slug}`} className="card flex h-full items-end gap-3 p-4 hover:bg-surface-control">
              <span className="min-w-0 flex-1">
                <span className="flex h-[52px] gap-2 overflow-hidden">
                  {some.map((f) => (
                    <Thumb key={f.id} slug={l.slug} id={f.id} className="h-[52px] w-[52px] rounded-[13px]" />
                  ))}
                </span>
                <span className="mt-3 block truncate text-[15px] font-semibold">{l.name}</span>
                <span className="block text-[13px] text-fg-secondary">
                  {l.profile === "gridfinity" ? `Made to order, any size.${added ? ` ${count(added, "insert")} added.` : ""}` : [count(l.files - manuals, "model"), manuals ? count(manuals, "manual") : mb(l.bytes)].join(", ")}
                  {!l.mine && " Shared with you."}
                </span>
              </span>
              <Icon name="chevron" className="mb-3 h-4 w-4 shrink-0 text-fg-muted" />
            </Link>
          </li>
        );
      })}
    </ul>
  );
}

/** What was put next in line from here, with the way to print it (PARSEC-T-44.1). */
function InLine({ plates, items }: { plates: CommonPlate[]; items: CommonItem[] }) {
  const a = useCommonActions();
  const flow = useFlow();
  const sched = useSchedule(14, true, true);
  return (
    <ul className="card divide-y divide-edge px-4" aria-label="Next in line">
      {plates.map((p) => {
        const slot = sched.data?.printers.find((x) => x.id === p.printerId)?.slots.find((s) => s.id === p.id);
        const name = p.names.join(", ") || `Plate ${plateNo(p.seq)}`;
        const item = items.find((i) => p.names.includes(i.title));
        return (
          <li key={p.id} className="flex flex-wrap items-center gap-x-4 gap-y-3 py-3.5">
            {item ? <PrintPicture item={item} hex={p.hex} /> : <PlatePicture plate={{ id: p.id, slug: p.slug, hex: p.hex }} className="h-12 w-12 rounded-xl" />}
            <div className="min-w-0 flex-1 basis-56">
              <Link className="block truncate text-[15px] font-semibold hover:underline" to={`/p/${p.slug}/plates/${p.id}`}>
                {name} is {p.status === "printing" ? "printing" : "next"} on {p.printer}
              </Link>
              <div className="text-[13px] text-fg-secondary tabular">
                In {soft(p.filament)}, {slot && p.status !== "printing" ? `starts ${inShort(slot.start)} and is done by ${inShort(slot.end)}` : hours(p.hours)}
              </div>
            </div>
            {p.status === "queued" && (
              <div className="flex flex-wrap gap-2">
                <button type="button" className="btn-quiet !text-fg" disabled={a.cancel.isPending} onClick={() => a.cancel.mutate(p.id)}>
                  Take it off the line
                </button>
                <button
                  type="button"
                  className="btn-primary"
                  onClick={() =>
                    flow.go({
                      printer: { id: p.printerId, name: p.printer },
                      plate: { ...p, projectId: 0, slots: null, start: slot?.start ?? "", end: slot?.end ?? "", swap: slot?.swap ?? false, materialChange: slot?.materialChange ?? false, material: slot?.material ?? "pla-basic", downloadedAt: slot?.downloadedAt ?? null },
                    })
                  }
                >
                  <Icon name={flow.starts(p.printerId) ? "play" : "download"} className="h-4 w-4" />
                  {flow.starts(p.printerId) ? "Start it" : "Get the 3MF"}
                </button>
              </div>
            )}
          </li>
        );
      })}
    </ul>
  );
}

// ---------- using up a spool ----------

const mostOf = (e: { grams: number }, left: number) => Math.max(1, Math.min(10, Math.floor(left / e.grams)));
/** The low spools nobody has put away, emptiest first. */
const lowSpools = (d: CommonView, away: string[]) => d.spools.filter((s) => s.grams !== null && s.grams > 0 && s.low && !away.includes(spoolKey(s))).sort((a, b) => a.grams! - b.grams!);

function UseUpRow({ d, onOpen }: { d: CommonView; onOpen: () => void }) {
  const [s] = lowSpools(d, readAway());
  const n = s ? fitting(d.items, s).length : 0;
  if (!s || !n) return null;
  return (
    <button type="button" className="mb-3 flex w-full items-center gap-3.5 rounded-[18px] bg-surface-raised px-4 py-3 text-left sm:hidden" onClick={onOpen}>
      <Spool hex={s.hex} size={44} left={(s.percent ?? 0) / 100} />
      <span className="min-w-0 flex-1">
        <span className="block truncate text-[15px] font-semibold">
          Use up the {soft(s.filament)} {shortMaterial(s.material)}
        </span>
        <span className="block text-[13px] text-fg-secondary">{count(n, "print")} would help finish it</span>
      </span>
      <Icon name="chevron" className="h-4 w-4 text-fg-muted" />
    </button>
  );
}

function UseUp({ d, onBack }: { d: CommonView; onBack: () => void }) {
  const [away, setAway] = useState(readAway);
  const known = d.spools.filter((s) => s.grams !== null && s.grams > 0).sort((a, b) => a.grams! - b.grams!);
  const low = lowSpools(d, away), rest = known.filter((s) => !s.low && s.grams! < 500);
  const list = [...low, ...rest];
  return (
    <section className="space-y-3" aria-label="Use up a spool">
      <button type="button" className="inline-flex items-center gap-1.5 text-sm font-medium text-fg-secondary sm:hidden" onClick={onBack}>
        <Icon name="left" className="h-4 w-4" /> All of the Library
      </button>
      <h2 className="flex flex-wrap items-baseline gap-x-2.5 px-2 text-lg font-semibold">
        Use up a spool <span className="text-[13px] font-normal text-fg-secondary">the lowest spools in your printers, and what would finish them</span>
      </h2>
      {!list.length && <Empty title="No spool is running low">{known.length ? "Every spool in your printers has more than 500 g left." : "Your printers don't say how much is left on their spools. Bambu's own spools do, in an AMS."}</Empty>}
      {list.map((s, i) => (
        <SpoolCard key={spoolKey(s)} s={s} d={d} first={i === 0} onAway={s.low ? () => setAway(putAway(s)) : undefined} />
      ))}
    </section>
  );
}

function SpoolCard({ s, d, first, onAway }: { s: AmsSpool; d: CommonView; first: boolean; onAway?: () => void }) {
  const a = useCommonActions();
  const [open, setOpen] = useState(first || s.low);
  const [all, setAll] = useState(false);
  const left = s.grams!;
  // How much each would use with as many as fit; the one that leaves least first.
  const fits = fitting(d.items, s).map((x) => ({ ...x, n: mostOf(x.e, left) })).map((x) => ({ ...x, uses: x.e.grams * x.n })).sort((x, y) => y.uses - x.uses);
  const queued = d.plates.find((p) => p.printerId === s.printerId && p.filamentCode === s.filamentCode);
  const shown = all ? fits : fits.slice(0, 4);
  return (
    <section className="card px-5 py-4 max-sm:px-4" aria-label={`${s.filament} in ${s.printer}`}>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-3">
        <Spool hex={s.hex} size={58} left={(s.percent ?? 0) / 100} />
        <div className="min-w-0 flex-1 basis-60">
          <h3 className="text-[17px] font-semibold">
            {s.filament} {shortMaterial(s.material)} in {s.printer}, {kg(left)} left
          </h3>
          <p className="text-[13px] text-fg-secondary">
            {queued ? (
              <>
                <Link className="font-semibold text-fg hover:underline" to={`/p/${queued.slug}/plates/${queued.id}`}>
                  {queued.names.join(", ") || `Plate ${plateNo(queued.seq)}`}
                </Link>{" "}
                is next on it, and takes {kg(queued.grams)}.
              </>
            ) : s.comingOut ? (
              `It comes out next: ${s.comingOut}.`
            ) : fits.length ? (
              `In ${s.where}. ${s.low ? "These would use up most of it." : "There's no hurry."}`
            ) : d.items.length ? (
              "None of your prints is small enough to finish it."
            ) : (
              "Add a few prints you make again to see what would finish it."
            )}
          </p>
        </div>
        {!open && fits.length > 0 && !queued && (
          <button type="button" className="btn-ghost" onClick={() => setOpen(true)}>
            Show the {fits.length}
          </button>
        )}
        {onAway && (
          <button type="button" className="btn-ghost" onClick={onAway}>
            <Icon name="archive" className="h-4 w-4" />
            Put it away
          </button>
        )}
      </div>
      {open && !queued && fits.length > 0 && (
        <ul className="mt-3 border-t border-edge pt-2">
          {shown.map(({ i, e, n, uses }) => (
            <li key={i.id} className="flex flex-wrap items-center gap-x-4 gap-y-1 py-2">
              <PrintPicture item={i} hex={s.hex} className="h-11 w-11 rounded-[11px]" />
              <div className="w-40 min-w-0 flex-1 sm:flex-none lg:w-56">
                <div className="truncate text-sm font-semibold">
                  {i.title}
                  {n > 1 && `, ${n}`}
                </div>
                <div className="text-[13px] text-fg-secondary tabular">
                  {hours(e.hours * n)}
                  <span className="sm:hidden">, uses {kg(uses)}</span>
                </div>
              </div>
              <span className="hidden h-2 min-w-0 flex-1 overflow-hidden rounded-full bg-surface-control sm:block" aria-hidden>
                <span className="filament-edge block h-full rounded-full" style={{ width: `${(100 * uses) / left}%`, background: s.hex }} />
              </span>
              <div className="hidden w-24 text-right text-[13px] tabular sm:block">
                <div className="font-semibold">Uses {kg(uses)}</div>
                <div className="text-fg-secondary">leaves {kg(left - uses)}</div>
              </div>
              <button type="button" className="btn-ghost" disabled={a.print.isPending} onClick={() => a.print.mutate({ itemId: i.id, printerId: s.printerId, filamentCode: s.filamentCode, count: n })}>
                <Icon name="next" className="h-4 w-4 max-sm:hidden" />
                Next in line
              </button>
            </li>
          ))}
          {!all && fits.length > shown.length && (
            <li>
              <button type="button" className="btn-quiet btn-sm !text-fg" onClick={() => setAll(true)}>
                {fits.length - shown.length} more
              </button>
            </li>
          )}
        </ul>
      )}
    </section>
  );
}

// ---------- search ----------

const HIT = "flex w-full items-center gap-4 rounded-[14px] px-2 py-2 text-left hover:bg-surface-raised";
function Group({ name, note, children }: { name: string; note?: string; children: ReactNode }) {
  return (
    <section aria-label={name}>
      <h2 className="flex items-baseline gap-2.5 px-2 pb-1 text-[17px] font-semibold">
        {name} {note && <span className="text-[13px] font-normal text-fg-secondary">{note}</span>}
      </h2>
      {children}
    </section>
  );
}
function Hit({ picture, name, sub, right, ...go }: { picture: ReactNode; name: string; sub: string; right?: string } & ({ to: string } | { onClick: () => void })) {
  const inside = (
    <>
      {picture}
      <span className="min-w-0 flex-1 lg:w-80 lg:flex-none">
        <span className="block truncate text-[15px] font-semibold">{name}</span>
        <span className="block truncate text-[13px] text-fg-secondary">{sub}</span>
      </span>
      <span className="hidden min-w-0 flex-1 truncate text-sm text-fg-secondary tabular lg:block">{right}</span>
      <Icon name="chevron" className="h-4 w-4 shrink-0 text-fg-muted" />
    </>
  );
  return "to" in go ? (
    <Link className={HIT} to={go.to}>
      {inside}
    </Link>
  ) : (
    <button type="button" className={HIT} onClick={go.onClick}>
      {inside}
    </button>
  );
}

/** Everything a few words find, from what you print again to a model inside a set. */
function Found({ find, items, kits, libs, grid, onPrint }: { find: string; items: CommonItem[]; kits: KitCard[]; libs: LibrarySummary[]; grid?: LibrarySummary; onPrint: (id: number) => void }) {
  const { can } = useSession();
  const [view, setView] = useState<{ slug: string; f: LibFile } | null>(null);
  const all = useQueries({ queries: libs.map((l) => ({ queryKey: ["library", l.slug], queryFn: () => api<LibraryData>(`/api/libraries/${l.slug}`), staleTime: 60_000 })) });
  const words = find.toLowerCase().split(/\s+/);
  const has = (text: string) => words.every((w) => text.toLowerCase().includes(w));
  const prints = items.filter((i) => has(`${i.title} ${i.files.join(" ")}`));
  const kitHits = kits.filter((k) => has(`${k.name} ${k.library.name}`));
  const models = useMemo(() => libs.map((l, i) => ({ l, d: all[i].data, hits: (all[i].data?.files ?? []).filter((f) => modelFinds(f, find)) })), [find, libs, ...all.map((a) => a.data)]);
  const makes = grid && can("library.edit") && (has("a bin of any size gridfinity box tray organizer") || /\d+\s*[x×]\s*\d+/.test(find));
  const loading = all.some((a) => a.isPending);
  const none = !prints.length && !kitHits.length && !makes && models.every((m) => !m.hits.length);
  const open = view && models.find((m) => m.l.slug === view.slug)?.d;
  return (
    <div className="space-y-6 border-t border-edge pt-5">
      {makes && (
        <Group name="Make one" note="any size, ready in a few seconds">
          <Hit picture={<span className="picture h-12 w-12 rounded-xl !bg-surface-control"><Icon name="box" className="h-5 w-5 text-fg-secondary" /></span>} name="A bin of any size" sub="Say how wide, deep and tall" to={`/library/${grid.slug}/bin`} />
        </Group>
      )}
      {prints.length > 0 && (
        <Group name="Print again" note={`${prints.length} of ${items.length}`}>
          {prints.map((i) => (
            <Hit key={i.id} picture={<PrintPicture item={i} />} name={i.title} sub={has(i.title) ? printedLine(i.printed) : `In its files: ${i.files.join(", ")}`} right={costLine(i)} onClick={() => onPrint(i.id)} />
          ))}
        </Group>
      )}
      {kitHits.length > 0 && (
        <Group name="Kits" note={`${kitHits.length} of ${kits.length}`}>
          {kitHits.map((k) => (
            <Hit key={k.id} picture={k.files[0] ? <Thumb slug={k.library.slug} id={k.files[0]} /> : <span className="picture h-12 w-12 rounded-xl" />} name={k.name} sub={`${count(k.pieces, "piece")} from ${k.library.name}`} right={printedLine(k.printed)} to={`/library/${k.library.slug}/kits/${k.id}`} />
          ))}
        </Group>
      )}
      {models.map(
        ({ l, d, hits }) =>
          hits.length > 0 && (
            <Group key={l.slug} name={l.name} note={`${int(hits.length)} of ${int(l.files)}`}>
              {hits.slice(0, 6).map((f) =>
                f.type === "doc" ? (
                  <a key={f.id} className={HIT} href={`/api/libraries/${l.slug}/files/${f.id}/raw`} target="_blank" rel="noreferrer">
                    <span className="picture h-12 w-12 rounded-xl !bg-surface-control"><Icon name="book" className="h-5 w-5 text-fg-secondary" /></span>
                    <span className="min-w-0 flex-1 truncate text-[15px] font-semibold">{f.title}</span>
                    <Icon name="external" className="h-4 w-4 shrink-0 text-fg-muted" />
                  </a>
                ) : (
                  <Hit key={f.id} picture={<Thumb slug={l.slug} id={f.id} />} name={f.title} sub={sizeMm(f.size)} right={whereFits([f], d!.printers).text} onClick={() => setView({ slug: l.slug, f })} />
                ),
              )}
              {hits.length > 6 && (
                <Link className="btn-quiet btn-sm ml-1 mt-1 !text-fg" to={`/library/${l.slug}?q=${encodeURIComponent(find)}`}>
                  All {int(hits.length)} in {l.name}
                </Link>
              )}
            </Group>
          ),
      )}
      {loading && <Spinner inline />}
      {none && !loading && (
        <Empty title={`Nothing called “${find}”`}>Search looks at names, file names, kits and every model in your sets.</Empty>
      )}
      {view && open && <ModelWindow slug={view.slug} f={view.f} printers={open.printers} kits={open.uses[view.f.id]} onClose={() => setView(null)} />}
    </div>
  );
}
