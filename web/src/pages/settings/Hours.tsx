import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Loading } from "../../components/bits.tsx";
import { Dialog, DialogActions, Menu, MenuItem } from "../../components/dialog.tsx";
import { AwayCard } from "../../components/Downtime.tsx";
import { Icon } from "../../components/icons.tsx";
import { FilterSelect, PageHead, SettingRow } from "../../components/ui.tsx";
import { api } from "../../lib/api.ts";
import { allZones, DAY_NAMES, DAYS, dayText, deviceTz, fromField, hoursAWeek, tidy, toField, tzName, type HandsOn, type Window } from "../../lib/hours.ts";
import { useToast } from "../../lib/toast.tsx";
import { useHours } from "./You.tsx";

/**
 * When you're around (PARSEC-T-16.8, T-46.1): the hours you can clear a bed and start the next plate. The schedule
 * starts plates only in these, so one that ends at 2 AM waits for the morning. Each change saves as you make it.
 */
export function useSaveHours() {
  const qc = useQueryClient();
  const toast = useToast();
  return useMutation({
    mutationFn: (h: HandsOn) => api<HandsOn>("/api/me/hands-on", { method: "PUT", json: h }),
    onSuccess: (h) => {
      qc.setQueryData(["me", "hands-on"], h);
      // Finish times and the schedule follow these hours, and quiet hours the time zone.
      void qc.invalidateQueries({ predicate: (x) => x.queryKey[1] !== "hands-on" });
      toast({ text: "Saved. Finish times follow it.", tone: "good" });
    },
    onError: (e) => toast({ text: (e as Error).message, tone: "bad" }),
  });
}

const WEEKDAYS = [1, 2, 3, 4, 5];

export default function Hours() {
  const q = useHours();
  const save = useSaveHours();
  const [day, setDay] = useState<number | null>(null);
  const h = q.data;
  const copy = (from: number, to: number[]) => h && save.mutate({ ...h, week: h.week.map((w, i) => (to.includes(i) ? h.week[from] : w)) });
  return (
    <div className="space-y-5">
      <PageHead title="When you're around" sub="When you can swap a plate. A print that ends outside these hours waits for you, and finish times count that in." back={{ to: "/account", label: "Settings" }} />
      {!h ? (
        <Loading q={q} what="your hours" />
      ) : (
        <>
          <section className="card px-4 pb-2 pt-4 sm:px-6">
            <div className="hidden grid-cols-[6.5rem_minmax(0,1fr)_13rem_auto] items-center gap-4 text-xs text-fg-muted sm:grid" aria-hidden>
              <span />
              <span className="flex justify-between">
                {["Midnight", "6 AM", "Noon", "6 PM", "Midnight"].map((t, i) => (
                  <span key={i} className="w-0 whitespace-nowrap first:text-left last:flex last:justify-end">
                    {t}
                  </span>
                ))}
              </span>
              <span />
              <span className="w-[8.5rem]" />
            </div>
            <ul className="divide-y divide-edge">
              {DAYS.map((d) => (
                <li key={d} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-2 py-3 sm:grid-cols-[6.5rem_minmax(0,1fr)_13rem_auto]">
                  <span className="text-[15px] font-medium">{DAY_NAMES[d]}</span>
                  <Day w={h.week[d]} className="max-sm:col-span-2 max-sm:row-start-3" />
                  <span className={`text-sm max-sm:col-start-1 ${h.week[d].length ? "" : "text-fg-muted"}`}>{dayText(h.week[d])}</span>
                  <span className="flex justify-end gap-1.5 max-sm:col-start-2 max-sm:row-span-2 max-sm:row-start-1 sm:w-[8.5rem]">
                    <button className="btn-ghost" onClick={() => setDay(d)} aria-label={`Change ${DAY_NAMES[d]}`}>
                      Change
                    </button>
                    <Menu label={`Copy ${DAY_NAMES[d]}`} trigger={<Icon name="copy" className="h-[18px] w-[18px]" />} className="icon-btn">
                      <MenuItem onClick={() => copy(d, WEEKDAYS)}>Copy to every weekday</MenuItem>
                      <MenuItem onClick={() => copy(d, [6, 0])}>Copy to the weekend</MenuItem>
                      <MenuItem onClick={() => copy(d, [...DAYS])}>Copy to every day</MenuItem>
                    </Menu>
                  </span>
                </li>
              ))}
            </ul>
          </section>
          <section className="card mt-4 px-6 py-1.5">
            <SettingRow title="Time zone" note={h.tz === deviceTz() ? `${tzName(h.tz)}, the same as this browser. Quiet hours use it too.` : `This browser is on ${tzName(deviceTz())}. Quiet hours use this too.`}>
              {h.tz !== deviceTz() && (
                <button className="btn-ghost" onClick={() => save.mutate({ ...h, tz: deviceTz() })}>
                  Use this browser's
                </button>
              )}
              <FilterSelect setting label="Time zone" value={h.tz} onChange={(tz) => save.mutate({ ...h, tz })} options={allZones(h.tz).map((z) => ({ id: z, label: z.replace(/_/g, " ") }))} />
            </SettingRow>
          </section>
          <p className="mt-4 text-sm text-fg-secondary">{hoursAWeek(h) ? `That's ${Math.round(hoursAWeek(h) * 2) / 2} hours a week.` : "With no hours set, plates count as started the moment the last one ends."}</p>
          <AwayCard className="card mt-4 p-6" />
          {day !== null && <EditDay day={day} w={h.week[day]} onClose={() => setDay(null)} onSave={(w) => (save.mutate({ ...h, week: h.week.map((x, i) => (i === day ? w : x)) }), setDay(null))} />}
        </>
      )}
    </div>
  );
}

/** The day as a bar, midnight to midnight, green where you're around. */
function Day({ w, className = "" }: { w: Window[]; className?: string }) {
  return (
    <span className={`relative block h-3 overflow-hidden rounded-md bg-surface-control ${className}`} aria-hidden>
      {w.map(([f, t]) => (
        <span key={f} className="absolute inset-y-0 rounded-md bg-status-good/70" style={{ left: `${f / 14.4}%`, width: `${(t - f) / 14.4}%` }} />
      ))}
    </span>
  );
}

function EditDay({ day, w: now, onClose, onSave }: { day: number; w: Window[]; onClose: () => void; onSave: (w: Window[]) => void }) {
  const name = DAY_NAMES[day];
  const [w, setW] = useState<Window[]>(now);
  const bad = w.some(([f, t]) => f >= t);
  const set = (i: number, to: Window) => setW(w.map((x, j) => (j === i ? to : x)));
  return (
    <Dialog title={name} sub="When you're there to swap a plate" width="sm" onClose={onClose}>
      <form
        className="space-y-4"
        onSubmit={(e) => {
          e.preventDefault();
          if (!bad) onSave(tidy(w));
        }}
      >
        {w.length === 0 && <p className="text-sm text-fg-secondary">Away all day.</p>}
        {w.map(([f, t], i) => (
          <div key={i} className="flex items-center gap-2 text-sm">
            <input type="time" className="input min-w-0 flex-1" required value={toField(f)} aria-label={`From, ${i + 1}`} onChange={(e) => e.target.value && set(i, [fromField(e.target.value), t])} />
            to
            <input type="time" className="input min-w-0 flex-1" required value={toField(t)} aria-label={`To, ${i + 1}`} onChange={(e) => e.target.value && set(i, [f, fromField(e.target.value, true)])} />
            <button type="button" className="icon-btn" aria-label={`Remove ${i + 1}`} onClick={() => setW(w.filter((_, j) => j !== i))}>
              <Icon name="close" className="h-[18px] w-[18px]" />
            </button>
          </div>
        ))}
        {bad && <p className="text-sm text-status-bad">Each one has to end after it starts. To go past midnight, end at 12:00 AM and add the rest to {DAY_NAMES[(day + 1) % 7]}.</p>}
        <DialogActions
          note={
            w.length < 6 && (
              <button type="button" className="btn-ghost text-sm" onClick={() => setW([...w, w.length ? [Math.min(w[w.length - 1][1] + 60, 1380), 1440] : [480, 1320]])}>
                <Icon name="plus" className="h-4 w-4" />
                Add hours
              </button>
            )
          }
        >
          <button className="btn-primary" disabled={bad}>
            Save
          </button>
        </DialogActions>
      </form>
    </Dialog>
  );
}
