import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect } from "react";
import { useNavigate } from "react-router-dom";
import { api, type Plate, type ReplanResult, type Settings } from "../lib/api.ts";
import { hours, kg } from "../lib/format.ts";
import { planPlate, taken, usePlates } from "../lib/plates.ts";
import { usePrintersLive } from "../lib/printers.ts";
import { useProject } from "../lib/project.tsx";
import { useRoadPlates } from "../lib/road.ts";
import { useToast } from "../lib/toast.tsx";
import { Spinner } from "./bits.tsx";
import { asCheck, useFlow } from "./CheckIn.tsx";
import { Dialog, DialogActions, Menu, MenuItem } from "./dialog.tsx";
import { Icon } from "./icons.tsx";
import { canSend } from "./StartPlate.tsx";
import { DataTable } from "./ui.tsx";

/** What can be done to a plate, wherever it's listed (PARSEC-T-41.2). */
export function usePlateActs() {
  const { base, info } = useProject();
  const qc = useQueryClient();
  const toast = useToast();
  const flow = useFlow();
  const at = useRoadPlates();
  const refresh = () => qc.invalidateQueries();
  const fail = (e: unknown) => toast({ text: (e as Error).message, tone: "bad" });
  const mark = useMutation({
    mutationFn: ({ plate, action }: { plate: Plate; action: "start" | "done" | "failed" }) => api<{ plate: Plate; eventId: number }>(`${base}/plates/${plate.id}/${action}`, { method: "POST" }).then((r) => ({ ...r, action })),
    onSuccess: ({ plate, eventId, action }) => {
      void refresh();
      toast(
        {
          text: action === "start" ? `Plate ${plate.seq} is printing on ${plate.printerName}.` : action === "done" ? `Plate ${plate.seq} is done.` : `Plate ${plate.seq} is back at the front of the line.`,
          tone: "good",
          action: {
            label: "Undo",
            run: async () => {
              await api(`${base}/events/${eventId}/undo`, { method: "POST" }).then(() => toast({ text: "Undone.", tone: "info" }), fail);
              void refresh();
            },
          },
        },
        30_000,
      );
    },
    onError: fail,
  });
  const move = useMutation({
    mutationFn: (v: { plate: Plate; printerId: number; at: "next" | "last" }) => api<{ printer: string; seq: number }>(`${base}/plates/${v.plate.id}/printer`, { method: "POST", json: v }),
    onSuccess: (r, v) => {
      void refresh();
      toast({ text: v.printerId === v.plate.printerId ? `Plate ${r.seq} is ${v.at === "next" ? "next in line" : "last in line"} on ${r.printer}.` : `Plate ${v.plate.seq} moved to ${r.printer} as plate ${r.seq}, ${v.at === "next" ? "next in line" : "last in line"}.`, tone: "good" });
    },
    onError: fail,
  });
  const pin = useMutation({
    mutationFn: (v: { plate: Plate; pinned: boolean }) => api(`${base}/plates/${v.plate.id}/pin`, { method: "POST", json: { pinned: v.pinned } }),
    onSuccess: (_r, v) => (void refresh(), toast({ text: v.pinned ? `Plate ${v.plate.seq} stays as it is when plates are planned again.` : `Plate ${v.plate.seq} can change when plates are planned again.`, tone: "good" })),
    onError: fail,
  });
  const next = (p: Plate) => ({ printer: { id: p.printerId, name: p.printerName }, plate: planPlate(p, info!, at.get(p.id)) });
  return {
    busy: mark.isPending || move.isPending || pin.isPending,
    mark: (plate: Plate, action: "start" | "done" | "failed") => mark.mutate({ plate, action }),
    move: (plate: Plate, printerId: number, where: "next" | "last") => move.mutate({ plate, printerId, at: where }),
    pin: (plate: Plate, pinned: boolean) => pin.mutate({ plate, pinned }),
    /** Its file, to print from Bambu Studio. */
    file: (p: Plate) => (p.status === "queued" ? flow.go(next(p), { from: "studio" }) : void (location.href = `${base}/plates/${p.id}/3mf`)),
    /** The window that sends and starts it from here. */
    start: (p: Plate) => flow.go(next(p), { from: "app" }),
    /** Its file or the window, whichever this person prints with. */
    go: (p: Plate) => flow.go(next(p)),
    starts: (p: Plate) => flow.starts(p.printerId),
    check: (p: Plate) => {
      const mine = flow.pending.find((x) => x.id === p.id);
      flow.check([mine ? asCheck(mine) : { id: p.id, slug: info!.slug, seq: p.seq, project: info!.name, printer: p.printerName, pieces: p.pieces, doneAt: p.doneAt }], null);
    },
    pending: (p: Plate) => flow.pending.some((x) => x.id === p.id),
  };
}

/** The next plate to take: the first one planned whose filament is here and whose file nobody has taken yet. */
export function useNextPlate(): { plate: Plate; label: string; title: string; starts: boolean; go: () => void } | null {
  const { canEdit } = useProject();
  const plates = usePlates(canEdit);
  const at = useRoadPlates();
  const acts = usePlateActs();
  if (!canEdit || !plates.data) return null;
  const queue = plates.data.printers
    .filter((p) => !p.paused)
    .flatMap((p) => p.queued)
    .filter((p) => at.get(p.id)?.start && !at.get(p.id)!.waits)
    .sort((a, b) => at.get(a.id)!.start!.localeCompare(at.get(b.id)!.start!));
  const plate = queue.find((p) => !taken(p)) ?? queue[0];
  if (!plate) return null;
  const starts = acts.starts(plate);
  return { plate, starts, label: starts ? "Start next plate" : "Get next 3MF", title: `Plate ${plate.seq} in ${plate.filament.name}, on ${plate.printerName}`, go: () => acts.go(plate) };
}

/** Everything a plate's row has no room for. `printers`: the project's, to move it to. `inside`: the panel or page of this plate already. */
export function PlateMenu({ plate: p, printers, inside, className = "icon-btn" }: { plate: Plate; printers: { id: number; name: string; paused?: boolean }[]; inside?: "panel" | "page"; className?: string }) {
  const { to, canEdit } = useProject();
  const nav = useNavigate();
  const acts = usePlateActs();
  const live = usePrintersLive(canEdit).data?.find((l) => l.id === p.printerId);
  if (!canEdit) return null;
  const others = printers.filter((x) => x.id !== p.printerId && !x.paused);
  const queued = p.status === "queued";
  return (
    <Menu label={`More for plate ${p.seq}`} className={className} trigger={<Icon name="more" className="h-[18px] w-[18px]" />} width="w-64">
      {inside !== "page" && <MenuItem onClick={() => nav(to(`/plates/${p.id}`))}>Open plate {p.seq}</MenuItem>}
      {queued && canSend(live) && !acts.starts(p) && <MenuItem onClick={() => acts.start(p)}>Start it from here…</MenuItem>}
      {queued && acts.starts(p) && (
        <MenuItem hint="To check and print it yourself" onClick={() => acts.file(p)}>
          Get its 3MF
        </MenuItem>
      )}
      {queued && (
        <MenuItem disabled={acts.busy} hint="You started it at the printer yourself" onClick={() => acts.mark(p, "start")}>
          It's already printing
        </MenuItem>
      )}
      {p.status === "printing" && (
        <>
          <MenuItem disabled={acts.busy} onClick={() => acts.mark(p, "done")}>
            It's finished
          </MenuItem>
          <MenuItem disabled={acts.busy} onClick={() => acts.mark(p, "failed")}>
            It failed
          </MenuItem>
          {inside !== "page" && <MenuItem onClick={() => nav(to(`/plates/${p.id}`))} hint="While the rest goes on">Print some pieces again</MenuItem>}
        </>
      )}
      {queued && (
        <>
          <MenuItem disabled={acts.busy} onClick={() => acts.move(p, p.printerId, "next")}>
            Print it next
          </MenuItem>
          <MenuItem disabled={acts.busy} onClick={() => acts.move(p, p.printerId, "last")}>
            Print it last
          </MenuItem>
          {others.map((o) => (
            <MenuItem key={o.id} disabled={acts.busy} hint="Next in line there" onClick={() => acts.move(p, o.id, "next")}>
              Move to {o.name}
            </MenuItem>
          ))}
          {others.map((o) => (
            <MenuItem key={`${o.id}l`} disabled={acts.busy} hint="Last in line there" onClick={() => acts.move(p, o.id, "last")}>
              Move to {o.name}
            </MenuItem>
          ))}
          {inside !== "panel" && <MenuItem onClick={() => nav(to(`/plates/${p.id}/arrange`))}>Rearrange</MenuItem>}
          <MenuItem disabled={acts.busy} hint={p.pinned ? "It stays as it is now" : "When the plates are planned again"} onClick={() => acts.pin(p, !p.pinned)}>
            {p.pinned ? "Let it change again" : "Keep it as it is"}
          </MenuItem>
        </>
      )}
      {p.status === "done" && (
        <>
          <MenuItem onClick={() => acts.check(p)}>{acts.pending(p) ? "Check the pieces" : "Something failed"}</MenuItem>
          <MenuItem onClick={() => acts.file(p)}>Get its 3MF again</MenuItem>
        </>
      )}
    </Menu>
  );
}

/**
 * Pause a printer for this project, or bring it back (PARSEC-T-13.2): its plates move to the other printers, and back
 * again when it resumes. For the owner, who sets the project's printers.
 */
export function usePausePrinter() {
  const { base, info } = useProject();
  const qc = useQueryClient();
  const toast = useToast();
  const printers = info?.printers ?? [];
  return useMutation({
    mutationFn: ({ id, pause }: { id: number; pause: boolean }) =>
      api<ReplanResult>(`${base}/project/printers`, { method: "PUT", json: { printerIds: printers.map((p) => p.id), paused: printers.filter((p) => (p.id === id ? pause : p.paused)).map((p) => p.id) } }),
    onSuccess: (r, { id, pause }) => {
      const name = printers.find((p) => p.id === id)?.name;
      const wait = r.waiting?.length ? ` ${r.waiting.length} kinds of piece only it takes wait for it.` : "";
      toast({ text: `${name} ${pause ? "sits this project out" : "is back on this project"}. ${r.plates} plates planned again.${wait}`, tone: "good" });
      void qc.invalidateQueries();
    },
    onError: (e) => toast({ text: (e as Error).message, tone: "bad" }),
  });
}

/**
 * Plan again, after seeing what it changes (PARSEC-T-8.3). Printed, printing and kept plates are never touched. With
 * `settings`, what those would change, saved when you keep them.
 */
export function ReplanDialog({ settings, onClose, onSaved }: { settings?: Partial<Settings>; onClose: () => void; onSaved?: () => void }) {
  const { base } = useProject();
  const qc = useQueryClient();
  const toast = useToast();
  const dry = useQuery({ queryKey: [base, "dry-plan", settings ?? null], queryFn: () => api<ReplanResult>(`${base}/plan`, { method: "POST", json: { dryRun: true, ...(settings ? { settings } : {}) } }), gcTime: 0, staleTime: Infinity, retry: false, refetchOnWindowFocus: false });
  useEffect(() => {
    if (!dry.error) return;
    toast({ text: (dry.error as Error).message, tone: "bad" });
    onClose();
  }, [dry.error, toast, onClose]);
  const apply = useMutation({
    mutationFn: () => (settings ? api<ReplanResult>(`${base}/settings`, { method: "PATCH", json: settings }) : api<ReplanResult>(`${base}/plan`, { method: "POST", json: {} })),
    onSuccess: (r) => {
      onSaved?.();
      onClose();
      toast({ text: `${r.plates} new plates planned${r.kept ? `. ${r.kept} stayed as they were` : ""}.`, tone: "good" });
      void qc.invalidateQueries();
    },
    onError: (e) => toast({ text: (e as Error).message, tone: "bad" }),
  });
  const p = dry.data;
  const delta = (a: number, b: number, f: (v: number) => string) => {
    const d = b - a;
    return <span className={d > 0.005 ? "text-status-bad" : d < -0.005 ? "text-status-good" : "text-fg-muted"}>{Math.abs(d) < 0.005 ? "No change" : `${f(Math.abs(d))} ${d > 0 ? "more" : "less"}`}</span>;
  };
  return (
    <Dialog title={settings ? "Keep these settings?" : "Plan the plates again?"} sub={p ? `${p.before.plates} waiting plates are replaced. Printed and printing plates${p.kept ? `, and ${p.kept} you kept,` : ""} stay as they are.` : "Working out what would change."} width="sm" busy={apply.isPending} onClose={onClose}>
      {!p ? (
        <Spinner inline />
      ) : (
        <>
          <div className="-mx-5">
            <DataTable
              fit
              label="What changes"
              rowKey={(r) => r.label}
              rows={[
                { label: "Plates", a: p.before.plates, b: p.after.plates, f: (v: number) => String(Math.round(v)) },
                { label: "Filament", a: p.before.grams, b: p.after.grams, f: kg },
                { label: "Printing time", a: p.before.hours, b: p.after.hours, f: hours },
              ]}
              columns={[
                { head: "", cell: (r) => r.label },
                { head: "Now", right: true, cell: (r) => r.f(r.a) },
                { head: "After", right: true, cell: (r) => r.f(r.b) },
                { head: "Change", right: true, cell: (r) => delta(r.a, r.b, r.f) },
              ]}
            />
          </div>
          {p.needsSplit.length > 0 && <p className="text-xs text-fg-muted">{p.needsSplit.length === 1 ? "One kind of piece is" : `${p.needsSplit.length} kinds of piece are`} too big for every printer and {p.needsSplit.length === 1 ? "stays" : "stay"} out of the plan.</p>}
        </>
      )}
      <DialogActions>
        <button className="btn-ghost" disabled={apply.isPending} onClick={onClose}>
          {settings ? "Go back" : "Leave them"}
        </button>
        <button className="btn-primary" disabled={!p || apply.isPending} onClick={() => apply.mutate()}>
          {apply.isPending ? "Planning…" : settings ? "Keep the new plates" : "Plan again"}
        </button>
      </DialogActions>
    </Dialog>
  );
}
