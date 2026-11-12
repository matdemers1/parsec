import { useQuery } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import { Bar, Empty, Spinner, Stat, Swatch } from "../components/bits.tsx";
import { PauseButton, PlateActions, PlateSummary, PrinterLive } from "../components/plates.tsx";
import { api, type Overview, type Queue, type StagedOverview } from "../lib/api.ts";
import { date, hours, int, kg, pct } from "../lib/format.ts";
import { useProject } from "../lib/project.tsx";
import { useStock } from "./Stock.tsx";

export function PrinterCard({ queue, overview }: { queue: Queue; overview: Overview }) {
  const { canEdit, to } = useProject();
  const current = queue.printing[0];
  const next = queue.queued.slice(0, current ? 3 : 4);
  const up = current ?? next.shift();
  const p = overview.printers.find((x) => x.id === queue.id)!;
  return (
    <section className="card overflow-hidden">
      <div className="flex items-center justify-between border-b border-line px-4 py-3">
        <div>
          <h2 className="font-display text-lg font-bold">{queue.name}</h2>
          <div className="text-xs text-muted tabular">
            {p.done.n} done · {p.queued.n} queued · {hours((p.queued.seconds + p.printing.seconds) / 3600)} to go
          </div>
        </div>
        <div className="flex flex-col items-end gap-1">
          <span className={`chip ${current ? "border-good/50 text-good" : queue.paused ? "border-warn/50 text-warn" : ""}`}>
            {current ? "● printing" : queue.paused ? "paused here" : queue.busyElsewhere ? `busy: ${queue.busyElsewhere.project}` : "idle"}
          </span>
          <PauseButton printerId={queue.id} />
        </div>
      </div>
      {queue.live && (
        <div className="border-b border-line px-4 py-2">
          <PrinterLive queue={queue} />
        </div>
      )}
      {up ? (
        <div className="space-y-3 p-4">
          <div className="label">{current ? "On the bed" : "Up next"}</div>
          <PlateSummary plate={up} />
          {canEdit && <PlateActions plate={up} big />}
        </div>
      ) : (
        <div className="p-4 text-sm text-muted">{queue.paused ? "Paused for this project: new plates go to the other printers." : "Queue is empty."}</div>
      )}
      {next.length > 0 && (
        <div className="border-t border-line px-4 py-3">
          <div className="label mb-2">Then</div>
          <ul className="space-y-2">
            {next.map((pl) => (
              <li key={pl.id}>
                <PlateSummary plate={pl} compact />
              </li>
            ))}
          </ul>
          <Link to={to(`/queues#${queue.code}`)} className="mt-3 inline-block text-sm font-semibold text-teal">
            Whole queue →
          </Link>
        </div>
      )}
    </section>
  );
}

export default function Home() {
  const { canEdit, isOwner, base, to, info, falcon } = useProject();
  const ov = useQuery({ queryKey: [base, "overview"], queryFn: () => api<StagedOverview>(`${base}/overview`), refetchInterval: 60_000 });
  const stock = useStock();
  const qs = useQuery({ queryKey: [base, "queues", 6], queryFn: () => api<{ printers: Queue[] }>(`${base}/queues?limit=6`),
    // Watched printers report progress: refresh more often while one is.
    refetchInterval: (q) => (q.state.data?.printers.some((p) => p.live?.connected) ? 15_000 : 60_000),
  });
  if (!ov.data || !qs.data || !info) return <Spinner />;
  const o = ov.data;
  const t = o.totals;
  const short = canEdit ? (stock.data ?? []).filter((r) => r.short) : [];
  const sum = (f: (p: Overview["printers"][number]) => number) => o.printers.reduce((a, p) => a + f(p), 0);
  const printerWord = o.printers.length === 1 ? "one printer" : o.printers.length === 2 ? "two printers" : `${o.printers.length} printers`;
  const printers = qs.data.printers.length > 0 && (
    <div className={`grid gap-4 md:grid-cols-2 ${qs.data.printers.length > 2 ? "xl:grid-cols-3" : ""}`}>
      {qs.data.printers.map((q) => (
        <PrinterCard key={q.id} queue={q} overview={o} />
      ))}
    </div>
  );
  if (t.parts === 0)
    return (
      <div className="space-y-4">
        <h1 className="font-display text-3xl font-bold">{info.name}</h1>
        <Empty>
          No parts yet.{" "}
          {canEdit ? (o.printers.length === 0 && isOwner ? "Add printers in Settings, then import a folder of STLs." : "Import a folder of STLs, a zip or a 3MF to get started.") : "Check back once the owner adds some."}
        </Empty>
        <div className="flex gap-2">
          {canEdit && (
            <Link to={to("/import")} className="btn-primary">
              Import parts →
            </Link>
          )}
          {isOwner && (
            <Link to={to("/settings")} className="btn-ghost">
              Project settings
            </Link>
          )}
        </div>
      </div>
    );
  return (
    <div className="space-y-6">
      {short.length > 0 && (
        <Link to={to("/stock")} className="block rounded-2xl border border-bad/50 bg-bad/10 p-3 text-sm">
          <b className="text-bad">Filament running short:</b> {short.map((r) => r.name).join(", ")} — the next plates need more than is on hand. →
        </Link>
      )}
      {/* At the printer, the canEdit wants the queues first. */}
      {canEdit && printers}
      <section className="relative overflow-hidden rounded-3xl border border-line bg-gradient-to-br from-card to-bg2 p-5 sm:p-8">
        <Stars />
        <div className="relative">
          <div className="label text-teal">
            Build log · {o.settings.scale * 100}% scale · {printerWord}
          </div>
          <h1 className="mt-2 max-w-2xl font-display text-3xl font-bold leading-tight sm:text-5xl">
            {falcon ? `A brick-built light freighter, printed at ${o.settings.scale * 100}% to hang as a chandelier.` : info.name}
          </h1>
          <div className="mt-6 flex flex-wrap items-end gap-x-8 gap-y-3">
            <div>
              <div className="font-display text-6xl font-bold tabular text-ginger sm:text-7xl">{pct(o.progress.percent)}</div>
              <div className="text-sm text-ink2 tabular">
                {int(o.progress.pieces)} of {int(o.progress.of)} pieces printed
              </div>
            </div>
            <div className="text-sm text-ink2 tabular">
              <div>
                <b className="text-ink">{kg(o.progress.gramsDone)}</b> of ~{kg(o.progress.gramsTotal)} printed
              </div>
              <div>
                ETA <b className="text-ink">{date(o.eta.date)}</b> <span className="text-muted">({Math.round(o.eta.days)} days)</span>
              </div>
            </div>
          </div>
          <Bar value={o.progress.pieces} of={o.progress.of} className="mt-5 h-3" />
        </div>
      </section>

      {!canEdit && printers}

      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <Stat label="Part types" value={int(t.parts)} sub={`${int(t.pieces)} pieces`} />
        <Stat label="Plastic" value={kg(t.grams.mix)} sub={`all Strength ${kg(t.grams.strength)} · all Standard ${kg(t.grams.standard)}`} />
        <Stat label="Printer time" value={`${Math.round(t.seconds.mix / 86400)} d`} sub={`≈${Math.round(o.eta.remainingPrinterHours / 24)} d per printer at 100%; ETA assumes ${pct(o.eta.utilisation * 100, 0)} busy${o.eta.learned ? " (learned)" : ""}`} />
        <Stat label="Plates" value={int(sum((p) => p.queued.n + p.done.n + p.printing.n))} sub={`${Object.values(o.swaps).reduce((a, b) => a + b, 0)} filament swaps`} />
      </div>

      {o.stages.length > 1 && (
        <section className="card p-4 sm:p-5">
          <div className="flex items-baseline justify-between gap-2">
            <h2 className="font-display text-lg font-bold">By stage</h2>
            <Link to={to(falcon ? "/build" : "/steps")} className="text-sm font-semibold text-teal">
              {falcon ? "Build →" : "Steps →"}
            </Link>
          </div>
          <ul className="mt-3 space-y-3">
            {o.stages.map((s) => {
              // The booklet's dry-fit and glued are checked per step; other projects count pieces.
              const bySteps = falcon && s.kind === "manual";
              const [v, of] = bySteps ? [s.steps, o.steps] : [s.pieces, o.progress.of];
              return (
                <li key={s.id}>
                  <div className="flex justify-between gap-2 text-sm">
                    <span>{s.name}</span>
                    <span className="text-xs text-muted tabular">
                      {int(v)}/{int(of)} {bySteps ? "steps" : "pieces"}
                    </span>
                  </div>
                  <Bar value={v} of={of} className="mt-1 h-1.5" colour={s.kind === "print" ? "rgb(var(--teal))" : undefined} />
                </li>
              );
            })}
          </ul>
        </section>
      )}

      <section className="card p-4 sm:p-5">
        <h2 className="font-display text-lg font-bold">By colour</h2>
        <ul className="mt-3 space-y-3">
          {o.byColour.map((c) => (
            <li key={c.colour} className="grid grid-cols-[1fr_auto] items-center gap-x-3 gap-y-1">
              <div className="flex min-w-0 items-center gap-2 text-sm">
                <Swatch hex={c.hex} label={c.colour} />
                <span className="truncate">{c.colour}</span>
                {c.filament && <span className="hidden truncate text-xs text-muted sm:inline">→ {o.material?.name ?? "PLA Basic"} {c.filament.name}</span>}
              </div>
              <div className="text-right text-xs text-muted tabular">
                {int(c.done)}/{int(c.pieces)} · {kg(c.grams)}
              </div>
              <Bar value={c.done} of={c.pieces} colour={c.hex === "#05131D" ? "#4a4f57" : c.hex} className="col-span-2 h-1.5" />
            </li>
          ))}
        </ul>
      </section>

      <section className="card space-y-2 p-4 text-sm sm:p-5">
        <h2 className="font-display text-lg font-bold">{falcon ? "Hanging weight" : "Weight"}</h2>
        <p className="text-ink2">
          Printed so far: <b className="text-ink">{kg(o.progress.gramsDone)}</b>. Finished, the model comes to roughly <b className="text-ink">{kg(o.progress.gramsTotal)}</b> of {o.material && o.material.id !== "pla-basic" ? o.material.name : "PLA"}
          {falcon && " before any frame. That's a structural load: it needs anchoring into a ceiling joist (not an electrical box), and most likely a hidden internal frame"}.
        </p>
        {o.needsSplit.length > 0 && (
          <p className="text-ink2">
            <b className="text-ink">{o.needsSplit.length} part types</b> ({o.needsSplit.reduce((a, p) => a + p.qty, 0)} pieces) are too big for {o.printers.length === 1 ? "the bed" : "any of the beds"} at this scale and need splitting by hand:{" "}
            {o.needsSplit.map((p) => `${p.elem} (${p.colour}, ×${p.qty}, ${p.size.map((v) => Math.round(v)).join("×")} mm)`).join("; ")}.
          </p>
        )}
      </section>
    </div>
  );
}

function Stars() {
  const stars = Array.from({ length: 40 }, (_, i) => ({ x: (i * 37) % 100, y: (i * 53) % 100, d: (i % 7) * 0.6, s: 1 + (i % 3) }));
  return (
    <div className="pointer-events-none absolute inset-0 opacity-60" aria-hidden>
      {stars.map((s, i) => (
        <span key={i} className="absolute rounded-full bg-ink" style={{ left: `${s.x}%`, top: `${s.y}%`, width: s.s, height: s.s, animation: `twinkle 4s ${s.d}s infinite` }} />
      ))}
    </div>
  );
}
