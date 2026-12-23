import { useMutation, useQueryClient } from "@tanstack/react-query";
import { api } from "../lib/api.ts";
import { useToast } from "../lib/toast.tsx";

/** Change a project's portfolio fields (PARSEC-T-16.3) and refresh everything that shows them. */
export function usePatchProject() {
  const qc = useQueryClient();
  const toast = useToast();
  return useMutation({
    mutationFn: ({ slug, body }: { slug: string; body: Record<string, unknown> }) => api(`/api/p/${slug}/project`, { method: "PATCH", json: body }),
    onSettled: (_d, _e, v) => {
      for (const k of [["workspace"], ["projects"], ["schedule"], [`/api/p/${v.slug}`, "project"]]) void qc.invalidateQueries({ queryKey: k });
    },
    onError: (e) => toast({ text: (e as Error).message, tone: "bad" }),
  });
}

