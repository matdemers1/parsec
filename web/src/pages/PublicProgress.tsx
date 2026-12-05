import { useQuery } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import { Bar, Spinner, Swatch } from "../components/bits.tsx";
import { Panel } from "../components/ui.tsx";
import { api, type Plate, type Queue, type StagedOverview } from "../lib/api.ts";
import { ago, date, hours, int, kg, pct, plateName } from "../lib/format.ts";
import { useProject } from "../lib/project.tsx";

/**
 * A public project to anyone who isn't a member (PARSEC-T-16.8): how far it has come, what's on the printers, its
 * colours and what came off the bed lately. Nothing here can be changed.
 */
export default function PublicProgress() {
  const { base, to, info, falcon } = useProject();
  const ov = useQuery({ queryKey: [base, "overview"], queryFn: () => api<StagedOverview>(`${base}/overview`), refetchInterval: 60_000 });
  const qs = useQuery({
    queryKey: [base, "queues", 6],
    queryFn: () => api<{ printers: Queue[] }>(`${base}/queues?limit=6`),
    refetchInterval: (q) => (q.state.data?.printers.some((p) => p.live?.connected) ? 15_000 : 60_000),
  });
  const tl = useQuery({ queryKey: [base, "timeline"], queryFn: () => api<{ days: { day: string; plates: number; pieces: number; grams: number }[] }>(`${base}/timeline`) });
  if (!ov.data || !qs.data || !info) return <Spinner />;
  const o = ov.data;
  if (o.totals.parts === 0)
    return (
      <Panel>
        <p className="px-5 py-8 text-center text-sm text-fg-muted">No parts yet. Check back once the owner adds some.</p>
      </Panel>
    );
  const done = o.progress.percent >= 100;
  const recent = qs.data.printers
    .flatMap((q) => q.recent)
    .filter((p) => p.doneAt)
    .sort((a, b) => b.doneAt!.localeCompare(a.doneAt!))
    .slice(0, 6);
  return (
    <div className="space-y-5">
      <section className="card p-5 sm:p-7">
        {falcon && <p className="mb-5 max-w-2xl text-lg text-fg-secondary">A brick-built light freighter, printed at {o.settings.scale * 100}% to hang as a chandelier.</p>}
        <div className="grid gap-6 lg:grid-cols-[auto_minmax(0,1fr)] lg:items-end">
          <div>
            <div className="text-xs font-medium uppercase tracking-wide text-fg-muted">{done ? "Finished" : "Printed so far"}</div>
            <div className="mt-1 font-mono text-6xl font-semibold leading-none text-accent-teal sm:text-7xl">{pct(o.progress.percent)}</div>
          </div>
          <dl className="grid grid-cols-2 gap-x-6 gap-y-4 sm:grid-cols-4">
            <Fact label="Pieces" value={`${int(o.progress.pieces)} of ${int(o.progress.of)}`} />
            <Fact label="Plastic" value={`${kg(o.progress.gramsDone)} of ~${kg(o.progress.gramsTotal)}`} />
            <Fact label="Printers" value={o.printers.map((p) => p.name).join(", ") || "None yet"} />
            <Fact label="Est. finish" value={done ? "Done" : date(o.eta.date)} sub={done ? undefined : `about ${Math.max(1, Math.round(o.eta.days))} days`} />
          </dl>
        </div>
        <Bar value={o.progress.pieces} of={o.progress.of} colour="rgb(var(--accent-teal))" className="mt-6 h-2.5" />
      </section>

      <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,1fr)_360px]">
        <div className="min-w-0 space-y-5">
          <PrintingNow printers={qs.data.printers} />
          <Colours o={o} />
          {o.stages.length > 1 && (
            <Panel title="By stage" right={<Link to={to(falcon ? "/build" : "/steps")} className="text-sm text-accent-teal">{falcon ? "Build" : "Steps"} →</Link>}>
              <ul className="space-y-3 p-5">
                {o.stages.map((s) => {
                  const bySteps = falcon && s.kind === "manual";
                  const [v, of] = bySteps ? [s.steps, o.steps] : [s.pieces, o.progress.of];
                  return (
                    <li key={s.id}>
                      <div className="flex justify-between gap-2 text-sm">
                        <span>{s.name}</span>
                        <span className="font-mono text-xs text-fg-muted">
                          {int(v)}/{int(of)} {bySteps ? "steps" : "pieces"}
                        </span>
                      </div>
                      <Bar value={v} of={of} className="mt-1 h-1.5" colour="rgb(var(--accent-teal))" />
                    </li>
                  );
                })}
              </ul>
            </Panel>
          )}
        </div>
        <div className="space-y-5">
          <Recent plates={recent} to={to} />
          {tl.data && tl.data.days.length > 0 && <Days days={tl.data.days} />}
          {falcon && (
            <Panel title="Hanging weight">
              <p className="p-5 text-sm text-fg-secondary">
                Finished, the model comes to roughly <b className="text-fg">{kg(o.progress.gramsTotal)}</b> of PLA before any frame, so it hangs from a ceiling joist, not an electrical box.
              </p>
            </Panel>
          )}
        </div>
      </div>
    </div>
  );
}

function Fact({ label, value, sub }: { label: string; value: string; sub?: string }) {
  return (
    <div className="min-w-0">
      <dt className="text-xs text-fg-muted">{label}</dt>
      <dd className="mt-0.5 truncate font-medium">{value}</dd>
      {sub && <dd className="text-xs text-fg-muted">{sub}</dd>}
    </div>
  );
}

function PrintingNow({ printers }: { printers: Queue[] }) {
  if (!printers.length) return null;
  return (
    <Panel title="On the printers">
      <ul className="divide-y divide-edge">
        {printers.map((q) => {
          const p = q.printing[0];
          const live = p && q.live?.connected && q.live.percent != null ? q.live : null;
          return (
            <li key={q.id} className="flex items-center gap-4 px-5 py-4">
              <div className="w-24 shrink-0">
                <div className="font-medium">{q.name}</div>
                <div className={`text-xs ${p ? "text-status-good" : "text-fg-muted"}`}>{p ? "Printing" : q.busyElsewhere ? "On another project" : q.paused ? "Paused here" : "Idle"}</div>
              </div>
              {p ? (
                <div className="min-w-0 flex-1 space-y-1.5">
                  <div className="flex items-center gap-2 text-sm">
                    <Swatch hex={p.filament.hex} label={p.filament.name} size="h-3.5 w-3.5" />
                    <span className="truncate">
                      {p.filament.name} · {int(p.pieces)} pieces
                    </span>
                    <span className="ml-auto shrink-0 font-mono text-xs text-fg-muted">{live ? `${live.percent}%${live.remainingMin != null ? ` · ${hours(live.remainingMin / 60)} left` : ""}` : p.startedAt ? `started ${ago(p.startedAt)}` : hours(p.hours)}</span>
                  </div>
                  {live && <Bar value={live.percent!} of={100} colour="rgb(var(--status-good))" className="h-1" />}
                </div>
              ) : (
                <div className="flex-1 text-sm text-fg-muted">{q.queued.length ? `${int(q.queued.length)}${q.queued.length >= 6 ? "+" : ""} plates waiting` : "Nothing queued"}</div>
              )}
            </li>
          );
        })}
      </ul>
    </Panel>
  );
}

function Colours({ o }: { o: StagedOverview }) {
  const total = o.byColour.reduce((a, c) => a + c.grams, 0);
  if (!total) return null;
  const hex = (h: string) => (h === "#05131D" ? "#4a4f57" : h);
  return (
    <Panel title="Colours">
      <div className="space-y-4 p-5">
        <div className="flex h-3 overflow-hidden rounded-full bg-surface-sunken" aria-hidden>
          {o.byColour.map((c) => (
            <span key={c.colour} style={{ width: `${(100 * c.grams) / total}%`, background: hex(c.hex) }} title={`${c.colour}: ${kg(c.grams)}`} />
          ))}
        </div>
        <ul className="grid gap-x-6 gap-y-2.5 sm:grid-cols-2">
          {o.byColour.map((c) => (
            <li key={c.colour} className="flex items-center gap-2 text-sm">
              <Swatch hex={c.hex} label={c.colour} size="h-3.5 w-3.5" />
              <span className="min-w-0 flex-1 truncate">{c.colour}</span>
              <span className="font-mono text-xs text-fg-muted">
                {int(c.done)}/{int(c.pieces)}
              </span>
            </li>
          ))}
        </ul>
      </div>
    </Panel>
  );
}

function Recent({ plates, to }: { plates: Plate[]; to: (p: string) => string }) {
  return (
    <Panel title="Recently printed">
      {plates.length ? (
        <ul className="divide-y divide-edge">
          {plates.map((p) => (
            <li key={p.id}>
              <Link to={to(`/plates/${p.id}`)} className="flex items-center gap-3 px-5 py-3 hover:bg-surface-sunken">
                <Swatch hex={p.filament.hex} label={p.filament.name} size="h-3.5 w-3.5" />
                <div className="min-w-0 flex-1">
                  <div className="truncate text-sm">
                    {int(p.pieces)} pieces in {p.filament.name}
                  </div>
                  <div className="font-mono text-xs text-fg-muted">{plateName(p)}</div>
                </div>
                <span className="shrink-0 text-xs text-fg-muted">{ago(p.doneAt!)}</span>
              </Link>
            </li>
          ))}
        </ul>
      ) : (
        <p className="px-5 py-4 text-sm text-fg-muted">Nothing printed yet.</p>
      )}
    </Panel>
  );
}

/** Pieces off the bed per day, the last four weeks. */
function Days({ days }: { days: { day: string; pieces: number }[] }) {
  const by = new Map(days.map((d) => [d.day, d.pieces]));
  const today = new Date();
  const cols = Array.from({ length: 28 }, (_, i) => {
    const d = new Date(today);
    d.setDate(d.getDate() - (27 - i));
    const key = d.toLocaleDateString("en-CA", { timeZone: "America/New_York" });
    return { key, n: by.get(key) ?? 0 };
  });
  const max = Math.max(1, ...cols.map((c) => c.n));
  const sum = cols.reduce((a, c) => a + c.n, 0);
  return (
    <Panel title="Last four weeks" right={<span className="font-mono text-xs text-fg-muted">{int(sum)} pieces</span>}>
      <div className="flex h-20 items-end gap-[3px] p-5 pt-4">
        {cols.map((c) => (
          <span key={c.key} className="flex-1 rounded-sm bg-accent-teal" style={{ height: c.n ? `${Math.max(8, (100 * c.n) / max)}%` : 2, opacity: c.n ? 0.85 : 0.25 }} title={`${c.key}: ${int(c.n)} pieces`} />
        ))}
      </div>
    </Panel>
  );
}
