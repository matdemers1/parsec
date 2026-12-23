import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, type ReactNode } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { Icon } from "../../components/Layout.tsx";
import { Check, dialogOpen } from "../../components/dialog.tsx";
import type { Do } from "../../lib/adminCommands.ts";
import { api, type AdminUser } from "../../lib/api.ts";
import { useToast } from "../../lib/toast.tsx";
import { isAdminPermission, type Permission } from "../../../../src/shared/access.ts";

/** Pieces every Admin page uses (PARSEC-P-34…P-36, T-46.3): dense tables with their actions on each row. */

/** Run an admin call, say how it went, and refresh what Admin shows. */
export function useAdminAction() {
  const qc = useQueryClient();
  const toast = useToast();
  return (fn: () => Promise<unknown>, done: string) =>
    fn()
      .then(() => {
        toast({ text: done, tone: "good" });
      })
      .catch((e: Error) => toast({ text: e.message, tone: "bad" }))
      .finally(() => {
        void qc.invalidateQueries({ queryKey: ["admin"] });
        void qc.invalidateQueries({ queryKey: ["session"] });
      });
}

/** What a group action couldn't do, and why, one line each. */
export interface Outcome {
  done: string;
  refused: { name: string; why: string }[];
}

/**
 * The same thing for several people, one after another: each is its own call, so the server checks and logs each on its
 * own. One that can't be done doesn't stop the rest; the outcome says who and why.
 */
export function useForEach() {
  const qc = useQueryClient();
  return async <T,>(rows: T[], name: (r: T) => string, run: (r: T) => Promise<unknown>, done: (n: number) => string): Promise<Outcome> => {
    const refused: Outcome["refused"] = [];
    for (const r of rows) await run(r).catch((e: Error) => refused.push({ name: name(r), why: e.message }));
    void qc.invalidateQueries({ queryKey: ["admin"] });
    void qc.invalidateQueries({ queryKey: ["session"] });
    return { done: done(rows.length - refused.length), refused };
  };
}

export function OutcomeBar({ o, onClose }: { o: Outcome; onClose: () => void }) {
  return (
    <div role="status" className="card flex items-start gap-3 px-3.5 py-2.5 text-[13px]">
      <Icon name={o.refused.length ? "notice" : "check"} className={`mt-0.5 h-4 w-4 shrink-0 ${o.refused.length ? "text-status-warn" : "text-status-good"}`} />
      <div className="min-w-0 flex-1">
        <span className="font-semibold">{o.done}</span>
        {o.refused.map((r) => (
          <div key={r.name} className="text-fg-secondary">
            Not {r.name}: {r.why}.
          </div>
        ))}
      </div>
      <button className="btn-quiet btn-sm -my-0.5" onClick={onClose}>
        OK
      </button>
    </div>
  );
}

export const nameOf = (u: Pick<AdminUser, "displayName" | "email">) => u.displayName || u.email;
export const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
export const list = (xs: string[]) => (xs.length < 2 ? (xs[0] ?? "") : `${xs.slice(0, -1).join(", ")} and ${xs[xs.length - 1]}`);

/** Someone's name with their email beside it. */
export function Who({ name, email, children }: { name: string; email?: string; children?: ReactNode }) {
  return (
    <span className="min-w-0">
      <span className="font-semibold text-fg">{name}</span>
      {email && email !== name && <span className="text-fg-muted"> {email}</span>}
      {children}
    </span>
  );
}

/** Run what ⌘K or a link asked this page for, once (Do in lib/adminCommands.ts). */
export function useDo(ready: boolean, run: (d: Do) => void) {
  const loc = useLocation();
  const nav = useNavigate();
  const asked = (loc.state as Do | null)?.do ? (loc.state as Do) : null;
  const ran = useRef<string | null>(null);
  useEffect(() => {
    if (!ready || !asked || ran.current === loc.key) return;
    ran.current = loc.key;
    nav({ pathname: loc.pathname, search: loc.search, hash: loc.hash }, { replace: true, state: null });
    run(asked);
  }, [ready, asked, loc.key]);
}

/** Single keys for a list, while nothing is being typed and no dialog is open. */
export function useKeys(keys: Record<string, () => void>) {
  const now = useRef(keys);
  now.current = keys;
  useEffect(() => {
    const on = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey || dialogOpen()) return;
      if ((e.target as HTMLElement | null)?.closest?.("input:not([type=checkbox]), textarea, select, [contenteditable=true], [role=menu]")) return;
      const run = now.current[e.key.toLowerCase()];
      if (!run) return;
      e.preventDefault();
      run();
    };
    document.addEventListener("keydown", on);
    return () => document.removeEventListener("keydown", on);
  }, []);
}

export function Key({ children }: { children: ReactNode }) {
  return <kbd className="inline-grid h-[18px] min-w-[18px] place-items-center rounded border border-edge-strong px-1 font-sans text-[11px] font-semibold leading-none text-fg-muted">{children}</kbd>;
}

/** The small search field over a table. */
export function Find({ value, onChange, label, placeholder = label, className = "w-full sm:w-[230px]", mono }: { value: string; onChange: (v: string) => void; label: string; placeholder?: string; className?: string; mono?: boolean }) {
  return (
    <div className={`relative ${className}`}>
      <Icon name="search" className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-fg-muted" />
      <input className={`input input-sm pl-8 ${mono ? "font-mono" : ""}`} type="search" maxLength={100} placeholder={placeholder} aria-label={label} value={value} onChange={(e) => onChange(e.target.value)} />
    </div>
  );
}

/** A small select. A value that isn't one of the choices (set before, or through the API) is offered as itself. */
export function Pick({ label, value, onChange, options, other, disabled, className = "w-auto max-w-[180px]" }: { label: string; value: string; onChange: (v: string) => void; options: (readonly [value: string, label: string])[]; other?: (v: string) => string; disabled?: boolean; className?: string }) {
  return (
    <select className={`input input-sm ${className}`} aria-label={label} value={value} disabled={disabled} onChange={(e) => onChange(e.target.value)}>
      {!options.some(([v]) => v === value) && <option value={value}>{other ? other(value) : value}</option>}
      {options.map(([v, l]) => (
        <option key={v} value={v}>
          {l}
        </option>
      ))}
    </select>
  );
}

/** Days from the browser's own clock, as headings: "Today", "Yesterday", "Friday, December 19". */
export function dayName(iso: string): string {
  const d = new Date(iso), now = new Date();
  const day = (x: Date) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const back = Math.round((day(now) - day(d)) / 86_400_000);
  return back === 0 ? "Today" : back === 1 ? "Yesterday" : d.toLocaleDateString(undefined, { weekday: "long", month: "long", day: "numeric", ...(d.getFullYear() === now.getFullYear() ? {} : { year: "numeric" }) });
}
export const timeOf = (iso: string) => new Date(iso).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
export const when = (iso: string) => new Date(iso).toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
export const bytes = (b: number | null | undefined) => (b == null ? "unknown" : b >= 1024 ** 3 ? `${(b / 1024 ** 3).toFixed(b >= 10 * 1024 ** 3 ? 0 : 1)} GB` : b >= 1024 ** 2 ? `${Math.round(b / 1024 ** 2)} MB` : b ? `${Math.max(1, Math.round(b / 1024))} KB` : "0");

// ---------- tables ----------

/** A titled block of rows. */
export function Block({ title, n, right, id, children, className = "" }: { title: ReactNode; n?: ReactNode; right?: ReactNode; id?: string; children?: ReactNode; className?: string }) {
  return (
    <section id={id} className={`card scroll-mt-20 overflow-hidden ${className}`} aria-label={typeof title === "string" ? title : undefined}>
      <Bar title={title} n={n} right={right} />
      {children}
    </section>
  );
}

export function Bar({ title, n, right }: { title: ReactNode; n?: ReactNode; right?: ReactNode }) {
  return (
    <div className="flex min-h-[36px] flex-wrap items-center gap-x-2 gap-y-1 bg-surface-sunken px-3.5 py-1">
      <h2 className="text-[13px] font-semibold">{title}</h2>
      {n !== undefined && n !== null && <span className="tabular text-xs text-fg-muted">{n}</span>}
      {right && <div className="ml-auto flex flex-wrap items-center gap-1.5 text-xs text-fg-muted">{right}</div>}
    </div>
  );
}

export interface Col<T> {
  head: ReactNode;
  cell: (row: T) => ReactNode;
  /** Only from this width of window. */
  from?: "md" | "lg" | "xl";
  /** On a phone: the row's name, its buttons, or gone. Otherwise a small labelled fact. */
  phone?: "title" | "actions" | "note" | "hide";
  right?: boolean;
  className?: string;
}
const FROM = { md: "hidden md:table-cell", lg: "hidden lg:table-cell", xl: "hidden xl:table-cell" };

/**
 * Rows of facts, 38 px each, with their buttons at the end. On a phone a row is a small card: its name, its facts, then
 * the buttons. `at` marks the row the keys are on.
 */
export function Rows<T>({ cols, rows, rowKey, label, empty, head = true, fixed, picked, onPick, canPick, at, onRow, open, bad }: { cols: Col<T>[]; rows: T[]; rowKey: (r: T) => string; label: string; empty?: ReactNode; head?: boolean; /** Columns keep the widths in their className, so tables above each other line up. */ fixed?: boolean; picked?: Set<string>; onPick?: (keys: string[], on: boolean) => void; canPick?: (r: T) => boolean; at?: string | null; onRow?: (r: T) => void; open?: string | null; bad?: (r: T) => boolean }) {
  if (!rows.length) return empty ? <p className="px-3.5 py-5 text-[13px] text-fg-muted">{empty}</p> : null;
  const pickable = rows.filter((r) => !canPick || canPick(r)).map(rowKey);
  const all = pickable.length > 0 && pickable.every((k) => picked?.has(k));
  const tone = (k: string) => (picked?.has(k) || open === k ? "bg-surface-control" : onRow ? "hover:bg-surface-sunken" : "");
  // The row opens from its own space, not from the buttons and fields in it.
  const press = (r: T) => (e: React.MouseEvent) => !(e.target as HTMLElement).closest("button, a, input, select, label") && onRow!(r);
  const box = (r: T, k: string) => (!canPick || canPick(r) ? <Check checked={!!picked?.has(k)} onChange={(v) => onPick!([k], v)} label="Pick this row" hideLabel /> : null);
  const main = cols.find((c) => c.phone === "title") ?? cols[0];
  const acts = cols.find((c) => c.phone === "actions");
  return (
    <>
      <div className="hidden overflow-x-auto sm:block">
        <table className={`w-full text-[13px] ${fixed ? "table-fixed" : ""}`} aria-label={label}>
          {fixed && (
            <colgroup>
              {onPick && <col className="w-9" />}
              {cols.map((c, i) => (
                <col key={i} className={c.className} />
              ))}
            </colgroup>
          )}
          <thead className={head ? "" : "sr-only"}>
            <tr className="border-b border-edge text-left text-xs text-fg-muted">
              {onPick && (
                <th scope="col" className="w-9 py-1.5 pl-3.5">
                  <Check checked={all} onChange={(v) => onPick(pickable, v)} label="Pick them all" hideLabel />
                </th>
              )}
              {cols.map((c, i) => (
                <th key={i} scope="col" className={`whitespace-nowrap px-2 py-1.5 font-medium first:pl-3.5 last:pr-3.5 ${c.right ? "text-right" : ""} ${c.from ? FROM[c.from] : ""}`}>
                  {c.head || <span className="sr-only">{i === cols.length - 1 ? "Actions" : "What"}</span>}
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-edge">
            {rows.map((r) => {
              const k = rowKey(r);
              return (
                <tr key={k} data-row={k} onClick={onRow && press(r)} className={`h-[38px] ${onRow ? "cursor-pointer" : ""} ${tone(k)} ${at === k ? "shadow-[inset_3px_0_0_rgb(var(--accent-teal))]" : bad?.(r) ? "shadow-[inset_3px_0_0_rgb(var(--status-warn))]" : ""}`}>
                  {onPick && <td className="w-9 py-1 pl-3.5">{box(r, k)}</td>}
                  {cols.map((c, i) => (
                    <td key={i} className={`px-2 py-1 text-fg-secondary first:pl-3.5 last:pr-3.5 ${c.right ? "text-right" : ""} ${c.from ? FROM[c.from] : ""} ${c.className ?? ""}`}>
                      {c.cell(r)}
                    </td>
                  ))}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <ul className="divide-y divide-edge sm:hidden" aria-label={label}>
        {rows.map((r) => {
          const k = rowKey(r);
          return (
            <li key={k} data-row={k} className={`flex gap-3 px-3.5 py-3 text-sm ${tone(k)}`} onClick={onRow && press(r)}>
              {onPick && <div className="pt-0.5">{box(r, k)}</div>}
              <div className="min-w-0 flex-1 space-y-2">
                <div className="break-words">{main.cell(r)}</div>
                <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-[13px] text-fg-secondary">
                  {cols
                    .filter((c) => c !== main && c !== acts && c.phone !== "hide")
                    .map((c, i) => (
                      <span key={i} className={c.phone === "note" ? "basis-full" : "inline-flex items-center gap-1.5"}>
                        {c.phone !== "note" && c.head && <span className="text-fg-muted">{c.head}</span>}
                        {c.cell(r)}
                      </span>
                    ))}
                </div>
                {acts && <div className="flex flex-wrap gap-2 [&>div]:justify-start">{acts.cell(r)}</div>}
              </div>
            </li>
          );
        })}
      </ul>
    </>
  );
}

/** A row's buttons, at its end. */
export const Acts = ({ children }: { children: ReactNode }) => <div className="flex items-center justify-end gap-1.5">{children}</div>;

/** One fact on a line: what it is, and what it says. */
export function Fact({ k, children, tone }: { k: ReactNode; children: ReactNode; tone?: "good" | "warn" | "bad" }) {
  return (
    <div className="flex min-h-[27px] items-center justify-between gap-3 text-[13px]">
      <span className="min-w-0 truncate text-fg-secondary">{k}</span>
      <span className={`max-w-[65%] truncate text-right font-medium ${tone === "good" ? "text-status-good" : tone === "warn" ? "text-status-warn" : tone === "bad" ? "text-status-bad" : ""}`}>{children}</span>
    </div>
  );
}

// ---------- roles ----------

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
export const holdsAdmin = (r?: Role) => !!r?.permissions.some(isAdminPermission);

/** Every role and every permission, grouped the way the role editor shows them. */
export function useRoles() {
  return useQuery({ queryKey: ["admin", "roles"], queryFn: () => api<{ roles: Role[]; permissions: PermissionGroup[] }>("/api/admin/roles"), staleTime: 30_000 });
}
