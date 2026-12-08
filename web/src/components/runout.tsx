import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useRef, useState } from "react";
import { Link } from "react-router-dom";
import { Swatch } from "./bits.tsx";
import { api, type LowSpool, type RunoutItem, type RunoutView } from "../lib/api.ts";
import { useToast } from "../lib/toast.tsx";

/**
 * Run-out prints (PARSEC-T-14.3): spools at 15 % or less, the biggest model on the list each can still finish, and
 * "Print it first" (to the front of that printer's queue) or "Put it away". Agreed 8 Dec 2026: Parsec suggests, the
 * owner confirms; it matters most when the spool is about to come out for a material change or a colour swap.
 */

const AWAY_KEY = "parsec.runout.away";
const spoolKey = (s: LowSpool) => `${s.printerId}:${s.unit ?? "x"}:${s.slot ?? "x"}:${s.filamentCode}:${s.percent}`;
const readAway = (): string[] => {
  try {
    return JSON.parse(localStorage.getItem(AWAY_KEY) ?? "[]");
  } catch {
    return [];
  }
};

const grams = (g: number) => `~${Math.round(g)} g`;
const hours = (h: number) => (h < 1 ? `${Math.max(1, Math.round(h * 60))} min` : `${h.toFixed(1)} h`);

/** Models that fit this printer and the spool's grams, biggest first. */
function fitting(items: RunoutItem[], s: LowSpool) {
  return items
    .map((i) => ({ i, e: i.est[s.material] }))
    .filter((x): x is { i: RunoutItem; e: NonNullable<typeof x.e> } => !!x.e && x.e.grams > 0 && x.e.printers.includes(s.printerId) && x.e.grams <= s.grams)
    .sort((a, b) => b.e.grams - a.e.grams);
}

export function RunoutPrints() {
  const qc = useQueryClient();
  const toast = useToast();
  const q = useQuery({ queryKey: ["runout"], queryFn: () => api<RunoutView>("/api/runout"), refetchInterval: (r) => (r.state.data?.items.some((i) => Object.values(i.est).some((e) => !e?.sliced)) ? 10_000 : 60_000) });
  const [away, setAway] = useState<string[]>(readAway);
  const file = useRef<HTMLInputElement>(null);
  const done = (text?: string) => () => {
    void qc.invalidateQueries();
    if (text) toast({ text, tone: "good" }, 4000);
  };
  const fail = (e: unknown) => toast({ text: (e as Error).message, tone: "bad" });
  const add = useMutation({
    mutationFn: (f: File) => api<RunoutItem>(`/api/runout/items?name=${encodeURIComponent(f.name)}`, { method: "POST", body: f }),
    onSuccess: (i) => done(`${i.title} is on the list; slicing it for its estimate`)(),
    onError: fail,
  });
  const remove = useMutation({ mutationFn: (id: number) => api(`/api/runout/items/${id}`, { method: "DELETE" }), onSuccess: done("Taken off the list"), onError: fail });
  const print = useMutation({
    mutationFn: (v: { itemId: number; printerId: number; filamentCode: string; count: number }) =>
      api<{ printer: string; filament: string; title: string; plates: number[] }>("/api/runout/print", { method: "POST", json: v }),
    onSuccess: (r) => done(`${r.title} in ${r.filament} goes first on ${r.printer}`)(),
    onError: fail,
  });
  const cancel = useMutation({ mutationFn: (id: number) => api(`/api/runout/plates/${id}`, { method: "DELETE" }), onSuccess: done("Taken off the queue"), onError: fail });
  const putAway = (s: LowSpool) => {
    const next = [...away.filter((k) => !k.startsWith(`${s.printerId}:${s.unit ?? "x"}:${s.slot ?? "x"}:`)), spoolKey(s)];
    setAway(next);
    localStorage.setItem(AWAY_KEY, JSON.stringify(next.slice(-50)));
  };

  if (!q.data) return null;
  const { items, plates, threshold } = q.data;
  const queuedFor = new Set(plates.map((p) => `${p.printerId}:${p.filamentCode}`));
  const low = q.data.low.filter((s) => !away.includes(spoolKey(s)));
  const hidden = q.data.low.length - low.length;

  return (
    <section className="card overflow-hidden">
      <div className="flex flex-wrap items-center gap-2 border-b border-edge px-5 py-3.5">
        <div className="min-w-0 flex-1">
          <h2 className="font-semibold">Run-out prints</h2>
          <p className="text-xs text-fg-muted">Finish a spool at {threshold} % or less on something useful before it comes out of the AMS.</p>
        </div>
        <input ref={file} type="file" accept=".3mf,.stl,.zip" className="hidden" onChange={(e) => (e.target.files?.[0] && add.mutate(e.target.files[0]), (e.target.value = ""))} />
        <button className="btn-ghost min-h-[32px] px-3 text-xs" disabled={add.isPending} onClick={() => file.current?.click()}>
          {add.isPending ? "Adding…" : "Add a model"}
        </button>
      </div>

      <div className="divide-y divide-edge">
        {low.length === 0 ? (
          <p className="px-5 py-4 text-sm text-fg-muted">
            No spool in your AMS units is at {threshold} % or less{hidden > 0 ? ` that you haven't put away (${hidden})` : ""}. Parsec reads this from printers with live status on.
          </p>
        ) : (
          low.map((s) => (
            <LowRow
              key={spoolKey(s)}
              s={s}
              items={items}
              queued={queuedFor.has(`${s.printerId}:${s.filamentCode}`)}
              busy={print.isPending}
              onPrint={(itemId, count) => print.mutate({ itemId, printerId: s.printerId, filamentCode: s.filamentCode, count })}
              onAway={() => putAway(s)}
            />
          ))
        )}

        {plates.length > 0 && (
          <div className="space-y-2 px-5 py-4">
            <h3 className="text-xs font-semibold uppercase tracking-wide text-fg-muted">On the printers</h3>
            <ul className="space-y-2">
              {plates.map((p) => (
                <li key={p.id} className="flex items-center gap-3">
                  <Swatch hex={p.hex} size="h-5 w-5" />
                  <div className="min-w-0 flex-1 text-sm">
                    <Link className="font-medium hover:underline" to={`/p/${p.slug}/plates/${p.id}`}>
                      {p.names.join(", ") || `Plate #${p.seq}`}
                    </Link>
                    <span className="text-fg-muted">
                      {" "}
                      · {p.printer} · {p.filament} · {grams(p.grams)}, {hours(p.hours)}
                    </span>
                  </div>
                  {p.status === "printing" ? (
                    <span className="text-xs font-medium text-status-good">Printing</span>
                  ) : (
                    <button className="btn-ghost min-h-[28px] px-2 text-xs" disabled={cancel.isPending} onClick={() => cancel.mutate(p.id)}>
                      Take off
                    </button>
                  )}
                </li>
              ))}
            </ul>
          </div>
        )}

        <div className="space-y-2 px-5 py-4">
          <h3 className="text-xs font-semibold uppercase tracking-wide text-fg-muted">The list</h3>
          {items.length === 0 ? (
            <p className="text-sm text-fg-muted">Nothing on it yet. Add small, useful models, like a storage bin; Parsec slices each one for PLA and PETG so it knows what a spool can finish.</p>
          ) : (
            <ul className="space-y-1.5">
              {items.map((i) => (
                <li key={i.id} className="flex items-center gap-3 text-sm">
                  <span className="min-w-0 flex-1 truncate font-medium" title={i.file}>
                    {i.title}
                    {i.pieces > 1 && <span className="font-normal text-fg-muted"> · {i.pieces} pieces</span>}
                  </span>
                  <span className="shrink-0 font-mono text-xs text-fg-secondary">{estText(i)}</span>
                  <button className="btn-ghost min-h-[28px] px-2 text-xs" disabled={remove.isPending} onClick={() => confirm(`Take ${i.title} off the list?`) && remove.mutate(i.id)}>
                    Remove
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
    </section>
  );
}

function estText(i: RunoutItem) {
  const e = i.est["pla-basic"] ?? Object.values(i.est)[0];
  if (!e) return "";
  if (!e.sliced) return "slicing…";
  return `${grams(e.grams)} · ${hours(e.hours)}`;
}

function LowRow({ s, items, queued, busy, onPrint, onAway }: { s: LowSpool; items: RunoutItem[]; queued: boolean; busy: boolean; onPrint: (itemId: number, count: number) => void; onAway: () => void }) {
  const fits = fitting(items, s);
  const [pick, setPick] = useState<number | null>(null);
  const chosen = fits.find((f) => f.i.id === pick) ?? fits[0];
  const most = chosen ? Math.max(1, Math.min(4, Math.floor(s.grams / chosen.e.grams))) : 1;
  const [count, setCount] = useState<number | null>(null);
  const n = Math.min(count ?? most, most);
  return (
    <div className="space-y-2 px-5 py-4">
      <div className="flex items-start gap-3">
        <Swatch hex={s.hex} size="h-7 w-7" />
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-baseline justify-between gap-x-2">
            <span className="text-sm font-semibold">
              {s.filament} <span className="font-normal text-fg-muted">· {s.printer}, {s.where}</span>
            </span>
            <span className="font-mono text-xs text-fg-secondary">
              {grams(s.grams)} left ({s.percent} %)
            </span>
          </div>
          {s.comingOut ? <p className="text-xs text-status-warn">Comes out next: {s.comingOut}.</p> : <p className="text-xs text-fg-muted">Not coming out yet: the next plates still use it, or nothing else is queued.</p>}
        </div>
      </div>
      {queued ? (
        <p className="pl-10 text-sm text-fg-muted">A run-out print in {s.filament} is already first on {s.printer}.</p>
      ) : chosen ? (
        <div className="flex flex-wrap items-center gap-2 pl-10">
          <span className="text-sm">Finish it on</span>
          {fits.length > 1 ? (
            <select className="input min-w-0 py-1 text-sm" value={chosen.i.id} onChange={(e) => setPick(Number(e.target.value))} aria-label="Model to print">
              {fits.map((f) => (
                <option key={f.i.id} value={f.i.id}>
                  {f.i.title} ({grams(f.e.grams)})
                </option>
              ))}
            </select>
          ) : (
            <span className="text-sm font-medium">{chosen.i.title}</span>
          )}
          {most > 1 && (
            <select className="input py-1 text-sm" value={n} onChange={(e) => setCount(Number(e.target.value))} aria-label="How many">
              {Array.from({ length: most }, (_, k) => k + 1).map((k) => (
                <option key={k} value={k}>
                  × {k}
                </option>
              ))}
            </select>
          )}
          <span className="text-xs text-fg-muted">
            {grams(chosen.e.grams * n)}, {hours(chosen.e.hours * n)}
            {!chosen.e.sliced && " (estimate)"}
          </span>
          <span className="flex-1" />
          <button className="btn-primary min-h-[32px] px-3 text-xs" disabled={busy} onClick={() => onPrint(chosen.i.id, n)}>
            Print it first
          </button>
          <button className="btn-ghost min-h-[32px] px-3 text-xs" onClick={onAway}>
            Put it away
          </button>
        </div>
      ) : (
        <div className="flex flex-wrap items-center gap-2 pl-10">
          <span className="min-w-0 flex-1 text-sm text-fg-muted">{items.length ? `Nothing on the list is small enough for ${grams(s.grams)} on ${s.printer}.` : "Add a model to the list to finish spools like this one."}</span>
          <button className="btn-ghost min-h-[32px] px-3 text-xs" onClick={onAway}>
            Put it away
          </button>
        </div>
      )}
    </div>
  );
}
