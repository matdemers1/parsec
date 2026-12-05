import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { api, type Priority } from "../lib/api.ts";
import { useToast } from "../lib/toast.tsx";
import { PRIORITY_LABEL } from "./ui.tsx";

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

/** A due date you set in place; empty, it's a quiet "Set date" instead of the browser's mm/dd/yyyy. */
export function DueDateInput({ value, late, label, onChange }: { value: string | null; late?: boolean; label: string; onChange: (v: string | null) => void }) {
  const [editing, setEditing] = useState(false);
  if (!value && !editing)
    return (
      <button className="rounded-md px-1 py-0.5 text-xs text-fg-muted hover:bg-surface-sunken hover:text-fg" onClick={() => setEditing(true)}>
        Set date
      </button>
    );
  return (
    <input
      type="date"
      aria-label={label}
      value={value ?? ""}
      autoFocus={editing}
      onFocus={(e) => editing && !value && e.currentTarget.showPicker?.()}
      onBlur={() => setEditing(false)}
      onChange={(e) => {
        onChange(e.target.value || null);
        setEditing(false);
      }}
      className={`w-full rounded-md border border-transparent bg-transparent px-1 py-0.5 font-mono text-xs hover:border-edge focus:border-accent-teal focus:outline-none ${late ? "text-status-warn" : "text-fg-secondary"}`}
    />
  );
}

export function PrioritySelect({ value, label, onChange, className = "" }: { value: Priority; label: string; onChange: (v: Priority) => void; className?: string }) {
  return (
    <select
      aria-label={label}
      value={value}
      onChange={(e) => onChange(e.target.value as Priority)}
      className={`rounded-md border border-edge bg-surface-sunken px-1.5 py-1 text-xs font-medium focus:border-accent-teal focus:outline-none ${value === "high" ? "text-accent-ginger" : "text-fg-secondary"} ${className}`}
    >
      {(["high", "normal", "low"] as Priority[]).map((x) => (
        <option key={x} value={x}>
          {PRIORITY_LABEL[x]}
        </option>
      ))}
    </select>
  );
}
