import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, type PrinterFocus } from "../lib/api.ts";
import { gramsText } from "../lib/printers.ts";
import { useToast } from "../lib/toast.tsx";
import { Loading } from "./bits.tsx";
import { Dialog, DialogActions } from "./dialog.tsx";
import { Icon } from "./Layout.tsx";

/**
 * Sticking to a colour: each printer prints one filament until it's finished, so its AMS can hold several rolls of it
 * and run from one to the next. Set for all printers together, as they're chosen against each other and re-plan once.
 */
const useFocus = () => useQuery({ queryKey: ["printer-focus"], queryFn: () => api<PrinterFocus>("/api/printers/focus"), refetchInterval: 120_000 });

export function FocusButton() {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" className="btn-ghost" onClick={() => setOpen(true)}>
        <Icon name="filament" className="h-4 w-4" />
        Colour per printer
      </button>
      {open && <FocusDialog onClose={() => setOpen(false)} />}
    </>
  );
}

/** On a printer's card: the colour it's sticking to, and how much of it is left to print. */
export function FocusNote({ printerId }: { printerId: number }) {
  const q = useFocus();
  const p = q.data?.printers.find((x) => x.id === printerId);
  const c = q.data?.colours.find((x) => x.code === p?.focus);
  if (!p || !c) return null;
  return (
    <div className="flex items-center gap-2 text-sm text-fg-secondary">
      <span className="h-2.5 w-2.5 shrink-0 rounded-full filament-edge" style={{ background: c.hex }} />
      {p.plates ? `${c.name} until it's finished: ${p.plates} ${p.plates === 1 ? "plate" : "plates"}, ${gramsText(Math.round(p.grams))}` : `Set to ${c.name}, with no plates in it now`}
    </div>
  );
}

function FocusDialog({ onClose }: { onClose: () => void }) {
  const q = useFocus();
  const qc = useQueryClient();
  const toast = useToast();
  const [picked, setPicked] = useState<Record<number, string | null>>({});
  const save = useMutation({
    mutationFn: (printers: { id: number; code: string | null }[]) => api<PrinterFocus>("/api/printers/focus", { method: "PUT", json: { printers } }),
    onSuccess: () => {
      toast({ text: "Saved. The plates not started yet are re-planned.", tone: "good" });
      void qc.invalidateQueries();
      onClose();
    },
    onError: (e) => toast({ text: (e as Error).message, tone: "bad" }),
  });
  const d = q.data;
  const valueOf = (p: PrinterFocus["printers"][number]) => (p.id in picked ? picked[p.id] : p.focus);
  const changes = d?.printers.filter((p) => valueOf(p) !== p.focus).map((p) => ({ id: p.id, code: valueOf(p) })) ?? [];
  return (
    <Dialog
      title="Colour per printer"
      sub="A printer prints everything in its colour first, from every project, and the others leave that colour to it. When it's finished, it goes back to your usual order."
      busy={save.isPending}
      onClose={onClose}
    >
      {!d ? (
        <Loading q={q} what="the colours" inline />
      ) : (
        <>
          <ul className="space-y-4">
            {d.printers.map((p) => {
              const c = d.colours.find((x) => x.code === valueOf(p));
              const sharing = c ? d.printers.filter((x) => valueOf(x) === c.code).length : 0;
              return (
                <li key={p.id} className="space-y-1.5">
                  <div className="flex items-center gap-3">
                    <label htmlFor={`focus-${p.id}`} className="w-28 shrink-0 truncate font-medium">
                      {p.name}
                    </label>
                    <span className={`h-4 w-4 shrink-0 rounded-full ${c ? "filament-edge" : "border border-dashed border-edge-strong"}`} style={c && { background: c.hex }} />
                    <select id={`focus-${p.id}`} className="input min-w-0 flex-1" value={valueOf(p) ?? ""} disabled={save.isPending} onChange={(e) => setPicked({ ...picked, [p.id]: e.target.value || null })}>
                      <option value="">Any colour</option>
                      {d.colours.map((x) => (
                        <option key={x.code} value={x.code}>
                          {x.name} ({x.material === "petg-hf" ? "PETG HF" : x.material === "pla-basic" ? "PLA Basic" : x.material}), {gramsText(Math.round(x.needGrams))} to print
                        </option>
                      ))}
                    </select>
                  </div>
                  {c && (
                    <p className="text-xs text-fg-muted sm:pl-[7.75rem]">
                      {[c.tracked ? `${gramsText(Math.round(c.onHand))} on your shelf` : null, sharing > 1 ? `shared by ${sharing} printers` : null].filter(Boolean).join(" · ")}
                    </p>
                  )}
                </li>
              );
            })}
          </ul>
          <p className="text-sm text-fg-secondary">
            To run from one roll to the next, load rolls of the same filament and colour, and turn on AMS filament backup on the printer or in Bambu Studio.
          </p>
          <DialogActions note={save.isPending ? "Re-planning. A big project can take a minute." : undefined}>
            <button type="button" className="btn-ghost" disabled={save.isPending} onClick={onClose}>
              Cancel
            </button>
            <button type="button" className="btn-primary" disabled={!changes.length || save.isPending} onClick={() => save.mutate(changes)}>
              {save.isPending ? "Re-planning…" : "Save and re-plan"}
            </button>
          </DialogActions>
        </>
      )}
    </Dialog>
  );
}
