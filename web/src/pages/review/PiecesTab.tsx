import { useDeferredValue, useEffect, useMemo, useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { PartThumb, Swatch } from "../../components/bits.tsx";
import { Menu, MenuItem, useAsk } from "../../components/dialog.tsx";
import { Icon } from "../../components/icons.tsx";
import { PanelLabel, SidePanel } from "../../components/SidePanel.tsx";
import { FilterSelect, SearchField } from "../../components/ui.tsx";
import type { Filament } from "../../lib/api.ts";
import { slotsOf, useDraftActs, type Draft, type DraftPart, type DraftPlan, type FileColour } from "../../lib/draft.ts";
import { hours, int, kg, pieces } from "../../lib/format.ts";
import { useProject } from "../../lib/project.tsx";
import { useWide } from "../../lib/road.ts";
import { SidePicker, sideName } from "../project/pieceWindows.tsx";
import { ColourPick } from "./ColourPick.tsx";

const STEP = 60;
const each = (p: DraftPart) => (p.qty === 1 ? "" : " each");
const size = (p: DraftPart) => `${p.size.map((v) => Math.round(v)).join(" × ")} mm`;

/** Everything in the file: how many, and how each prints. */
export function PiecesTab({ draft, plan, colours, filaments }: { draft: Draft; plan?: DraftPlan; colours: FileColour[]; filaments: Filament[] }) {
  const { info } = useProject();
  const wide = useWide();
  const [params, setParams] = useSearchParams();
  const [find, setFind] = useState("");
  const want = useDeferredValue(find.trim().toLowerCase());
  const [n, setN] = useState(STEP);
  const [asked, setAsked] = useState(false);
  const colour = params.get("colour") ?? "";
  const show = params.get("show") ?? "";
  const section = params.get("section") ?? "";
  const set = (o: Record<string, string>) => {
    const next = new URLSearchParams(params);
    for (const [k, v] of Object.entries(o)) {
      if (v) next.set(k, v);
      else next.delete(k);
    }
    setParams(next, { replace: true });
  };
  const sections = useMemo(() => [...new Set(draft.parts.map((p) => p.section))], [draft.parts]);
  const inColour = useMemo(() => (colour ? new Set(colours.find((c) => (c.hex ?? "none") === colour)?.parts.map((p) => p.elem)) : null), [colour, colours]);
  const list = useMemo(
    () =>
      draft.parts.filter(
        (p) =>
          (!want || `${p.name} ${p.elem} ${p.section}`.toLowerCase().includes(want)) &&
          (!inColour || inColour.has(p.elem)) &&
          (!section || p.section === section) &&
          (!show || (show === "big" ? p.needsSplit : show === "supports" ? p.supports : show === "strong" ? p.preset === "strength" : show === "some" ? !p.needsSplit && p.printers.length < draft.printers.length : p.slicing === "failed")),
      ),
    [draft, want, inColour, section, show],
  );
  const at = params.get("piece");
  const picked = list.find((p) => p.elem === at) ?? list[0];
  const open = (p: DraftPart) => (set({ piece: p.elem }), setAsked(true));
  const big = draft.parts.length > 12;
  const shelf = useMemo(() => new Map((plan?.shelf ?? []).map((s) => [s.code, s.onHand])), [plan?.shelf]);
  const names = new Map((info?.printers ?? []).map((p) => [p.code, p.name]));
  const fits = (p: DraftPart) => {
    if (p.needsSplit) return "Too big to print";
    if (p.supports) return "Prints with supports";
    if (p.printers.length === draft.printers.length) return draft.printers.length === 1 ? `Fits ${names.get(draft.printers[0]) ?? "your printer"}` : draft.printers.length === 2 ? "Fits both printers" : "Fits every printer";
    return `Only fits ${p.printers.map((c) => names.get(c) ?? c).join(" and ")}`;
  };
  return (
    <div className="space-y-3">
      {(big || colour || show) && (
        <div className="flex flex-wrap items-center gap-2">
          <SearchField value={find} onChange={(v) => (setFind(v), setN(STEP))} placeholder="Find a piece" className="w-full sm:w-64" />
          <FilterSelect label="Colour" value={colour} onChange={(v) => set({ colour: v })} options={[{ id: "", label: "Any colour" }, ...colours.map((c) => ({ id: c.hex ?? "none", label: c.name }))]} />
          {sections.length > 1 && <FilterSelect label="Group" value={section} onChange={(v) => set({ section: v })} options={[{ id: "", label: "Any group" }, ...sections.map((s) => ({ id: s, label: s }))]} />}
          <FilterSelect
            label="How it prints"
            value={show}
            onChange={(v) => set({ show: v })}
            options={[
              { id: "", label: "However it prints" },
              { id: "big", label: "Too big to print" },
              { id: "some", label: "Only fits some printers" },
              { id: "supports", label: "With supports" },
              { id: "strong", label: "Strong" },
              { id: "failed", label: "Couldn't be sliced" },
            ]}
          />
          <span className="ml-auto text-[13px] text-fg-secondary tabular">
            {int(list.length)} {list.length === 1 ? "kind" : "kinds"}, {pieces(list.reduce((a, p) => a + p.qty, 0))}
          </span>
        </div>
      )}
      {!list.length ? (
        <p className="py-6 text-sm text-fg-muted">
          No pieces like that.{" "}
          <button className="link" onClick={() => (setFind(""), set({ colour: "", show: "", section: "" }))}>
            Show them all
          </button>
        </p>
      ) : (
        <div className="flex items-start gap-5">
          <div className="min-w-0 flex-1">
            <ul className="space-y-0.5">
              {list.slice(0, n).map((p) => (
                <li
                  key={p.elem}
                  onClick={() => open(p)}
                  className={`flex cursor-pointer flex-wrap items-center gap-x-3 gap-y-1 rounded-2xl px-3 py-2 [content-visibility:auto] [contain-intrinsic-size:auto_60px] sm:flex-nowrap sm:gap-4 sm:px-4 ${wide && picked === p ? "bg-surface-raised" : "hover:bg-surface-raised"}`}
                >
                  <PartThumb elem={p.elem} name="" size={44} className="!bg-transparent !p-0" v={`${p.filament}${p.palette?.map((f) => f.code).join("") ?? ""}${p.down}`} />
                  <div className="min-w-0 flex-1">
                    <button className="block max-w-full truncate text-left text-[15px] font-semibold" aria-current={(wide && picked === p) || undefined}>
                      {p.name || p.elem}
                    </button>
                    <div className="truncate text-[13px] text-fg-secondary tabular">
                      {size(p)}, {kg(p.grams)}
                      <span className="hidden sm:inline">{each(p)}</span>
                    </div>
                  </div>
                  <span className="hidden w-32 shrink-0 items-center gap-2 text-sm md:flex">
                    <Filaments p={p} filaments={filaments} />
                  </span>
                  <span className={`hidden w-44 shrink-0 truncate text-sm 2xl:block ${p.needsSplit ? "text-status-warn" : "text-fg-secondary"}`}>{fits(p)}</span>
                  {p.needsSplit && <Icon name="alert" className="h-4 w-4 text-status-warn 2xl:hidden" />}
                  <Amount p={p} importId={draft.id} />
                </li>
              ))}
            </ul>
            {list.length > n && (
              <button className="btn-quiet mt-2" onClick={() => setN((v) => v + STEP * 3)}>
                {int(list.length - n)} more
              </button>
            )}
          </div>
          {picked && <PieceSheet key={picked.elem} p={picked} draft={draft} filaments={filaments} shelf={shelf} sections={sections} fits={fits(picked)} asked={asked && at === picked.elem} onClose={() => setAsked(false)} />}
        </div>
      )}
    </div>
  );
}

function Filaments({ p, filaments }: { p: DraftPart; filaments: Filament[] }) {
  if (p.palette && p.palette.length > 1)
    return (
      <>
        <span className="flex shrink-0 gap-1">
          {p.palette.slice(0, 4).map((f, i) => (
            <Swatch key={i} hex={f.hex} label={f.name} size="h-3 w-3" />
          ))}
        </span>
        <span className="truncate">{p.palette.length} colours</span>
      </>
    );
  const f = filaments.find((x) => x.code === p.filament);
  return (
    <>
      {f && <Swatch hex={f.hex} size="h-3 w-3" />}
      <span className="truncate">{f?.name ?? "No filament"}</span>
    </>
  );
}

/** − n +, or a number typed in; saved once you stop. */
function Amount({ p, importId }: { p: DraftPart; importId: number }) {
  const { part } = useDraftActs(importId);
  const [v, setV] = useState<string | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  const name = p.name || p.elem;
  const save = (qty: number) => {
    clearTimeout(timer.current);
    if (Number.isInteger(qty) && qty >= 1 && qty <= 100_000 && qty !== p.qty) part.mutate({ elem: p.elem, change: { qty } }, { onSettled: () => setV(null) });
    else setV(null);
  };
  const step = (by: number) => {
    const to = Math.max(1, (v === null ? p.qty : Number(v) || p.qty) + by);
    setV(String(to));
    clearTimeout(timer.current);
    timer.current = setTimeout(() => save(to), 600);
  };
  const b = "grid h-8 w-8 place-items-center rounded-[10px] text-lg leading-none text-fg-secondary hover:bg-surface-selected hover:text-fg disabled:opacity-40";
  const now = v ?? String(p.qty);
  return (
    <span className="flex shrink-0 items-center rounded-xl bg-surface-control p-0.5" onClick={(e) => e.stopPropagation()}>
      <button type="button" className={b} aria-label={`One fewer ${name}`} disabled={Number(now) <= 1} onClick={() => step(-1)}>
        −
      </button>
      <input
        className="w-11 bg-transparent text-center text-[15px] font-semibold tabular focus:outline-none"
        inputMode="numeric"
        aria-label={`How many ${name}`}
        value={now}
        onFocus={(e) => e.target.select()}
        onChange={(e) => setV(e.target.value.replace(/\D/g, "").slice(0, 6))}
        onBlur={() => v !== null && save(Number(v))}
        onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()}
      />
      <button type="button" className={b} aria-label={`One more ${name}`} onClick={() => step(1)}>
        +
      </button>
    </span>
  );
}

const WORD = "inline-block rounded-lg bg-surface-control px-2 py-0.5 font-semibold leading-normal text-fg hover:bg-surface-selected disabled:opacity-60";

function PieceSheet({ p, draft, filaments, shelf, sections, fits, asked, onClose }: { p: DraftPart; draft: Draft; filaments: Filament[]; shelf: Map<string, number>; sections: string[]; fits: string; asked: boolean; onClose: () => void }) {
  const { base } = useProject();
  const { prompt } = useAsk();
  const acts = useDraftActs(draft.id);
  const [side, setSide] = useState(false);
  const name = p.name || p.elem;
  const change = (c: Parameters<typeof acts.part.mutate>[0]["change"]) => acts.part.mutate({ elem: p.elem, change: c });
  const hex = filaments.find((f) => f.code === p.filament)?.hex ?? "";
  const slots = slotsOf(p);
  const rename = async () => {
    const to = await prompt({ title: "Rename it", label: "Name", value: name, action: "Save" });
    if (to && to !== name) change({ name: to });
  };
  const regroup = async () => {
    const to = await prompt({ title: `Which part of the project is ${name}?`, body: sections.length > 1 ? `Pieces in one part are listed and planned together. There's ${sections.slice(0, 6).join(", ")}${sections.length > 6 ? " and more" : ""}.` : "Pieces in one part are listed and planned together.", label: "Part", value: p.section, action: "Save" });
    if (to && to !== p.section) change({ section: to });
  };
  const pick = (label: string, now: string, options: [string, () => void][]) => (
    <span className="inline-block">
      <Menu label={`${label}: ${now}. Change it`} className={WORD} trigger={now}>
        {options.map(([o, go]) => (
          <MenuItem key={o} onClick={go}>
            {o}
          </MenuItem>
        ))}
      </Menu>
    </span>
  );
  return (
    <>
      <SidePanel label={name} asked={asked} onClose={onClose}>
        <div className="flex items-start gap-2 pr-10 lg:pr-0">
          <h2 className="min-w-0 flex-1 break-words text-xl font-semibold">{name}</h2>
          <button className="icon-btn -mt-1" aria-label="Rename it" onClick={rename}>
            <Icon name="edit" className="h-4 w-4" />
          </button>
        </div>
        <p className="mt-0.5 text-sm text-fg-secondary tabular">
          {pieces(p.qty)}, {kg(p.grams)} and {hours(p.hours)}
          {each(p)}
        </p>
        <img src={`${base}/renders/${encodeURIComponent(p.elem)}.png?v=${encodeURIComponent(`${p.filament}${p.palette?.map((f) => f.code).join("") ?? ""}${p.down}`)}`} alt="" className="mx-auto my-3 h-40 w-40 object-contain" />
        <p className={`text-sm ${p.needsSplit ? "text-status-warn" : "text-fg-secondary"}`}>
          {size(p)}. {p.needsSplit ? "Too big for every printer it's on, so it stays off the plates." : p.supports ? "" : `${fits}.`}
        </p>
        <PanelLabel>How it prints</PanelLabel>
        <div className="text-[15px] leading-9 text-fg-secondary">
          {pick("Strength", p.preset === "strength" ? "Strong" : "Standard", [
            ["Strong", () => change({ preset: "strength" })],
            ["Standard", () => change({ preset: "standard" })],
          ])}
          , lying{" "}
          <button type="button" className={WORD} onClick={() => setSide(true)}>
            {p.fixedDown && draft.importer === "3mf" && p.down === "-z" ? "as the file has it" : sideName(p.down).toLowerCase()}
          </button>
          , with{" "}
          {pick("Supports", p.supports ? "supports" : "no supports", [
            ["Supports", () => change({ supports: true })],
            ["No supports", () => change({ supports: false })],
          ])}{" "}
          and {p.noBrim ? "" : "an "}
          {pick("Brim", p.noBrim ? "no brim" : "automatic brim", [
            ["Automatic brim", () => change({ noBrim: false })],
            ["No brim", () => change({ noBrim: true })],
          ])}
          .
        </div>
        <PanelLabel>{slots.length > 1 ? `Its ${slots.length} colours` : "Filament"}</PanelLabel>
        <div className="space-y-1.5">
          {slots.map((s, i) => (
            <ColourPick key={i} label={slots.length > 1 ? `Colour ${i + 1} prints in` : "Prints in"} code={s.code} hex={s.hex} filaments={filaments} shelf={shelf} disabled={acts.busy} onPick={(code) => acts.patch.mutate({ filaments: [{ elems: [p.elem], slot: i + 1, code }] })} />
          ))}
        </div>
        <PanelLabel>Part of the project</PanelLabel>
        <button type="button" className={`${WORD} max-w-full truncate text-[15px]`} onClick={regroup}>
          {p.section}
        </button>
        <div className="mt-5 border-t border-edge pt-3">
          <button className="flex items-center gap-2.5 rounded-lg py-1.5 text-sm text-fg-secondary hover:text-fg" disabled={acts.busy} onClick={() => (onClose(), acts.drop.mutate([p.elem]))}>
            <Icon name="close" className="h-4 w-4" />
            Leave it out
          </button>
        </div>
      </SidePanel>
      {side && <SidePicker elem={p.elem} name={name} down={p.down} hex={hex} busy={acts.part.isPending} onPick={(down) => acts.part.mutate({ elem: p.elem, change: { down } }, { onSettled: () => setSide(false) })} onClose={() => setSide(false)} />}
    </>
  );
}
