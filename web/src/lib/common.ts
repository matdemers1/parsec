import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, type AmsSpool, type CommonItem, type CommonView } from "./api.ts";
import { useToast } from "./toast.tsx";

/** Common prints (PARSEC-T-14.3), and using up a nearly empty spool on one. */
export function useCommon(enabled = true) {
  return useQuery({
    queryKey: ["common"],
    queryFn: () => api<CommonView>("/api/common"),
    enabled,
    refetchInterval: (r) => (r.state.data?.items.some((i) => Object.values(i.est).some((e) => !e?.sliced)) ? 10_000 : 60_000),
  });
}

/** Low spools someone chose to put away, so they're not asked about again. */
const AWAY_KEY = "parsec.runout.away";
export const spoolKey = (s: AmsSpool) => `${s.printerId}:${s.unit ?? "x"}:${s.slot ?? "x"}:${s.filamentCode}:${s.percent}`;
export const readAway = (): string[] => {
  try {
    return JSON.parse(localStorage.getItem(AWAY_KEY) ?? "[]");
  } catch {
    return [];
  }
};
export function putAway(s: AmsSpool): string[] {
  const next = [...readAway().filter((k) => !k.startsWith(`${s.printerId}:${s.unit ?? "x"}:${s.slot ?? "x"}:`)), spoolKey(s)].slice(-50);
  localStorage.setItem(AWAY_KEY, JSON.stringify(next));
  return next;
}

export function useCommonActions() {
  const qc = useQueryClient();
  const toast = useToast();
  const opts = <T,>(fn: (v: T) => Promise<unknown>, done?: (r: never) => string) => ({
    mutationFn: fn,
    onSuccess: (r: unknown) => {
      void qc.invalidateQueries();
      if (done) toast({ text: done(r as never), tone: "good" }, 4000);
    },
    onError: (e: unknown) => toast({ text: (e as Error).message, tone: "bad" }),
  });
  return {
    add: useMutation(opts((f: File) => api<CommonItem>(`/api/common/items?name=${encodeURIComponent(f.name)}`, { method: "POST", body: f }), (i: CommonItem) => `${i.title} added; slicing it for its estimate`)),
    addFile: useMutation(opts((v: { id: number; f: File }) => api<CommonItem>(`/api/common/items/${v.id}/files?name=${encodeURIComponent(v.f.name)}`, { method: "POST", body: v.f }), (i: CommonItem) => `Added to ${i.title}`)),
    rename: useMutation(opts((v: { id: number; title: string }) => api(`/api/common/items/${v.id}`, { method: "PATCH", json: { title: v.title } }))),
    remove: useMutation(opts((id: number) => api(`/api/common/items/${id}`, { method: "DELETE" }), () => "Taken off the list")),
    print: useMutation(
      opts(
        (v: { itemId: number; printerId: number; filamentCode: string; count: number }) =>
          api<{ printer: string; filament: string; title: string }>("/api/common/print", { method: "POST", json: v }),
        (r: { printer: string; filament: string; title: string }) => `${r.title} in ${r.filament} is next on ${r.printer}`,
      ),
    ),
    cancel: useMutation(opts((id: number) => api(`/api/common/plates/${id}`, { method: "DELETE" }), () => "Taken off the queue")),
  };
}

/** Models that fit this printer and the spool's grams, biggest first. */
export function fitting(items: CommonItem[], s: AmsSpool) {
  return items
    .map((i) => ({ i, e: i.est[s.material] }))
    .filter((x): x is { i: CommonItem; e: NonNullable<typeof x.e> } => !!x.e && x.e.grams > 0 && x.e.printers.includes(s.printerId) && x.e.grams <= (s.grams ?? 0))
    .sort((a, b) => b.e.grams - a.e.grams);
}
