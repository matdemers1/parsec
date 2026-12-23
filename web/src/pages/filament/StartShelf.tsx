import { useMemo, useState } from "react";
import { Icon } from "../../components/icons.tsx";
import { Popover } from "../../components/dialog.tsx";
import { Spool } from "../../components/Spool.tsx";
import { PageHead, SearchField } from "../../components/ui.tsx";
import type { Shelf } from "../../lib/api.ts";
import { BRAND } from "../../lib/brand.ts";
import { useFilamentColours } from "../../lib/filaments.ts";
import { kg } from "../../lib/format.ts";
import { coloursOf, useShelfActs } from "../../lib/shelf.ts";

interface Count {
  code: string;
  name: string;
  hex: string;
  from: string;
}

/** The first count (PARSEC-T-43.4): what's there now, once. Finished plates take their grams off after that. */
export function StartShelf({ shelf }: { shelf: Shelf }) {
  const a = useShelfActs();
  const colours = useFilamentColours().data ?? [];
  const [rows, setRows] = useState<Count[]>(() => shelf.starting.map((c) => ({ code: c.code, name: `${c.name} ${shelf.filaments.find((f) => f.code === c.code)?.line ?? ""}`.trim(), hex: c.hex, from: c.from.length > 1 ? `Counted in ${c.from.join(" and ")}` : `${c.from[0]} counted ${kg(c.grams)}` })));
  const [amount, setAmount] = useState<Record<string, string>>(() => Object.fromEntries(shelf.starting.map((c) => [c.code, String(Math.round(c.grams / 10) / 100)])));
  const [at, setAt] = useState<HTMLElement | null>(null);
  const [find, setFind] = useState("");
  const grams = (code: string) => Math.max(0, Math.round((Number(amount[code]) || 0) * 1000));
  const counts = rows.map((r) => ({ code: r.code, grams: grams(r.code) })).filter((r) => r.grams > 0);
  const total = counts.reduce((x, r) => x + r.grams, 0);
  const others = useMemo(() => {
    const want = find.trim().toLowerCase();
    return colours.filter((c) => !rows.some((r) => r.code === c.code) && (!want || `${c.name} ${c.line} ${c.maker}`.toLowerCase().includes(want))).slice(0, 60);
  }, [colours, rows, find]);
  return (
    <div className="space-y-6">
      <PageHead title="Count your filament once" sub="After this, every finished plate takes its grams off by itself." />
      <div className="grid grid-cols-1 items-start gap-5 xl:grid-cols-[minmax(0,1fr)_340px]">
        <section className="rounded-[22px] bg-surface-raised px-6 py-4 max-sm:px-4" aria-label="What you have">
          {rows.length === 0 && <p className="py-3 text-sm text-fg-secondary">Add each color you have with how much is left, or start empty and scan boxes as you open them.</p>}
          <ul>
            {rows.map((r) => (
              <li key={r.code} className="flex items-center gap-4 py-2.5">
                <Spool hex={r.hex} size={42} left={Math.min(1, grams(r.code) / 1000)} />
                <div className="min-w-0 flex-1">
                  <div className="truncate text-[15px] font-semibold">{r.name}</div>
                  <div className="truncate text-[13px] text-fg-secondary">{r.from}</div>
                </div>
                <label className="relative w-28 shrink-0">
                  <input className="input !pr-10 tabular" inputMode="decimal" aria-label={`${r.name}, kilograms`} value={amount[r.code] ?? ""} onChange={(e) => setAmount({ ...amount, [r.code]: e.target.value.replace(",", ".").replace(/[^\d.]/g, "") })} />
                  <span className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-sm text-fg-muted">kg</span>
                </label>
              </li>
            ))}
          </ul>
          <button type="button" className="btn-ghost btn-sm my-2" aria-haspopup="dialog" aria-expanded={!!at} onClick={(e) => setAt(at ? null : e.currentTarget)}>
            <Icon name="plus" className="h-4 w-4" />
            {rows.length ? "Add another color" : "Add a color"}
          </button>
          {at && (
            <Popover at={at} label="Add a color" width="w-80 max-w-[calc(100vw-2rem)] !p-2" onClose={() => (setAt(null), setFind(""))}>
              <SearchField className="mb-1.5 w-full" value={find} onChange={setFind} placeholder="Find a color, kind or maker" />
              <div className="max-h-[min(22rem,50vh)] overflow-y-auto">
                {others.map((c) => (
                  <button
                    key={c.code}
                    type="button"
                    className="flex min-h-[42px] w-full items-center gap-3 rounded-xl px-3 py-1.5 text-left hover:bg-surface-control"
                    onClick={() => {
                      setRows([...rows, { code: c.code, name: `${c.name} ${c.line}`, hex: c.hex, from: c.maker }]);
                      setAmount({ ...amount, [c.code]: "1" });
                      setAt(null);
                      setFind("");
                    }}
                  >
                    <Spool hex={c.hex} size={28} left={1} />
                    <span className="min-w-0 flex-1 truncate text-[15px] font-medium">{c.name}</span>
                    <span className="shrink-0 text-[13px] text-fg-secondary">{c.line}</span>
                  </button>
                ))}
                {!others.length && <p className="px-3 py-3 text-sm text-fg-muted">Nothing called that.</p>}
              </div>
            </Popover>
          )}
        </section>
        <aside aria-label="In short" className="rounded-[22px] bg-surface-raised p-6">
          <h2 className="text-xl font-semibold tabular">{counts.length ? `${coloursOf(counts.length)}, ${kg(total)}` : "Nothing counted yet"}</h2>
          {shelf.starting.length > 0 && <p className="mt-2 text-sm text-fg-secondary">These come from your projects. Where two counted the same color, {BRAND.name} takes the bigger count, since it's probably the same spool.</p>}
          <div className="mt-5 space-y-2.5">
            <button type="button" className="btn-primary btn-lg w-full" disabled={!counts.length || a.start.isPending} onClick={() => a.start.mutate(counts)}>
              Start with these
            </button>
            <button type="button" className="btn-ghost btn-lg w-full" disabled={a.start.isPending} onClick={() => a.start.mutate([])}>
              Start with an empty shelf
            </button>
          </div>
          <p className="mt-4 text-[13px] text-fg-muted">Close enough is fine. You can weigh a spool any time.</p>
        </aside>
      </div>
    </div>
  );
}
