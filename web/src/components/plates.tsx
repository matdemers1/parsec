import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import { api, type Plate } from "../lib/api.ts";
import { hours, kg, plateName } from "../lib/format.ts";
import { useProject } from "../lib/project.tsx";
import { useToast } from "../lib/toast.tsx";
import { FilamentTag, PartThumb } from "./bits.tsx";

export function usePlateAction() {
  const { base } = useProject();
  const qc = useQueryClient();
  const toast = useToast();
  return useMutation({
    mutationFn: ({ plate, action }: { plate: Plate; action: "start" | "done" | "failed" }) =>
      api<{ plate: Plate; eventId: number }>(`${base}/plates/${plate.id}/${action}`, { method: "POST" }).then((r) => ({ ...r, action })),
    onSuccess: ({ plate, eventId, action }) => {
      void qc.invalidateQueries();
      const verb = action === "start" ? "started" : action === "done" ? `done — ${plate.pieces} pieces credited` : "failed — back to the front of the queue";
      toast(
        {
          text: `${plateName(plate)} ${verb}`,
          tone: action === "failed" ? "bad" : "good",
          action: {
            label: "Undo",
            run: async () => {
              try {
                await api(`${base}/events/${eventId}/undo`, { method: "POST" });
                toast({ text: "Undone", tone: "info" });
              } catch (e) {
                toast({ text: (e as Error).message, tone: "bad" });
              }
              void qc.invalidateQueries();
            },
          },
        },
        30_000,
      );
    },
    onError: (e) => toast({ text: (e as Error).message, tone: "bad" }),
  });
}

export function PlateActions({ plate, big = false }: { plate: Plate; big?: boolean }) {
  const { canEdit, base } = useProject();
  const act = usePlateAction();
  if (!canEdit) return null;
  const cls = big ? "flex-1 text-base" : "flex-1 text-sm";
  return (
    <div className="flex flex-wrap gap-2">
      <a className={`btn-ghost ${cls}`} href={`${base}/plates/${plate.id}/3mf`} download>
        ⤓ 3MF
      </a>
      {plate.status === "queued" && (
        <button className={`btn-primary ${cls}`} disabled={act.isPending} onClick={() => act.mutate({ plate, action: "start" })}>
          Start
        </button>
      )}
      {plate.status === "printing" && (
        <>
          <button className={`btn-bad ${cls}`} disabled={act.isPending} onClick={() => act.mutate({ plate, action: "failed" })}>
            Failed
          </button>
          <button className={`btn-good ${cls}`} disabled={act.isPending} onClick={() => act.mutate({ plate, action: "done" })}>
            Done ✓
          </button>
        </>
      )}
    </div>
  );
}

export function PlateSummary({ plate, compact = false }: { plate: Plate; compact?: boolean }) {
  const { to, falcon } = useProject();
  return (
    <div className="min-w-0">
      <div className="flex flex-wrap items-center gap-2">
        <Link to={to(`/plates/${plate.id}`)} className="font-mono text-sm font-semibold hover:text-ginger">
          {plateName(plate)}
        </Link>
        <FilamentTag name={plate.filament.name} hex={plate.filament.hex} />
        <span className="chip">{plate.preset === "strength" ? "Strength" : "Standard"}</span>
        {plate.failCount > 0 && <span className="chip border-bad/50 text-bad">retry ×{plate.failCount}</span>}
      </div>
      <div className="mt-1 text-xs text-muted tabular">
        {plate.pieces} pcs · {kg(plate.grams)} · {hours(plate.hours)}
        {falcon && ` · needed by p.${plate.minPage}`}
        {plate.step && ` · for ${plate.step.section} › ${plate.step.name}`}
      </div>
      {!compact && (
        <div className="mt-2 flex gap-1.5 overflow-hidden">
          {plate.items.slice(0, 6).map((i) => (
            <div key={i.elem} className="relative">
              <PartThumb elem={i.elem} size={44} />
              <span className="absolute -bottom-1 -right-1 rounded-full bg-bg px-1 text-[10px] font-semibold tabular">×{i.count}</span>
            </div>
          ))}
          {plate.items.length > 6 && <span className="self-center text-xs text-muted">+{plate.items.length - 6}</span>}
        </div>
      )}
    </div>
  );
}

export function BedDiagram({ plate, bed, exclude = [] }: { plate: Plate; bed: { x: number; y: number }; exclude?: { x: number; y: number; w: number; h: number }[] }) {
  if (!plate.layout) return null;
  return (
    <svg viewBox={`0 0 ${bed.x} ${bed.y}`} className="w-full rounded-xl border border-line bg-bg2" role="img" aria-label="Plate layout, seen from above">
      <defs>
        <pattern id="grid" width="20" height="20" patternUnits="userSpaceOnUse">
          <path d="M 20 0 L 0 0 0 20" fill="none" stroke="rgb(var(--line))" strokeWidth="0.5" />
        </pattern>
      </defs>
      <rect width={bed.x} height={bed.y} fill="url(#grid)" />
      {exclude.map((e, i) => (
        <rect key={`x${i}`} x={e.x} y={bed.y - e.y - e.h} width={e.w} height={e.h} fill="rgb(var(--line))" opacity={0.6}>
          <title>No-print zone</title>
        </rect>
      ))}
      {plate.layout.map((l, i) => (
        // Bambu's origin is front-left; SVG's is top-left, so flip Y.
        <rect key={i} x={l.x - l.w / 2} y={bed.y - l.y - l.d / 2} width={l.w} height={l.d} rx={1.5} fill={plate.filament.hex} stroke="rgb(var(--bg))" strokeWidth={0.8}>
          <title>{`${l.elem} — ${l.w.toFixed(0)}×${l.d.toFixed(0)}×${l.h.toFixed(0)} mm`}</title>
        </rect>
      ))}
    </svg>
  );
}
