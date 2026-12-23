import { useMemo, useState, type ReactNode } from "react";
import { PartThumb, Swatch } from "../../components/bits.tsx";
import { Popover } from "../../components/dialog.tsx";
import { Icon } from "../../components/icons.tsx";
import { PanelLabel, SidePanel } from "../../components/SidePanel.tsx";
import type { Filament } from "../../lib/api.ts";
import { nearest, slotsOf, useDraftActs, type Draft, type DraftPart, type DraftPlan, type FileColour } from "../../lib/draft.ts";
import { int, kg, pieces } from "../../lib/format.ts";
import { useProject } from "../../lib/project.tsx";
import { ColourList, ColourPick } from "./ColourPick.tsx";

const kinds = (n: number) => `${int(n)} ${n === 1 ? "kind" : "kinds"}`;
const TOP = 3;
const TOP_CLOSE = 6;

/** What each of the file's colours prints in: the ones with no good match first, as those need a decision. */
export function FilamentTab({ draft, plan, colours, filaments, onPieces }: { draft: Draft; plan?: DraftPlan; colours: FileColour[]; filaments: Filament[]; onPieces: (colour: string) => void }) {
  const acts = useDraftActs(draft.id);
  const [key, setKey] = useState<string | null>(null);
  const [asked, setAsked] = useState(false);
  const [one, setOne] = useState<HTMLElement | null>(null);
  const shelf = useMemo(() => new Map((plan?.shelf ?? []).map((s) => [s.code, s.onHand])), [plan?.shelf]);
  const tracked = new Map((plan?.filaments ?? []).map((f) => [f.code, f]));
  const idOf = (c: FileColour) => c.hex ?? "none";
  const picked = colours.find((c) => idOf(c) === key) ?? colours[0];
  const far = colours.filter((c) => c.far);
  const near = colours.filter((c) => !c.far);
  const set = (c: FileColour, code: string) => acts.patch.mutate({ filaments: c.hex || colours.length > 1 ? [{ colour: c.hex, code }] : [{ code }] });
  const missing = colours.some((c) => !c.code || !((shelf.get(c.code) ?? 0) > 0));
  const useShelf = () =>
    acts.patch.mutate({
      filaments: colours.flatMap((c) => {
        const best = nearest(c.hex, filaments, shelf).have[0];
        return best && best.code !== c.code ? [{ colour: c.hex, code: best.code }] : [];
      }),
    });

  const row = (c: FileColour) => {
    const id = idOf(c);
    const on = c.code ? (shelf.get(c.code) ?? 0) : 0;
    // What all of this filament comes to, as two colours of the file can print in one.
    const all = c.code ? tracked.get(c.code) : undefined;
    const short = !!all && on > 0 && on < all.grams;
    const known = !!plan && (plan.shelf.length > 0 || !!all?.tracked);
    return (
      <li
        key={id}
        onClick={() => (setKey(id), setAsked(true))}
        className={`grid cursor-pointer grid-cols-[1fr_auto] items-center gap-x-3 gap-y-2 rounded-2xl px-3 py-2.5 sm:grid-cols-[minmax(0,1fr)_16px_minmax(9rem,12.5rem)_3.75rem_8.5rem] sm:px-4 ${picked === c ? "lg:bg-surface-raised" : "hover:bg-surface-raised"}`}
      >
        <div className="flex min-w-0 items-center gap-3.5">
          <Swatch hex={c.hex ?? "#808080"} size={`h-8 w-8 !rounded-[9px] ${c.hex ? "" : "opacity-40"}`} />
          <div className="min-w-0">
            <button className="block max-w-full truncate text-left text-[15px] font-semibold" aria-current={picked === c || undefined}>
              {c.hex ? `${c.name} in the file` : "No colour in the file"}
            </button>
            <div className="truncate text-[13px] text-fg-secondary tabular">
              {pieces(c.pieces)}, {kinds(c.parts.length)}
            </div>
          </div>
        </div>
        <Icon name="next" className="hidden h-4 w-4 text-fg-muted sm:block" />
        <div className="col-span-2 row-start-2 sm:col-span-1 sm:row-auto">
          <ColourPick label={c.hex ? `${c.name} prints in` : "Prints in"} code={c.code} hex={c.hex} filaments={filaments} shelf={shelf} disabled={acts.busy} onPick={(code) => set(c, code)} />
        </div>
        <div className="col-start-2 row-start-1 text-right text-[15px] tabular text-fg-secondary sm:col-auto sm:row-auto">{kg(c.grams)}</div>
        <div className={`col-span-2 text-[13px] font-medium sm:col-span-1 sm:text-right ${!known ? "text-fg-muted" : on > 0 && !short ? "text-status-good" : "text-status-warn"}`}>{!plan ? "" : !known ? "Nothing on your shelf yet" : on <= 0 ? "You have none" : `${kg(on)} on your shelf`}</div>
      </li>
    );
  };

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <p className="min-w-0 flex-1 basis-64 px-1 text-sm text-fg-secondary">{colours.length === 1 && !colours[0].hex ? "The files don't say a colour. Pick what it prints in." : "The closest colour is picked for each. Change one and all its pieces follow."}</p>
        {shelf.size > 0 && missing && (
          <button className="btn-ghost" disabled={acts.busy} title="Each colour goes to the closest one you have" onClick={useShelf}>
            Only use my shelf
          </button>
        )}
        {colours.length > 1 && (
          <button className="btn-ghost" disabled={acts.busy} aria-haspopup="dialog" onClick={(e) => setOne(one ? null : e.currentTarget)}>
            Use one colour for all
          </button>
        )}
        {one && (
          <Popover at={one} label="One colour for all of it" width="w-80 max-w-[calc(100vw-2rem)] !p-2" onClose={() => setOne(null)}>
            <ColourList code={null} hex={null} filaments={filaments} shelf={shelf} onPick={(code) => (setOne(null), acts.patch.mutate({ filaments: [{ code }] }))} />
          </Popover>
        )}
      </div>
      <div className="flex items-start gap-5">
        <div className="min-w-0 flex-1 space-y-5">
          {far.length > 0 && (
            <Group title={`${int(far.length)} ${far.length === 1 ? "colour has" : "colours have"} no close match`} sub="check these first" list={far} top={TOP} row={row} />
          )}
          {near.length > 0 && <Group title={far.length ? `${int(near.length)} close ${near.length === 1 ? "match" : "matches"}` : null} sub="change any that look wrong" list={near} top={TOP_CLOSE} row={row} />}
        </div>
        {picked && <ColourSheet key={idOf(picked)} colour={picked} asked={asked} onClose={() => setAsked(false)} draft={draft} filaments={filaments} shelf={shelf} onSet={(code) => set(picked, code)} onPieces={() => onPieces(picked.hex ?? "none")} />}
      </div>
    </div>
  );
}

function Group({ title, sub, list, top, row }: { title: string | null; sub: string; list: FileColour[]; top: number; row: (c: FileColour) => ReactNode }) {
  const [all, setAll] = useState(false);
  const rest = list.slice(top);
  // One or two hidden rows cost a press and save nothing.
  const open = all || rest.length <= 2;
  return (
    <section>
      {title && (
        <h3 className="mb-1.5 px-4 text-[15px] font-semibold">
          {title} <span className="ml-1.5 text-[13px] font-normal text-fg-secondary">{sub}</span>
        </h3>
      )}
      <ul className="space-y-0.5">{(open ? list : list.slice(0, top)).map(row)}</ul>
      {!open && (
        <button className="mt-1 flex items-center gap-2.5 rounded-lg px-4 py-2 text-sm text-fg-secondary hover:text-fg" onClick={() => setAll(true)}>
          <Icon name="chevron" className="h-4 w-4" />
          {int(rest.length)} more, {pieces(rest.reduce((a, c) => a + c.pieces, 0))} between them
        </button>
      )}
    </section>
  );
}

function ColourSheet({ colour: c, asked, onClose, draft, filaments, shelf, onSet, onPieces }: { colour: FileColour; asked: boolean; onClose: () => void; draft: Draft; filaments: Filament[]; shelf: Map<string, number>; onSet: (code: string) => void; onPieces: () => void }) {
  const { info } = useProject();
  const acts = useDraftActs(draft.id);
  const to = filaments.find((f) => f.code === c.code);
  const title = c.hex ? `${c.name} pieces` : "Pieces with no colour";
  const near = c.hex ? nearest(c.hex, filaments, shelf) : null;
  const others = near ? [...near.have.slice(0, 3), ...near.rest].filter((f) => f.code !== c.code).slice(0, 3) : [];
  const list = [...c.parts].sort((a, b) => b.grams * b.qty - a.grams * a.qty);
  const few = list.length <= 8;
  const slotOf = (p: DraftPart) => (p.sourcePalette ? slotsOf(p).findIndex((s) => (s.hex ?? "").slice(0, 7).toUpperCase() === c.hex) + 1 || 1 : 1);
  const codeOf = (p: DraftPart) => slotsOf(p)[slotOf(p) - 1]?.code ?? p.filament;
  return (
    <SidePanel label={title} asked={asked} onClose={onClose}>
      <h2 className="pr-10 text-xl font-semibold">{title}</h2>
      <p className="mt-0.5 text-sm text-fg-secondary">{few ? "Change one piece on its own here" : `${kinds(c.parts.length)}, ${pieces(c.pieces)}`}</p>
      {c.far && c.hex && to && (
        <>
          <div className="mt-4 grid grid-cols-2 gap-2.5">
            {[
              [c.hex, "In the file"],
              [to.hex, to.name],
            ].map(([hex, name]) => (
              <div key={name}>
                <div className="h-[70px] rounded-xl filament-edge" style={{ background: hex }} />
                <div className="mt-1.5 truncate text-[13px] text-fg-secondary">{name}</div>
              </div>
            ))}
          </div>
          <PanelLabel>Other close ones</PanelLabel>
          <ul className="-mx-2">
            {others.map((f) => (
              <li key={f.code}>
                <button className="flex w-full items-center gap-3 rounded-xl px-2 py-2 text-left hover:bg-surface-control" disabled={acts.busy} title={`Use ${info?.materialName} ${f.name}`} onClick={() => onSet(f.code)}>
                  <Swatch hex={f.hex} size="h-6 w-6 !rounded-md" />
                  <span className="min-w-0 flex-1 truncate text-[15px] font-medium">{f.name}</span>
                  <span className="text-[13px] text-fg-secondary">{f.onHand > 0 ? "on your shelf" : ""}</span>
                </button>
              </li>
            ))}
          </ul>
        </>
      )}
      {few ? (
        <ul className={c.far ? "" : "mt-4"}>
          {c.far && <PanelLabel>Its pieces</PanelLabel>}
          {list.map((p) => (
            <li key={p.elem} className="flex items-center gap-3 py-1.5">
              <PartThumb elem={p.elem} name="" size={40} v={`${p.filament}${p.down}`} className="!bg-transparent !p-0" />
              <span className="min-w-0 flex-1">
                <span className="block truncate text-sm font-medium">{p.name || p.elem}</span>
                <span className="block text-[13px] text-fg-secondary">{pieces(p.qty)}</span>
              </span>
              <span className="max-w-[45%]">
                <ColourPick small label={`${p.name || p.elem} prints in`} code={codeOf(p)} hex={c.hex} filaments={filaments} shelf={shelf} disabled={acts.busy} onPick={(code) => acts.patch.mutate({ filaments: [{ elems: [p.elem], slot: slotOf(p), code }] })} />
              </span>
            </li>
          ))}
        </ul>
      ) : (
        <>
          <PanelLabel>Biggest pieces</PanelLabel>
          <ul>
            {list.slice(0, 3).map((p) => (
              <li key={p.elem} className="flex items-center gap-3 py-1">
                <PartThumb elem={p.elem} name="" size={36} v={`${p.filament}${p.down}`} className="!bg-transparent !p-0" />
                <span className="min-w-0 flex-1 truncate text-sm">{p.name || p.elem}</span>
                <span className="text-sm font-semibold tabular">{int(p.qty)}</span>
              </li>
            ))}
          </ul>
          <button className="mt-2 flex items-center gap-1.5 text-sm text-fg-secondary hover:text-fg" onClick={onPieces}>
            All {kinds(list.length)} <Icon name="chevron" className="h-4 w-4" />
          </button>
        </>
      )}
    </SidePanel>
  );
}
