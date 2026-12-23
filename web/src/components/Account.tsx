import { useEffect, useRef, useState } from "react";
import { Link, useLocation } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { api, takes, type DropOffLink } from "../lib/api.ts";
import { seesAdmin, useSession, useSignOut } from "../lib/session.tsx";
import { useTheme, type Theme } from "../lib/theme.ts";
import { useUnseen, VERSION } from "../lib/whatsNew.ts";
import { Icon, type IconName } from "./icons.tsx";
import { ReportProblemDialog } from "./ReportProblem.tsx";
import { Count, Segmented } from "./ui.tsx";

/* You: your name at the foot of the sidebar, the menu it opens, and the same as a page on a phone (PARSEC-T-38.3). */

export function initials(s: string) {
  const parts = s
    .replace(/@.*/, "")
    .split(/[\s._-]+/)
    .filter(Boolean);
  return ((parts[0]?.[0] ?? "") + (parts[1]?.[0] ?? "")).toUpperCase() || "·";
}

export function Avatar({ name, className = "h-[30px] w-[30px] text-xs" }: { name: string; className?: string }) {
  return <span className={`grid shrink-0 place-items-center rounded-full bg-surface-control font-bold text-fg ${className}`}>{initials(name)}</span>;
}

/** Dark (the default), Light or Auto. */
export function Look() {
  const [theme, setTheme] = useTheme();
  const opts: { id: Theme; label: string }[] = [
    { id: "dark", label: "Dark" },
    { id: "light", label: "Light" },
    { id: "auto", label: "Auto" },
  ];
  return <Segmented options={opts} value={theme} onChange={setTheme} label="Look" />;
}

export function useWho() {
  const { session, can } = useSession();
  const waiting = (can("admin.users") ? (session?.pendingRequests ?? 0) : 0) + (can("admin.audit") ? (session?.adminAlerts ?? 0) : 0);
  return { name: session?.user?.displayName || session?.user?.email || "", email: session?.user?.email ?? "", role: session?.roleName ?? null, waiting, admin: seesAdmin(can) };
}

type Item = { label: string; icon: IconName; to: string; count?: number; note?: string; dot?: boolean };
function useItems(phone = false): Item[] {
  const { waiting, admin } = useWho();
  const { can } = useSession();
  const unseen = useUnseen();
  const links = useQuery({ queryKey: ["dropoffs"], queryFn: () => api<{ links: DropOffLink[] }>("/api/dropoffs"), staleTime: 5 * 60_000 });
  const n = links.data?.links.filter(takes).length;
  const more: Item[] = phone ? [{ label: "Library", icon: "library", to: "/library" }, ...(can("printers.manage") ? [{ label: "Stats", icon: "stats" as const, to: "/stats" }] : [])] : [];
  return [
    ...(admin ? [{ label: "Admin", icon: "inbox" as const, to: "/admin", count: waiting }] : []),
    ...more,
    ...(phone ? [{ label: "Drop-offs", icon: "dropoff" as const, to: "/dropoffs", note: n ? `${n} ${n === 1 ? "link" : "links"}` : undefined }, { label: "Settings", icon: "settings" as const, to: "/account" }] : [{ label: "Settings", icon: "settings" as const, to: "/account" }, { label: "Drop-offs", icon: "dropoff" as const, to: "/dropoffs", note: n ? `${n} ${n === 1 ? "link" : "links"}` : undefined }]),
    { label: "What's new", icon: "sparkles", to: "/changes", note: VERSION, dot: unseen },
  ];
}

export function AccountButton({ rail }: { rail?: boolean }) {
  const { name, email, role, waiting, admin } = useWho();
  const [open, setOpen] = useState(false);
  const [reporting, setReporting] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const { pathname } = useLocation();
  useEffect(() => setOpen(false), [pathname]);
  useEffect(() => {
    if (!open) return;
    const away = (e: MouseEvent) => !box.current?.contains(e.target as Node) && setOpen(false);
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setOpen(false);
        box.current?.querySelector<HTMLElement>("[aria-haspopup]")?.focus();
      }
    };
    document.addEventListener("mousedown", away);
    document.addEventListener("keydown", key);
    return () => {
      document.removeEventListener("mousedown", away);
      document.removeEventListener("keydown", key);
    };
  }, [open]);
  return (
    <div ref={box} className="relative">
      {open && <AccountMenu name={name} sub={[name !== email && email, role].filter(Boolean).join(", ")} rail={rail} onReport={() => (setOpen(false), setReporting(true))} />}
      <button
        type="button"
        className={`relative flex items-center gap-2.5 rounded-xl text-left hover:bg-surface-sunken ${rail ? "mx-auto p-1.5" : "w-full px-2.5 py-2"}`}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={waiting ? `${name}: settings and admin, ${waiting} waiting` : `${name}: settings${admin ? " and admin" : ""}`}
        onClick={() => setOpen((o) => !o)}
      >
        <Avatar name={name} />
        {!rail && (
          <span className="min-w-0 flex-1">
            <span className="block truncate text-[13px] font-semibold leading-tight">{name}</span>
            <span className="block truncate text-xs text-fg-muted">{admin ? "Settings and admin" : "Settings"}</span>
          </span>
        )}
        {waiting > 0 && <span className={rail ? "absolute right-0.5 top-0.5" : ""}>{rail ? <span className="block h-2.5 w-2.5 rounded-full bg-accent-ginger" /> : <Count n={waiting} />}</span>}
      </button>
      {reporting && <ReportProblemDialog onClose={() => setReporting(false)} />}
    </div>
  );
}

const ROW = "flex min-h-[44px] w-full items-center gap-3 rounded-xl px-3.5 text-left text-[15px] font-medium hover:bg-surface-control focus-visible:bg-surface-control";

function AccountMenu({ name, sub, rail, onReport }: { name: string; sub: string; rail?: boolean; onReport: () => void }) {
  const signOut = useSignOut();
  const items = useItems();
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => box.current?.querySelector<HTMLElement>("[role=menuitem]")?.focus({ preventScroll: true }), []);
  const move = (e: React.KeyboardEvent) => {
    const by = { ArrowDown: 1, ArrowUp: -1 }[e.key];
    if (!by) return;
    e.preventDefault();
    const all = [...(box.current?.querySelectorAll<HTMLElement>("[role=menuitem]") ?? [])];
    all[(all.indexOf(document.activeElement as HTMLElement) + by + all.length) % all.length]?.focus();
  };
  return (
    <div ref={box} role="menu" aria-label="You" onKeyDown={move} className={`absolute bottom-full z-50 mb-2 w-[290px] rounded-[20px] border border-edge bg-surface-sunken p-2 shadow-2xl ${rail ? "left-0" : "left-0"}`}>
      <div className="px-3.5 pb-2 pt-2.5">
        <div className="truncate text-[15px] font-semibold">{name}</div>
        <div className="truncate text-[13px] text-fg-muted">{sub}</div>
      </div>
      {items.map((i) => (
        <Link key={i.to} role="menuitem" to={i.to} className={ROW}>
          <Icon name={i.icon} className="h-[18px] w-[18px] text-fg-secondary" />
          <span className="flex-1">{i.label}</span>
          {i.dot && <span className="h-2 w-2 rounded-full bg-accent-ginger" aria-label="New changes" />}
          {i.note && <span className="text-[13px] font-normal text-fg-muted">{i.note}</span>}
          <Count n={i.count ?? 0} label={`${i.count} waiting`} />
        </Link>
      ))}
      <button type="button" role="menuitem" className={ROW} onClick={onReport}>
        <Icon name="report" className="h-[18px] w-[18px] text-fg-secondary" />
        Report a problem
      </button>
      <div className="flex min-h-[44px] items-center gap-3 px-3.5 text-[15px] font-medium">
        <Icon name="moon" className="h-[18px] w-[18px] text-fg-secondary" />
        <span className="flex-1">Look</span>
        <Look />
      </div>
      <button type="button" role="menuitem" className={ROW} onClick={() => void signOut()}>
        <Icon name="signout" className="h-[18px] w-[18px] text-fg-secondary" />
        Sign out
      </button>
    </div>
  );
}

/** The same on a phone, where there's no sidebar: a page of its own, with the pages the tab bar has no room for. */
export function You() {
  const { name, email, role } = useWho();
  const items = useItems(true);
  const signOut = useSignOut();
  const [reporting, setReporting] = useState(false);
  const row = "flex min-h-[48px] w-full items-center gap-3 px-4 text-left text-[15px] font-medium";
  return (
    <div className="mx-auto max-w-md space-y-4">
      <div className="flex items-center gap-3.5">
        <Avatar name={name} className="h-12 w-12 text-base" />
        <div className="min-w-0">
          <h1 className="truncate text-xl font-semibold">{name}</h1>
          <p className="truncate text-[13px] text-fg-muted">{[name !== email && email, role].filter(Boolean).join(", ")}</p>
        </div>
      </div>
      <div className="card divide-y divide-edge overflow-hidden px-1">
        {items.map((i) => (
          <Link key={i.to} to={i.to} className={row}>
            <Icon name={i.icon} className="h-[18px] w-[18px] text-fg-secondary" />
            <span className="flex-1">{i.label}</span>
            {i.dot && <span className="h-2 w-2 rounded-full bg-accent-ginger" aria-label="New changes" />}
            {i.note && <span className="text-[13px] font-normal text-fg-muted">{i.note}</span>}
            <Count n={i.count ?? 0} label={`${i.count} waiting`} />
            <Icon name="chevron" className="h-4 w-4 text-fg-muted" />
          </Link>
        ))}
        <button type="button" className={row} onClick={() => setReporting(true)}>
          <Icon name="report" className="h-[18px] w-[18px] text-fg-secondary" />
          <span className="flex-1">Report a problem</span>
          <Icon name="chevron" className="h-4 w-4 text-fg-muted" />
        </button>
      </div>
      <div className="flex items-center justify-between px-1">
        <span className="text-[15px] font-medium">Look</span>
        <Look />
      </div>
      <button type="button" className="btn-ghost w-full" onClick={() => void signOut()}>
        Sign out
      </button>
      {reporting && <ReportProblemDialog onClose={() => setReporting(false)} />}
    </div>
  );
}
