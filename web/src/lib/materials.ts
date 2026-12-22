import { useQuery } from "@tanstack/react-query";
import { api } from "./api.ts";

/** A filament Parsec can print in (PARSEC-T-22.2): a line from Bambu Studio's catalogue. */
export interface MaterialInfo {
  id: string;
  name: string;
  line: string;
  vendor: string;
  type: string;
  density: number;
  /** Nozzle hardness it needs: above 20 wants a hardened steel nozzle. */
  hrc: number;
  cost: number;
  support: boolean;
  /** One of the two materials Parsec always had (PLA Basic, PETG HF). */
  seeded: boolean;
  /** Comes with Bambu's colour list (every Bambu line); other brands take colours you add. */
  bambuColours?: boolean;
}

/** Every filament line, from GET /api/materials; the two Parsec always had until it loads. */
export function useMaterials() {
  const q = useQuery({
    queryKey: ["materials"],
    queryFn: () => api<{ source: "slicer" | "seed"; version: string; materials: MaterialInfo[] }>("/api/materials"),
    staleTime: 10 * 60_000,
  });
  if (q.data) known = q.data.materials;
  return { list: q.data?.materials ?? FALLBACK, source: q.data?.source ?? null, loading: q.isLoading };
}

/** The last list useMaterials loaded, so labels anywhere read proper names. */
let known: MaterialInfo[] = [];

const FALLBACK: MaterialInfo[] = [
  { id: "pla-basic", name: "PLA Basic", line: "Bambu PLA Basic", vendor: "Bambu Lab", type: "PLA", density: 1.26, hrc: 3, cost: 15.99, support: false, seeded: true, bambuColours: true },
  { id: "petg-hf", name: "PETG HF", line: "Bambu PETG HF", vendor: "Bambu Lab", type: "PETG", density: 1.28, hrc: 0, cost: 15.99, support: false, seeded: true, bambuColours: true },
];

/** A material's display name, e.g. 'PLA Basic' or 'Bambu PLA Matte'. */
export function materialLabel(id: string, list: MaterialInfo[] = FALLBACK): string {
  return list.find((m) => m.id === id)?.name ?? known.find((m) => m.id === id)?.name ?? FALLBACK.find((m) => m.id === id)?.name ?? id.replace(/-/g, " ");
}

export const needsHardened = (m: MaterialInfo | undefined) => (m?.hrc ?? 0) > 20;
