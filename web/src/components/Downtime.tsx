import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState, type ReactNode } from "react";
import { api, type ScheduleView } from "../lib/api.ts";
import { BRAND } from "../lib/brand.ts";
import { endOf, type Lane } from "../lib/planGaps.ts";
import { useToast } from "../lib/toast.tsx";
import { Check, Dialog, DialogActions, Field } from "./dialog.tsx";
import { Icon } from "./icons.tsx";
import { clockDay } from "./PrinterCards.tsx";

/**
 * When nothing starts: a printer that's down for maintenance, for hours or until it's back, and its owner being away.
 * The plan keeps both clear (src/domain/away.ts, handsOn.ts).
 */

const DAY = 86400_000;
const LONGEST = 90 * DAY;
const plates = (n: number) => `${n} ${n === 1 ? "plate" : "plates"}`;
const list = (names: string[]) => (names.length < 3 ? names.join(" and ") : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`);
/** For a date and time field, where the reader is. */
const local = (t: number) => {
  const d = new Date(t - (t % 60_000));
  return new Date(d.getTime() - d.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
};
/** "until Fri 6:00 PM", or until someone says so. */
export const untilText = (to: string | null, open = "until you say it's back") => (to ? `until ${clockDay(new Date(to))}` : open);

interface Made {
  blocks: { id: number; printerId: number }[];
  moved: { plates: number; stayed: number; failed: string[] } | null;
}
const notPlanned = (failed: string[]) => (failed.length ? ` ${list(failed)} couldn't be planned again: do it from the project's menu.` : "");

/** Takes printers out and brings them back. */
export function useBlocks() {
  const qc = useQueryClient();
  const toast = useToast();
  const starts = () => new Map((qc.getQueryData<ScheduleView>(["schedule", 14, true])?.printers ?? []).flatMap((p) => p.slots.map((s) => [s.id, Date.parse(s.start)] as const)));
  const unblock = useMutation({
    mutationFn: async (blocks: { printerId: number; id: number }[]) => {
      const failed: string[] = [];
      for (const b of blocks) failed.push(...(await api<{ failed: string[] }>(`/api/printers/${b.printerId}/blocks/${b.id}`, { method: "DELETE" })).failed);
      await qc.invalidateQueries();
      return [...new Set(failed)];
    },
    onSuccess: (failed) => toast({ text: `Prints can be planned then again.${notPlanned(failed)}`, tone: failed.length ? "bad" : "good" }),
    onError: (e) => toast({ text: (e as Error).message, tone: "bad" }),
  });
  const block = useMutation({
    mutationFn: async (v: { printerIds: number[]; from: number; to: number | null; note?: string; plates?: "keep" | "move" }) => {
      const before = starts();
      const r = await api<Made>("/api/printer-blocks", { method: "POST", json: { printerIds: v.printerIds, from: new Date(v.from).toISOString(), to: v.to === null ? null : new Date(v.to).toISOString(), note: v.note ?? "", plates: v.plates ?? "keep" } });
      await qc.invalidateQueries();
      const after = starts();
      return { ...r, later: [...before].filter(([id, at]) => Math.abs((after.get(id) ?? Infinity) - at) > 30 * 60_000).length };
    },
    onSuccess: ({ blocks, moved, later }) =>
      toast(
        {
          text: moved
            ? `${moved.plates ? `${plates(moved.plates)} moved to your other printers.` : "No plates could move."}${moved.stayed ? ` ${plates(moved.stayed)} ${moved.stayed === 1 ? "stays" : "stay"}.` : ""}${notPlanned(moved.failed)}`
            : `That time is blocked out. ${later ? `${plates(later)} will print later.` : "Nothing had to move."}`,
          tone: moved?.failed.length ? "bad" : "good",
          action: { label: "Undo", run: async () => void (await unblock.mutateAsync(blocks)) },
        },
        15_000,
      ),
    onError: (e) => toast({ text: (e as Error).message, tone: "bad" }),
  });
  return { block, unblock };
}

/** Says a printer that's down is back. */
export function BackButton({ printerId, blockId, className = "btn-ghost", onDone }: { printerId: number; blockId: number; className?: string; onDone?: () => void }) {
  const { unblock } = useBlocks();
  return (
    <button type="button" className={className} disabled={unblock.isPending} onClick={() => unblock.mutate([{ printerId, id: blockId }], { onSuccess: onDone })}>
      <Icon name="check" className="h-4 w-4 shrink-0" />
      {unblock.isPending ? "Planning…" : "It's back"}
    </button>
  );
}

function Option({ on, pick, label, sub }: { on: boolean; pick: () => void; label: string; sub: ReactNode }) {
  return (
    <button type="button" role="radio" aria-checked={on} className={`w-full rounded-[14px] px-3.5 py-2.5 text-left text-sm ${on ? "bg-surface-control ring-2 ring-fg" : "bg-surface-sunken hover:bg-surface-control"}`} onClick={pick}>
      <span className="block font-medium">{label}</span>
      <span className="block text-xs text-fg-secondary">{sub}</span>
    </button>
  );
}

/** Take printers out. What their waiting plates do is asked each time there are any. */
export function DownDialog({ printers, chosen, from, to, onClose }: { printers: Lane[]; chosen: number[]; from: number; to: number; onClose: () => void }) {
  const qc = useQueryClient();
  const { block } = useBlocks();
  const [ids, setIds] = useState(chosen);
  const [a, setA] = useState(local(from));
  const [b, setB] = useState(local(to));
  const [open, setOpen] = useState(false);
  const [note, setNote] = useState("");
  const [said, setSaid] = useState<"keep" | "move" | null>(null);
  const [start, stop] = [new Date(a).getTime(), open ? Infinity : new Date(b).getTime()];
  const mine = qc.getQueryData<ScheduleView>(["schedule", 14, true])?.printers.filter((p) => p.access === "owner") ?? printers;
  const out = mine.filter((p) => ids.includes(p.id));
  const names = list(out.map((p) => p.name));
  // Plates planned over that time; with no end, everything after it begins.
  const hit = out.reduce((n, p) => n + p.slots.filter((s) => Date.parse(s.end) > start && Date.parse(s.start) < stop).length + (open ? p.queued - p.slots.length : 0), 0);
  const ask = hit > 0 && mine.length > out.length;
  // A few hours: they wait, unless you say otherwise. Longer, there's no guessing.
  const what = !ask ? "keep" : (said ?? (stop - start < DAY ? "keep" : null));
  const wrong = !ids.length ? "Pick a printer." : !(stop > start) ? "The end has to be after the start." : !open && stop - start > LONGEST ? "90 days at most. For longer, leave the end open." : !what ? "Say what its plates do." : null;
  return (
    <Dialog title="Down for maintenance" sub={`${BRAND.name} plans prints around it.`} width="sm" busy={block.isPending} onClose={onClose}>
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
      {!open && (
        <Field label="Until">
          <input type="datetime-local" className="input" value={b} onChange={(e) => setB(e.target.value)} />
        </Field>
      )}
      <Check checked={open} onChange={setOpen} label="Until I say it's back" />
      <Field label="Note">
        <input className="input" maxLength={200} value={note} placeholder="At the repair shop" onChange={(e) => setNote(e.target.value)} />
      </Field>
      {ask && (
        <div className="space-y-2" role="radiogroup" aria-label="Its plates">
          <div className="label">
            {plates(hit)} {hit === 1 ? "is" : "are"} planned then
          </div>
          <Option on={what === "move"} pick={() => setSaid("move")} label="Move them to my other printers" sub="The ones no other printer can take stay" />
          <Option on={what === "keep"} pick={() => setSaid("keep")} label={`Keep them for ${out.length === 1 ? names : "these printers"}`} sub={open ? "They wait, with no finish date until it's back" : "They wait, and finish dates move back"} />
        </div>
      )}
      <DialogActions note={wrong ?? undefined}>
        <button type="button" className="btn-ghost" onClick={onClose}>
          Cancel
        </button>
        <button type="button" className="btn-primary" disabled={!!wrong || block.isPending} onClick={() => block.mutate({ printerIds: ids, from: start, to: open ? null : stop, note: note.trim(), plates: what! }, { onSuccess: onClose })}>
          {block.isPending ? "Planning…" : "Take it out"}
        </button>
      </DialogActions>
    </Dialog>
  );
}

// ---------- you, away ----------

export interface AwayTime {
  id: number;
  from: string;
  to: string;
  note: string;
}

function useAway() {
  const qc = useQueryClient();
  const toast = useToast();
  const onError = (e: unknown) => toast({ text: (e as Error).message, tone: "bad" });
  const remove = useMutation({
    mutationFn: async (id: number) => (await api(`/api/me/away/${id}`, { method: "DELETE" }), await qc.invalidateQueries()),
    onSuccess: () => toast({ text: "Plates can start then again.", tone: "good" }),
    onError,
  });
  const add = useMutation({
    mutationFn: async (v: { from: number; to: number; note: string }) => {
      const r = await api<AwayTime>("/api/me/away", { method: "POST", json: { from: new Date(v.from).toISOString(), to: new Date(v.to).toISOString(), note: v.note } });
      await qc.invalidateQueries();
      return r;
    },
    onSuccess: (r) => toast({ text: "Saved. The plan and finish dates follow it.", tone: "good", action: { label: "Undo", run: async () => void (await remove.mutateAsync(r.id)) } }, 15_000),
    onError,
  });
  return { add, remove };
}

function AwayDialog({ from, to, onClose }: { from: number; to: number; onClose: () => void }) {
  const { add } = useAway();
  const [a, setA] = useState(local(from));
  const [b, setB] = useState(local(to));
  const [note, setNote] = useState("");
  const [start, stop] = [new Date(a).getTime(), new Date(b).getTime()];
  const wrong = !(stop > start) ? "The end has to be after the start." : stop - start > LONGEST ? "90 days at most." : stop < Date.now() ? "That's over already." : null;
  return (
    <Dialog title="I'm away" sub="What's printing finishes. Nothing new starts until you're back." width="sm" busy={add.isPending} onClose={onClose}>
      <Field label="I leave">
        <input type="datetime-local" className="input" value={a} onChange={(e) => setA(e.target.value)} />
      </Field>
      <Field label="I'm back">
        <input type="datetime-local" className="input" value={b} onChange={(e) => setB(e.target.value)} />
      </Field>
      <Field label="Note">
        <input className="input" maxLength={200} value={note} placeholder="Visiting a friend" onChange={(e) => setNote(e.target.value)} />
      </Field>
      <DialogActions note={wrong ?? undefined}>
        <button type="button" className="btn-ghost" onClick={onClose}>
          Cancel
        </button>
        <button type="button" className="btn-primary" disabled={!!wrong || add.isPending} onClick={() => add.mutate({ from: start, to: stop, note: note.trim() }, { onSuccess: onClose })}>
          Save
        </button>
      </DialogActions>
    </Dialog>
  );
}

/** Your times away, on the Schedule and beside your hours. */
export function AwayCard({ className = "rounded-[28px] bg-surface-raised p-6" }: { className?: string }) {
  const q = useQuery({ queryKey: ["me", "away"], queryFn: () => api<{ away: AwayTime[] }>("/api/me/away") });
  const { remove } = useAway();
  const [adding, setAdding] = useState(false);
  const times = q.data?.away ?? [];
  const day = (n: number, hour: number) => {
    const d = new Date();
    return new Date(d.getFullYear(), d.getMonth(), d.getDate() + n, hour).getTime();
  };
  return (
    <section className={className} aria-label="Time away">
      <h2 className="section">Time away</h2>
      <p className="mt-1 text-[15px] text-fg-secondary">Going somewhere? Printers finish what they're on, and the last plate before you leave is the longest its project has.</p>
      {times.length > 0 && (
        <ul className="mt-4 divide-y divide-edge border-t border-edge">
          {times.map((t) => (
            <li key={t.id} className="flex items-center justify-between gap-3 py-3">
              <span className="min-w-0">
                <span className="block text-[15px] font-semibold tabular">
                  {clockDay(new Date(t.from))} to {clockDay(new Date(t.to))}
                </span>
                {t.note && <span className="block truncate text-sm text-fg-secondary">{t.note}</span>}
              </span>
              <button type="button" className="icon-btn shrink-0" disabled={remove.isPending} onClick={() => remove.mutate(t.id)} aria-label={`Remove ${clockDay(new Date(t.from))} to ${clockDay(new Date(t.to))}`}>
                <Icon name="close" className="h-[18px] w-[18px]" />
              </button>
            </li>
          ))}
        </ul>
      )}
      <button type="button" className={`mt-4 ${times.length ? "btn-quiet" : "btn-ghost"}`} onClick={() => setAdding(true)}>
        <Icon name="door" className="h-4 w-4" />
        {times.length ? "Another time" : "I'm away"}
      </button>
      {adding && <AwayDialog from={day(1, 9)} to={day(3, 18)} onClose={() => setAdding(false)} />}
    </section>
  );
}

/** Whether a block is on now. */
export const isDown = (b: Lane["blocks"][number], now: number) => Date.parse(b.from) <= now && endOf(b) > now;
