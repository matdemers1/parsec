import { useQuery } from "@tanstack/react-query";
import { useMemo, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { Bar, Loading, PartThumb, PlatePicture } from "../../components/bits.tsx";
import { TinyBars } from "../../components/charts.tsx";
import { api, type Part, type Plate, type Queue, type StagedOverview } from "../../lib/api.ts";
import { date, hours, int, kg, pieces } from "../../lib/format.ts";
import { partName, useParts, usePlateWords } from "../../lib/plates.ts";
import { useProject } from "../../lib/project.tsx";
import { inShort, useRoad } from "../../lib/road.ts";

/**
 * A public project to anyone who isn't on it (PARSEC-T-45.2): its pieces, printed and to come, what's on the printers,
 * and how it has been going. Never an assembled model: nobody has checked one. Nothing here can be changed.
 */
export default function Progress() {
  const { base, to, info, falcon, slug } = useProject();
  const ov = useQuery({ queryKey: [base, "overview"], queryFn: () => api<StagedOverview>(`${base}/overview`), refetchInterval: 60_000 });
  const qs = useQuery({
    queryKey: [base, "queues", 6],
    queryFn: () => api<{ printers: Queue[] }>(`${base}/queues?limit=6&done=6`),
    refetchInterval: (q) => (q.state.data?.printers.some((p) => p.live?.connected) ? 15_000 : 60_000),
  });
  const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const days = useQuery({ queryKey: [base, "timeline", tz], queryFn: () => api<{ days: { day: string; pieces: number }[] }>(`${base}/timeline?tz=${encodeURIComponent(tz)}`) }).data?.days;
  const parts = useParts();
  if (!ov.data || !qs.data || !parts.data || !info) return <Loading q={[ov, qs, parts]} what="the progress" />;
  const o = ov.data;
  if (!o.totals.parts) return <p className="card px-6 py-10 text-center text-sm text-fg-secondary">Nothing to print yet. Check back once there are some files.</p>;
  const recent = qs.data.printers.flatMap((q) => q.recent).filter((p) => p.doneAt).sort((a, b) => b.doneAt!.localeCompare(a.doneAt!)).slice(0, 5);
  const filament = o.byColour.filter((c) => c.grams > 0);
  const used = Math.max(...filament.map((c) => c.gramsDone), 1);
  return (
    <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-[minmax(0,1fr)_340px]">
      <section className="card min-w-0 rounded-3xl p-5 sm:p-6" aria-label="The pieces">
        {falcon && <p className="mb-5 max-w-2xl text-fg-secondary">A brick-built light freighter, printed at {o.settings.scale * 100}% to hang as a chandelier.</p>}
        <Wall parts={parts.data.parts} />
        {recent.length > 0 && (
          <>
            <div className="mb-1 mt-7 flex items-baseline justify-between">
              <h2 className="section">Just printed</h2>
              <Link className="text-sm font-semibold hover:underline" to={to("/queues")}>
                All the plates
              </Link>
            </div>
            <ul className="divide-y divide-edge">
              {recent.map((p) => (
                <Row key={p.id} to={to(`/plates/${p.id}`)} plate={p} slug={slug!} right={day(p.doneAt!)} />
              ))}
            </ul>
          </>
        )}
      </section>
      <div className="grid grid-cols-1 min-w-0 gap-4 sm:grid-cols-2 lg:grid-cols-1">
        <OnPrinters printers={qs.data.printers} />
        <Card title="Filament so far" right={`${kg(o.progress.gramsDone)} of ${kg(o.progress.gramsTotal)}`}>
          <ul className="space-y-2">
            {filament.slice(0, 6).map((c) => (
              <li key={c.colour} className="grid h-6 grid-cols-[minmax(0,6.5rem)_minmax(0,1fr)_3.5rem] items-center gap-3 text-sm">
                <span className="truncate" title={c.colour}>{c.colour}</span>
                <span className="h-2 overflow-hidden rounded-full bg-surface-control">
                  <span className="filament-edge block h-full rounded-full" style={{ width: `${c.gramsDone ? Math.max(3, (100 * c.gramsDone) / used) : 0}%`, background: c.hex }} />
                </span>
                <span className="text-right font-semibold tabular">{kg(c.gramsDone)}</span>
              </li>
            ))}
          </ul>
          {filament.length > 6 && (
            <Link className="mt-2 inline-block text-sm font-semibold hover:underline" to={to("/stock")}>
              {filament.length - 6} more colors
            </Link>
          )}
          {falcon && <p className="mt-3 text-[13px] text-fg-secondary">Finished, it comes to about {kg(o.progress.gramsTotal)} before any frame, so it hangs from a ceiling joist, not an electrical box.</p>}
        </Card>
        {days && days.length > 0 && <Weeks days={days} />}
        {o.stages.length > 1 && (
          <Card title="After printing" right={<Link className="font-semibold text-fg hover:underline" to={to(falcon ? "/build" : "/steps")}>Steps</Link>}>
            <ul className="space-y-3">
              {o.stages.slice(1).map((s) => {
                const [v, of] = falcon && s.kind === "manual" ? [s.steps, o.steps] : [s.pieces, o.progress.of];
                return (
                  <li key={s.id}>
                    <div className="mb-1.5 flex justify-between gap-2 text-sm">
                      <span>{s.name}</span>
                      <span className="tabular text-fg-secondary">
                        {int(v)} of {int(of)}
                      </span>
                    </div>
                    <Bar value={v} of={of} />
                  </li>
                );
              })}
            </ul>
          </Card>
        )}
      </div>
    </div>
  );
}

const day = (at: string) => {
  const n = Math.round((new Date().setHours(0, 0, 0, 0) - new Date(at).setHours(0, 0, 0, 0)) / 86400_000);
  return n < 1 ? "Today" : n === 1 ? "Yesterday" : n < 7 ? new Date(at).toLocaleDateString("en-US", { weekday: "long" }) : date(at);
};

function Card({ title, right, children }: { title: string; right?: ReactNode; children: ReactNode }) {
  return (
    <section className="card min-w-0 rounded-3xl p-5" aria-label={title}>
      <div className="mb-3.5 flex items-baseline justify-between gap-3">
        <h2 className="section">{title}</h2>
        {right && <span className="text-sm tabular text-fg-secondary">{right}</span>}
      </div>
      {children}
    </section>
  );
}

/** At most this many tiles of what's printed and of what's to come. */
const TILES = 12;

/**
 * The pieces as tiles: solid when printed, dashed while they're to come. A small project shows each piece; a big one
 * each kind with how many, the most of first.
 */
function Wall({ parts }: { parts: Part[] }) {
  const { to, falcon } = useProject();
  const { done, todo, kinds, each } = useMemo(() => {
    const wanted = parts.filter((p) => p.qty > 0);
    const each = wanted.reduce((a, p) => a + p.qty, 0) <= 24;
    const left = (p: Part) => Math.max(0, p.qty - p.printed);
    const spread = (list: Part[], n: (p: Part) => number) => (each ? list.flatMap((p) => Array.from({ length: n(p) }, () => ({ p, label: "" }))) : null);
    const printed = wanted.filter((p) => p.printed > 0).sort((a, b) => b.printed - a.printed), next = wanted.filter((p) => left(p) > 0).sort((a, b) => left(b) - left(a));
    return {
      each,
      kinds: wanted.length,
      done: spread(printed, (p) => Math.min(p.printed, p.qty)) ?? printed.map((p) => ({ p, label: p.printed >= p.qty ? int(p.qty) : `${int(p.printed)} of ${int(p.qty)}` })),
      todo: spread(next, left) ?? next.map((p) => ({ p, label: int(left(p)) })),
    };
  }, [parts]);
  const shown = each ? [done, todo] : [done.slice(0, TILES), todo.slice(0, TILES)];
  const names = new Set(shown.flat().map((x) => x.p.elem)).size;
  const tile = (x: { p: Part; label: string }, i: number, ready: boolean) => (
    <Link key={`${ready}-${i}`} to={to(`/parts?show=all&piece=${encodeURIComponent(x.p.elem)}`)} title={`${partName(x.p)}: ${int(Math.min(x.p.printed, x.p.qty))} of ${int(x.p.qty)} printed`} className="min-w-0 text-center">
      <span className={`grid aspect-square place-items-center rounded-[18px] ${ready ? "bg-surface-viewer" : "border-[1.5px] border-dashed border-edge-strong"}`}>
        <PartThumb elem={x.p.elem} size={64} className={`!h-[78%] !w-[78%] !bg-transparent ${ready ? "" : "opacity-45"}`} v={falcon ? "" : `${x.p.hex}${x.p.down}`} />
      </span>
      {x.label && <span className={`mt-1 block truncate text-[13px] tabular ${ready ? "font-semibold" : "text-fg-secondary"}`}>{x.label}</span>}
    </Link>
  );
  return (
    <>
      <div className="mb-3.5 flex flex-wrap items-center justify-between gap-x-4 gap-y-1">
        <h2 className="section">The pieces</h2>
        <span className="flex gap-4 text-sm text-fg-secondary">
          <span className="flex items-center gap-1.5">
            <i className="h-3 w-3 rounded bg-surface-viewer" /> Printed
          </span>
          <span className="flex items-center gap-1.5">
            <i className="h-3 w-3 rounded border-[1.5px] border-dashed border-edge-strong" /> To come
          </span>
        </span>
      </div>
      <div className="grid grid-cols-4 gap-2.5 sm:grid-cols-6 xl:grid-cols-7">
        {shown[0].map((x, i) => tile(x, i, true))}
        {shown[1].map((x, i) => tile(x, i, false))}
      </div>
      {names < kinds && (
        <Link className="mt-3 inline-block text-sm text-fg-secondary hover:text-fg" to={to("/parts?show=all")}>
          And {int(kinds - names)} more kinds of piece
        </Link>
      )}
    </>
  );
}

function Row({ to, plate: p, slug, right, sub, children }: { to: string; plate: Plate; slug: string; right?: string; sub?: string; children?: ReactNode }) {
  const words = usePlateWords();
  return (
    <li>
      <Link to={to} className="-mx-2 flex items-center gap-3.5 rounded-xl px-2 py-2.5 hover:bg-surface-control">
        <PlatePicture plate={{ id: p.id, slug, hex: p.filament.hex }} />
        <span className="min-w-0 flex-1">
          <span className="block truncate text-[15px] font-semibold">
            {words(p)}
            {sub === undefined && <span className="font-normal text-fg-secondary">, {p.filament.name.toLowerCase()}</span>}
          </span>
          {sub !== undefined && <span className="block truncate text-[13px] text-fg-secondary">{sub}</span>}
          {children}
        </span>
        {right && <span className="shrink-0 text-sm text-fg-secondary">{right}</span>}
      </Link>
    </li>
  );
}

/** What each printer is making of it, or has next. */
function OnPrinters({ printers }: { printers: Queue[] }) {
  const { to, slug } = useProject();
  const road = useRoad().data;
  const rows = printers.flatMap((q) => {
    const p = q.printing[0] ?? q.queued[0];
    return p ? [{ q, p, on: !!q.printing[0], at: road?.plates.find((x) => x.id === p.id) }] : [];
  });
  return (
    <Card title="On the printers">
      {rows.length ? (
        <ul className="-my-2">
          {rows.map(({ q, p, on, at }) => {
            const live = on && q.live?.connected && q.live.percent != null && (q.live.plateId === null || q.live.plateId === p.id) ? q.live : null;
            const sub = on
              ? `${q.name}, ${live?.remainingMin != null ? `${hours(live.remainingMin / 60)} left` : at?.end ? `done ${inShort(at.end)}` : "printing"}`
              : at?.waits
                ? `Next on ${q.name}, waiting for ${p.filament.name.toLowerCase()}`
                : `Next on ${q.name}${at?.start ? `, ${inShort(at.start)}` : ""}`;
            return (
              <Row key={q.id} to={to(`/plates/${p.id}`)} plate={p} slug={slug!} sub={sub}>
                {live && <Bar className="mt-1.5" value={live.percent!} of={100} colour="rgb(var(--status-good))" />}
              </Row>
            );
          })}
        </ul>
      ) : (
        <p className="text-sm text-fg-secondary">Nothing right now.</p>
      )}
    </Card>
  );
}

/** Pieces off the bed each day, the last four weeks. */
function Weeks({ days }: { days: { day: string; pieces: number }[] }) {
  const by = new Map(days.map((d) => [d.day, d.pieces]));
  const cols = Array.from({ length: 28 }, (_, i) => {
    const d = new Date();
    d.setDate(d.getDate() - (27 - i));
    return { d, n: by.get(d.toLocaleDateString("en-CA")) ?? 0 };
  });
  const sum = cols.reduce((a, c) => a + c.n, 0);
  return (
    <Card title="Last four weeks" right={pieces(sum)}>
      <TinyBars values={cols.map((c) => c.n)} titles={cols.map((c) => `${c.d.toLocaleDateString("en-US", { month: "long", day: "numeric" })}: ${c.n ? pieces(c.n) : "nothing"}`)} />
      <div className="mt-1.5 flex justify-between text-xs text-fg-secondary">
        <span>4 weeks ago</span>
        <span>Today</span>
      </div>
    </Card>
  );
}
