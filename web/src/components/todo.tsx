import { useMutation, useQueryClient } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { api } from "../lib/api.ts";
import { BRAND } from "../lib/brand.ts";
import { hours, pieces } from "../lib/format.ts";
import type { PrinterLive } from "../lib/printers.ts";
import { atWhen, loadOf, soft, type Load, type TodayTask } from "../lib/today.ts";
import { useToast } from "../lib/toast.tsx";
import { useFlow } from "./CheckIn.tsx";
import type { IconName } from "./icons.tsx";
import type { Tone } from "./ui.tsx";

/**
 * What each job that needs someone says and does (PARSEC-T-39.1, T-40.1): the big card on Today and the printer's own
 * card on Printers give the same answer and the same button.
 */

const HOUR = 3600_000;
const cap = (s: string) => s.replace(/^./, (c) => c.toUpperCase());

// ---------- what a job says ----------

export interface Step {
  title: ReactNode;
  sub?: ReactNode;
  done?: boolean;
}
export interface Card {
  pill: string;
  tone: Tone;
  title: string;
  /** For a phone, under the title instead of the steps. */
  line: string;
  steps: Step[];
  icon: IconName;
  primary: string;
  act: () => void;
  others: { label: string; act: () => void; ghost?: boolean }[];
  plate: { id: number; slug: string; hex?: string | null; project: string; seq: number } | null;
  hex: string;
  /** On the printer's own card: what to do in three words, and about what. */
  now: string;
  under: string;
  /** In a line, for "Then …" and the bar that stays when you scroll. */
  short: string;
  about: string;
}

const spoolStep = (l: Load, slots: number): Step => {
  if (l.state === "in") return { title: slots > 1 ? "Every color is already loaded" : "It's already loaded", sub: `${l.where}${l.grams !== null ? `, ${l.grams} g left` : ""}`, done: true };
  if (l.state === "guess" && l.same) return { title: "Its spool should still be in", sub: "The last plate here used it", done: true };
  return { title: `Load ${soft(l.name)}`, sub: l.state === "swap" ? (l.instead ? `${l.instead} is in ${l.where} now` : "It isn't in the printer") : "The last plate here used another spool" };
};

/** Marks a plate, answers the watcher's question, and refreshes everything that shows it. */
function useMark() {
  const qc = useQueryClient();
  const toast = useToast();
  return useMutation({
    mutationFn: ({ slug, id, what }: { slug: string; id: number; what: "start" | "done" | "failed" | "dismiss"; say: string }) => api<{ eventId?: number }>(`/api/p/${slug}/plates/${id}/${what}`, { method: "POST" }),
    onSuccess: (r, { slug, say }) =>
      toast(
        {
          text: say,
          tone: "good",
          ...(r.eventId
            ? {
                action: {
                  label: "Undo",
                  run: async () => {
                    await api(`/api/p/${slug}/events/${r.eventId}/undo`, { method: "POST" }).catch((e: Error) => toast({ text: e.message, tone: "bad" }));
                    void qc.invalidateQueries();
                  },
                },
              }
            : {}),
        },
        20_000,
      ),
    onError: (e) => toast({ text: (e as Error).message, tone: "bad" }),
    onSettled: () => qc.invalidateQueries(),
  });
}

/** Says what another print of a finished plate was for. */
function useAgain() {
  const qc = useQueryClient();
  const toast = useToast();
  return useMutation({
    mutationFn: ({ slug, jobId, answer }: { slug: string; jobId: number; answer: "more" | "replace" | "extra"; say: string }) => api(`/api/p/${slug}/runs/${jobId}/answer`, { method: "POST", json: { answer } }),
    onSuccess: (_r, { say }) => toast({ text: say, tone: "good" }),
    onError: (e) => toast({ text: (e as Error).message, tone: "bad" }),
    onSettled: () => qc.invalidateQueries(),
  });
}

export function useCards(live: PrinterLive[] | undefined, snooze: (id: string) => void): (t: TodayTask) => Card {
  const flow = useFlow();
  const mark = useMark();
  const again = useAgain();
  return (t) => {
    const name = t.printer.name;
    const no = { label: "Not now", act: () => snooze(t.id) };
    if (t.kind === "ask" && t.off) {
      const o = t.off;
      return {
        pill: `${name} stopped early`,
        tone: "bad",
        title: `Did plate ${o.seq} fail?`,
        now: `Did plate ${o.seq} fail?`,
        under: `${o.project}, it stopped early`,
        line: `${o.project}, ${pieces(o.pieces)}. The print stopped before it finished.`,
        steps: [{ title: "The print stopped before it finished", sub: `${o.project}, ${pieces(o.pieces)}` }, { title: "If it failed, it goes back to the front of the line", sub: "Its filament goes back on the shelf's count" }],
        icon: "close",
        primary: "Yes, it failed",
        act: () => mark.mutate({ slug: o.slug, id: o.id, what: "failed", say: `Plate ${o.seq} is back at the front of the line.` }),
        others: [{ label: "No, it's fine", act: () => mark.mutate({ slug: o.slug, id: o.id, what: "dismiss", say: "Good. Nothing changed." }), ghost: true }, no],
        plate: o,
        hex: o.hex ?? "#888888",
        short: `Did plate ${o.seq} on ${name} fail?`,
        about: `${o.project}, it stopped early`,
      };
    }
    if (t.kind === "mark" && t.off) {
      const o = t.off;
      return {
        pill: `${name} should be done`,
        tone: "warn",
        title: `Is plate ${o.seq} finished?`,
        now: "Should be done",
        under: `${o.project}, plate ${o.seq}`,
        line: `${o.project}, ${pieces(o.pieces)}. ${BRAND.name} can't see this printer, so say so here.`,
        steps: [{ title: `Look at ${name}`, sub: `${o.project}, ${pieces(o.pieces)}` }, { title: "Say how it went", sub: `${BRAND.name} isn't watching this printer` }],
        icon: "check",
        primary: "It's finished",
        act: () => mark.mutate({ slug: o.slug, id: o.id, what: "done", say: `Plate ${o.seq} is done.` }),
        others: [{ label: "It failed", act: () => mark.mutate({ slug: o.slug, id: o.id, what: "failed", say: `Plate ${o.seq} is back at the front of the line.` }), ghost: true }, { ...no, label: "Still printing" }],
        plate: o,
        hex: o.hex ?? "#888888",
        short: `Is plate ${o.seq} on ${name} finished?`,
        about: o.project,
      };
    }
    if (t.kind === "again" && t.off && t.run) {
      const o = t.off, run = t.run;
      const answer = (what: "more" | "replace" | "extra", say: string) => () => again.mutate({ slug: o.slug, jobId: run.jobId, answer: what, say });
      const more = { label: "I needed more", act: answer("more", `Counted. ${o.project} has ${pieces(o.pieces)} more.`) };
      const replace = { label: "It replaces a bad one", act: answer("replace", run.reprint ? `Good. ${cap(pieces(run.reprint))} won't print again.` : "Good. Nothing changed.") };
      // Pieces are waiting to print again: this was most likely them.
      const [first, second] = run.reprint ? [replace, more] : [more, replace];
      return {
        pill: `Printed again on ${name}`,
        tone: "warn",
        title: `What was plate ${o.seq} printed again for?`,
        now: `Plate ${o.seq} again`,
        under: `${o.project}, say what it was for`,
        line: `${o.project}, ${pieces(o.pieces)}. It was printed already, and no plate like it is waiting.`,
        steps: [
          { title: `Plate ${o.seq} was printed already`, sub: `${o.project}, ${pieces(o.pieces)}. No plate like it is waiting` },
          { title: "Say what the copy is for", sub: "Its filament is off the shelf's count either way" },
        ],
        icon: "check",
        primary: first.label,
        act: first.act,
        others: [{ ...second, ghost: true }, { label: "Just an extra", act: answer("extra", "Good. Nothing changed."), ghost: true }, no],
        plate: o,
        hex: o.hex ?? "#888888",
        short: `What was plate ${o.seq} printed again for?`,
        about: `${o.project}, on ${name}`,
      };
    }
    const checks = flow.pending.filter((p) => t.checks.includes(p.id)).map((p) => ({ id: p.id, slug: p.slug, seq: p.seq, project: p.project, printer: p.printerName, pieces: p.pieces, doneAt: p.doneAt }));
    if (t.kind === "check" || !t.next) {
      const o = t.off!;
      const n = t.checks.length;
      return {
        pill: `Off ${name}`,
        tone: "warn",
        title: n > 1 ? `Check ${n} plates from ${name}` : `Check plate ${o.seq}`,
        now: n > 1 ? `Check ${n} plates` : `Check plate ${o.seq}`,
        under: `${o.project}, ${pieces(o.pieces)}`,
        line: n > 1 ? "Did every piece come out right?" : `${o.project}, ${pieces(o.pieces)}. Did every piece come out right?`,
        steps: [{ title: n > 1 ? `${n} plates came off the bed` : "Look over the pieces", sub: n > 1 ? "Newest first" : `${o.project}, ${pieces(o.pieces)}` }, { title: "Say if something failed", sub: "It prints again by itself" }],
        icon: "check",
        primary: n > 1 ? `Check the ${n} plates` : "Check it",
        act: () => flow.check(checks, null),
        others: [no],
        plate: o,
        hex: "#9a9a9a",
        short: n > 1 ? `Check ${n} plates from ${name}` : `Check plate ${o.seq} from ${name}`,
        about: o.project,
      };
    }
    const p = t.next;
    const next = { printer: t.printer, plate: p };
    const l = loadOf(p, live?.find((x) => x.id === t.printer.id));
    const load = l.state === "swap" || (l.state === "guess" && !l.same) ? soft(l.name) : null;
    const spool = spoolStep(l, p.slots?.length ?? 1);
    if (l.state === "in" && (p.slots?.length ?? 1) === 1) spool.title = `${p.filament} is already loaded`;
    if (l.state === "guess" && l.same) spool.title = `${p.filament} should still be in`;
    const done = `${hours(p.hours)}, done ${atWhen(new Date(Date.now() + p.hours * HOUR))}`;
    const app = flow.starts(t.printer.id);
    const started = { label: "It's already printing", act: () => mark.mutate({ slug: p.slug, id: p.id, what: "start", say: `Plate ${p.seq} is printing on ${name}.` }) };
    if (t.taken)
      return {
        pill: `${name}, now`,
        tone: "warn",
        title: `Now print plate ${p.seq} from Bambu Studio`,
        now: load ? `Load ${load}` : `Print plate ${p.seq}`,
        under: "From Bambu Studio. Its file is taken",
        line: `Open the file, check it and print it on ${name}.`,
        steps: [
          { title: load ? `The bed is clear. Load ${load}` : "The bed is clear", sub: load ? spool.sub : `${p.filament} is loaded`, done: !load },
          { title: "Open the file and check it", sub: `Plate ${p.seq}, ${p.project}` },
          { title: `Print it on ${name}`, sub: t.printer.watched ? `${hours(p.hours)}. ${BRAND.name} sees it start, and this card goes away` : `${hours(p.hours)}. Then say so here` },
        ],
        icon: t.printer.watched ? "download" : "check",
        primary: t.printer.watched ? "Download it again" : "It's printing",
        act: t.printer.watched ? () => flow.go(next, { from: "studio" }) : started.act,
        others: t.printer.watched ? [started] : [{ label: "Download it again", act: () => flow.go(next, { from: "studio" }) }],
        plate: p,
        hex: p.hex,
        short: `Print plate ${p.seq} from Bambu Studio`,
        about: `${p.project}, on ${name}`,
      };
    const onBed = !!t.off || !!t.outside;
    const last = p.away ? ". It's the longest left, for while you're away" : "";
    const first = onBed ? "Clear the bed, then " : load ? `Load ${load}, then ` : "";
    return {
      pill: `${name}, now`,
      tone: "warn",
      title: cap(`${first}start plate ${p.seq}`),
      now: onBed ? "Clear the bed" : load ? `Load ${load}` : `Start plate ${p.seq}`,
      under: t.off ? `${t.off.project}, plate ${t.off.seq} is done` : t.outside ? `${t.outside} is done` : `${p.project}, ${hours(p.hours)}`,
      line: `${load ? `Load ${load}.` : l.state === "in" ? `${p.filament} is already loaded.` : ""} Done ${atWhen(new Date(Date.now() + p.hours * HOUR))}.`.trim(),
      steps: [
        ...(t.off ? [{ title: checks.length ? (checks.length > 1 ? `Lift off ${checks.length} plates and check them` : `Lift off plate ${t.off.seq} and check it`) : "Lift off the last plate", sub: `${t.off.project}, ${pieces(t.off.pieces)}` }] : t.outside ? [{ title: "Lift off the last print", sub: t.outside }] : []),
        spool,
        app ? { title: `Start plate ${p.seq}`, sub: `${done}${last}` } : { title: `Get plate ${p.seq} and print it`, sub: `From Bambu Studio, ${hours(p.hours)}${last}` },
      ],
      icon: app ? "play" : "download",
      primary: onBed ? (app ? `It's clear, start plate ${p.seq}` : "It's clear, get the 3MF") : app ? `Start plate ${p.seq}` : "Get the 3MF",
      act: () => (checks.length ? flow.check(checks, next) : flow.go(next, { bedClear: false })),
      others: [no],
      plate: p,
      hex: p.hex,
      short: onBed ? `Clear ${name}, then start plate ${p.seq}` : load ? `Load ${load} in ${name} and start plate ${p.seq}` : `Start plate ${p.seq} on ${name}`,
      about: `${p.project}, ${hours(p.hours)}`,
    };
  };
}

