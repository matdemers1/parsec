import { useQuery } from "@tanstack/react-query";
import { useMemo } from "react";
import { api, type Part, type Plate, type ProjectInfo, type Queue } from "./api.ts";
import type { RoadPlate } from "../../../src/shared/road.ts";
import { useProject } from "./project.tsx";
import type { PlanPlate } from "./today.ts";

/** Every plate of the project by printer, with the ones finished lately. */
export function usePlates(enabled = true) {
  const { base, info } = useProject();
  return useQuery({
    queryKey: [base, "queues", "all"],
    queryFn: () => api<{ printers: Queue[] }>(`${base}/queues?limit=1000&done=300`),
    refetchInterval: (q) => (q.state.data?.printers.some((p) => p.live?.connected) ? 30_000 : false),
    enabled: enabled && !!info && !info.setup,
  });
}

export interface PartsReport {
  scale: number;
  printers: { id: number; code: string; name: string; paused: boolean }[];
  parts: Part[];
  unprintable: string[];
}
export function useParts() {
  const { base } = useProject();
  return useQuery({ queryKey: [base, "parts"], queryFn: () => api<PartsReport>(`${base}/parts`) });
}

/** What a part is called: the booklet build knows its parts by number, everyone else by name. */
export const partName = (p: Pick<Part, "elem" | "name"> | undefined, elem = "") => p?.name || p?.elem || elem;

/** Names of what's on a plate, the most of first: "Pen cup, 24 cable clips". */
export function usePlateWords() {
  const parts = useParts();
  const { falcon } = useProject();
  const names = useMemo(() => new Map((parts.data?.parts ?? []).map((p) => [p.elem, partName(p)])), [parts.data]);
  return (p: Pick<Plate, "items" | "pieces">) => {
    const n = `${p.pieces} ${p.pieces === 1 ? "piece" : "pieces"}`;
    if (falcon || !names.size || p.items.length > 3) return n;
    const items = [...p.items].sort((a, b) => b.count - a.count);
    return items.map((i) => (i.count > 1 ? `${i.count} × ${names.get(i.elem) ?? i.elem}` : (names.get(i.elem) ?? i.elem))).join(", ");
  };
}

/** A plate as the windows that start it take it. */
export function planPlate(p: Plate, info: ProjectInfo, at?: RoadPlate): PlanPlate {
  const start = at?.start ?? new Date().toISOString();
  return {
    id: p.id, seq: p.seq, projectId: info.id, slug: info.slug, project: info.name,
    filamentCode: p.filament.code, filament: p.filament.name, hex: p.filament.hex, slots: p.filaments ?? null,
    pieces: p.pieces, grams: p.grams, hours: p.hours, start, end: at?.end ?? new Date(Date.parse(start) + p.hours * 3600_000).toISOString(),
    swap: true, materialChange: false, material: info.material, downloadedAt: p.downloadedAt ?? null,
  };
}

/** Taken a short while ago: it's probably in Bambu Studio now. */
export const TAKEN_MS = 3 * 3600_000;
export const taken = (p: Pick<Plate, "downloadedAt" | "status">) => p.status === "queued" && !!p.downloadedAt && Date.now() - Date.parse(p.downloadedAt) < 7 * 24 * 3600_000;
