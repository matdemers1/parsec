import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useSearchParams } from "react-router-dom";
import { Empty, Loading, PartThumb, PlatePicture, Swatch } from "../../components/bits.tsx";
import { ChangeColour, useColours } from "../../components/ChangeColour.tsx";
import { Icon } from "../../components/icons.tsx";
import { PanelLabel, SidePanel } from "../../components/SidePanel.tsx";
import { Spool } from "../../components/Spool.tsx";
import { Tabs } from "../../components/ui.tsx";
import { api, type FilamentProgress, type Plate, type StagedOverview, type StockRow } from "../../lib/api.ts";
import { int, kg, pieces } from "../../lib/format.ts";
import { useParts, usePlates, usePlateWords } from "../../lib/plates.ts";
import { useProject } from "../../lib/project.tsx";
import { daysUntil, inShort, useLit, useRoad, useRoadPlates, useWide } from "../../lib/road.ts";
import { soft } from "../../lib/today.ts";
import { useToast } from "../../lib/toast.tsx";
import { Callout } from "./Plates.tsx";
import { useStock } from "./stock.ts";
import { plateNeeds } from "../../../../src/shared/plateFilter.ts";

/**
 * What a project needs of each filament against its owner's shelf (PARSEC-T-41.4): what to buy first, soonest on top,
 * then what there's enough of. Colours change from here, for everything printed in one.
 */

interface Row extends StockRow {
  plates: Plate[];
  /** Spools to buy, and by when. */
  buy: { spools: number; at: string } | null;
  loaded: number | null;
}

const spools = (n: number) => `${int(n)} ${n === 1 ? "spool" : "spools"}`;
/** How full to draw it: never quite empty, or its colour wouldn't show. */
const rollFull = (r: StockRow) => Math.max(0.12, Math.min(1, r.tracked ? r.onHand / 1000 : 0));
const have = (r: StockRow) => Math.max(0, r.onHand);

export default function Filament() {
  const { info } = useProject();
  return info && !info.role ? <Used /> : <Mine />;
}

/** For the people on the project: what to buy, or how far each color has got. */
function Mine() {
  const [params, setParams] = useSearchParams();
  const show = params.get("show") === "printed" ? "printed" : "needed";
  return (
    <div className="space-y-4">
      <Tabs
        label="What to show"
        value={show}
        onChange={(v) => setParams(v === "printed" ? { show: v } : {}, { replace: true })}
        tabs={[
          { id: "needed", label: "Still needed" },
          { id: "printed", label: "Printed so far" },
        ]}
      />
      {show === "printed" ? <Printed /> : <Needs />}
    </div>
  );
}

/** Whole percents that never call an unfinished color finished, or a started one untouched. */
const share = (f: Pick<FilamentProgress, "grams" | "gramsDone">, all: boolean) => {
  const n = f.grams > 0 ? (100 * f.gramsDone) / f.grams : 0;
  return all ? "100%" : n > 0 && n < 1 ? "<1%" : `${Math.min(99, Math.floor(n))}%`;
};

/** How much of each filament color is printed, the furthest along first and the finished ones last. */
function Printed() {
  const { base, to } = useProject();
  const q = useQuery({ queryKey: [base, "overview"], queryFn: () => api<StagedOverview>(`${base}/overview`) });
  if (!q.data) return <Loading q={q} what="the filament" />;
  const rows = q.data.byFilament;
  if (!rows.length) return <Empty title="Nothing to print yet">Once there are pieces, their colors show here.</Empty>;
  const done = (f: FilamentProgress) => f.done >= f.pieces;
  const far = (f: FilamentProgress) => (f.grams > 0 ? f.gramsDone / f.grams : 0);
  const going = rows.filter((f) => !done(f)).sort((a, b) => far(b) - far(a) || b.grams - a.grams);
  const finished = rows.filter(done);
  const total = rows.reduce((a, f) => ({ grams: a.grams + f.grams, gramsDone: a.gramsDone + f.gramsDone }), { grams: 0, gramsDone: 0 });
  const list = (fs: FilamentProgress[]) => (
    <ul className="space-y-0.5">
      {fs.map((f) => {
        const row = "flex flex-wrap items-center gap-x-4 gap-y-2 rounded-[14px] px-3 py-2.5 sm:flex-nowrap sm:px-4";
        const inside = (
          <>
            <Spool hex={f.hex} size={40} />
            <span className="min-w-0 flex-1 sm:max-w-[13rem]">
              <span className="block truncate text-[15px] font-semibold">{f.name}</span>
              <span className="block truncate text-[13px] text-fg-secondary">{done(f) ? pieces(f.pieces) : `${int(f.done)} of ${pieces(f.pieces)}`}</span>
            </span>
            <span className="order-last w-full sm:order-none sm:w-auto sm:min-w-0 sm:flex-1">
              <span className="block h-[7px] overflow-hidden rounded-full bg-surface-control">
                {f.done > 0 && <span className="filament-edge block h-full rounded-full" style={{ width: `${Math.max(1, 100 * far(f))}%`, background: f.hex }} />}
              </span>
              <span className="mt-1 block truncate text-[13px] text-fg-secondary">
                {done(f) ? `${kg(f.grams)} printed` : f.done ? `${kg(f.gramsDone)} of ${kg(f.grams)}, ${kg(f.grams - f.gramsDone)} to go` : `${kg(f.grams)} to go`}
              </span>
            </span>
            <span className={`shrink-0 text-right text-lg font-semibold tabular sm:w-20 ${done(f) ? "text-status-good" : ""}`}>{share(f, done(f))}</span>
          </>
        );
        return (
          <li key={f.code}>
            {done(f) ? (
              <div className={row}>{inside}</div>
            ) : (
              <Link to={to(`/queues?filament=${encodeURIComponent(f.code)}`)} className={`${row} hover:bg-surface-raised`}>
                {inside}
              </Link>
            )}
          </li>
        );
      })}
    </ul>
  );
  return (
    <div className="space-y-5">
      <p className="px-3 text-sm text-fg-secondary sm:px-4">
        <b className="font-semibold text-fg">{share(total, !going.length)}</b> of the filament is printed, {kg(total.gramsDone)} of {kg(total.grams)}. {finished.length > 0 && `${int(finished.length)} of ${int(rows.length)} colors ${finished.length === 1 ? "is" : "are"} finished.`}
      </p>
      {going.length > 0 && list(going)}
      {finished.length > 0 && (
        <section>
          <h2 className="section px-3 pb-1 sm:px-4">All printed</h2>
          {list(finished)}
        </section>
      )}
      <p className="px-3 text-[13px] text-fg-muted sm:px-4">By weight, counting plates marked done. Purge and test prints aren't in it.</p>
    </div>
  );
}

/** For a visitor: how much of each color has gone into it and is still to come. The shelf is nobody else's business. */
function Used() {
  const { base, to, info, falcon } = useProject();
  const q = useQuery({ queryKey: [base, "overview"], queryFn: () => api<StagedOverview>(`${base}/overview`) });
  if (!q.data) return <Loading q={q} what="the filament" />;
  const rows = q.data.byColour.filter((c) => c.grams > 0);
  if (!rows.length) return <Empty title="Nothing to print yet">Once there are pieces, their colors show here.</Empty>;
  return (
    <div className="space-y-3">
      <ul className="card rounded-3xl p-2">
        {rows.map((c) => (
          <li key={c.colour}>
            <Link to={to(`/parts?show=all&colour=${encodeURIComponent(c.colour)}`)} className="flex items-center gap-4 rounded-2xl px-3 py-2.5 hover:bg-surface-control sm:px-4">
              <Spool hex={c.hex} size={44} />
              <span className="min-w-0 flex-1 sm:max-w-[14rem]">
                <span className="block truncate text-[15px] font-semibold">{c.colour}</span>
                <span className="block truncate text-[13px] text-fg-secondary">
                  {c.done >= c.pieces ? `${pieces(c.pieces)}, all printed` : `${int(c.done)} of ${pieces(c.pieces)}`}
                </span>
              </span>
              <span className="hidden h-[7px] min-w-0 flex-1 overflow-hidden rounded-full bg-surface-control sm:block">
                <span className="filament-edge block h-full rounded-full" style={{ width: `${(100 * c.gramsDone) / c.grams}%`, background: c.hex }} />
              </span>
              <span className="shrink-0 text-right text-sm tabular sm:w-36">
                <b className="font-semibold">{kg(c.gramsDone)}</b> <span className="text-fg-secondary">of {kg(c.grams)}</span>
              </span>
            </Link>
          </li>
        ))}
      </ul>
      {info && <p className="px-3 text-[13px] text-fg-secondary sm:px-4">{falcon ? "By LEGO color, printed in" : "Everything here prints in"} {info.materialName}.</p>}
    </div>
  );
}

function Needs() {
  const { isOwner, canEdit, falcon, info } = useProject();
  const q = useStock();
  const road = useRoad().data;
  const plates = usePlates();
  const at = useRoadPlates();
  const wide = useWide();
  const [params, setParams] = useSearchParams();
  const [asked, setAsked] = useState(false);
  const [more, setMore] = useState(false);
  if (!q.data) return <Loading q={q} what="the filament" />;
  if (!q.data.some((s) => s.needAll > 0.5)) return <Empty title="Nothing left to print">Once there are plates to print, what they need shows here.</Empty>;

  const waiting = (plates.data?.printers ?? []).flatMap((p) => [...p.printing, ...p.queued]).sort((a, b) => (at.get(a.id)?.end ?? "9").localeCompare(at.get(b.id)?.end ?? "9"));
  const rows: Row[] = q.data.filter((s) => s.needAll > 0.5).map((s) => {
    const out = road?.runsOut.find((x) => x.code === s.code);
    const mine = waiting.filter((p) => (p.filaments?.length ? p.filaments.some((f) => f.code === s.code) : p.filament.code === s.code));
    const trays = (plates.data?.printers ?? []).flatMap((p) => p.loaded ?? []).filter((l) => l.filamentCode === s.code);
    return { ...s, plates: mine, buy: out ? { spools: Math.max(1, Math.ceil(out.short / 1000)), at: out.at } : null, loaded: trays.length ? Math.max(...trays.map((t) => t.grams ?? 0)) : null };
  });
  const buy = rows.filter((r) => r.buy).sort((a, b) => a.buy!.at.localeCompare(b.buy!.at));
  const rest = rows.filter((r) => !r.buy && r.tracked).sort((a, b) => b.needAll - a.needAll);
  const unknown = rows.filter((r) => !r.buy && !r.tracked).sort((a, b) => b.needAll - a.needAll);
  const enough = more || rest.length <= 8 ? rest : rest.slice(0, 6);
  const code = params.get("filament");
  const picked = rows.find((r) => r.code === code) ?? buy[0] ?? rest[0] ?? unknown[0];
  const open = (r: Row) => {
    setAsked(true);
    setParams({ filament: r.code }, { replace: true });
  };
  const close = () => {
    setAsked(false);
    setParams({}, { replace: true });
  };
  const shown = wide || asked ? picked?.code : undefined;
  return (
    <div className="space-y-4">
      {falcon && canEdit && <ConfirmColours />}
      <div className="flex items-start gap-5">
        <div className="min-w-0 flex-1 space-y-5">
          {buy.length > 0 && (
            <section>
              <div className="flex flex-wrap items-baseline gap-x-3 px-3 pb-1 sm:px-4">
                <h2 className="section">Buy these</h2>
                {buy.length > 1 && <span className="text-[13px] text-fg-secondary">The one that runs out first is on top</span>}
                {isOwner && (
                  <Link className="ml-auto text-sm text-fg-secondary hover:text-fg" to="/filament/buy">
                    Everything to buy
                  </Link>
                )}
              </div>
              <List rows={buy} picked={shown} onOpen={open} />
            </section>
          )}
          {rest.length > 0 && (
            <section>
              {buy.length > 0 && <h2 className="section px-3 pb-1 sm:px-4">You have enough</h2>}
              <List rows={enough} picked={shown} onOpen={open} />
              {enough.length < rest.length && (
                <button className="flex items-center gap-2 px-4 py-3.5 text-sm text-fg-secondary hover:text-fg" onClick={() => setMore(true)}>
                  <Icon name="chevron" className="h-4 w-4" />
                  {rest.length - enough.length} more colors
                </button>
              )}
            </section>
          )}
          {unknown.length > 0 && (
            <section>
              {(buy.length > 0 || rest.length > 0) && <h2 className="section px-3 pb-1 sm:px-4">Not on the shelf</h2>}
              <List rows={unknown} picked={shown} onOpen={open} />
            </section>
          )}
          {info && <p className="px-3 text-[13px] text-fg-muted sm:px-4">Everything here prints in {info.materialName}.{isOwner && " The shelf is shared by all your projects."}</p>}
        </div>
        {picked && (wide || asked || code) && <Sheet key={picked.code} row={picked} asked={asked || !!code} onClose={close} />}
      </div>
    </div>
  );
}

function List({ rows, picked, onOpen }: { rows: Row[]; picked?: string; onOpen: (r: Row) => void }) {
  const { isOwner } = useProject();
  return (
    <ul className="space-y-0.5">
      {rows.map((r) => {
        const s = standing(r);
        const of = Math.max(r.needAll, 1);
        return (
          <li key={r.code} className={`flex cursor-pointer flex-wrap items-center gap-x-4 gap-y-2 rounded-[14px] px-3 py-2.5 sm:flex-nowrap sm:px-4 ${picked === r.code ? "bg-surface-control" : "hover:bg-surface-raised"}`} onClick={() => onOpen(r)}>
            <Spool hex={r.hex} left={rollFull(r)} size={40} />
            <div className="min-w-0 flex-1 sm:max-w-[13rem]">
              <button className="block max-w-full truncate text-left text-[15px] font-semibold" aria-current={picked === r.code || undefined} onClick={(e) => (e.stopPropagation(), onOpen(r))}>
                {r.name}
              </button>
              <div className="truncate text-[13px] text-fg-secondary">{platesText(r.plates)}</div>
            </div>
            <div className="order-last w-full sm:order-none sm:w-auto sm:min-w-0 sm:flex-1">
              <div className="h-[7px] max-w-[260px] overflow-hidden rounded-full bg-surface-control">
                <div className="filament-edge h-full rounded-full" style={{ width: `${Math.min(100, (100 * have(r)) / of)}%`, background: r.hex }} />
              </div>
              <div className="mt-1 truncate text-[13px] text-fg-secondary">
                Needs {kg(r.needAll)}, {r.tracked ? `${isOwner ? "you have" : "the shelf has"} ${kg(have(r))}` : "none on the shelf"}
              </div>
            </div>
            <div className={`shrink-0 text-right text-[13px] font-medium sm:w-36 sm:text-sm ${s.tone}`}>{s.text}</div>
          </li>
        );
      })}
    </ul>
  );
}

function platesText(p: Plate[]) {
  if (!p.length) return "No plates planned";
  if (p.length <= 2) return `Plate${p.length === 1 ? "" : "s"} ${p.map((x) => x.seq).join(" and ")}`;
  return `${int(p.length)} plates left`;
}

function standing(r: Row): { text: string; tone: string } {
  if (r.buy) return { text: `${spools(r.buy.spools)} ${daysUntil(r.buy.at) <= 0 ? "now" : `by ${inShort(r.buy.at, true)}`}`, tone: "text-status-warn" };
  if (!r.tracked) return { text: "Not counted", tone: "text-fg-secondary" };
  if (r.loaded !== null) return { text: "Enough, loaded", tone: "text-status-good" };
  return { text: "Enough", tone: "text-status-good" };
}

function Sheet({ row: r, asked, onClose }: { row: Row; asked: boolean; onClose: () => void }) {
  const { to, slug, isOwner, canEdit, falcon } = useProject();
  const wide = useWide();
  const at = useRoadPlates();
  const words = usePlateWords();
  const parts = useParts().data?.parts ?? [];
  const report = useColours().data;
  const [change, setChange] = useState(false);
  useLit(r.plates.map((p) => p.id), r.hex);
  const lego = falcon ? (report?.used.find((u) => u.code === r.code)?.colours ?? []) : [];
  const mine = parts.filter((p) => p.qty > 0 && (falcon ? lego.includes(p.colour) : p.filament === r.code || p.palette?.some((f) => f.code === r.code)));
  const n = mine.reduce((a, p) => a + p.qty, 0);
  const printed = mine.reduce((a, p) => a + p.printed, 0);
  const others = r.needAllProjects - r.needAll;
  const after = have(r) - r.needAll;
  const row = "flex w-full items-center gap-3 rounded-xl bg-surface-sunken px-3 py-2 text-left hover:bg-surface-control";
  const first = r.plates[0];
  const grams = (p: Plate) => plateNeeds(p).filter((u) => u.code === r.code).reduce((a, u) => a + u.grams, 0);
  const start = first && at.get(first.id)?.start;
  return (
    <SidePanel label={r.name} asked={asked || !wide} onClose={onClose}>
      <h2 className="pr-10 text-xl font-semibold lg:pr-0">{r.name}</h2>
      <p className="text-sm text-fg-secondary">
        {kg(r.needAll)} for this project
        {r.tracked && after >= 0 && `, ${kg(after)} left after`}
        {r.buy && `, ${kg(Math.max(0, r.needAll - have(r)))} short`}
      </p>
      <div className="my-4 flex justify-center">
        <Spool hex={r.hex} left={rollFull(r)} size={128} />
      </div>
      <PanelLabel>Used by</PanelLabel>
      <div className="space-y-1.5">
        {r.plates.length <= 3 ? (
          r.plates.map((p) => (
            <Link key={p.id} to={to(`/plates/${p.id}`)} className={row}>
              <PlatePicture plate={{ id: p.id, slug: slug!, hex: p.filament.hex }} className="h-8 w-8 !bg-transparent" />
              <span className="min-w-0 flex-1">
                <span className="block text-sm font-medium">Plate {p.seq}</span>
                <span className="block truncate text-[13px] text-fg-secondary">
                  {words(p)}, {kg(grams(p))}
                </span>
              </span>
              <Icon name="chevron" className="h-4 w-4 text-fg-muted" />
            </Link>
          ))
        ) : (
          <Link to={to(`/queues?filament=${encodeURIComponent(r.code)}`)} className={row}>
            <PlatePicture plate={{ id: first.id, slug: slug!, hex: r.hex }} className="h-8 w-8 !bg-transparent" />
            <span className="min-w-0 flex-1">
              <span className="block text-sm font-medium">{int(r.plates.length)} plates</span>
              <span className="block truncate text-[13px] text-fg-secondary">{r.buy ? "Some wait until there's more" : start ? `The first one ${daysUntil(start) <= 0 ? "is today" : `is ${inShort(start, true)}`}` : "Not planned yet"}</span>
            </span>
            <Icon name="chevron" className="h-4 w-4 text-fg-muted" />
          </Link>
        )}
        {mine.length > 0 && (
          <Link to={to(`/parts?show=all&colour=${encodeURIComponent(falcon ? mine[0].colour : r.name)}`)} className={row}>
            <PartThumb elem={mine[0].elem} size={32} className="!bg-transparent" v={falcon ? "" : `${mine[0].hex}${mine[0].down}`} />
            <span className="min-w-0 flex-1">
              <span className="block text-sm font-medium">{pieces(n)}</span>
              <span className="block truncate text-[13px] text-fg-secondary">{printed ? `${int(printed)} printed` : "None printed yet"}</span>
            </span>
            <Icon name="chevron" className="h-4 w-4 text-fg-muted" />
          </Link>
        )}
      </div>
      {others > 0.5 && <p className="mt-3 text-[13px] text-fg-secondary">Other projects need {kg(others)} of it too.</p>}
      {falcon && lego.length > 0 && (
        <>
          <PanelLabel>Prints these LEGO colors</PanelLabel>
          <div className="flex flex-wrap gap-1.5">
            {lego.map((l) => (
              <span key={l} className="flex items-center gap-2 rounded-lg bg-surface-sunken px-2.5 py-1 text-[13px]">
                <Swatch hex={report?.mapping.find((m) => m.lego === l)?.legoHex ?? "#888888"} size="h-3 w-3" />
                {l}
              </span>
            ))}
          </div>
        </>
      )}
      {r.buy && (
        <>
          <PanelLabel>If it doesn't come</PanelLabel>
          <p className="text-sm text-fg-secondary">
            {r.plates.length === 1 ? "Its plate waits" : "These plates wait"} and the printers skip to other colors. The project can't finish without {r.plates.length === 1 ? "it" : "them"}.
          </p>
        </>
      )}
      {!r.tracked && <p className="mt-3 text-[13px] text-fg-secondary">There are no spools of it on the shelf, so nothing waits for it. Add yours and {soft(r.name)} is counted.</p>}
      {canEdit && (
        <div className="mt-5 flex flex-wrap gap-2">
          {r.buy && isOwner && (
            <Link className="btn-white flex-1" to={`/filament/buy?for=${encodeURIComponent(r.code)}`}>
              <Icon name="cart" className="h-4 w-4" />
              Buy {r.buy.spools}
            </Link>
          )}
          <button className="btn-ghost flex-1" onClick={() => setChange(true)}>
            <Icon name="swap" className="h-4 w-4" />
            Use another color
          </button>
          {isOwner && (
            <Link className="btn-ghost flex-1" to={`/filament?add=${encodeURIComponent(r.code)}`}>
              <Icon name="plus" className="h-4 w-4" />
              Add spools
            </Link>
          )}
        </div>
      )}
      {change && <ChangeColour code={r.code} onClose={() => setChange(false)} />}
    </SidePanel>
  );
}

/** The booklet build's colours start as the closest matches: someone looks them over once. */
function ConfirmColours() {
  const { base } = useProject();
  const report = useColours().data;
  const qc = useQueryClient();
  const toast = useToast();
  const ok = useMutation({
    mutationFn: () => api(`${base}/colours/confirm`, { method: "POST" }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: [base] }),
    onError: (e) => toast({ text: (e as Error).message, tone: "bad" }),
  });
  if (!report || report.confirmed) return null;
  return (
    <Callout
      title="Look over the colors once"
      action={
        <button className="btn-ghost" disabled={ok.isPending} onClick={() => ok.mutate()}>
          They're right
        </button>
      }
    >
      Every LEGO color prints in the closest filament. Pick one below to see which go in it, and change what's off.
    </Callout>
  );
}
