import { useQuery, useQueryClient } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { api, type AdminUser } from "../../lib/api.ts";
import { useToast } from "../../lib/toast.tsx";
import type { Permission } from "../../../../src/shared/access.ts";

/** Pieces every Admin section uses (PARSEC-P-34…P-36). */

/** Run an admin call, say how it went, and refresh what Admin shows. */
export function useAdminAction() {
  const qc = useQueryClient();
  const toast = useToast();
  return (fn: () => Promise<unknown>, done: string) =>
    fn()
      .then(() => {
        toast({ text: done, tone: "good" });
        void qc.invalidateQueries({ queryKey: ["admin"] });
        void qc.invalidateQueries({ queryKey: ["session"] });
      })
      .catch((e: Error) => toast({ text: e.message, tone: "bad" }));
}

export const nameOf = (u: Pick<AdminUser, "displayName" | "email">) => u.displayName || u.email;

export function Initials({ u, size = "h-9 w-9" }: { u: Pick<AdminUser, "displayName" | "email">; size?: string }) {
  const n = nameOf(u)
    .split(/[\s@.]+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]!.toUpperCase())
    .join("");
  return <span className={`grid ${size} shrink-0 place-items-center rounded-full bg-surface-sunken text-xs font-semibold text-fg-secondary`}>{n}</span>;
}

/** A short explanation card beside a setting. */
export function Note({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="card space-y-1 p-4">
      <h3 className="text-sm font-semibold">{title}</h3>
      <p className="text-sm text-fg-muted">{children}</p>
    </div>
  );
}

export interface Role {
  id: string;
  name: string;
  blurb: string;
  permissions: Permission[];
  builtin: boolean;
  /** People with it as their role, and groups that give it. */
  people: number;
  groups: number;
}
export interface PermissionGroup {
  group: string;
  permissions: { id: Permission; label: string }[];
}

/** Every role and every permission, grouped the way the role editor shows them. */
export function useRoles() {
  return useQuery({ queryKey: ["admin", "roles"], queryFn: () => api<{ roles: Role[]; permissions: PermissionGroup[] }>("/api/admin/roles"), staleTime: 30_000 });
}

/** A role's name from its id, falling back to the id. */
export function useRoleName() {
  const q = useRoles();
  return (id: string) => q.data?.roles.find((r) => r.id === id)?.name ?? id;
}
