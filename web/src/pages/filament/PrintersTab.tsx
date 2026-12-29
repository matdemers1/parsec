import { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { Empty, Loading } from "../../components/bits.tsx";
import { FilamentBlock, wanted } from "../../components/FilamentBlocks.tsx";
import { Icon } from "../../components/icons.tsx";
import { Spool } from "../../components/Spool.tsx";
import { FilterSelect } from "../../components/ui.tsx";
import type { AmsSpool, CommonView, ScheduleView, Shelf } from "../../lib/api.ts";
import { BRAND } from "../../lib/brand.ts";
import { spoolKind, useTrayName } from "../../lib/colourName.ts";
import { fitting, putAway, readAway, spoolKey, useCommon, useCommonActions } from "../../lib/common.ts";
import { hours, kg } from "../../lib/format.ts";
import { useMaterials } from "../../lib/materials.ts";
import { usePrintersLive, type PrinterLive } from "../../lib/printers.ts";
import { shortWhen } from "../../lib/road.ts";
import { loadedTrays, soft } from "../../lib/today.ts";
import { useSchedule } from "../../lib/workspace.ts";

type Lane = ScheduleView["printers"][number];

/** What's in the printers (PARSEC-T-43.3), what should be next, and using up a spool that's nearly empty. */
export function PrintersTab({ shelf, canEdit }: { shelf: Shelf; canEdit: boolean }) {
  const live = usePrintersLive();
  const sched = useSchedule(14, true, true);
  const common = useCommon();
  const [away, setAway] = useState(readAway);
  if (!live.data || !sched.data) return <Loading q={[live, sched]} what="what's in the printers" />;
  if (!live.data.length)
    return (
      <Empty title="No printers yet" action={<Link className="btn-primary" to="/printers/new">Add a printer</Link>}>
        What's loaded in each one shows here.
      </Empty>
    );
  const low = (common.data?.spools ?? []).filter((s) => s.low && !away.includes(spoolKey(s)));
  return (
    <div className="space-y-3">
      {canEdit && common.data && low.map((s) => <UseUp key={spoolKey(s)} s={s} common={common.data!} onAway={() => setAway(putAway(s))} />)}
      {live.data.map((p) => (
        <Printer key={p.id} p={p} lane={sched.data!.printers.find((l) => l.id === p.id)} shelf={shelf} />
      ))}
      <p className="px-1 pt-1 text-sm text-fg-muted">Amounts come from the printers. Spools without a Bambu tag show their color but not how much is left.</p>
    </div>
  );
}

const CELL = "flex min-w-0 items-center gap-3";

function Printer({ p, lane, shelf }: { p: PrinterLive; lane: Lane | undefined; shelf: Shelf }) {
  const name = useTrayName();
  const seen = !!p.watched && !!p.connected && !!p.telemetry;
  const trays = loadedTrays(p);
  const plates = useMemo(() => lane?.slots.filter((s) => !s.waits) ?? [], [lane]);
  const next = plates[0];
  const want = p.access === "owner" ? wanted(plates.slice(0, 6), p, !lane?.printing && !lane?.outside) : null;
  const materials = useMaterials();
  const wantKind = want ? materials.list.find((m) => m.id === want.material)?.line : undefined;
  const have = want ? shelf.filaments.find((f) => f.name === want.name && plates.some((x) => x.filamentCode === f.code || x.slots?.some((y) => y.code === f.code))) : undefined;
  const printing = lane?.printing;
  const line = printing
    ? `Printing in ${soft(printing.filament)}`
    : lane?.outside
      ? "Printing something else now"
    : !next
      ? "Nothing planned for it"
      : want && !want.at
        ? `Next plate needs ${soft(want.name)}`
        : `Next plate is ${soft(next.filament)}${seen ? ", loaded" : ""}`;
  return (
    <section className="flex flex-col gap-x-8 gap-y-4 rounded-[20px] bg-surface-raised px-6 py-5 max-sm:px-4 lg:flex-row lg:items-center" aria-label={p.name}>
      <div className="min-w-0 lg:w-[190px] lg:shrink-0">
        <h2 className="truncate text-[17px] font-semibold">
          <Link to={`/printers/${lane?.ref ?? p.code}`} className="hover:underline">
            {p.name}
          </Link>
        </h2>
        <p className={`truncate text-sm ${want && !want.at && !printing && !lane?.outside ? "text-status-warn" : "text-fg-secondary"}`} title={line}>
          {line}
        </p>
        {!seen && <p className="truncate text-[13px] text-fg-muted">{p.watched ? "Not connected" : "Not watched"}</p>}
      </div>
      <ul className="grid min-w-0 flex-1 grid-cols-[repeat(auto-fill,minmax(9.5rem,1fr))] gap-x-5 gap-y-4">
        {trays.map((l) => {
          const few = l.t.remain !== null && l.t.remain >= 0 && l.t.remain <= 15;
          return (
            <li key={l.label} className={CELL} title={l.label}>
              <span className="w-[62px] shrink-0">
                <FilamentBlock hex={l.t.colour} left={l.t.remain} active={!!l.t.active && !!printing} className="h-[70px]" label={`${l.label}: ${name(l.t)}, ${spoolKind(l.t)}`} />
              </span>
              <span className="min-w-0">
                <span className="block truncate text-[15px] font-semibold">{name(l.t)}</span>
                <span className="block text-[13px] leading-snug text-fg-secondary">{spoolKind(l.t)}</span>
                <span className={`block truncate text-[13px] tabular ${few ? "text-status-warn" : "text-fg-secondary"}`}>{l.grams !== null ? kg(l.grams) : "Amount not known"}</span>
              </span>
            </li>
          );
        })}
        {seen && !trays.length && <li className="col-span-full text-sm text-fg-muted">Nothing is loaded.</li>}
        {!seen && lane?.loaded && (
          <li className={CELL}>
            <span className="w-[62px] shrink-0">
              <FilamentBlock hex={lane.loaded.hex} left={null} className="h-[70px]" label={`Used last: ${lane.loaded.name}`} />
            </span>
            <span className="min-w-0">
              <span className="block truncate text-[15px] font-semibold">{lane.loaded.name}</span>
              <span className="block truncate text-[13px] text-fg-secondary">Used last</span>
            </span>
          </li>
        )}
        {want && (
          <li className={CELL}>
            <span className={`grid h-[70px] w-[62px] shrink-0 place-items-center rounded-[14px] border border-dashed ${want.at ? "border-edge-strong text-fg-muted" : "border-status-warn text-status-warn"}`}>
              <Icon name="plus" className="h-5 w-5" />
            </span>
            <span className="min-w-0">
              <span className="block truncate text-[15px] font-semibold">{want.name}</span>
              {wantKind && <span className="block text-[13px] leading-snug text-fg-secondary">{wantKind}</span>}
              <span className={`block truncate text-[13px] ${want.at ? "text-fg-secondary" : "text-status-warn"}`}>{want.at ? `Load ${shortWhen(want.at)}` : "Load it next"}</span>
              {have && <span className={`block truncate text-[13px] tabular ${have.onHand >= 1 ? "text-fg-secondary" : "text-status-warn"}`}>{have.onHand >= 1 ? `You have ${kg(have.onHand)}` : "None on the shelf"}</span>}
            </span>
          </li>
        )}
      </ul>
    </section>
  );
}

/** A spool at 15 % or less, and the biggest common print it can still finish. */
function UseUp({ s, common, onAway }: { s: AmsSpool; common: CommonView; onAway: () => void }) {
  const a = useCommonActions();
  const fits = fitting(common.items, s);
  const [pick, setPick] = useState("");
  const [count, setCount] = useState("");
  const chosen = fits.find((f) => String(f.i.id) === pick) ?? fits[0];
  const most = chosen ? Math.max(1, Math.min(4, Math.floor((s.grams ?? 0) / chosen.e.grams))) : 1;
  const n = Math.min(Number(count) || most, most);
  const queued = common.plates.find((p) => p.printerId === s.printerId && p.filamentCode === s.filamentCode);
  return (
    <section className="rounded-[20px] bg-surface-raised px-6 py-5 max-sm:px-4" aria-label={`Use up the ${s.filament} in ${s.printer}`}>
      <div className="flex items-center gap-5">
        <Spool hex={s.hex} size={76} left={(s.percent ?? 0) / 100} className="max-sm:h-14 max-sm:w-14" />
        <div className="min-w-0">
          <h2 className="text-xl font-semibold">
            Use up the {soft(s.filament)} in {s.printer}
          </h2>
          <p className="mt-0.5 text-[15px] text-fg-secondary">
            {kg(s.grams ?? 0)} left in {s.where}. {s.comingOut ? `It comes out next: ${s.comingOut}.` : "The next plates still use it, or nothing else is planned."}
          </p>
        </div>
      </div>
      <div className="mt-4 flex flex-wrap items-center gap-2.5 border-t border-edge pt-4">
        {queued ? (
          <p className="min-w-0 flex-1 text-[15px] text-fg-secondary">
            {queued.names.join(", ") || `Plate ${queued.seq}`} is next on {s.printer} for it.{" "}
            <Link className="font-semibold text-fg hover:underline" to={`/p/${queued.slug}/plates/${queued.id}`}>
              Open the plate
            </Link>
          </p>
        ) : chosen ? (
          <div className="flex min-w-0 flex-1 basis-80 flex-wrap items-center gap-2.5 text-[15px] text-fg-secondary">
            Finish it on
            {most > 1 && <FilterSelect setting label="How many" value={String(n)} onChange={setCount} options={Array.from({ length: most }, (_, k) => ({ id: String(k + 1), label: String(k + 1) }))} />}
            <FilterSelect setting label="What to print" value={String(chosen.i.id)} onChange={(v) => (setPick(v), setCount(""))} options={fits.map((f) => ({ id: String(f.i.id), label: f.i.title }))} />
            <span className="tabular">
              {kg(chosen.e.grams * n)}, {hours(chosen.e.hours * n)}
            </span>
          </div>
        ) : (
          <p className="min-w-0 flex-1 basis-72 text-[15px] text-fg-secondary">
            {common.items.length ? `None of the things you print again is small enough for ${kg(s.grams ?? 0)}.` : `Add things you print again, and ${BRAND.name} finds one to finish it on.`}{" "}
            <Link className="font-semibold text-fg hover:underline" to="/library">
              Open the Library
            </Link>
          </p>
        )}
        <button type="button" className="btn-ghost" onClick={onAway}>
          Put it away
        </button>
        {chosen && !queued && (
          <button type="button" className="btn-primary" disabled={a.print.isPending} onClick={() => a.print.mutate({ itemId: chosen.i.id, printerId: s.printerId, filamentCode: s.filamentCode, count: n })}>
            Print it next
          </button>
        )}
      </div>
    </section>
  );
}
