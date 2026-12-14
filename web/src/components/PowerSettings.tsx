import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { api } from "../lib/api.ts";
import { useToast } from "../lib/toast.tsx";

/**
 * Electricity (PARSEC-P-20): what a kWh costs you, so the Stats page can add power to each print's filament cost.
 * Unset, Parsec uses the 2025 US average.
 */

interface Rate {
  rate: number;
  set: boolean;
}

export function PowerSettings() {
  const qc = useQueryClient();
  const toast = useToast();
  const q = useQuery({ queryKey: ["me", "power-rate"], queryFn: () => api<Rate>("/api/me/power-rate") });
  const [draft, setDraft] = useState("");
  useEffect(() => {
    if (q.data) setDraft(q.data.set ? String(q.data.rate) : "");
  }, [q.data]);
  const save = useMutation({
    mutationFn: (rate: number | null) => api<Rate>("/api/me/power-rate", { method: "PUT", json: { rate } }),
    onSuccess: (r) => {
      qc.setQueryData(["me", "power-rate"], r);
      void qc.invalidateQueries({ queryKey: ["stats"] });
      toast({ text: r.set ? `Electricity at $${r.rate.toFixed(3)}/kWh. Print costs on Stats now include it.` : "Back to the US average.", tone: "good" });
    },
    onError: (e) => toast({ text: (e as Error).message, tone: "bad" }),
  });
  if (!q.data) return null;

  const value = draft.trim() === "" ? null : Number(draft);
  const bad = value !== null && (!Number.isFinite(value) || value < 0 || value >= 10);
  const dirty = value !== (q.data.set ? q.data.rate : null);

  return (
    <section id="electricity" className="card scroll-mt-20 space-y-3 p-4">
      <div>
        <h2 className="text-base font-semibold">Electricity</h2>
        <p className="text-sm text-fg-muted">
          What a kWh costs you, from your power bill (total ÷ kWh used, so delivery charges count). Stats adds each print's electricity to its filament cost, worked out from the
          heater readings: bed and nozzle (and chamber on H2 printers) flat out while warming up, then what it takes to hold their temperatures. Rough, but in the right ballpark.
        </p>
      </div>
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <span className="flex items-center gap-2">
          <span className="text-fg-muted">$</span>
          <input
            className="input w-28 font-mono"
            inputMode="decimal"
            placeholder={q.data.rate.toFixed(2)}
            value={draft}
            aria-label="Dollars per kWh"
            onChange={(e) => setDraft(e.target.value)}
          />
          <span className="whitespace-nowrap text-fg-muted">per kWh</span>
        </span>
        <button className="btn-primary" disabled={!dirty || bad || save.isPending} onClick={() => save.mutate(value)}>
          Save
        </button>
        {!q.data.set && <span className="text-xs text-fg-muted">Using the US average (${q.data.rate.toFixed(2)}) until you set yours.</span>}
        {bad && <span className="text-xs text-status-bad">Enter a price between $0 and $10.</span>}
      </div>
    </section>
  );
}
