import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { api } from "../lib/api.ts";
import { useToast } from "../lib/toast.tsx";

/**
 * Hands-on hours (PARSEC-T-16.8): when you're around to clear a bed and start the next plate. Finish dates and the
 * Schedule start plates only inside these hours, so a plate that ends at 2 am waits for the morning.
 */

type Window = [number, number];
interface HandsOn {
  tz: string;
  week: Window[][];
}

// Monday first on the page; the server's week starts on Sunday.
const DAYS: [number, string][] = [
  [1, "Mon"],
  [2, "Tue"],
  [3, "Wed"],
  [4, "Thu"],
  [5, "Fri"],
  [6, "Sat"],
  [0, "Sun"],
];
const hhmm = (m: number) => `${String(Math.floor(m / 60) % 24).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
const minutes = (s: string, end: boolean) => {
  const [h, m] = s.split(":").map(Number);
  const v = h * 60 + m;
  // 00:00 as an end means midnight at the end of the day.
  return end && v === 0 ? 1440 : v;
};
const deviceTz = () => Intl.DateTimeFormat().resolvedOptions().timeZone;
const hoursIn = (w: Window[]) => w.reduce((a, [f, t]) => a + (t - f), 0) / 60;

export function HandsOnSettings() {
  const qc = useQueryClient();
  const toast = useToast();
  const q = useQuery({ queryKey: ["me", "hands-on"], queryFn: () => api<HandsOn>("/api/me/hands-on") });
  const [draft, setDraft] = useState<HandsOn | null>(null);
  useEffect(() => {
    if (q.data) setDraft(q.data);
  }, [q.data]);
  const save = useMutation({
    mutationFn: (h: HandsOn) => api<HandsOn>("/api/me/hands-on", { method: "PUT", json: h }),
    onSuccess: (h) => {
      qc.setQueryData(["me", "hands-on"], h);
      // Finish dates and the Schedule follow these hours.
      void qc.invalidateQueries({ predicate: (x) => x.queryKey[0] !== "me" });
      toast({ text: "Hands-on hours saved. Finish dates now follow them.", tone: "good" });
    },
    onError: (e) => toast({ text: (e as Error).message, tone: "bad" }),
  });
  if (!draft) return null;

  const setDay = (d: number, w: Window[]) => setDraft({ ...draft, week: draft.week.map((x, i) => (i === d ? w : x)) });
  const dirty = JSON.stringify(draft) !== JSON.stringify(q.data);
  const bad = draft.week.some((w) => w.some(([f, t]) => f >= t));
  const total = draft.week.reduce((a, w) => a + hoursIn(w), 0);

  return (
    <section id="hands-on" className="card scroll-mt-20 space-y-4 p-4">
      <div>
        <h2 className="text-base font-semibold">Hands-on hours</h2>
        <p className="text-sm text-fg-muted">
          When you're around to clear a bed and start the next plate. Finish dates and the Schedule only start plates in these hours, so a plate that ends overnight waits for you.
        </p>
      </div>

      <div className="space-y-2">
        {DAYS.map(([d, label]) => {
          const w = draft.week[d];
          return (
            <div key={d} className="flex flex-wrap items-center gap-2 text-sm">
              <span className="w-10 font-medium">{label}</span>
              {w.length === 0 && <span className="text-fg-muted">Away all day</span>}
              {w.map(([f, t], i) => (
                <span key={i} className="flex items-center gap-1 rounded-lg bg-surface-sunken px-2 py-1">
                  <input
                    type="time"
                    className="input w-[7.5rem] py-0.5 font-mono text-xs"
                    value={hhmm(f)}
                    aria-label={`${label} from`}
                    onChange={(e) => e.target.value && setDay(d, w.map((x, j) => (j === i ? [minutes(e.target.value, false), x[1]] : x)))}
                  />
                  <span className="text-fg-muted">to</span>
                  <input
                    type="time"
                    className="input w-[7.5rem] py-0.5 font-mono text-xs"
                    value={hhmm(t)}
                    aria-label={`${label} to`}
                    onChange={(e) => e.target.value && setDay(d, w.map((x, j) => (j === i ? [x[0], minutes(e.target.value, true)] : x)))}
                  />
                  <button className="px-1 text-fg-muted hover:text-status-bad" aria-label={`Remove ${label} ${hhmm(f)}`} onClick={() => setDay(d, w.filter((_, j) => j !== i))}>
                    ×
                  </button>
                </span>
              ))}
              {w.length < 6 && (
                <button className="text-xs text-accent-teal" onClick={() => setDay(d, [...w, w.length ? [Math.min(w[w.length - 1][1] + 60, 1380), 1440] : [8 * 60, 23 * 60]])}>
                  Add hours
                </button>
              )}
              {d === 1 && (
                <button className="text-xs text-accent-teal" onClick={() => setDraft({ ...draft, week: draft.week.map((x, i) => (i >= 2 && i <= 5 ? w.map((y) => [...y] as Window) : x)) })}>
                  Copy to Tue–Fri
                </button>
              )}
            </div>
          );
        })}
      </div>

      <div className="flex flex-wrap items-center gap-2 text-sm">
        <span className="text-fg-muted">Time zone</span>
        <span className="font-mono text-xs">{draft.tz}</span>
        {draft.tz !== deviceTz() && (
          <button className="text-xs text-accent-teal" onClick={() => setDraft({ ...draft, tz: deviceTz() })}>
            Use this device's ({deviceTz()})
          </button>
        )}
        <span className="flex-1" />
        <span className="text-xs text-fg-muted">{Math.round(total)} h a week</span>
        <button className="btn-primary min-h-[30px] px-3 text-xs" disabled={!dirty || bad || save.isPending} onClick={() => save.mutate(draft)}>
          Save
        </button>
      </div>
      {bad && <p className="text-xs text-status-bad">Each window has to end after it starts.</p>}
    </section>
  );
}
