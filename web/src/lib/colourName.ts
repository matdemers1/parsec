import { useQuery } from "@tanstack/react-query";
import { useCallback } from "react";
import { api } from "./api.ts";
import type { AmsTray } from "./printers.ts";
import { colourDistance } from "./today.ts";

/** A colour in a word, when no filament has it. */
export function colourWord(hex: string): string {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
  const max = Math.max(r, g, b), min = Math.min(r, g, b), d = max - min, l = (max + min) / 2;
  if (d < 0.09) return l > 0.86 ? "White" : l > 0.2 ? "Gray" : "Black";
  const h = (60 * (max === r ? ((g - b) / d + 6) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4) + 360) % 360;
  if (h >= 15 && h < 45 && l < 0.4) return "Brown";
  const names: [number, string][] = [[15, "Red"], [42, "Orange"], [70, "Yellow"], [165, "Green"], [195, "Cyan"], [255, "Blue"], [290, "Purple"], [345, "Pink"], [361, "Red"]];
  return names.find(([to]) => h < to)![1];
}

interface Known {
  code: string;
  name: string;
  hex: string;
  material: string;
}

/** What to call a spool the printer only knows by its colour: its filament's name when one is that colour. */
export function trayName(t: Pick<AmsTray, "colour" | "type" | "brand">, known: Known[]): string {
  if (!t.colour) return t.brand ?? t.type ?? "Loaded";
  const brand = t.brand?.toLowerCase().replace(/\s+/g, "-") ?? "";
  const type = t.type?.toLowerCase().split(/[\s-]/)[0] ?? "";
  const best = known
    .map((k) => ({ k, d: colourDistance(k.hex, t.colour!) + (brand && k.material.endsWith(brand) ? 0 : type && k.material.includes(type) ? 6 : 14) }))
    .sort((a, b) => a.d - b.d)[0];
  return best && best.d < 20 ? best.k.name : colourWord(t.colour);
}

/**
 * What a spool is, beside its colour: "Bambu PETG HF" from a Bambu tag, or only the type set at the printer ("PETG").
 * Two black spools can be different plastics, so this goes wherever a loaded spool is shown.
 */
export function spoolKind(t: Pick<AmsTray, "type" | "brand">): string {
  const line = t.brand?.trim();
  if (!line) return t.type ?? "Type not known";
  return /^(bambu|generic)\b/i.test(line) ? line : `Bambu ${line}`;
}

export function useTrayName() {
  const q = useQuery({ queryKey: ["filaments"], queryFn: () => api<Known[]>("/api/filaments"), staleTime: 10 * 60_000 });
  return useCallback((t: Pick<AmsTray, "colour" | "type" | "brand">) => trayName(t, q.data ?? []), [q.data]);
}
