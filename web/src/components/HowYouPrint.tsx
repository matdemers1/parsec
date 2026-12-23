import { useMutation, useQueryClient } from "@tanstack/react-query";
import { api, type Session } from "../lib/api.ts";
import { BRAND } from "../lib/brand.ts";
import { useSession } from "../lib/session.tsx";
import { useToast } from "../lib/toast.tsx";
import { Icon } from "./icons.tsx";

/**
 * How you print (PARSEC-T-39.3): what the main button on a plate does, for you only. From Bambu Studio it hands over
 * the 3MF; straight from here it checks the bed and starts. The other way stays in every plate's menu.
 */
const WAYS = [
  { id: "studio", icon: "download", title: "From Bambu Studio", note: `Buttons give you the plate's 3MF. Check it, print it, and ${BRAND.name} sees it start and finish.` },
  { id: "app", icon: "play", title: `Straight from ${BRAND.name}`, note: "Buttons check the bed is clear, then start the print." },
] as const;

export function HowYouPrint() {
  const { session } = useSession();
  const qc = useQueryClient();
  const toast = useToast();
  const save = useMutation({
    mutationFn: (printFrom: "studio" | "app") => api("/api/me", { method: "PATCH", json: { printFrom } }),
    onMutate: (printFrom) => qc.setQueryData<Session>(["session"], (s) => (s ? { ...s, printFrom } : s)),
    onError: (e) => toast({ text: (e as Error).message, tone: "bad" }),
    onSettled: () => qc.invalidateQueries({ queryKey: ["session"] }),
  });
  const now = session?.printFrom ?? "studio";
  return (
    <div className="grid gap-3 py-3 sm:grid-cols-2" role="radiogroup" aria-label="How you print">
      {WAYS.map((w) => (
        <button key={w.id} type="button" role="radio" aria-checked={now === w.id} onClick={() => now !== w.id && save.mutate(w.id)} className={`flex items-start gap-3 rounded-2xl p-4 text-left ${now === w.id ? "bg-surface-control ring-2 ring-accent-teal" : "bg-surface-sunken hover:bg-surface-control"}`}>
          <Icon name={w.icon} className="mt-0.5 h-5 w-5 shrink-0" />
          <span>
            <span className="block text-[15px] font-semibold">{w.title}</span>
            <span className="mt-0.5 block text-[13px] text-fg-secondary">{w.note}</span>
          </span>
        </button>
      ))}
    </div>
  );
}
