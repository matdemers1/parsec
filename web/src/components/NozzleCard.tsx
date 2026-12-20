import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, NOZZLE_TYPES, type MyPrinter, type NozzleType } from "../lib/api.ts";
import type { Telemetry } from "../lib/printers.ts";
import { useToast } from "../lib/toast.tsx";

/**
 * A printer's nozzle (PARSEC-T-22.3): the size its parts are sliced for, and what it's made of, which decides the
 * filaments it can take (carbon and glass fibre need hardened steel). The printer's own report is offered when it differs.
 */
export function NozzleCard({ printerId, model, reported }: { printerId: number; model: string; reported: Telemetry["nozzle"] | null }) {
  const qc = useQueryClient();
  const toast = useToast();
  const mine = useQuery({ queryKey: ["printers"], queryFn: () => api<MyPrinter[]>("/api/printers") });
  const lib = useQuery({ queryKey: ["printer-library"], queryFn: () => api<{ key: string; nozzles: number[] }[]>("/api/printer-library"), staleTime: 10 * 60_000 });
  const save = useMutation({
    mutationFn: (patch: { nozzle?: number; nozzleType?: NozzleType | null }) => api(`/api/printers/${printerId}`, { method: "PATCH", json: patch }),
    onSuccess: () => {
      toast({ text: "Nozzle saved; its projects re-planned.", tone: "good" });
      void qc.invalidateQueries();
    },
    onError: (e) => toast({ text: (e as Error).message, tone: "bad" }),
  });
  const p = mine.data?.find((x) => x.id === printerId);
  if (!p) return null;
  const sizes = lib.data?.find((x) => x.key === model)?.nozzles ?? [p.nozzle];
  const type = p.nozzleType ?? null;
  const differs = reported && ((reported.diameter !== null && reported.diameter !== p.nozzle && sizes.includes(reported.diameter)) || (reported.material && reported.material !== type));
  return (
    <section className="card flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3 text-sm">
      <b>Nozzle</b>
      <label className="flex items-center gap-2">
        <span className="text-fg-muted">Size</span>
        <select className="input input-sm w-auto" aria-label="Nozzle size" value={p.nozzle} disabled={save.isPending} onChange={(e) => save.mutate({ nozzle: Number(e.target.value) })}>
          {sizes.map((n) => (
            <option key={n} value={n}>
              {n} mm
            </option>
          ))}
        </select>
      </label>
      <label className="flex items-center gap-2">
        <span className="text-fg-muted">Made of</span>
        <select className="input input-sm w-auto" aria-label="Nozzle material" value={type ?? ""} disabled={save.isPending} onChange={(e) => save.mutate({ nozzleType: (e.target.value || null) as NozzleType | null })}>
          <option value="">Not sure (stainless)</option>
          {NOZZLE_TYPES.map((n) => (
            <option key={n.id} value={n.id}>
              {n.name}
            </option>
          ))}
        </select>
      </label>
      {differs && (
        <button
          type="button"
          className="btn-ghost btn-sm"
          disabled={save.isPending}
          onClick={() => save.mutate({ ...(reported!.diameter !== null && sizes.includes(reported!.diameter) ? { nozzle: reported!.diameter } : {}), ...(reported!.material ? { nozzleType: reported!.material } : {}) })}
        >
          Use what it reports: {reported!.label}
        </button>
      )}
      {sizes.length < 2 && <span className="text-xs text-fg-muted">Other sizes appear once the slicer service is running.</span>}
    </section>
  );
}
