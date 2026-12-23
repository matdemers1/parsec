import { useQuery } from "@tanstack/react-query";
import { api, type Filament } from "./api.ts";

/** A color of a filament: Bambu's, or one somebody added (GET /api/filament-colours). */
export interface FilamentColour extends Filament {
  material: string;
  custom: boolean;
  mine: boolean;
  costPerKg: number | null;
  maker: string;
  line: string;
  kind: string;
}

export function useFilamentColours() {
  return useQuery({ queryKey: ["filament-colours"], queryFn: () => api<FilamentColour[]>("/api/filament-colours") });
}

/** What a spool comes with. */
export const SIZES = [1000, 500, 250, 750, 2000, 3000];
