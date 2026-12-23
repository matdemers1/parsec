import { useQuery } from "@tanstack/react-query";
import { api, type StockRow } from "../../lib/api.ts";
import { useProject } from "../../lib/project.tsx";

/** What this project needs of each filament, against its owner's shelf (PARSEC-T-14.1). */
export function useStock(enabled = true) {
  const { base, info } = useProject();
  return useQuery({ queryKey: [base, "stock"], queryFn: () => api<StockRow[]>(`${base}/stock`), enabled: enabled && !!info });
}
