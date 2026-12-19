import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useRef, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { Empty, Spinner, Swatch } from "../components/bits.tsx";
import { PlateSendPanel } from "../components/printerJobs.tsx";
import { PageHead } from "../components/ui.tsx";
import { api, type AmsSpool, type CommonItem, type CommonPlate, type CommonView, type Material } from "../lib/api.ts";
import { usePrintersLive } from "../lib/printers.ts";
import { useSession } from "../lib/session.tsx";
import { useToast } from "../lib/toast.tsx";
import { LibraryTabs } from "../components/Layout.tsx";
import { materialLabel } from "../lib/materials.ts";
import { BRAND } from "../lib/brand.ts";

/**
 * Common prints (PARSEC-T-14.3, 8 Dec 2026): the simple models you print over and over, uploaded once and printed next
 * on any printer in any filament, with a Send button right there. The Run-out tab reads every spool in your AMS units;
 * one at 15 % or less gets the biggest common print it can still finish, so it's used up before it comes out.
 */

type FilamentOption = { code: string; name: string; hex: string; material: Material; materialName: string };
type Tab = "prints" | "runout";

const AWAY_KEY = "parsec.runout.away";
const spoolKey = (s: AmsSpool) => `${s.printerId}:${s.unit ?? "x"}:${s.slot ?? "x"}:${s.filamentCode}:${s.percent}`;
const readAway = (): string[] => {
  try {
    return JSON.parse(localStorage.getItem(AWAY_KEY) ?? "[]");
  } catch {
    return [];
  }
};
const grams = (g: number) => `~${Math.round(g)} g`;
const hours = (h: number) => (h < 1 ? `${Math.max(1, Math.round(h * 60))} min` : `${h.toFixed(1)} h`);
const SHORT: Record<string, string> = { "pla-basic": "PLA", "petg-hf": "PETG HF" };
const materialShort = (m: Material) => SHORT[m] ?? materialLabel(m);

function useCommonActions() {
  const qc = useQueryClient();
  const toast = useToast();
  const opts = <T,>(fn: (v: T) => Promise<unknown>, done?: (r: never) => string) => ({
    mutationFn: fn,
    onSuccess: (r: unknown) => {
      void qc.invalidateQueries();
      if (done) toast({ text: done(r as never), tone: "good" }, 4000);
    },
    onError: (e: unknown) => toast({ text: (e as Error).message, tone: "bad" }),
  });
  return {
    add: useMutation(opts((f: File) => api<CommonItem>(`/api/common/items?name=${encodeURIComponent(f.name)}`, { method: "POST", body: f }), (i: CommonItem) => `${i.title} added; slicing it for its estimate`)),
    addFile: useMutation(opts((v: { id: number; f: File }) => api<CommonItem>(`/api/common/items/${v.id}/files?name=${encodeURIComponent(v.f.name)}`, { method: "POST", body: v.f }), (i: CommonItem) => `Added to ${i.title}`)),
    rename: useMutation(opts((v: { id: number; title: string }) => api(`/api/common/items/${v.id}`, { method: "PATCH", json: { title: v.title } }))),
    remove: useMutation(opts((id: number) => api(`/api/common/items/${id}`, { method: "DELETE" }), () => "Taken off the list")),
    print: useMutation(
      opts(
        (v: { itemId: number; printerId: number; filamentCode: string; count: number }) =>
          api<{ printer: string; filament: string; title: string }>("/api/common/print", { method: "POST", json: v }),
        (r: { printer: string; filament: string; title: string }) => `${r.title} in ${r.filament} is next on ${r.printer}`,
      ),
    ),
    cancel: useMutation(opts((id: number) => api(`/api/common/plates/${id}`, { method: "DELETE" }), () => "Taken off the queue")),
  };
}

export default function Common() {
  const { signedIn } = useSession();
  const q = useQuery({
    queryKey: ["common"],
    queryFn: () => api<CommonView>("/api/common"),
    enabled: signedIn,
    refetchInterval: (r) => (r.state.data?.items.some((i) => Object.values(i.est).some((e) => !e?.sliced)) ? 10_000 : 60_000),
  });
  const [params, setParams] = useSearchParams();
  const [away, setAway] = useState<string[]>(readAway);
  if (!signedIn) return <Empty>Sign in to see your common prints.</Empty>;
  if (!q.data) return <Spinner />;
  const d = q.data;
  const low = d.spools.filter((s) => s.low && !away.includes(spoolKey(s)));
  const tab: Tab = params.get("tab") === "runout" || params.get("tab") === "prints" ? (params.get("tab") as Tab) : low.length ? "runout" : "prints";
  const putAway = (s: AmsSpool) => {
    const next = [...away.filter((k) => !k.startsWith(`${s.printerId}:${s.unit ?? "x"}:${s.slot ?? "x"}:`)), spoolKey(s)];
    setAway(next);
    localStorage.setItem(AWAY_KEY, JSON.stringify(next.slice(-50)));
  };
  return (
    <div className="space-y-5">
      <LibraryTabs />
      <PageHead title="Common prints" sub="The simple prints you make over and over. Upload them once; print one next on any printer, in any filament, and send it from here." />
      {d.plates.length > 0 && <OnPrinters plates={d.plates} />}
      <div className="flex gap-1 border-b border-edge" role="tablist">
        {(["prints", "runout"] as const).map((t) => (
          <button
            key={t}
            role="tab"
            aria-selected={tab === t}
            className={`-mb-px flex items-center gap-2 border-b-2 px-4 py-2 text-sm font-semibold ${tab === t ? "border-accent-teal text-fg" : "border-transparent text-fg-muted hover:text-fg"}`}
            onClick={() => setParams({ tab: t })}
          >
            {t === "prints" ? `Prints (${d.items.length})` : "Run-out"}
            {t === "runout" && low.length > 0 && <span className="rounded-md bg-status-warn/15 px-1.5 py-0.5 text-xs text-status-warn">{low.length} low</span>}
          </button>
        ))}
      </div>
      {tab === "prints" ? <Prints d={d} /> : <Runout d={d} away={away} onAway={putAway} />}
    </div>
  );
}

/** Common-print plates queued or printing, each with its Send button. */
function OnPrinters({ plates }: { plates: CommonPlate[] }) {
  const a = useCommonActions();
  return (
    <section className="card overflow-hidden">
      <div className="border-b border-edge px-5 py-3">
        <h2 className="font-semibold">Up next on the printers</h2>
      </div>
      <ul className="divide-y divide-edge">
        {plates.map((p) => (
          <li key={p.id} className="flex flex-wrap items-center gap-3 px-5 py-3">
            <Swatch hex={p.hex} size="h-6 w-6" />
            <div className="min-w-0 flex-1 basis-56 text-sm">
              <Link className="font-medium hover:underline" to={`/p/${p.slug}/plates/${p.id}`}>
                {p.names.join(", ") || `Plate #${p.seq}`}
              </Link>
              <div className="text-xs text-fg-muted">
                {p.printer} · {p.filament} · {grams(p.grams)}, {hours(p.hours)}
              </div>
            </div>
            {p.status === "printing" ? (
              <span className="text-xs font-medium text-status-good">Printing</span>
            ) : (
              <>
                <PlateSendPanel compact plate={{ id: p.id, slug: p.slug, seq: p.seq, project: p.project, filament: p.filament, hex: p.hex, pieces: p.pieces, hours: p.hours }} printer={{ id: p.printerId, code: p.printerCode, name: p.printer }} />
                <button className="btn-ghost min-h-[32px] px-3 text-xs" disabled={a.cancel.isPending} onClick={() => a.cancel.mutate(p.id)}>
                  Take off
                </button>
              </>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}

function Prints({ d }: { d: CommonView }) {
  const a = useCommonActions();
  const file = useRef<HTMLInputElement>(null);
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-3">
        <p className="min-w-0 flex-1 text-sm text-fg-muted">A print can be one file or several (a bin and its lid). Each is sliced for PLA and PETG HF so you see grams and hours before you print.</p>
        <input ref={file} type="file" accept=".3mf,.stl,.zip" className="hidden" onChange={(e) => (e.target.files?.[0] && a.add.mutate(e.target.files[0]), (e.target.value = ""))} />
        <button className="btn-primary" disabled={a.add.isPending} onClick={() => file.current?.click()}>
          {a.add.isPending ? "Adding…" : "Add a print"}
        </button>
      </div>
      {d.items.length === 0 ? (
        <Empty>No common prints yet. Add a .3mf, .stl or .zip of something you print again and again, like a storage bin.</Empty>
      ) : (
        <ul className="grid gap-4 md:grid-cols-2">
          {d.items.map((i) => (
            <PrintCard key={i.id} item={i} spools={d.spools} />
          ))}
        </ul>
      )}
    </div>
  );
}

function estLine(i: CommonItem, m: Material) {
  const e = i.est[m];
  if (!e) return null;
  return `${materialShort(m)} ${e.sliced ? "" : "≈"}${grams(e.grams)} · ${hours(e.hours)}${e.sliced ? "" : " (slicing)"}`;
}

function PrintCard({ item, spools }: { item: CommonItem; spools: AmsSpool[] }) {
  const a = useCommonActions();
  const more = useRef<HTMLInputElement>(null);
  const [open, setOpen] = useState(false);
  return (
    <li className="card space-y-3 p-4">
      <div className="flex items-start gap-2">
        <div className="min-w-0 flex-1">
          <h3 className="truncate font-semibold">{item.title}</h3>
          <div className="text-xs text-fg-muted">
            {item.pieces} {item.pieces === 1 ? "piece" : "pieces"} · {item.files.join(", ")}
          </div>
        </div>
        <a
          className="btn-ghost min-h-[28px] px-2 text-xs"
          href={`/api/common/items/${item.id}/download`}
          download
          title={item.files.length > 1 ? `Download all ${item.files.length} files as a zip` : `Download ${item.files[0] ?? "the file"}`}
        >
          Download
        </a>
        <details className="relative">
          <summary className="btn-ghost min-h-[28px] cursor-pointer list-none px-2 text-xs">More</summary>
          <div className="absolute right-0 z-10 mt-1 w-40 space-y-1 rounded-lg border border-edge bg-surface-raised p-1 shadow-lg">
            <button className="w-full rounded px-2 py-1.5 text-left text-sm hover:bg-surface-sunken" onClick={() => more.current?.click()}>
              Add a file
            </button>
            <button
              className="w-full rounded px-2 py-1.5 text-left text-sm hover:bg-surface-sunken"
              onClick={() => {
                const t = prompt("Name", item.title);
                if (t && t.trim()) a.rename.mutate({ id: item.id, title: t });
              }}
            >
              Rename
            </button>
            <button className="w-full rounded px-2 py-1.5 text-left text-sm text-status-bad hover:bg-surface-sunken" onClick={() => confirm(`Take ${item.title} off the list?`) && a.remove.mutate(item.id)}>
              Remove
            </button>
          </div>
        </details>
        <input ref={more} type="file" accept=".3mf,.stl,.zip" className="hidden" onChange={(e) => (e.target.files?.[0] && a.addFile.mutate({ id: item.id, f: e.target.files[0] }), (e.target.value = ""))} />
      </div>
      <div className="space-y-0.5 font-mono text-xs text-fg-secondary">
        {(["pla-basic", "petg-hf"] as const).map((m) => estLine(item, m) && <div key={m}>{estLine(item, m)}</div>)}
      </div>
      {a.addFile.isPending && <p className="text-xs text-fg-muted">Adding the file…</p>}
      {open ? <PrintForm item={item} spools={spools} onDone={() => setOpen(false)} /> : (
        <button className="btn-primary min-h-[32px] px-3 text-xs" onClick={() => setOpen(true)}>
          Print
        </button>
      )}
    </li>
  );
}

/** Pick a printer and a filament (what's in its AMS first), how many, and put it next in that printer's queue. */
function PrintForm({ item, spools, onDone }: { item: CommonItem; spools: AmsSpool[]; onDone: () => void }) {
  const a = useCommonActions();
  const live = usePrintersLive();
  const fil = useQuery({ queryKey: ["filaments"], queryFn: () => api<FilamentOption[]>("/api/filaments") });
  const fits = new Set(Object.values(item.est).flatMap((e) => e?.printers ?? []));
  const printers = (live.data ?? []).filter((p) => fits.has(p.id));
  const [printerId, setPrinterId] = useState<number | null>(null);
  const pid = printerId ?? printers[0]?.id ?? null;
  const loaded = spools.filter((s) => s.printerId === pid);
  const [code, setCode] = useState<string | null>(null);
  const filament = code ?? loaded[0]?.filamentCode ?? fil.data?.find((f) => f.material === "pla-basic")?.code ?? "";
  const [count, setCount] = useState(1);
  const material = loaded.find((s) => s.filamentCode === filament)?.material ?? fil.data?.find((f) => f.code === filament)?.material ?? "pla-basic";
  const e = item.est[material];
  if (!live.data || !fil.data) return <Spinner />;
  if (!printers.length) return <p className="text-sm text-fg-muted">It doesn't fit any of your printers.</p>;
  return (
    <div className="space-y-2 rounded-lg border border-edge bg-surface-sunken p-3">
      <div className="flex flex-wrap gap-2">
        <select className="input min-w-0 flex-1 basis-28 py-1 text-sm" aria-label="Printer" value={pid ?? ""} onChange={(ev) => (setPrinterId(Number(ev.target.value)), setCode(null))}>
          {printers.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
            </option>
          ))}
        </select>
        <select className="input min-w-0 flex-[2] basis-44 py-1 text-sm" aria-label="Filament" value={filament} onChange={(ev) => setCode(ev.target.value)}>
          {loaded.length > 0 && (
            <optgroup label="In the AMS">
              {loaded.map((s) => (
                <option key={`${s.where}-${s.filamentCode}`} value={s.filamentCode}>
                  {s.filament} · {s.where}
                  {s.percent !== null ? ` · ${s.percent} %` : ""}
                </option>
              ))}
            </optgroup>
          )}
          {(["pla-basic", "petg-hf"] as const).map((m) => (
            <optgroup key={m} label={materialShort(m)}>
              {fil.data!
                .filter((f) => f.material === m)
                .map((f) => (
                  <option key={f.code} value={f.code}>
                    {f.name}
                  </option>
                ))}
            </optgroup>
          ))}
        </select>
        <select className="input py-1 text-sm" aria-label="How many" value={count} onChange={(ev) => setCount(Number(ev.target.value))}>
          {[1, 2, 3, 4, 5, 6].map((k) => (
            <option key={k} value={k}>
              × {k}
            </option>
          ))}
        </select>
      </div>
      {e && <p className="text-xs text-fg-muted">{`${grams(e.grams * count)}, ${hours(e.hours * count)}. Goes next in the printer's queue.`}</p>}
      <div className="flex flex-wrap items-center justify-end gap-2">
        <button className="btn-ghost min-h-[32px] px-3 text-xs" onClick={onDone}>
          Cancel
        </button>
        <button
          className="btn-primary min-h-[32px] px-3 text-xs"
          disabled={a.print.isPending || !pid || !filament}
          onClick={() => a.print.mutate({ itemId: item.id, printerId: pid!, filamentCode: filament, count }, { onSuccess: onDone })}
        >
          {a.print.isPending ? "Planning…" : `Print next on ${printers.find((p) => p.id === pid)?.name ?? ""}`}
        </button>
      </div>
    </div>
  );
}

/** Models that fit this printer and the spool's grams, biggest first. */
function fitting(items: CommonItem[], s: AmsSpool) {
  return items
    .map((i) => ({ i, e: i.est[s.material] }))
    .filter((x): x is { i: CommonItem; e: NonNullable<typeof x.e> } => !!x.e && x.e.grams > 0 && x.e.printers.includes(s.printerId) && x.e.grams <= (s.grams ?? 0))
    .sort((a, b) => b.e.grams - a.e.grams);
}

function Runout({ d, away, onAway }: { d: CommonView; away: string[]; onAway: (s: AmsSpool) => void }) {
  const a = useCommonActions();
  const queuedFor = new Set(d.plates.map((p) => `${p.printerId}:${p.filamentCode}`));
  const printers = [...new Map(d.spools.map((s) => [s.printerId, s.printer])).entries()];
  if (!printers.length)
    return <Empty>No AMS spools to read. {BRAND.name} sees them on printers with live status on (Printers → a printer → LAN settings).</Empty>;
  return (
    <div className="space-y-4">
      <p className="text-sm text-fg-muted">
        Every spool in your AMS units. One at {d.threshold} % or less gets the biggest common print it can still finish, so it's used up before it comes out for a material change or a colour swap.
      </p>
      {printers.map(([id, name]) => (
        <section key={id} className="card overflow-hidden">
          <h2 className="border-b border-edge px-5 py-3 font-semibold">{name}</h2>
          <ul className="divide-y divide-edge">
            {d.spools
              .filter((s) => s.printerId === id)
              .map((s) =>
                s.low && !away.includes(spoolKey(s)) ? (
                  <LowRow
                    key={spoolKey(s)}
                    s={s}
                    items={d.items}
                    queued={queuedFor.has(`${s.printerId}:${s.filamentCode}`)}
                    busy={a.print.isPending}
                    onPrint={(itemId, count) => a.print.mutate({ itemId, printerId: s.printerId, filamentCode: s.filamentCode, count })}
                    onAway={() => onAway(s)}
                  />
                ) : (
                  <li key={spoolKey(s)} className="flex items-center gap-3 px-5 py-2.5">
                    <Swatch hex={s.hex} size="h-5 w-5" />
                    <span className="min-w-0 flex-1 text-sm">
                      {s.filament} <span className="text-fg-muted">· {s.where}</span>
                    </span>
                    <span className="font-mono text-xs text-fg-secondary">
                      {s.percent === null ? "no tag" : `${grams(s.grams!)} (${s.percent} %)`}
                      {s.low && " · put away"}
                    </span>
                  </li>
                ),
              )}
          </ul>
        </section>
      ))}
    </div>
  );
}

function LowRow({ s, items, queued, busy, onPrint, onAway }: { s: AmsSpool; items: CommonItem[]; queued: boolean; busy: boolean; onPrint: (itemId: number, count: number) => void; onAway: () => void }) {
  const fits = fitting(items, s);
  const [pick, setPick] = useState<number | null>(null);
  const chosen = fits.find((f) => f.i.id === pick) ?? fits[0];
  const most = chosen ? Math.max(1, Math.min(4, Math.floor((s.grams ?? 0) / chosen.e.grams))) : 1;
  const [count, setCount] = useState<number | null>(null);
  const n = Math.min(count ?? most, most);
  return (
    <li className="space-y-2 bg-status-warn/5 px-5 py-4">
      <div className="flex items-start gap-3">
        <Swatch hex={s.hex} size="h-7 w-7" />
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-baseline justify-between gap-x-2">
            <span className="text-sm font-semibold">
              {s.filament} <span className="font-normal text-fg-muted">· {s.where}</span>
            </span>
            <span className="font-mono text-xs text-status-warn">
              {grams(s.grams ?? 0)} left ({s.percent} %)
            </span>
          </div>
          {s.comingOut ? <p className="text-xs text-status-warn">Comes out next: {s.comingOut}.</p> : <p className="text-xs text-fg-muted">Not coming out yet: the next plates still use it, or nothing else is queued.</p>}
        </div>
      </div>
      {queued ? (
        <p className="pl-10 text-sm text-fg-muted">A common print in {s.filament} is already next on {s.printer}; send it from Up next above.</p>
      ) : chosen ? (
        <div className="flex flex-wrap items-center gap-2 pl-10">
          <span className="text-sm">Finish it on</span>
          {fits.length > 1 ? (
            <select className="input min-w-0 py-1 text-sm" value={chosen.i.id} onChange={(e) => setPick(Number(e.target.value))} aria-label="Print to finish it on">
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
          <span className="min-w-0 flex-1 text-sm text-fg-muted">{items.length ? `None of your common prints is small enough for ${grams(s.grams ?? 0)}.` : "Add common prints to finish spools like this one."}</span>
          <button className="btn-ghost min-h-[32px] px-3 text-xs" onClick={onAway}>
            Put it away
          </button>
        </div>
      )}
    </li>
  );
}
