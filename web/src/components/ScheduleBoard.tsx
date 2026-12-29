import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { dayAt, GAP, quietDay } from "../../../src/shared/schedule.ts";
import { api, type ScheduleSlot, type ScheduleView } from "../lib/api.ts";
import { BRAND } from "../lib/brand.ts";
import { hours, pieces } from "../lib/format.ts";
import { busyOf, gapsOf, long, type Lane } from "../lib/planGaps.ts";
import { useSession } from "../lib/session.tsx";
import { atWhen, soft, useToday } from "../lib/today.ts";
import { useToast } from "../lib/toast.tsx";
import { PlateLink, PlatePicture } from "./bits.tsx";
import { Check, Dialog, DialogActions, Field, Popover } from "./dialog.tsx";
import { Icon } from "./icons.tsx";
import { clockDay, outsideName } from "./PrinterCards.tsx";
import { clock, FilterSelect, Segmented } from "./ui.tsx";

/**
 * The printers over the next one or two weeks (PARSEC-T-40.2): a lane each with what prints and when it's free, the
 * same plan day by day, and good times for maintenance, which can be blocked out (PARSEC-T-40.3).
 */

const DAY = 86400_000;
const weekday = (t: number | string) => new Date(t).toLocaleDateString(undefined, { weekday: "long" });
const shortDate = (t: number | string) => new Date(t).toLocaleDateString(undefined, { month: "short", day: "numeric" });
const WORDS = ["none", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine"];
const count = (n: number) => WORDS[n] ?? String(n);
/** "Friday", or "Friday, Jan 2" once a week away can't tell two Fridays apart. */
const dayWord = (t: number, now: number) => (t < dayAt(now, 1).to && t >= dayAt(now, 1).from ? "Tomorrow" : t - now > 6 * DAY ? `${weekday(t)}, ${shortDate(t)}` : weekday(t));
/** The filaments of a plate as one background. */
const paint = (s: Pick<ScheduleSlot, "hex" | "slots">) => {
  const c = s.slots && s.slots.length > 1 ? s.slots.map((x) => x.hex) : null;
  return c ? `linear-gradient(90deg, ${c.flatMap((h, i) => [`${h} ${(100 * i) / c.length}%`, `${h} ${(100 * (i + 1)) / c.length}%`]).join(", ")})` : s.hex;
};
const filamentOf = (s: Pick<ScheduleSlot, "filament" | "slots">) => (s.slots && s.slots.length > 1 ? `${s.slots.length} colors` : s.filament);

export function ScheduleBoard({ sched }: { sched: ScheduleView }) {
  const [days, setDays] = useState<7 | 14>(7);
  const [project, setProject] = useState("");
  const now = useMemo(() => Date.parse(sched.from), [sched.from]);
  const mine = sched.printers.filter((p) => p.access === "owner");
  const planned = sched.projects.filter((p) => sched.printers.some((pr) => pr.slots.some((s) => s.projectId === p.id)));
  const pick = Number(project) || null;
  return (
    <div>
      <Lanes sched={sched} days={days} setDays={setDays} now={now} pick={pick} />
      <div className="mt-10 grid grid-cols-1 items-start gap-x-11 gap-y-8 min-[1440px]:grid-cols-[minmax(0,1fr)_348px]">
        <DayByDay sched={sched} days={days} now={now} pick={pick} filter={planned.length > 1 && <FilterSelect label="Project" value={project} onChange={setProject} options={[{ id: "", label: "Every project" }, ...planned.map((p) => ({ id: String(p.id), label: p.name }))]} />} />
        {mine.length > 0 && (
          <div className="max-xl:-order-1">
            <Maintenance sched={sched} printers={mine} now={now} />
          </div>
        )}
      </div>
    </div>
  );
}

// ---------- the lanes ----------

type Open = { at: HTMLElement; what: { slot: ScheduleSlot } | { block: Lane["blocks"][number]; lane: Lane } | { gap: { from: number; to: number; open: boolean }; lane: Lane } };

function Lanes({ sched, days, setDays, now, pick }: { sched: ScheduleView; days: 7 | 14; setDays: (d: 7 | 14) => void; now: number; pick: number | null }) {
  const end = dayAt(now, days === 7 ? 7 : 13).to;
  const start = now - (end - now) * 0.018;
  const span = end - start;
  const x = (t: number) => (100 * (Math.min(end, Math.max(start, t)) - start)) / span;
  const strip = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  useEffect(() => {
    if (!strip.current) return;
    const seen = new ResizeObserver(([e]) => setWidth(e.contentRect.width));
    seen.observe(strip.current);
    return () => seen.disconnect();
  }, []);
  const [open, setOpen] = useState<Open | null>(null);
  const ticks = Array.from({ length: days === 7 ? 7 : 13 }, (_, i) => dayAt(now, i + 1).from);
  const evening = new Date(now).getHours() >= 17;
  const nowTo = x(ticks[0]) - x(now);
  const show = (o: Open) => setOpen((v) => (v?.at === o.at ? null : o));
  return (
    <section aria-label="The next weeks">
      <div className="mb-2.5 flex items-center gap-6 max-sm:mb-3 sm:grid sm:grid-cols-[214px_minmax(0,1fr)] sm:gap-x-6 sm:pr-6">
        <Segmented
          label="How far ahead"
          options={[
            { id: "7", label: "1 week" },
            { id: "14", label: "2 weeks" },
          ]}
          value={String(days) as "7" | "14"}
          onChange={(v) => setDays(Number(v) as 7 | 14)}
        />
        <div className="relative h-5 text-[13px] max-sm:hidden sm:ml-6">
          {(nowTo / 100) * width > 58 && (
            <span className="absolute font-medium text-accent-ginger" style={{ left: `${x(now)}%` }}>
              {evening ? "Tonight" : "Today"}
            </span>
          )}
          {ticks.map((t) => (
            <span key={t} className="absolute whitespace-nowrap" style={{ left: `${x(t)}%` }}>
              {new Date(t).toLocaleDateString(undefined, { weekday: "short" })} <span className="text-fg-secondary">{new Date(t).getDate()}</span>
            </span>
          ))}
        </div>
      </div>
      <div className="max-sm:space-y-5 max-sm:rounded-3xl max-sm:bg-surface-raised max-sm:p-4 sm:space-y-3">
        <div className="relative h-4 text-xs text-fg-secondary sm:hidden">
          {ticks.map((t) => (
            <span key={t} className="absolute" style={{ left: `${x(t)}%` }}>
              {new Date(t).toLocaleDateString(undefined, { weekday: "narrow" })}
            </span>
          ))}
        </div>
        {sched.printers.map((p, i) => (
          <LaneRow key={p.id} lane={p} now={now} until={end} x={x} width={width} pick={pick} show={show} measure={i === 0 ? strip : undefined} />
        ))}
      </div>
      <div className="mt-3 flex flex-wrap items-center gap-x-5 gap-y-1.5 px-1 text-[13px] text-fg-secondary">
        <span className="flex items-center gap-2">
          <span className="h-3.5 w-3.5 rounded bg-status-good/25" />
          Free for 12 hours or more
        </span>
        <span className="flex items-center gap-2">
          <span className="h-3.5 w-3.5 rounded border border-dashed border-status-warn" />
          Waiting for filament
        </span>
        <span className="text-fg-muted max-sm:hidden">Press a plate to see why it's there</span>
      </div>
      {open && (
        <Popover at={open.at} label="Details" onClose={() => setOpen(null)}>
          {"slot" in open.what ? <SlotDetails s={open.what.slot} /> : "block" in open.what ? <BlockDetails lane={open.what.lane} block={open.what.block} close={() => setOpen(null)} /> : <GapDetails lane={open.what.lane} gap={open.what.gap} now={now} close={() => setOpen(null)} />}
        </Popover>
      )}
    </section>
  );
}

function LaneRow({ lane: p, now, until, x, width, pick, show, measure }: { lane: Lane; now: number; until: number; x: (t: number) => number; width: number; pick: number | null; show: (o: Open) => void; measure?: React.Ref<HTMLDivElement> }) {
  const gaps = gapsOf(p, now, now + 14 * DAY);
  const [first] = gaps;
  const best = [...gaps].sort((a, b) => Number(b.open) - Number(a.open) || b.to - b.from - (a.to - a.from))[0];
  const px = (a: number, b: number) => ((x(b) - x(a)) / 100) * width;
  const slots = p.slots.filter((s) => Date.parse(s.start) < until);
  // Pictures where they fit, the soonest first.
  let edge = -Infinity;
  const pictures = [...(p.printing ? [{ plate: p.printing, from: now, to: Date.parse(p.freeAt), dim: false }] : []), ...slots.map((s) => ({ plate: s, from: Date.parse(s.start), to: Date.parse(s.end), dim: !!s.waits }))].flatMap((s) => {
    const mid = (x(s.from) + x(Math.min(s.to, until))) / 2;
    const at = (mid / 100) * width;
    if (!width || at - 18 < edge + 2 || s.from >= until) return [];
    edge = at + 18;
    return [{ ...s, mid }];
  });
  const last = busyOf(p, now).reduce((a, b) => Math.max(a, b.end), 0);
  const mark = p.blocks.find((b) => Date.parse(b.to) > now);
  return (
    <div className="sm:grid sm:grid-cols-[190px_minmax(0,1fr)] sm:items-center sm:gap-x-12 sm:rounded-[28px] sm:bg-surface-raised sm:px-6 sm:py-7">
      <div className="min-w-0 max-sm:mb-2.5 max-sm:flex max-sm:items-baseline max-sm:justify-between max-sm:gap-3">
        <Link to={`/printers/${p.ref}`} className="block truncate text-[15px] text-fg-secondary hover:text-fg max-sm:font-semibold max-sm:text-fg">
          {p.name}
        </Link>
        <div className="mt-1 whitespace-nowrap text-[22px] font-semibold leading-tight tabular max-sm:mt-0 max-sm:text-sm max-sm:font-normal max-sm:text-fg-secondary">{first ? (first.from - now < 60_000 ? "Free now" : `Free ${clockDay(new Date(first.from))}`) : "Fully booked"}</div>
        <div className="mt-1.5 truncate text-[13px] text-fg-secondary max-sm:hidden">
          {mark ? `Maintenance on ${weekday(mark.from)}` : !best ? "No gap of 12 hours or more" : best.open ? (last > now ? `Nothing planned after ${weekday(last)}` : "Nothing planned") : `Longest gap ${long(best.to - best.from)}, from ${new Date(best.from).toLocaleDateString(undefined, { weekday: "short" })}`}
        </div>
      </div>
      <div className="relative" ref={measure}>
        <div className="relative h-10 max-sm:hidden" aria-hidden>
          {pictures.map((s) => (
            <span key={s.plate.id} className="absolute bottom-1 -translate-x-1/2" style={{ left: `${s.mid}%`, opacity: pick && s.plate.projectId !== pick ? 0.2 : 1 }}>
              <PlatePicture plate={s.plate} dim={s.dim} className="h-9 w-9 !bg-transparent" />
            </span>
          ))}
        </div>
        <div className="relative h-[26px] rounded-lg bg-surface-sunken">
          {gaps.map((g) => (
            <button key={g.from} type="button" className="absolute inset-y-0 overflow-hidden whitespace-nowrap rounded-lg bg-status-good/25 text-xs font-semibold text-fg hover:bg-status-good/35" style={{ left: `calc(${x(g.from)}% + 2px)`, width: `calc(${x(g.to) - x(g.from)}% - 4px)` }} onClick={(e) => show({ at: e.currentTarget, what: { gap: g, lane: p } })} aria-label={`${p.name} is free from ${atWhen(g.from)}, ${g.open ? "nothing planned after" : long(g.to - g.from)}`}>
              {g.open && px(g.from, g.to) > 150 ? "Free, nothing planned" : px(g.from, g.to) > 88 ? long(g.to - g.from) : px(g.from, g.to) > 40 ? `${Math.floor((g.to - g.from) / 3600_000)} h` : ""}
            </button>
          ))}
          {p.printing && <span className="absolute inset-y-0 rounded-md filament-edge opacity-80" style={{ left: `${x(p.printing.startedAt ? Date.parse(p.printing.startedAt) : now)}%`, width: `calc(${Math.max(0.5, x(Date.parse(p.freeAt)) - x(p.printing.startedAt ? Date.parse(p.printing.startedAt) : now))}% - 1px)`, background: paint(p.printing), opacity: pick && p.printing.projectId !== pick ? 0.2 : 1 }} title={`${p.printing.project}, plate ${p.printing.seq}, printing now`} />}
          {p.outside && <span className="absolute inset-y-0 rounded-md bg-surface-selected filament-edge" style={{ left: `${x(now)}%`, width: `calc(${Math.max(0.5, x(Date.parse(p.freeAt)) - x(now))}% - 1px)`, opacity: pick ? 0.2 : 1 }} title={`${outsideName(p.outside)}, printing now`} />}
          {slots.map((s) => (
            <button
              key={s.id}
              type="button"
              className={`absolute inset-y-0 min-w-[5px] rounded-md hover:brightness-110 ${s.waits ? "border border-dashed border-status-warn" : "filament-edge"}`}
              style={{ left: `${x(Date.parse(s.start))}%`, width: `calc(${x(Date.parse(s.end)) - x(Date.parse(s.start))}% - 1px)`, background: s.waits ? undefined : paint(s), opacity: pick && s.projectId !== pick ? 0.2 : 1 }}
              aria-label={`${s.project}, plate ${s.seq}, ${filamentOf(s)}, ${atWhen(s.start)}${s.waits ? ", waiting for filament" : ""}`}
              aria-haspopup="dialog"
              onClick={(e) => show({ at: e.currentTarget, what: { slot: s } })}
            />
          ))}
          {p.blocks
            .filter((b) => Date.parse(b.from) < until)
            .map((b) => (
              <button key={b.id} type="button" className="absolute inset-y-0 flex items-center justify-center gap-1.5 overflow-hidden rounded-lg bg-surface-selected text-xs font-semibold hover:brightness-110" style={{ left: `calc(${x(Date.parse(b.from))}% + 2px)`, width: `calc(${x(Date.parse(b.to)) - x(Date.parse(b.from))}% - 4px)` }} onClick={(e) => show({ at: e.currentTarget, what: { block: b, lane: p } })} aria-label={`${p.name}: maintenance, ${atWhen(b.from)}`}>
                <Icon name="wrench" className="h-3.5 w-3.5 shrink-0" />
                {px(Date.parse(b.from), Date.parse(b.to)) > 108 && "Maintenance"}
              </button>
            ))}
          <span className="pointer-events-none absolute -inset-y-1.5 w-0.5 -translate-x-1/2 rounded bg-accent-ginger" style={{ left: `${x(now)}%` }} />
        </div>
      </div>
    </div>
  );
}

const WHY: Record<ScheduleSlot["why"], string> = {
  "due date": "its project would miss its due date",
  order: "it's next in your project order",
  loaded: "it uses the filament already loaded",
  "common print": "it's a common print you asked for next",
  focus: "it's in the color this printer is sticking to",
};

/** Why a plate is where it is, and when: what pressing it opens. */
function SlotDetails({ s }: { s: ScheduleSlot }) {
  return (
    <div className="space-y-3 text-sm">
      <div className="flex items-center gap-3">
        <PlatePicture plate={s} />
        <div className="min-w-0">
          <div className="truncate font-semibold">
            Plate {s.seq}, {s.project}
          </div>
          <div className="flex items-center gap-1.5 text-fg-secondary">
            <span className="h-2.5 w-2.5 shrink-0 rounded-full filament-edge" style={{ background: s.hex }} />
            {filamentOf(s)}, {pieces(s.pieces)}
          </div>
        </div>
      </div>
      <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1">
        <dt className="text-fg-muted">Prints</dt>
        <dd className="tabular">
          {atWhen(s.start).replace(/^./, (c) => c.toUpperCase())}, for {hours(s.hours)}
        </dd>
        <dt className="text-fg-muted">Here because</dt>
        <dd>{s.waits ? `its filament isn't on the shelf, so it waits until everything else is printed` : WHY[s.why]}</dd>
        {(s.materialChange || s.swap) && (
          <>
            <dt className="text-fg-muted">First</dt>
            <dd>{s.materialChange ? `clean the plate and load ${soft(s.filament)}` : `load ${soft(s.filament)}`}</dd>
          </>
        )}
      </dl>
      {s.slug && (
        <PlateLink plate={s} className="btn-ghost btn-sm">
          Open the plate
        </PlateLink>
      )}
    </div>
  );
}

// ---------- blocking time out ----------

/** Blocks and unblocks time, and says how many plates had to move. */
function useBlocks() {
  const qc = useQueryClient();
  const toast = useToast();
  const refresh = async () => {
    await Promise.all([["schedule"], ["today"], ["workspace"]].map((queryKey) => qc.invalidateQueries({ queryKey })));
  };
  const starts = () => new Map((qc.getQueryData<ScheduleView>(["schedule", 14, true])?.printers ?? []).flatMap((p) => p.slots.map((s) => [s.id, Date.parse(s.start)] as const)));
  const unblock = useMutation({
    mutationFn: (blocks: { printerId: number; id: number }[]) => Promise.all(blocks.map((b) => api(`/api/printers/${b.printerId}/blocks/${b.id}`, { method: "DELETE" }))),
    onSuccess: async () => {
      await refresh();
      toast({ text: "That time is free for prints again.", tone: "good" });
    },
    onError: (e) => toast({ text: (e as Error).message, tone: "bad" }),
  });
  const block = useMutation({
    mutationFn: async (v: { printerIds: number[]; from: number; to: number }) => {
      const before = starts();
      const r = await api<{ blocks: { id: number; printerId: number }[] }>("/api/printer-blocks", { method: "POST", json: { printerIds: v.printerIds, from: new Date(v.from).toISOString(), to: new Date(v.to).toISOString() } });
      await refresh();
      const after = starts();
      const moved = [...before].filter(([id, at]) => Math.abs((after.get(id) ?? Infinity) - at) > 30 * 60_000).length;
      return { blocks: r.blocks, moved };
    },
    onSuccess: ({ blocks, moved }, v) =>
      toast({ text: `${weekday(v.from)} is blocked out. ${moved ? `${moved} ${moved === 1 ? "plate" : "plates"} moved to make room.` : "Nothing had to move."}`, tone: "good", action: { label: "Undo", run: async () => void (await unblock.mutateAsync(blocks)) } }, 15_000),
    onError: (e) => toast({ text: (e as Error).message, tone: "bad" }),
  });
  return { block, unblock };
}

function BlockDetails({ lane, block, close }: { lane: Lane; block: Lane["blocks"][number]; close: () => void }) {
  const { unblock } = useBlocks();
  return (
    <div className="space-y-3 text-sm">
      <div>
        <div className="font-semibold">Maintenance on {lane.name}</div>
        <div className="text-fg-secondary tabular">
          {clockDay(new Date(block.from))} to {clockDay(new Date(block.to))}. No prints are planned over it.
        </div>
      </div>
      {lane.access === "owner" && (
        <button type="button" className="btn-ghost btn-sm" disabled={unblock.isPending} onClick={() => unblock.mutate([{ printerId: lane.id, id: block.id }], { onSuccess: close })}>
          Free it for prints
        </button>
      )}
    </div>
  );
}

function GapDetails({ lane, gap, now, close }: { lane: Lane; gap: { from: number; to: number; open: boolean }; now: number; close: () => void }) {
  const [picking, setPicking] = useState(false);
  const { can } = useSession();
  return (
    <div className="space-y-3 text-sm">
      <div>
        <div className="font-semibold">{lane.name} is free</div>
        <div className="text-fg-secondary tabular">
          {gap.from - now < 60_000 ? "From now" : `From ${atWhen(gap.from)}`}
          {gap.open ? ", nothing planned after" : ` to ${atWhen(gap.to)}, ${long(gap.to - gap.from)}`}
        </div>
      </div>
      {lane.access === "owner" && can("printers.manage") && (
        <button type="button" className="btn-ghost btn-sm" onClick={() => setPicking(true)}>
          <Icon name="wrench" className="h-3.5 w-3.5" />
          Block it out for maintenance
        </button>
      )}
      {picking && <BlockDialog printers={[lane]} chosen={[lane.id]} from={Math.max(gap.from, now)} to={gap.open ? Math.max(gap.from, now) + 4 * 3600_000 : Math.min(gap.to, gap.from + DAY)} onClose={close} />}
    </div>
  );
}

const local = (t: number) => {
  const d = new Date(t - (t % 60_000));
  return new Date(d.getTime() - d.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
};

function BlockDialog({ printers, chosen, from, to, onClose }: { printers: Lane[]; chosen: number[]; from: number; to: number; onClose: () => void }) {
  const { block } = useBlocks();
  const [ids, setIds] = useState(chosen);
  const [a, setA] = useState(local(from));
  const [b, setB] = useState(local(to));
  const [start, stop] = [new Date(a).getTime(), new Date(b).getTime()];
  const wrong = !ids.length ? "Pick a printer." : !(stop > start) ? "The end has to be after the start." : stop - start > 14 * DAY ? "Two weeks at most." : null;
  return (
    <Dialog title="Block out time" sub={`${BRAND.name} plans prints around it.`} width="sm" busy={block.isPending} onClose={onClose}>
      {printers.length > 1 && (
        <div className="space-y-2">
          {printers.map((p) => (
            <Check key={p.id} checked={ids.includes(p.id)} onChange={(on) => setIds((v) => (on ? [...v, p.id] : v.filter((x) => x !== p.id)))} label={p.name} />
          ))}
        </div>
      )}
      <Field label="From">
        <input type="datetime-local" className="input" value={a} onChange={(e) => setA(e.target.value)} />
      </Field>
      <Field label="Until">
        <input type="datetime-local" className="input" value={b} onChange={(e) => setB(e.target.value)} />
      </Field>
      <DialogActions note={wrong ?? undefined}>
        <button type="button" className="btn-ghost" onClick={onClose}>
          Cancel
        </button>
        <button type="button" className="btn-primary" disabled={!!wrong || block.isPending} onClick={() => block.mutate({ printerIds: ids, from: start, to: stop }, { onSuccess: onClose })}>
          Block it out
        </button>
      </DialogActions>
    </Dialog>
  );
}

// ---------- good times for maintenance ----------

function Maintenance({ sched, printers, now }: { sched: ScheduleView; printers: Lane[]; now: number }) {
  const { can } = useSession();
  const { block, unblock } = useBlocks();
  const qc = useQueryClient();
  const toast = useToast();
  const [picking, setPicking] = useState(false);
  const clean = useMutation({
    mutationFn: (p: Lane) => api<{ id: number }>(`/api/printers/${p.id}/cleans`, { method: "POST" }),
    onSuccess: async (r, p) => {
      await qc.invalidateQueries({ queryKey: ["schedule"] });
      toast({ text: `${p.name} is clean. Its hours count from now.`, tone: "good", action: { label: "Undo", run: async () => void (await api(`/api/printers/${p.id}/cleans/${r.id}`, { method: "DELETE" }), await qc.invalidateQueries({ queryKey: ["schedule"] })) } });
    },
    onError: (e) => toast({ text: (e as Error).message, tone: "bad" }),
  });
  const quiet = useMemo(() => quietDay(printers.map((p) => busyOf(p, now)), now, 14), [printers, now]);
  const blocks = printers.flatMap((p) => p.blocks.map((b) => ({ ...b, printerId: p.id }))).sort((a, b) => a.from.localeCompare(b.from));
  const [set] = blocks;
  const same = set ? blocks.filter((b) => b.from === set.from && b.to === set.to) : [];
  const all = printers.length === 1 ? printers[0].name : printers.length === 2 ? "both printers" : `all ${count(printers.length)}`;
  const day = quiet && dayWord(quiet.from, now);
  const manage = can("printers.manage");
  return (
    <section className="rounded-[28px] bg-surface-raised p-6" aria-label="Maintenance">
      <h2 className="section">{set ? `${dayWord(Date.parse(set.from), now)} is blocked out` : day ? <span className="xl:hidden">{day} suits maintenance</span> : null}{!set && <span className={day ? "max-xl:hidden" : ""}>Good times for maintenance</span>}</h2>
      <p className="mt-1 text-[15px] text-fg-secondary">
        {set
          ? `${same.length === printers.length ? (printers.length === 1 ? "No prints will be planned then." : `No prints will be planned on ${printers.length === 2 ? "either printer" : "any printer"}.`) : `No prints on ${printers.filter((p) => same.some((b) => b.printerId === p.id)).map((p) => p.name).join(" or ")} from ${clockDay(new Date(set.from))} to ${clockDay(new Date(set.to))}.`}`
          : day
            ? `${day} suits ${all}.${manage ? ` Block out the time and ${BRAND.name} plans prints around it.` : ""}`
            : `No day in the next two weeks is free on ${all}.${manage ? ` Block one out and ${BRAND.name} makes room for it.` : ""}`}
      </p>
      <ul className="mt-4 divide-y divide-edge border-t border-edge max-xl:hidden">
        {printers.map((p) => {
          const g = [...gapsOf(p, now, now + 14 * DAY)].sort((a, b) => Number(b.open) - Number(a.open) || b.to - b.from - (a.to - a.from))[0];
          return (
            <li key={p.id} className="py-3.5">
              <div className="flex items-baseline justify-between gap-3">
                <span className="truncate text-[15px] font-semibold">{p.name}</span>
                <span className={`shrink-0 text-[15px] font-medium ${g ? "text-status-good" : "text-fg-muted"}`}>{g ? (g.open ? "Open" : long(g.to - g.from)) : "Busy"}</span>
              </div>
              <div className="text-sm text-fg-secondary tabular">{!g ? `No gap of ${GAP / 3600_000} hours or more` : g.open ? `From ${g.from - now < 60_000 ? "now" : clockDay(new Date(g.from))}` : `${clockDay(new Date(g.from))} to ${clockDay(new Date(g.to))}`}</div>
              <div className="flex items-center justify-between gap-3">
                <span className="text-[13px] text-fg-muted tabular">{p.cleaned ? `${Math.round(p.cleaned.hours)} hours since its last clean` : "No clean noted yet"}</span>
                {manage && (
                  <button type="button" className="btn-quiet btn-sm -mr-2.5" disabled={clean.isPending} onClick={() => clean.mutate(p)}>
                    I cleaned it
                  </button>
                )}
              </div>
            </li>
          );
        })}
      </ul>
      {manage && (
        <div className="mt-4 flex flex-wrap items-center gap-2 xl:mt-2">
          {set ? (
            <button type="button" className="btn-ghost" disabled={unblock.isPending} onClick={() => unblock.mutate(same)}>
              <Icon name="undo" className="h-4 w-4" />
              Free it for prints
            </button>
          ) : quiet ? (
            <button type="button" className="btn-primary" disabled={block.isPending} onClick={() => block.mutate({ printerIds: printers.map((p) => p.id), from: quiet.from, to: quiet.to })}>
              <Icon name="wrench" className="h-4 w-4" />
              Block out {day}
            </button>
          ) : null}
          <button type="button" className={quiet || set ? "btn-quiet" : "btn-primary"} onClick={() => setPicking(true)}>
            {quiet || set ? "Another time" : "Block out a time"}
          </button>
        </div>
      )}
      {picking && <BlockDialog printers={sched.printers.filter((p) => p.access === "owner")} chosen={printers.length === 1 ? [printers[0].id] : []} from={dayAt(now, 1).from + 9 * 3600_000} to={dayAt(now, 1).from + 12 * 3600_000} onClose={() => setPicking(false)} />}
    </section>
  );
}

// ---------- day by day ----------

const MOST = 8;

function DayByDay({ sched, days, now, pick, filter }: { sched: ScheduleView; days: number; now: number; pick: number | null; filter: ReactNode }) {
  const today = useToday();
  const [all, setAll] = useState<Set<number>>(new Set());
  const rows = sched.printers.flatMap((p) => p.slots.map((s) => ({ s, p, at: Date.parse(s.start) }))).filter((r) => !pick || r.s.projectId === pick).sort((a, b) => a.at - b.at);
  const busy = sched.printers.map((p) => busyOf(p, now));
  const list = Array.from({ length: days }, (_, i) => {
    const d = dayAt(now, i);
    const from = i === 0 ? now : d.from;
    const blocked = sched.printers.filter((p) => p.blocks.some((b) => Date.parse(b.from) < d.to && Date.parse(b.to) > from));
    const printing = sched.printers.filter((p, k) => busy[k].some((b) => b.start < d.to && b.end > from) && !blocked.includes(p));
    return { i, from, to: d.to, rows: rows.filter((r) => r.at >= (i === 0 ? 0 : d.from) && r.at < d.to), blocked, printing };
  });
  // Once everything is printed, the empty days at the end are one line.
  let end = list.length;
  while (end > 1 && !list[end - 1].rows.length && !list[end - 1].blocked.length && !list[end - 1].printing.length) end--;
  const tail = end < list.length && sched.printers.every((p) => p.slots.length >= p.queued) ? list.length - end : 0;
  const shown = tail > 1 ? list.slice(0, end) : list;
  const task = (id: number) => today.data?.todo.find((t) => t.printer.id === id);
  const printers = sched.printers.length;
  return (
    <section className="min-w-0" aria-label="Day by day">
      <div className="mb-3 flex items-center justify-between gap-3">
        <h2 className="section">Day by day</h2>
        {filter}
      </div>
      <ol className="divide-y divide-edge border-t border-edge">
        {shown.map((d) => (
          <li key={d.i} className="py-3.5 sm:grid sm:grid-cols-[104px_minmax(0,1fr)]">
            <h3 className="max-sm:mb-1.5 max-sm:flex max-sm:items-baseline max-sm:gap-2 sm:pt-2">
              <span className="block text-base font-semibold">{d.i === 0 ? (new Date(now).getHours() >= 17 ? "Tonight" : "Today") : weekday(d.from)}</span>
              <span className="block text-[13px] text-fg-secondary">{shortDate(d.from)}</span>
            </h3>
            <div className="min-w-0">
              {d.blocked.length > 0 && (
                <Said icon="wrench" tone="text-fg">
                  Maintenance on {d.blocked.length === printers ? (printers === 1 ? d.blocked[0].name : `${printers === 2 ? "both" : `all ${count(printers)}`} printers`) : d.blocked.map((p) => p.name).join(" and ")}.{d.rows.length ? "" : " No prints will be planned."}
                </Said>
              )}
              {!d.rows.length && !d.blocked.length && (
                <Said icon={d.printing.length ? "clock" : "check"} tone={d.printing.length ? "text-fg-secondary" : "text-status-good"}>
                  {d.printing.length ? `Nothing to start. ${d.printing.map((p) => p.name).join(" and ")} ${d.printing.length === 1 ? "keeps" : "keep"} printing.` : `Nothing planned. ${printers === 1 ? "The printer is" : printers === 2 ? "Both printers are" : `All ${count(printers)} printers are`} free.`}
                </Said>
              )}
              <ul>
                {(all.has(d.i) ? d.rows : d.rows.slice(0, MOST)).map(({ s, p, at }) => {
                  const soon = at - now < 10 * 60_000;
                  const t = soon ? task(p.id) : undefined;
                  const first = s.waits ? `Buy ${soft(s.filament)} first` : t?.off ? "Clear the bed first" : s.materialChange ? `Clean plate, load ${soft(s.filament)}` : s.swap ? `Load ${soft(s.filament)}${soon ? " first" : ""}` : null;
                  const loud = s.waits || (soon && first);
                  return (
                    <li key={s.id}>
                      <PlateLink plate={s} className="-mx-2 grid grid-cols-[66px_40px_minmax(0,1fr)] items-center gap-x-3 rounded-xl px-2 py-1 text-[15px] hover:bg-surface-raised sm:grid-cols-[74px_40px_minmax(0,1fr)_minmax(0,120px)_64px]">
                        <span className={`tabular max-sm:text-sm ${soon ? "font-medium text-status-warn" : "text-fg-secondary"}`}>{soon ? "Now" : clock(s.start)}</span>
                        <PlatePicture plate={s} dim={s.waits} className="h-9 w-10 rounded-lg !bg-transparent" />
                        <span className="min-w-0 sm:flex sm:items-baseline sm:gap-2.5">
                          <span className="flex min-w-0 font-medium">
                            <span className="truncate" title={s.project}>{s.project}</span>
                            <span className="shrink-0">, plate {s.seq}</span>
                          </span>
                          {first && <span className={`shrink-0 text-[13px] max-sm:hidden ${loud ? "text-status-warn" : "text-fg-muted"}`}>{first}</span>}
                          <span className="block truncate text-[13px] text-fg-secondary sm:hidden">
                            {p.name}, {hours(s.hours)}
                            {loud && <span className="text-status-warn">. {first}</span>}
                          </span>
                        </span>
                        <span className="flex min-w-0 items-center gap-2 text-fg-secondary max-sm:hidden">
                          <span className="h-3 w-3 shrink-0 rounded filament-edge" style={{ background: paint(s) }} title={filamentOf(s)} />
                          <span className="truncate">{p.name}</span>
                        </span>
                        <span className="text-right text-fg-secondary tabular max-sm:hidden">{hours(s.hours)}</span>
                      </PlateLink>
                    </li>
                  );
                })}
              </ul>
              {d.rows.length > MOST && (
                <button type="button" className="btn-quiet btn-sm mt-1" aria-expanded={all.has(d.i)} onClick={() => setAll((a) => new Set(a.has(d.i) ? [...a].filter((x) => x !== d.i) : [...a, d.i]))}>
                  {all.has(d.i) ? "Show fewer" : `${d.rows.length - MOST} more that day`}
                </button>
              )}
            </div>
          </li>
        ))}
        {tail > 1 && (
          <li className="py-3.5 sm:grid sm:grid-cols-[104px_minmax(0,1fr)]">
            <h3 className="sm:pt-2">
              <span className="block text-base font-semibold">{weekday(list[end].from)}</span>
              <span className="block text-[13px] text-fg-secondary">to {shortDate(list.at(-1)!.from)}</span>
            </h3>
            <Said icon="check" tone="text-status-good">
              Nothing planned after this.
            </Said>
          </li>
        )}
      </ol>
    </section>
  );
}

function Said({ icon, tone, children }: { icon: "check" | "clock" | "wrench"; tone: string; children: ReactNode }) {
  return (
    <p className={`flex min-h-[44px] items-center gap-2.5 text-[15px] ${tone}`}>
      <Icon name={icon} className="h-[18px] w-[18px] shrink-0" />
      <span>{children}</span>
    </p>
  );
}
