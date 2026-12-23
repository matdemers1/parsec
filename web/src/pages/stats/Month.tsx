import type { ReactNode } from "react";
import type { StatsJob, StatsPrinter } from "../../../../src/shared/stats.ts";
import { NameBar, TinyBars } from "../../components/charts.tsx";
import { Icon } from "../../components/icons.tsx";
import { Spool } from "../../components/Spool.tsx";
import { BRAND } from "../../lib/brand.ts";
import { hours, kg } from "../../lib/format.ts";
import { useToast } from "../../lib/toast.tsx";
import { JobPicture } from "./Print.tsx";
import { durS, h1, jobName, known, money, monthOf } from "./model.ts";

export const monthName = (k: string, year = false) => new Date(`${k}-15T12:00:00`).toLocaleDateString("en-US", { month: "long", ...(year ? { year: "numeric" } : {}) });
type Month = ReturnType<typeof monthOf>;

function Big({ label, value, sub, wide, children }: { label: string; value: ReactNode; sub: ReactNode; wide?: string; children?: ReactNode }) {
  return (
    <section className={`card flex min-h-[18rem] min-w-0 flex-col rounded-3xl px-[26px] pb-5 pt-[22px] ${wide ?? "lg:col-span-4"}`} aria-label={label}>
      <h2 className="text-sm font-normal text-fg-secondary">{label}</h2>
      <p className="mt-1 text-[36px] font-semibold leading-tight tracking-tight sm:text-[44px]">{value}</p>
      <p className="mt-1.5 text-sm text-fg-secondary">{sub}</p>
      <div className="mt-auto pt-5">{children}</div>
    </section>
  );
}

/** A month in five answers (PARSEC-T-45.1). */
export function YourMonth({ m, month, printers, onPick }: { m: Month; month: string; printers: StatsPrinter[]; onPick: (id: number) => void }) {
  const sure = m.jobs.filter(known).sort((a, b) => a.startedAt.localeCompare(b.startedAt)), bad = sure.filter((j) => j.result !== "finished");
  if (!m.jobs.length) return <p className="card px-6 py-10 text-center text-sm text-fg-secondary">Nothing was printed in {monthName(month)}.</p>;
  const [fav, ...rest] = m.filament, l = m.longest, more = m.before === null ? null : m.hours - m.before;
  const overnight = (j: StatsJob) => ((s, e) => s.toDateString() !== e.toDateString() && e.getHours() >= 4)(new Date(j.startedAt), new Date(j.endedAt!));
  const last = monthName(new Date(Number(month.slice(0, 4)), Number(month.slice(5)) - 2, 15).toISOString().slice(0, 7));
  const first = new Date(m.start), end = m.days[m.days.length - 1].day;
  return (
    <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
      <Big wide="lg:col-span-7" label="You printed for" value={hours(m.hours)} sub={`${m.busiest ? "Your busiest month" : `On ${m.days.filter((d) => d.hours > 0).length} of ${m.days.length} days`}${more !== null && Math.abs(more) >= 1 ? `, ${hours(Math.abs(more))} ${more > 0 ? "more" : "less"} than ${last}` : ""}.`}>
        <TinyBars height={84} values={m.days.map((d) => d.hours)} titles={m.days.map((d) => `${new Date(`${d.day}T12:00:00`).toLocaleDateString("en-US", { month: "long", day: "numeric" })}: ${d.hours ? hours(d.hours) : "nothing"}`)} />
        <div className="mt-1.5 flex justify-between text-xs text-fg-muted">
          <span>{first.toLocaleDateString("en-US", { month: "long", day: "numeric" })}</span>
          <span>{new Date(`${end}T12:00:00`).toLocaleDateString("en-US", { month: "long", day: "numeric" })}</span>
        </div>
      </Big>
      <Big wide="lg:col-span-5" label="Came out right" value={sure.length ? `${m.total.right} of ${m.total.known}` : "–"} sub={!sure.length ? "How they ended isn't known." : bad.length ? `${bad.length === 1 ? "The one that didn't is" : "The ones that didn't are"} marked. Press one to see what went wrong.` : "Every one of them."}>
        {sure.length <= 48 ? (
          <div className="flex flex-wrap gap-2">
            {sure.map((j) => (
              <button key={j.id} type="button" title={jobName(j)} aria-label={`${jobName(j)}: ${j.result === "finished" ? "came out right" : j.result}`} onClick={() => onPick(j.id)} className={`grid h-[26px] w-[26px] place-items-center rounded-full ${j.result === "finished" ? "bg-status-good/20 text-status-good" : "bg-status-bad/20 text-status-bad"}`}>
                <Icon name={j.result === "finished" ? "check" : "close"} className="h-3.5 w-3.5" weight={2.6} />
              </button>
            ))}
          </div>
        ) : (
          <div className="flex h-3 gap-0.5 overflow-hidden rounded-full" role="img" aria-label={`${m.total.right} of ${m.total.known} came out right`}>
            <span className="bg-status-good" style={{ flexGrow: m.total.right }} />
            {bad.length > 0 && <span className="bg-status-bad" style={{ flexGrow: bad.length }} />}
          </div>
        )}
        {bad.length > 0 && (
          <p className="mt-4 flex flex-wrap gap-x-5 gap-y-1 text-sm">
            {bad.slice(-3).reverse().map((j) => (
              <button key={j.id} type="button" className="max-w-full truncate font-semibold hover:underline" onClick={() => onPick(j.id)}>
                {jobName(j)}
              </button>
            ))}
            {bad.length > 3 && <span className="text-fg-secondary">and {bad.length - 3} more</span>}
          </p>
        )}
      </Big>
      <Big label="Favorite color" value={fav?.name ?? "–"} sub={fav ? `${kg(fav.grams)}, about ${Math.round((fav.grams * 0.335) / 10) * 10} meters of it.` : "No filament was noted."}>
        {fav && (
          <div className="flex items-end justify-between gap-4">
            <span className="text-sm text-fg-secondary">{rest.length ? `Then ${rest.slice(0, 2).map((f) => f.name.toLowerCase()).join(" and ")}` : "The only one"}</span>
            <Spool hex={fav.hex} size={104} />
          </div>
        )}
      </Big>
      <Big label="Longest print" value={l ? h1(durS(l)) : "–"} sub={l ? `${jobName(l)}, on ${printers.find((p) => p.id === l.printerId)?.name}${overnight(l) ? ", while you slept" : ""}.` : "None finished yet."}>
        {l && (
          <button type="button" className="ml-auto block" aria-label={`Open ${jobName(l)}`} onClick={() => onPick(l.id)}>
            <JobPicture job={l} className="h-[104px] w-[150px] rounded-2xl" />
          </button>
        )}
      </Big>
      <Big label="It cost you" value={m.total.priced ? money(m.total.cost) : "–"} sub={m.total.priced && m.hours >= 1 ? `About ${m.total.cost / m.hours < 1 ? `${Math.round((m.total.cost / m.hours) * 100)} cents` : money(m.total.cost / m.hours)} for every hour of printing.` : ""}>
        {m.total.priced > 0 && (
          <>
            <NameBar name="Filament" share={m.total.cost ? m.total.filament / m.total.cost : 0} value={money(m.total.filament)} />
            <NameBar name="Power" share={m.total.cost ? m.total.power / m.total.cost : 0} value={money(m.total.power)} />
          </>
        )}
      </Big>
    </div>
  );
}

/** The month in words, for a chat: the phone's own share sheet, else copied. */
export function ShareMonth({ m, month }: { m: Month; month: string }) {
  const toast = useToast();
  const text = [
    `My ${monthName(month)} in 3D printing:`,
    `${hours(m.hours)} of printing, ${m.jobs.length} ${m.jobs.length === 1 ? "print" : "prints"}${m.total.known ? `, ${m.total.right} of ${m.total.known} came out right` : ""}`,
    ...(m.filament[0] ? [`${kg(m.total.grams)} of filament, mostly ${m.filament[0].name.toLowerCase()}`] : []),
    ...(m.longest ? [`The longest took ${h1(durS(m.longest))}`] : []),
  ].join("\n");
  const share = async () => {
    try {
      if (matchMedia("(pointer: coarse)").matches && navigator.share) return await navigator.share({ title: `My ${monthName(month)}, by ${BRAND.name}`, text });
      await navigator.clipboard.writeText(text);
      toast({ text: "Copied: your month in a few lines, without project names or costs.", tone: "good" });
    } catch (e) {
      if ((e as Error).name !== "AbortError") toast({ text: "Couldn't copy it. Your browser didn't allow it.", tone: "bad" });
    }
  };
  return (
    <button type="button" className="btn-ghost" disabled={!m.jobs.length} onClick={() => void share()}>
      <Icon name="share" className="h-4 w-4" />
      Share it
    </button>
  );
}
