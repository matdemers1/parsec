import { useMemo, useState } from "react";
import { Swatch } from "../../components/bits.tsx";
import { Popover } from "../../components/dialog.tsx";
import { Icon } from "../../components/icons.tsx";
import { SearchField } from "../../components/ui.tsx";
import { Spool } from "../../components/Spool.tsx";
import type { Filament } from "../../lib/api.ts";
import { nearest } from "../../lib/draft.ts";
import { kg } from "../../lib/format.ts";
import { useProject } from "../../lib/project.tsx";

/**
 * The filament something prints in, and a list to pick another from: what's on the shelf first, and the closest to the
 * file's colour (`hex`) at the top. Drawn as a roll when you have some, as a colour when you don't.
 */
export function ColourPick({ code, hex, filaments, shelf, disabled, small, label, onPick }: { code: string | null; hex: string | null; filaments: Filament[]; shelf: Map<string, number>; disabled?: boolean; small?: boolean; label: string; onPick: (code: string) => void }) {
  const [at, setAt] = useState<HTMLElement | null>(null);
  const now = filaments.find((f) => f.code === code);
  const have = code ? (shelf.get(code) ?? 0) : 0;
  return (
    <>
      <button
        type="button"
        disabled={disabled}
        aria-label={`${label}: ${now?.name ?? "several filaments"}. Change it`}
        aria-haspopup="dialog"
        aria-expanded={!!at}
        onClick={(e) => (e.stopPropagation(), setAt(at ? null : e.currentTarget))}
        className={small ? "flex max-w-full items-center gap-2 rounded-lg px-2 py-1.5 text-sm hover:bg-surface-control" : "flex h-11 w-full items-center gap-2.5 rounded-xl bg-surface-control pl-2.5 pr-3 text-left text-[15px] font-medium hover:bg-surface-selected"}
      >
        {now && (small ? <Swatch hex={now.hex} size="h-3 w-3" /> : have > 0 ? <Spool hex={now.hex} left={have / 1000} size={26} /> : <Swatch hex={now.hex} size="h-6 w-6 !rounded-md" />)}
        <span className="min-w-0 flex-1 truncate">{now?.name ?? "Several"}</span>
        <Icon name="down" className="h-4 w-4 text-fg-muted" />
      </button>
      {at && (
        <Popover at={at} label={label} width="w-80 max-w-[calc(100vw-2rem)] !p-2" onClose={() => setAt(null)}>
          <ColourList code={code} hex={hex} filaments={filaments} shelf={shelf} onPick={(c) => (setAt(null), c !== code && onPick(c))} />
        </Popover>
      )}
    </>
  );
}

export function ColourList({ code, hex, filaments, shelf, onPick }: { code: string | null; hex: string | null; filaments: Filament[]; shelf: Map<string, number>; onPick: (code: string) => void }) {
  const { info } = useProject();
  const [all, setAll] = useState(filaments.length <= 10);
  const [find, setFind] = useState("");
  const { have, rest } = useMemo(() => nearest(hex, filaments, shelf), [hex, filaments, shelf]);
  const closest = hex ? [...have, ...rest].sort((a, b) => a.d - b.d)[0]?.code : null;
  const want = find.trim().toLowerCase();
  const hit = (f: Filament) => !want || `${f.name} ${f.code}`.toLowerCase().includes(want);
  const cut = <T extends Filament>(list: T[], n: number) => (all ? list.filter(hit) : list.slice(0, n));
  const row = (f: (typeof have)[number]) => (
    <button key={f.code} type="button" onClick={() => onPick(f.code)} aria-current={f.code === code || undefined} className={`flex w-full items-center gap-3 rounded-xl px-3 py-2 text-left ${f.code === code ? "bg-surface-selected" : "hover:bg-surface-control"}`}>
      {f.onHand > 0 ? <Spool hex={f.hex} left={f.onHand / 1000} size={26} /> : <Swatch hex={f.hex} size="h-6 w-6 !rounded-md" />}
      <span className="min-w-0 flex-1 truncate text-[15px] font-medium">{f.name}</span>
      <span className="shrink-0 text-[13px] text-fg-secondary">{[f.onHand > 0 && kg(f.onHand), f.code === closest && "closest"].filter(Boolean).join(", ")}</span>
    </button>
  );
  const on = cut(have, 6);
  const off = cut(rest, 4);
  return (
    <div>
      {all && filaments.length > 10 && <SearchField className="mb-1 w-full" value={find} onChange={setFind} placeholder="Find a colour" />}
      <div className="max-h-[min(24rem,55vh)] overflow-y-auto">
        {on.length > 0 && <h3 className="px-3 pb-1 pt-2 text-[13px] text-fg-muted">On your shelf</h3>}
        {on.map(row)}
        {off.length > 0 && on.length > 0 && <h3 className="px-3 pb-1 pt-3 text-[13px] text-fg-muted">Not on your shelf</h3>}
        {off.map(row)}
        {!on.length && !off.length && <p className="px-3 py-4 text-sm text-fg-muted">No colour of that name.</p>}
      </div>
      {!all && (
        <button type="button" className="mt-1 flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-left text-sm text-fg-secondary hover:bg-surface-control" onClick={() => setAll(true)}>
          <Icon name="search" className="h-4 w-4" />
          All {info?.materialName} colours
        </button>
      )}
    </div>
  );
}
