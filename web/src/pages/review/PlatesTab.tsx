import { useQuery } from "@tanstack/react-query";
import { useEffect, useMemo, useState } from "react";
import { PartThumb, Swatch } from "../../components/bits.tsx";
import { Icon } from "../../components/icons.tsx";
import { SidePanel } from "../../components/SidePanel.tsx";
import { FilterSelect } from "../../components/ui.tsx";
import type { Draft, DraftPlan, DraftPlate } from "../../lib/draft.ts";
import { hours, int, kg } from "../../lib/format.ts";
import { useProject } from "../../lib/project.tsx";

type Plate = DraftPlate & { at: number; nth: number };
const LENGTHS = [
  { id: "short", label: "Under 4 hours", test: (h: number) => h < 4 },
  { id: "day", label: "4 to 12 hours", test: (h: number) => h >= 4 && h <= 12 },
  { id: "long", label: "Over 12 hours", test: (h: number) => h > 12 },
];
const FEW = 5;

/** "2 forearms", "Upper arm, 2 shoulders", or a count when there's a lot on it. */
export function contents(p: Pick<DraftPlate, "items" | "pieces">): string {
  if (p.items.length > 3) return `${int(p.pieces)} pieces`;
  return p.items.map((i) => (i.count > 1 ? `${int(i.count)} × ${i.name || i.elem}` : i.name || i.elem)).join(", ");
}

/** How the pieces were laid out on your printers: a list for each, in the order they'd print. */
export function PlatesTab({ draft, plan, adding }: { draft: Draft; plan: DraftPlan; adding?: boolean }) {
  const { info } = useProject();
  const [filament, setFilament] = useState("");
  const [length, setLength] = useState("");
  const [picked, setPicked] = useState<number | null>(null);
  const [asked, setAsked] = useState(false);
  const plates = useMemo(() => {
    const seen = new Map<number, number>();
    return plan.plates.map((p, at): Plate => {
      const nth = (seen.get(p.printerId) ?? 0) + 1;
      seen.set(p.printerId, nth);
      return { ...p, at, nth };
    });
  }, [plan.plates]);
  const mine = plates.filter((p) => p.added);
  const test = LENGTHS.find((l) => l.id === length)?.test;
  const shown = mine.filter((p) => (!filament || (p.filaments ?? [p.filament]).some((f) => f.code === filament)) && (!test || test(p.hours)));
  const on = shown.find((p) => p.at === picked) ?? shown[0];
  const several = [...new Map(mine.flatMap((p) => p.filaments ?? [p.filament]).map((f) => [f.code, f.name]))].sort((a, b) => a[1].localeCompare(b[1]));
  const printers = plan.printers.filter((r) => mine.some((p) => p.printerId === r.id));
  if (!mine.length) return <p className="py-6 text-sm text-fg-secondary">{plan.printers.length ? "Nothing here fits on a plate of these printers." : "Pick a printer to see its plates."}</p>;
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <p className="min-w-0 flex-1 basis-72 px-1 text-sm text-fg-secondary">
          {adding ? "Plates that would hold the new pieces, with the rest of the project's fitted around them." : `The pieces are packed onto ${printers.length === 1 ? "your printer" : "your printers"}${plan.plates.some((p) => p.filaments) ? "" : ", one filament to a plate"}.`} You can move pieces around once {adding ? "they're in" : "it's created"}.
        </p>
        {mine.length > 12 && (
          <div className="flex gap-2">
            {several.length > 1 && <FilterSelect label="Filament" value={filament} onChange={setFilament} options={[{ id: "", label: "Any filament" }, ...several.map(([id, label]) => ({ id, label }))]} />}
            <FilterSelect label="Length" value={length} onChange={setLength} options={[{ id: "", label: "Any length" }, ...LENGTHS]} />
          </div>
        )}
      </div>
      {!shown.length ? (
        <p className="py-6 text-sm text-fg-muted">No plates like that.</p>
      ) : (
        <div className="flex items-start gap-5">
          <div className="grid min-w-0 flex-1 items-start gap-4 [grid-template-columns:repeat(auto-fit,minmax(min(100%,15rem),1fr))]">
            {printers.map((r) => (
              <Column key={`${r.id}${filament}${length}`} name={info?.printers.find((x) => x.id === r.id)?.name ?? r.name} paused={r.paused} plates={shown.filter((p) => p.printerId === r.id)} picked={on?.at} onOpen={(p) => (setPicked(p.at), setAsked(true))} />
            ))}
          </div>
          {on && <PlateSheet plate={on} draftId={draft.id} printer={plan.printers.find((r) => r.id === on.printerId)?.name ?? ""} asked={asked} onClose={() => setAsked(false)} />}
        </div>
      )}
    </div>
  );
}

function Column({ name, paused, plates, picked, onOpen }: { name: string; paused: boolean; plates: Plate[]; picked?: number; onOpen: (p: Plate) => void }) {
  const [n, setN] = useState(FEW);
  if (!plates.length) return null;
  const more = plates.length - n;
  return (
    <section className="card min-w-0 !rounded-[22px] p-2.5">
      <h3 className="flex items-baseline justify-between gap-3 px-2.5 pb-1.5 pt-2">
        <span className="min-w-0 truncate text-[17px] font-semibold">{name}</span>
        <span className="shrink-0 text-[13px] text-fg-secondary tabular">
          {paused ? "Paused, " : ""}
          {int(plates.length)} {plates.length === 1 ? "plate" : "plates"}, {hours(plates.reduce((a, p) => a + p.hours, 0))}
        </span>
      </h3>
      <ul>
        {plates.slice(0, more <= 2 ? undefined : n).map((p) => (
          <li key={p.at}>
            <button className={`flex w-full items-center gap-3 rounded-2xl px-2.5 py-2 text-left ${picked === p.at ? "lg:bg-surface-control" : "hover:bg-surface-control"}`} aria-current={picked === p.at || undefined} onClick={() => onOpen(p)}>
              <PartThumb elem={[...p.items].sort((a, b) => b.count - a.count)[0]?.elem ?? ""} name="" size={40} v={p.filament.code} className="!bg-transparent !p-0" />
              <span className="min-w-0 flex-1">
                <span className="block truncate text-[15px] font-semibold">{contents(p)}</span>
                <span className="block truncate text-[13px] text-fg-secondary">
                  {p.filaments ? `${p.filaments.length} colours` : p.filament.name}, {kg(p.grams)}
                </span>
              </span>
              <span className="shrink-0 text-sm tabular text-fg-secondary">{hours(p.hours)}</span>
            </button>
          </li>
        ))}
      </ul>
      {more > 2 && (
        <button className="flex items-center gap-1.5 px-2.5 py-2 text-sm text-fg-secondary hover:text-fg" onClick={() => setN((v) => v + 40)}>
          {int(more)} more <Icon name="chevron" className="h-4 w-4 rotate-90" />
        </button>
      )}
    </section>
  );
}

const ORDINAL = ["First", "Second", "Third", "Fourth", "Fifth", "Sixth", "Seventh", "Eighth", "Ninth", "Tenth"];

function PlateSheet({ plate: p, draftId, printer, asked, onClose }: { plate: Plate; draftId: number; printer: string; asked: boolean; onClose: () => void }) {
  const title = contents(p);
  const used = p.filaments ?? [p.filament];
  return (
    <SidePanel label={title} asked={asked} onClose={onClose}>
      <h2 className="break-words pr-10 text-xl font-semibold lg:pr-0">{title}</h2>
      <p className="mt-0.5 text-sm text-fg-secondary">
        {ORDINAL[p.nth - 1] ? `${ORDINAL[p.nth - 1]} plate` : `Plate ${int(p.nth)}`} on {printer}
      </p>
      <Picture draftId={draftId} plate={p} />
      <dl className="divide-y divide-edge text-sm">
        <div className="flex justify-between gap-4 py-2.5">
          <dt className="text-fg-secondary">Filament</dt>
          <dd className="min-w-0 text-right font-semibold">
            {used.map((f) => (
              <span key={f.code} className="ml-2.5 inline-flex items-center gap-1.5">
                <Swatch hex={f.hex} size="h-3 w-3" />
                {f.name}
              </span>
            ))}
            , {kg(p.grams)}
          </dd>
        </div>
        <div className="flex justify-between gap-4 py-2.5">
          <dt className="text-fg-secondary">Printing</dt>
          <dd className="font-semibold tabular">{hours(p.hours)}</dd>
        </div>
        <div className="flex justify-between gap-4 py-2.5">
          <dt className="text-fg-secondary">Strength</dt>
          <dd className="font-semibold">{p.preset === "strength" ? "Strong" : "Standard"}</dd>
        </div>
      </dl>
      {p.items.length > 3 && (
        <ul className="mt-2 max-h-56 overflow-y-auto border-t border-edge pt-2 text-sm">
          {p.items.map((i) => (
            <li key={i.elem} className="flex justify-between gap-4 py-1">
              <span className="min-w-0 truncate">{i.name || i.elem}</span>
              <span className="font-semibold tabular">{int(i.count)}</span>
            </li>
          ))}
        </ul>
      )}
    </SidePanel>
  );
}

/** Drawn from where its pieces would go, as nothing is saved yet. */
function Picture({ draftId, plate: p }: { draftId: number; plate: Plate }) {
  const { base } = useProject();
  const json = JSON.stringify({ printerId: p.printerId, filaments: (p.filaments ?? [p.filament]).map((f) => f.code), layout: p.layout });
  const q = useQuery({
    queryKey: [base, "draft-picture", draftId, json],
    queryFn: async () => {
      const r = await fetch(`${base}/imports/${draftId}/picture`, { method: "POST", headers: { "Content-Type": "application/json" }, body: json });
      if (!r.ok) throw new Error("no picture");
      return r.blob();
    },
    staleTime: Infinity,
    retry: false,
  });
  const [src, setSrc] = useState<string | null>(null);
  useEffect(() => {
    if (!q.data) return setSrc(null);
    const url = URL.createObjectURL(q.data);
    setSrc(url);
    return () => URL.revokeObjectURL(url);
  }, [q.data]);
  return <div className={`my-4 grid aspect-[4/3] place-items-center rounded-2xl ${src ? "" : "bg-surface-control"} ${q.isPending ? "animate-pulse" : ""}`}>{src ? <img src={src} alt="" className="h-full w-full object-contain" /> : q.isError ? <span className="text-sm text-fg-muted">No picture of this one</span> : null}</div>;
}
