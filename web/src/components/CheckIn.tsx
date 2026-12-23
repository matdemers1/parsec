import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { Link, useMatch } from "react-router-dom";
import { api, type PendingCheckIn, type Plate, type ReplanResult } from "../lib/api.ts";
import { pieces } from "../lib/format.ts";
import { usePrintersLive, type PrinterLive } from "../lib/printers.ts";
import { useProject } from "../lib/project.tsx";
import { useSession } from "../lib/session.tsx";
import { loadOf, soft, useToday, type PlanPlate, type TodayTask } from "../lib/today.ts";
import { useToast } from "../lib/toast.tsx";
import { dialogOpen } from "./dialog.tsx";
import { Icon } from "./icons.tsx";
import { twoStepOverdue } from "./Layout.tsx";
import { CheckWindow, reasonWord, type Answer, type CheckPlate, type Then } from "./PlateCheck.tsx";
import { canSend, StartWindow, type StartPlate } from "./StartPlate.tsx";

/**
 * What a person does around a print, from anywhere in the app (PARSEC-P-39): say how a finished plate came out, then
 * get the next plate's file for Bambu Studio or start it from here, whichever they picked in Settings.
 *
 * After a plate comes off the bed the check opens by itself, wherever you are, and wants an answer. "Ask me in an hour"
 * puts it off, with a banner until then. The project's "Ask how each print went" setting turns it off.
 */

// ---------- the answer ----------

/** Sends a plate's answer. The re-plan can take a few seconds, so nothing waits for it: a toast says when it's done. */
function useAnswer() {
  const qc = useQueryClient();
  const toast = useToast();
  return useMutation({
    mutationFn: (v: { plate: CheckPlate; answer: Answer }) => api<{ outcome: string; replan: ReplanResult | null }>(`/api/p/${v.plate.slug}/plates/${v.plate.id}/check-in`, { method: "POST", json: v.answer }),
    onSuccess: (_r, { plate, answer }) => {
      const n = answer.failed.reduce((a, f) => a + f.count, 0);
      toast({ text: n ? `Plate ${plate.seq}: ${pieces(n)} back in line to print again.` : `Plate ${plate.seq}: all good.`, tone: "good" });
    },
    onError: (e, { plate }) => toast({ text: `Plate ${plate.seq}: ${(e as Error).message}`, tone: "bad" }),
    onSettled: (_r, _e, { plate }) => Promise.all([[`/api/p/${plate.slug}`], ["check-ins"], ["workspace"], ["today"], ["schedule"]].map((queryKey) => qc.invalidateQueries({ queryKey }))),
  });
}

// ---------- the windows ----------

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

/** The next plate for a printer, to carry on with after a check. */
interface Next {
  printer: { id: number; name: string };
  plate: PlanPlate;
}
interface Flow {
  /** Finished plates nobody has checked. */
  pending: PendingCheckIn[];
  /** Ask how these came out (the pending ones when left out), then carry on with `next`. */
  check: (plates?: CheckPlate[], next?: Next | null) => void;
  /** Get the plate's file, or open the window that starts it, whichever this person prints with. */
  go: (next: Next, opts?: { bedClear?: boolean; from?: "studio" | "app" }) => void;
  /** Whether `go` starts it from here on this printer (else it gets the file). */
  starts: (printerId: number) => boolean;
}
const Ctx = createContext<Flow>({ pending: [], check: () => undefined, go: () => undefined, starts: () => false });
export const useFlow = () => useContext(Ctx);
export const useCheckIns = () => {
  const { pending, check } = useContext(Ctx);
  return { pending, open: (id?: number) => check(id ? pending.filter((p) => p.id === id).map(asCheck) : undefined) };
};

export const asCheck = (p: PendingCheckIn): CheckPlate => ({ id: p.id, slug: p.slug, seq: p.seq, project: p.project, printer: p.printerName || p.printer.toUpperCase(), pieces: p.pieces, doneAt: p.doneAt });

/** Take a plate's 3MF, the way a click on a download link does. */
function download(plate: { id: number; slug: string }) {
  const a = document.createElement("a");
  a.href = `/api/p/${plate.slug}/plates/${plate.id}/3mf`;
  a.download = "";
  document.body.append(a);
  a.click();
  a.remove();
}

/** "Gray is loaded, with enough for plate 4", or what to load first. */
function LoadNote({ next, live }: { next: Next; live: PrinterLive | undefined }) {
  const l = loadOf(next.plate, live);
  const ok = l.state === "in" || (l.state === "guess" && l.same);
  const name = next.plate.slots?.length ? "Every colour" : next.plate.filament;
  const enough = l.state === "in" && l.grams !== null ? (l.grams >= next.plate.grams ? `, with enough for plate ${next.plate.seq}` : `, but only ${l.grams} g of the ${Math.round(next.plate.grams)} g it needs`) : "";
  return (
    <span className="flex items-center gap-2 text-fg-secondary">
      <Icon name={ok ? "check" : "swap"} className={`h-4 w-4 shrink-0 ${ok ? "text-status-good" : "text-status-warn"}`} />
      {l.state === "in" ? `${name} is loaded${enough}` : l.state === "guess" && l.same ? `${name} should still be loaded` : `Load ${soft(l.name)} for plate ${next.plate.seq}`}
    </span>
  );
}

export function CheckInProvider({ children }: { children: ReactNode }) {
  const { session } = useSession();
  const enabled = !twoStepOverdue(session);
  const qc = useQueryClient();
  const toast = useToast();
  const q = useQuery({ queryKey: ["check-ins"], queryFn: () => api<{ plates: PendingCheckIn[] }>("/api/check-ins"), refetchInterval: 60_000, enabled });
  const live = usePrintersLive(enabled);
  const answer = useAnswer();
  // Answered here and on their way to the server: gone from the list at once.
  const [sent, setSent] = useState<number[]>([]);
  const [later, setLater] = useState(readLater);
  const [checking, setChecking] = useState<{ plates: CheckPlate[]; next: Next | null; must: boolean } | null>(null);
  const [starting, setStarting] = useState<{ next: Next; bedClear: boolean } | null>(null);
  // On a plate's own page (a finished-print notification opens it), that plate comes first.
  const here = Number(useMatch("/p/:slug/plates/:id")?.params.id ?? 0);
  const pending = useMemo(() => (enabled ? (q.data?.plates ?? []).filter((p) => !sent.includes(p.id)) : []), [enabled, q.data, sent]);
  const today = useToday(enabled && pending.length > 0);

  const liveOf = useCallback((id: number) => live.data?.find((l) => l.id === id), [live.data]);
  const starts = useCallback((id: number) => session?.printFrom === "app" && canSend(liveOf(id)), [session?.printFrom, liveOf]);
  const go = useCallback<Flow["go"]>(
    (next, opts = {}) => {
      if ((opts.from ?? (starts(next.printer.id) ? "app" : "studio")) === "app") return setStarting({ next, bedClear: !!opts.bedClear });
      download(next.plate);
      toast({ text: `Plate ${next.plate.seq}'s file is on its way. Open it in Bambu Studio and print it on ${next.printer.name}.`, tone: "good" });
      // The server marks it taken as it sends the file.
      setTimeout(() => void Promise.all([["today"], [`/api/p/${next.plate.slug}`]].map((queryKey) => qc.invalidateQueries({ queryKey }))), 1500);
    },
    [starts, toast, qc],
  );

  /** The plate waiting to start on the printer these came off, when it's only one printer. */
  const nextAfter = useCallback(
    (ids: number[]): Next | null => {
      const t = today.data?.todo.find((x: TodayTask) => x.kind === "start" && !x.taken && x.next && ids.every((id) => x.checks.includes(id)));
      return t?.next ? { printer: t.printer, plate: t.next } : null;
    },
    [today.data],
  );
  const check = useCallback<Flow["check"]>(
    (plates, next) => {
      const list = plates ?? pending.map(asCheck);
      if (list.length) setChecking({ plates: list, next: next === undefined ? nextAfter(list.map((p) => p.id)) : next, must: false });
    },
    [pending, nextAfter],
  );

  // It opens by itself. Not before Today is in, so its button can carry on with the next plate.
  const known = !today.isLoading;
  useEffect(() => {
    if (checking || starting || pending.length === 0 || !known) return;
    const ask = () => {
      const due = pending.filter((p) => Date.now() >= later.until || !later.ids.includes(p.id));
      if (!due.length || interrupting()) return;
      const mine = due.find((p) => p.id === here);
      const list = (mine ? [mine] : due).map(asCheck);
      setChecking({ plates: list, next: nextAfter(list.map((p) => p.id)), must: true });
    };
    ask();
    const t = setInterval(ask, 3000);
    return () => clearInterval(t);
  }, [checking, starting, pending, later, here, known, nextAfter]);

  const ctx = useMemo<Flow>(() => ({ pending, check, go, starts }), [pending, check, go, starts]);
  const onAnswer = (plate: CheckPlate, a: Answer, on: boolean) => {
    const id = plate.id;
    const next = checking?.next ?? null;
    setSent((s) => [...s, id]);
    setChecking((c) => {
      const left = c?.plates.filter((p) => p.id !== id) ?? [];
      return c && left.length ? { ...c, plates: left } : null;
    });
    // A failed send puts the plate back, and the window asks again.
    void answer
      .mutateAsync({ plate, answer: a })
      .catch(() => undefined)
      .finally(() => setSent((s) => s.filter((x) => x !== id)));
    if (on && next) go(next, { bedClear: true });
  };
  const next = checking?.next;
  const app = !!next && starts(next.printer.id);
  const then: Then | null = next
    ? {
        good: app ? `All good, start plate ${next.plate.seq}` : "All good, get the 3MF",
        some: app ? `Print them again, and start plate ${next.plate.seq}` : "Print them again, and get the 3MF",
        icon: app ? "play" : "download",
        note: <LoadNote next={next} live={liveOf(next.printer.id)} />,
      }
    : null;
  return (
    <Ctx.Provider value={ctx}>
      {children}
      {checking && (
        <CheckWindow
          plates={checking.plates}
          must={checking.must}
          then={then}
          onAnswer={onAnswer}
          onClose={() => setChecking(null)}
          onLater={
            checking.plates.some((p) => pending.some((x) => x.id === p.id))
              ? () => {
                  const v = { until: Date.now() + LATER_MS, ids: pending.map((p) => p.id) };
                  try {
                    localStorage.setItem(LATER_KEY, JSON.stringify(v));
                  } catch {
                    // A private window: it holds until reload.
                  }
                  setLater(v);
                  setChecking(null);
                }
              : undefined
          }
        />
      )}
      {starting && <StartWindow printer={starting.next.printer} plate={starting.next.plate} bedClear={starting.bedClear} live={liveOf(starting.next.printer.id)} onClose={() => setStarting(null)} />}
    </Ctx.Provider>
  );
}
export type { Next, StartPlate };

/** Across the top of every page while a finished plate waits for its check. */
export function CheckInBanner() {
  const { pending, check } = useFlow();
  // Today's big card already asks.
  if (useMatch("/") || pending.length === 0) return null;
  const [p] = pending;
  return (
    <div role="status" className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-2xl bg-accent-ginger/[0.14] py-2 pl-4 pr-2 text-sm">
      <span className="min-w-0 flex-1">{pending.length === 1 ? `${p.printerName || p.printer.toUpperCase()} finished plate ${p.seq} of ${p.project}. Did every piece come out right?` : `${pending.length} finished plates to check: did every piece come out right?`}</span>
      <button type="button" className="btn-white btn-sm" onClick={() => check()}>
        Check {pending.length === 1 ? "it" : "them"}
      </button>
    </div>
  );
}

// ---------- on the plate page and Plates ----------

/** The answer on a finished plate's page, and the way to give or change it. */
export function CheckInCard({ plate: p, startOpen = false }: { plate: Plate; startOpen?: boolean }) {
  const { slug, info } = useProject();
  const { check } = useFlow();
  const again = p.failedAt?.length || p.items.reduce((a, i) => a + (i.reprint ?? 0), 0);
  const pending = p.checkIn === "pending";
  const open = useCallback(() => slug && check([{ id: p.id, slug, seq: p.seq, project: info?.name ?? slug, printer: p.printerName, pieces: p.pieces, doneAt: p.doneAt }], pending ? undefined : null), [check, slug, info?.name, p, pending]);
  // "Print pieces again" elsewhere comes here to open it.
  const [asked, setAsked] = useState(startOpen);
  useEffect(() => {
    if (!asked) return;
    setAsked(false);
    open();
  }, [asked, open]);
  const why = reasonWord(p.failReason);
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-2xl bg-surface-sunken py-2.5 pl-4 pr-2.5 text-sm">
      <span className={`h-2 w-2 rounded-full ${pending ? "bg-status-warn" : again ? "bg-status-bad" : p.checkIn ? "bg-status-good" : "bg-fg-muted"}`} />
      <span className="min-w-0 flex-1">{pending ? "Did every piece come out right?" : again ? `${pieces(again)} failed and ${again === 1 ? "prints" : "print"} again${why ? ` (${why.toLowerCase()})` : ""}.` : p.checkIn ? "Every piece came out right." : "Nobody said how it came out."}</span>
      <button className={`${pending ? "btn-primary" : "btn-ghost"} btn-sm`} onClick={open}>
        {pending ? "Check it" : again ? "Change" : "Something failed"}
      </button>
    </div>
  );
}

/** Under a recently done plate on Plates: the check while it's waiting, else the way to print a piece again. */
export function CheckInPrompt({ plate: p }: { plate: Plate }) {
  const { to, canEdit } = useProject();
  const { pending, check } = useFlow();
  if (!canEdit) return null;
  const mine = pending.find((x) => x.id === p.id);
  if (mine)
    return (
      <button type="button" className="btn-primary btn-sm w-full" onClick={() => check([asCheck(mine)])}>
        Check the pieces
      </button>
    );
  return (
    <Link className="btn-ghost btn-sm" to={to(`/plates/${p.id}?again=1`)}>
      {p.checkIn === "pending" ? "Check the pieces" : "Something failed"}
    </Link>
  );
}
