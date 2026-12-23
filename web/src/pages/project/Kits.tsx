import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Bar } from "../../components/bits.tsx";
import { useAsk } from "../../components/dialog.tsx";
import { Icon } from "../../components/icons.tsx";
import { api } from "../../lib/api.ts";
import { int, pieces } from "../../lib/format.ts";
import { useProject } from "../../lib/project.tsx";
import { useToast } from "../../lib/toast.tsx";

interface KitGroup {
  id: number;
  name: string;
  count: number;
  status: "waiting" | "printing" | "printed";
  order: number | null;
  pieces: number;
  plates: { queued: number; printing: number; done: number };
  removable: boolean;
}

/**
 * Kits added from the library: each on plates of its own, printed in the order they're started. A waiting one takes no
 * printer time until someone starts it.
 */
export function Kits() {
  const { confirm } = useAsk();
  const { base, canEdit } = useProject();
  const qc = useQueryClient();
  const toast = useToast();
  const [buy, setBuy] = useState(false);
  const groups = useQuery({ queryKey: [base, "kits"], queryFn: () => api<KitGroup[]>(`${base}/kits`) }).data;
  const hardware = useQuery({ queryKey: [base, "hardware"], queryFn: () => api<{ totals: { item: string; qty: number }[] }>(`${base}/hardware`) }).data?.totals ?? [];
  const act = useMutation({
    mutationFn: ({ g, what }: { g: KitGroup; what: "start" | "pause" | "remove" }) => api<{ plates: number | null }>(`${base}/kits/${g.id}${what === "remove" ? "" : `/${what}`}`, { method: what === "remove" ? "DELETE" : "POST" }),
    onSuccess: (r, { g, what }) => {
      toast({ text: what === "start" ? `${g.name} prints now. ${int(r.plates ?? 0)} plates left.` : what === "pause" ? `${g.name} waits. Its plates are out of the line.` : `${g.name} is out of the project.`, tone: "good" });
      void qc.invalidateQueries({ queryKey: [base] });
    },
    onError: (e) => toast({ text: (e as Error).message, tone: "bad" }),
  });
  if (!groups?.length && !hardware.length) return null;
  return (
    <section className="card p-5 sm:p-6">
      <div className="flex flex-wrap items-baseline gap-x-3">
        <h2 className="section">Kits</h2>
        <span className="text-[13px] text-fg-secondary">They print one after another, in the order they were started</span>
      </div>
      <ul className="mt-2 space-y-1">
        {(groups ?? []).map((g) => {
          const total = g.plates.queued + g.plates.printing + g.plates.done;
          return (
            <li key={g.id} className="flex flex-wrap items-center gap-x-5 gap-y-2 py-2">
              <div className="min-w-0 flex-1 basis-48">
                <div className="truncate text-[15px] font-semibold">{g.count > 1 ? `${g.count} × ${g.name}` : g.name}</div>
                <div className="text-[13px] text-fg-secondary">{pieces(g.pieces)}</div>
              </div>
              {total > 0 && (
                <div className="w-40">
                  <Bar value={g.plates.done} of={total} className="h-1.5" />
                  <div className="mt-1 text-[13px] text-fg-secondary tabular">
                    {int(g.plates.done)} of {int(total)} plates
                  </div>
                </div>
              )}
              <div className={`w-28 text-sm font-medium ${g.status === "printed" ? "text-status-good" : g.status === "waiting" ? "text-fg-secondary" : ""}`}>{g.status === "printed" ? "Printed" : g.status === "waiting" ? "Not started" : g.plates.printing ? "Printing" : g.order === 1 ? "Next" : `Number ${g.order}`}</div>
              {canEdit && (
                <div className="flex gap-2 sm:w-52 sm:justify-end">
                  {g.status === "waiting" && (
                    <button className="btn-white btn-sm" disabled={act.isPending} onClick={() => act.mutate({ g, what: "start" })}>
                      Start printing it
                    </button>
                  )}
                  {g.status === "printing" && g.plates.queued > 0 && (
                    <button className="btn-ghost btn-sm" disabled={act.isPending} title="Takes its waiting plates out of the line. What's printing or printed stays." onClick={() => act.mutate({ g, what: "pause" })}>
                      Make it wait
                    </button>
                  )}
                  {g.removable && (
                    <button className="btn-quiet btn-sm" disabled={act.isPending} onClick={async () => (await confirm({ title: `Take ${g.name} out of the project?`, body: "Its steps and pieces go with it.", action: "Take it out", bad: true })) && act.mutate({ g, what: "remove" })}>
                      Remove
                    </button>
                  )}
                </div>
              )}
            </li>
          );
        })}
      </ul>
      {hardware.length > 0 && (
        <>
          <button className="mt-2 flex items-center gap-2 text-sm text-fg-secondary hover:text-fg" aria-expanded={buy} onClick={() => setBuy((v) => !v)}>
            <Icon name="chevron" className={`h-4 w-4 transition-transform ${buy ? "rotate-90" : ""}`} />
            Screws and other parts to buy, {hardware.length} {hardware.length === 1 ? "kind" : "kinds"}
          </button>
          {buy && (
            <ul className="mt-2 grid grid-cols-1 gap-1.5 sm:grid-cols-2">
              {hardware.map((h) => (
                <li key={h.item} className="flex justify-between gap-3 rounded-xl bg-surface-sunken px-3.5 py-2 text-sm">
                  <span>{h.item}</span>
                  <span className="font-semibold tabular">{int(h.qty)}</span>
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </section>
  );
}
