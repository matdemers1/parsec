import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { Link, useMatch } from "react-router-dom";
import { api, type PendingCheckIn, type Plate, type ReplanResult } from "../lib/api.ts";
import { plateName, plateNo } from "../lib/format.ts";
import { useProject } from "../lib/project.tsx";
import { useSession } from "../lib/session.tsx";
import { useToast } from "../lib/toast.tsx";
import { PartThumb } from "./bits.tsx";
import { Dialog, dialogOpen } from "./dialog.tsx";
import { twoStepOverdue } from "./Layout.tsx";

/**
 * After a plate comes off the bed (print check-in): did every piece come out right? A window opens by itself, wherever
 * you are in the app, and goes through each finished plate until it's answered: all fine, or how many of each piece
 * failed, and those print again. "Ask me later" puts it off for an hour, with a banner until then. The project's "Ask
 * how each print went" setting turns it off.
 */

type Item = { elem: string; name: string; count: number; reprint?: number };
type Answer = { outcome: "good" | "some"; failed: { elem: string; count: number }[] };
type PlateRef = { id: number; seq: number; printer: string };

const CHEERS = ["Nice print!", "Another one off the bed.", "Plate done. Nice work.", "That's a wrap for this plate.", "Fresh off the printer.", "Good going."];
/** The same cheer every time for a plate, so it doesn't change as the page refreshes. */
const cheer = (id: number) => CHEERS[id % CHEERS.length];
/** "today at 6:43 PM", or the day for one that finished before. */
const when = (iso: string) => {
  const d = new Date(iso);
  const day = d.toDateString() === new Date().toDateString() ? "today" : d.toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric" });
  return `${day} at ${d.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" })}`;
};
const pieces = (n: number) => `${n} ${n === 1 ? "piece" : "pieces"}`;

// ---------- the answer ----------

/** Sends a plate's answer. The re-plan can take a few seconds, so nothing waits for it: a toast says when it's done. */
function useAnswer() {
  const qc = useQueryClient();
  const toast = useToast();
  return useMutation({
    mutationFn: (v: { base: string; plate: PlateRef; answer: Answer }) =>
      api<{ outcome: string; replan: ReplanResult | null }>(`${v.base}/plates/${v.plate.id}/check-in`, { method: "POST", json: v.answer }),
    onSuccess: (_r, { plate, answer }) => {
      const n = answer.failed.reduce((a, f) => a + f.count, 0);
      toast({ text: n ? `${plateName(plate)}: ${pieces(n)} queued to print again.` : `${plateName(plate)}: all good.`, tone: "good" });
    },
    onError: (e, { plate }) => toast({ text: `${plateName(plate)}: ${(e as Error).message}`, tone: "bad" }),
    onSettled: (_r, _e, { base }) =>
      Promise.all([[base], ["check-ins"], ["workspace"], ["schedule"]].map((queryKey) => qc.invalidateQueries({ queryKey }))),
  });
}

/**
 * Every part on a plate with how many of it failed, and one button that says what will happen. Starts from what's
 * already queued to print again.
 */
function PiecesForm({ items, base, busy, onAnswer, children }: { items: Item[]; base: string; busy?: boolean; onAnswer: (a: Answer) => void; children?: ReactNode }) {
  const [counts, setCounts] = useState<Record<string, number>>(() => Object.fromEntries(items.map((i) => [i.elem, i.reprint ?? 0])));
  const total = items.reduce((a, i) => a + i.count, 0);
  const failed = items.reduce((a, i) => a + (counts[i.elem] ?? 0), 0);
  const already = items.reduce((a, i) => a + (i.reprint ?? 0), 0);
  return (
    <form
      className="space-y-3"
      onSubmit={(e) => {
        e.preventDefault();
        onAnswer({ outcome: failed ? "some" : "good", failed: items.map((i) => ({ elem: i.elem, count: counts[i.elem] ?? 0 })) });
      }}
    >
      <div className="flex items-end justify-between gap-3">
        <p className="text-sm text-fg-secondary">
          Set how many of each piece failed. They go back in the queue to print again.
          {already > 0 && ` ${already === 1 ? "1 is" : `${already} are`} queued again already.`}
        </p>
        <button type="button" className="btn-ghost btn-sm shrink-0" onClick={() => setCounts(Object.fromEntries(items.map((i) => [i.elem, failed === total ? 0 : i.count])))}>
          {failed === total ? "None failed" : "All failed"}
        </button>
      </div>
      <ul className="max-h-[45vh] space-y-1.5 overflow-y-auto">
        {items.map((i) => {
          const n = counts[i.elem] ?? 0;
          return (
            <li key={i.elem} className={`flex items-center gap-3 rounded-xl border p-2 ${n ? "border-status-bad/50 bg-status-bad/10" : "border-edge bg-surface-sunken"}`}>
              <PartThumb elem={i.elem} name={i.name} size={48} base={base} />
              <div className="min-w-0 flex-1">
                <div className="break-words text-sm font-semibold">{i.name}</div>
                <div className={`text-xs ${n ? "text-status-bad" : "text-fg-muted"}`}>{n ? `${n} of ${i.count} failed` : `${i.count} on the plate`}</div>
              </div>
              <Stepper value={n} max={i.count} label={i.name} onChange={(v) => setCounts({ ...counts, [i.elem]: v })} />
            </li>
          );
        })}
      </ul>
      <button type="submit" className={`${failed ? "btn-primary" : "btn-good"} w-full`} disabled={busy}>
        {busy ? "Saving…" : failed ? `Print ${pieces(failed)} again${failed < total ? ", the rest are fine" : ""}` : total === 1 ? "The piece came out fine" : `All ${total} pieces came out fine`}
      </button>
      {children}
    </form>
  );
}

function Stepper({ value, max, label, onChange }: { value: number; max: number; label: string; onChange: (v: number) => void }) {
  const set = (v: number) => onChange(Math.max(0, Math.min(max, Math.round(v) || 0)));
  return (
    <div className="flex items-center gap-1">
      <button type="button" className="icon-btn" aria-label={`One fewer ${label} failed`} disabled={value <= 0} onClick={() => set(value - 1)}>
        −
      </button>
      <input
        className="input h-8 w-12 px-1 text-center tabular"
        type="number"
        inputMode="numeric"
        min={0}
        max={max}
        aria-label={`Failed pieces of ${label}`}
        value={value}
        onChange={(e) => set(Number(e.target.value))}
      />
      <button type="button" className="icon-btn" aria-label={`One more ${label} failed`} disabled={value >= max} onClick={() => set(value + 1)}>
        +
      </button>
    </div>
  );
}

// ---------- the window that asks ----------

const LATER_MS = 60 * 60_000;
const LATER_KEY = "parsec.checkin.later";
/** Which plates were put off, and until when. A plate that finishes meanwhile still asks. */
type Later = { until: number; ids: number[] };
function readLater(): Later {
  try {
    const v = JSON.parse(localStorage.getItem(LATER_KEY) ?? "null") as Later | null;
    if (v && typeof v.until === "number" && Array.isArray(v.ids)) return v;
  } catch {
    // Nothing usable stored: ask.
  }
  return { until: 0, ids: [] };
}

/** In the middle of typing, or another window is open: not the moment to open one over it. */
const interrupting = () => dialogOpen() || !!document.activeElement?.matches("input:not([type=checkbox]):not([type=radio]), textarea, select, [contenteditable=true]");

const Ctx = createContext<{ pending: PendingCheckIn[]; open: (id?: number) => void }>({ pending: [], open: () => undefined });
export const useCheckIns = () => useContext(Ctx);

export function CheckInProvider({ children }: { children: ReactNode }) {
  const { session } = useSession();
  const enabled = !twoStepOverdue(session);
  const q = useQuery({ queryKey: ["check-ins"], queryFn: () => api<{ plates: PendingCheckIn[] }>("/api/check-ins"), refetchInterval: 60_000, enabled });
  const answer = useAnswer();
  // Answered here and on their way to the server: gone from the list at once.
  const [sent, setSent] = useState<number[]>([]);
  const [later, setLater] = useState(readLater);
  /** The plate the window is on; null while it's closed. */
  const [at, setAt] = useState<number | null>(null);
  // On a plate's own page (a finished-print notification opens it), that plate comes first.
  const here = Number(useMatch("/p/:slug/plates/:id")?.params.id ?? 0);
  const pending = useMemo(() => (enabled ? (q.data?.plates ?? []).filter((p) => !sent.includes(p.id)) : []), [enabled, q.data, sent]);

  useEffect(() => {
    if (at !== null || pending.length === 0) return;
    const ask = () => {
      const due = pending.filter((p) => Date.now() >= later.until || !later.ids.includes(p.id));
      if (due.length && !interrupting()) setAt((due.find((p) => p.id === here) ?? due[0]).id);
    };
    ask();
    const t = setInterval(ask, 3000);
    return () => clearInterval(t);
  }, [at, pending, later, here]);

  const open = useCallback((id?: number) => setAt(id ?? 0), []);
  const ctx = useMemo(() => ({ pending, open }), [pending, open]);
  const i = Math.max(0, pending.findIndex((p) => p.id === at));
  const plate = at === null ? undefined : pending[i];
  // The last one answered, here or by someone else: the window closes.
  useEffect(() => {
    if (at !== null && !plate) setAt(null);
  }, [at, plate]);

  const next = pending[(i + 1) % Math.max(1, pending.length)];
  const base = plate && `/api/p/${plate.slug}`;
  return (
    <Ctx.Provider value={ctx}>
      {children}
      {plate && base && (
        <Dialog
          must
          title="Did every piece come out right?"
          sub={
            <>
              🎉 {cheer(plate.id)} {plate.printerName || plate.printer.toUpperCase()} finished <b className="font-semibold text-fg">{plate.project} {plateNo(plate.seq)}</b>, {pieces(plate.pieces)}, {when(plate.doneAt)}.
            </>
          }
          onClose={() => undefined}
        >
          <PiecesForm
            key={plate.id}
            items={plate.items}
            base={base}
            onAnswer={(a) => {
              const id = plate.id;
              setSent((s) => [...s, id]);
              setAt(next && next.id !== id ? next.id : null);
              // A failed send puts the plate back, and the window asks again.
              answer.mutateAsync({ base, plate, answer: a }).catch(() => undefined).finally(() => setSent((s) => s.filter((x) => x !== id)));
            }}
          >
            <div className="flex flex-wrap items-center gap-2 text-sm">
              <span className="mr-auto text-fg-muted">{pending.length > 1 ? `${pending.length} plates to check` : "The last one to check"}</span>
              {pending.length > 1 && (
                <button type="button" className="btn-quiet btn-sm" onClick={() => setAt(next.id)}>
                  Skip
                </button>
              )}
              <button
                type="button"
                className="btn-ghost btn-sm"
                onClick={() => {
                  const v = { until: Date.now() + LATER_MS, ids: pending.map((p) => p.id) };
                  try {
                    localStorage.setItem(LATER_KEY, JSON.stringify(v));
                  } catch {
                    // A private window: it holds until reload.
                  }
                  setLater(v);
                  setAt(null);
                }}
              >
                Ask me in an hour
              </button>
            </div>
          </PiecesForm>
        </Dialog>
      )}
    </Ctx.Provider>
  );
}

/** Across the top of every page while a finished plate waits for its check. */
export function CheckInBanner() {
  const { pending, open } = useCheckIns();
  if (pending.length === 0) return null;
  const [p] = pending;
  return (
    <div role="status" className="flex flex-wrap items-center justify-center gap-x-3 gap-y-1 border-b border-accent-ginger/40 bg-accent-ginger/10 px-4 py-2 text-sm">
      <span>{pending.length === 1 ? `${p.printerName || p.printer.toUpperCase()} finished ${p.project} ${plateNo(p.seq)}. Did every piece come out right?` : `${pending.length} finished plates to check: did every piece come out right?`}</span>
      <button type="button" className="btn-primary btn-sm" onClick={() => open()}>
        Check {pending.length === 1 ? "it" : "them"}
      </button>
    </div>
  );
}

// ---------- on the plate page and Plates ----------

/** The check on the plate page: the question while it's open, and "Print pieces again" on any finished plate after. */
export function CheckInCard({ plate: p, startOpen = false }: { plate: Plate; startOpen?: boolean }) {
  const { base, falcon } = useProject();
  const send = useAnswer();
  const pending = p.checkIn === "pending";
  const [picking, setPicking] = useState(pending || startOpen);
  const again = p.items.reduce((a, i) => a + (i.reprint ?? 0), 0);

  if (!picking)
    return (
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-edge bg-surface-sunken px-3 py-2 text-sm">
        <span>
          <span className={again ? "text-accent-ginger" : p.checkIn ? "text-status-good" : "text-fg-muted"}>●</span>{" "}
          {again ? `Checked: ${pieces(again)} printing again.` : p.checkIn ? "Checked: every piece came out fine." : "Did a piece turn out bad?"}
        </span>
        <button className="btn-ghost btn-sm" onClick={() => setPicking(true)}>
          {again ? "Change" : "Print pieces again"}
        </button>
      </div>
    );
  return (
    <div className="space-y-3 rounded-2xl border border-accent-ginger/40 bg-accent-ginger/10 p-3">
      <div className="text-base font-semibold">{pending ? "Did every piece come out right?" : "Print pieces again"}</div>
      <PiecesForm
        items={p.items.map((i) => ({ ...i, name: falcon ? i.elem : i.name || i.elem }))}
        base={base}
        busy={send.isPending}
        onAnswer={(answer) => send.mutate({ base, plate: p, answer }, { onSuccess: () => setPicking(false) })}
      >
        {!pending && (
          <button type="button" className="btn-ghost btn-sm" disabled={send.isPending} onClick={() => setPicking(false)}>
            Cancel
          </button>
        )}
      </PiecesForm>
    </div>
  );
}

/** Under a recently done plate on Plates: the check while it's waiting, else the way to print a piece again. */
export function CheckInPrompt({ plate: p }: { plate: Plate }) {
  const { to, canEdit } = useProject();
  const { pending, open } = useCheckIns();
  if (!canEdit) return null;
  if (pending.some((x) => x.id === p.id))
    return (
      <button type="button" className="btn-primary btn-sm w-full" onClick={() => open(p.id)}>
        Check the pieces
      </button>
    );
  return (
    <Link className="btn-ghost btn-sm" to={to(`/plates/${p.id}?again=1`)}>
      {p.checkIn === "pending" ? "Check the pieces" : "Print pieces again"}
    </Link>
  );
}
