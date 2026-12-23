import { useState } from "react";
import { Popover } from "../../components/dialog.tsx";
import { Icon } from "../../components/icons.tsx";
import { WORD } from "../../components/sentence.tsx";
import { Spool } from "../../components/Spool.tsx";
import { SearchField } from "../../components/ui.tsx";
import { SIZES, type FilamentColour } from "../../lib/filaments.ts";
import { byColour, byKind } from "../../lib/shelf.ts";

interface Choice {
  id: string;
  label: string;
  hint?: string;
  hex?: string;
}

/** A word that opens a list to pick another from, with a search when it's a long one. */
export function PickWord({ label, value, choices, onPick, foot }: { label: string; value: string; choices: Choice[]; onPick: (id: string) => void; foot?: { label: string; onClick: () => void } }) {
  const [at, setAt] = useState<HTMLElement | null>(null);
  const [find, setFind] = useState("");
  const now = choices.find((c) => c.id === value);
  const want = find.trim().toLowerCase();
  const shut = () => (setAt(null), setFind(""));
  const shown = choices.filter((c) => !want || `${c.label} ${c.hint ?? ""}`.toLowerCase().includes(want));
  return (
    <>
      <button type="button" className={WORD} aria-haspopup="dialog" aria-expanded={!!at} aria-label={`${label}: ${now?.label ?? "pick one"}. Change it`} onClick={(e) => (at ? shut() : setAt(e.currentTarget))}>
        {now?.label ?? "pick one"}
      </button>
      {at && (
        <Popover at={at} label={label} width="w-80 max-w-[calc(100vw-2rem)] !p-2" onClose={shut}>
          <div className="text-sm leading-normal">
            {choices.length > 8 && <SearchField className="mb-1.5 w-full" value={find} onChange={setFind} placeholder={`Find a ${label.toLowerCase()}`} />}
            <div className="max-h-[min(22rem,50vh)] overflow-y-auto">
              {shown.map((c) => (
                <button key={c.id} type="button" aria-current={c.id === value || undefined} onClick={() => (onPick(c.id), shut())} className={`flex min-h-[42px] w-full items-center gap-3 rounded-xl px-3 py-1.5 text-left ${c.id === value ? "bg-surface-selected" : "hover:bg-surface-control"}`}>
                  {c.hex && <Spool hex={c.hex} size={28} left={1} />}
                  <span className="min-w-0 flex-1 truncate text-[15px] font-medium">{c.label}</span>
                  {c.hint && <span className="shrink-0 text-[13px] text-fg-secondary">{c.hint}</span>}
                </button>
              ))}
              {!shown.length && <p className="px-3 py-3 text-fg-muted">Nothing called that.</p>}
            </div>
            {foot && (
              <button type="button" className="mt-1.5 flex w-full items-center gap-2.5 rounded-xl px-3 py-2.5 text-left text-fg-secondary hover:bg-surface-control hover:text-fg" onClick={() => (shut(), foot.onClick())}>
                <Icon name="plus" className="h-4 w-4" />
                {foot.label}
              </button>
            )}
          </div>
        </Popover>
      )}
    </>
  );
}

const unique = <T,>(l: T[]) => [...new Set(l)];

/** Which filament it is, as three words: who makes it, the line and the color. Changing one keeps as much of the rest as there is. */
export function FilamentWords({ list, value, have, onChange, onOwn }: { list: FilamentColour[]; value: string; /** Codes on the shelf, to come first. */ have: Set<string>; onChange: (code: string) => void; onOwn: () => void }) {
  const now = list.find((c) => c.code === value) ?? list[0];
  const makers = unique(list.map((c) => c.maker)).sort((a, b) => Number(b === "Bambu Lab") - Number(a === "Bambu Lab") || a.localeCompare(b));
  const ofMaker = list.filter((c) => c.maker === now.maker);
  const lines = unique(ofMaker.map((c) => c.line)).sort((a, b) => Number(b === "PLA Basic") - Number(a === "PLA Basic") || byKind(a, b));
  const ofLine = ofMaker.filter((c) => c.line === now.line).sort((a, b) => Number(have.has(b.code)) - Number(have.has(a.code)) || byColour(a, b));
  /** The nearest thing to what was picked: the same line and name, else the same line, else anything on the shelf. */
  const go = (from: FilamentColour[]) => {
    const same = from.filter((c) => c.line === now.line);
    const pool = same.length ? same : from;
    onChange((pool.find((c) => c.name === now.name) ?? pool.find((c) => have.has(c.code)) ?? pool[0]).code);
  };
  return (
    <>
      <PickWord label="Maker" value={now.maker} choices={makers.map((m) => ({ id: m, label: m, hint: String(list.filter((c) => c.maker === m).length) }))} onPick={(m) => go(list.filter((c) => c.maker === m))} foot={{ label: "Another maker", onClick: onOwn }} />{" "}
      <PickWord label="Kind" value={now.line} choices={lines.map((l) => ({ id: l, label: l, hint: String(ofMaker.filter((c) => c.line === l).length) }))} onPick={(l) => go(ofMaker.filter((c) => c.line === l))} foot={{ label: "Another kind", onClick: onOwn }} /> in{" "}
      <span className="whitespace-nowrap">
        <PickWord label="Color" value={now.code} choices={ofLine.map((c) => ({ id: c.code, label: c.name, hex: c.hex, hint: have.has(c.code) ? "on your shelf" : c.custom ? undefined : c.code }))} onPick={onChange} foot={{ label: "Another color", onClick: onOwn }} />,
      </span>
    </>
  );
}

export const SizeWord = ({ value, onChange }: { value: number; onChange: (g: number) => void }) => <PickWord label="Size" value={String(value)} choices={SIZES.map((g) => ({ id: String(g), label: g >= 1000 ? `${g / 1000} kg` : `${g} g` }))} onPick={(v) => onChange(Number(v))} />;
