import { useQuery } from "@tanstack/react-query";
import { useEffect, useMemo, useRef, useState } from "react";
import { Link, Navigate, NavLink, Outlet, useLocation, useNavigate } from "react-router-dom";
import { api, type ProjectInfo, type ProjectListItem } from "../lib/api.ts";
import { useProject } from "../lib/project.tsx";
import { projectColour, projectTint } from "../lib/projectColour.ts";
import { useSession, useSignOut } from "../lib/session.tsx";
import { useTheme, type Theme } from "../lib/theme.ts";

/** The Parsec mark: a spool on a teal tile. Fixed colours, the same in both themes (PARSEC-T-16.1). */
export function Logo({ className = "" }: { className?: string }) {
  return (
    <svg viewBox="0 0 64 64" className={className} aria-hidden>
      <rect width="64" height="64" rx="16" fill="#0F766E" />
      <circle cx="32" cy="35" r="14" fill="none" stroke="#FFFFFF" strokeWidth="5" />
      <rect x="26" y="14" width="12" height="7" rx="2" fill="#FDBA74" />
      <circle cx="32" cy="35" r="4" fill="#FFFFFF" />
    </svg>
  );
}

export type IconName =
  | "home"
  | "projects"
  | "schedule"
  | "printer"
  | "filament"
  | "library"
  | "inbox"
  | "settings"
  | "search"
  | "import"
  | "share"
  | "alert"
  | "clock"
  | "cart"
  | "pause"
  | "check"
  | "plus"
  | "grip"
  | "archive"
  | "restore"
  | "play"
  | "hand"
  | "swap"
  | "drop"
  | "signout"
  | "signin"
  | "menu"
  | "close"
  | "collapse"
  | "moon"
  | "sun"
  | "monitor"
  | "chevron";

/** Line icons on a 24-unit grid, drawn in the text colour. */
export function Icon({ name, className = "h-5 w-5" }: { name: IconName; className?: string }) {
  const paths: Record<IconName, React.ReactNode> = {
    home: <path d="M3 11 12 4l9 7M5 10v10h5v-6h4v6h5V10" />,
    projects: <path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7Z" />,
    schedule: (
      <>
        <rect x="3" y="5" width="18" height="16" rx="2" />
        <path d="M3 10h18M8 3v4M16 3v4" />
      </>
    ),
    printer: (
      <>
        <path d="M6 9V3h12v6M6 18H4a1 1 0 0 1-1-1v-6a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2v6a1 1 0 0 1-1 1h-2" />
        <rect x="6" y="14" width="12" height="7" rx="1" />
      </>
    ),
    filament: (
      <>
        <circle cx="12" cy="12" r="9" />
        <circle cx="12" cy="12" r="3" />
        <path d="M12 3v6M12 15v6" />
      </>
    ),
    library: <path d="M4 4h4v16H4zM10 4h4v16h-4zM16.5 4.5l3.8 1-3.9 14.5-3.8-1" />,
    inbox: <path d="M3 13h5l1.5 3h5L16 13h5M5 5h14l2 8v6a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1v-6l2-8Z" />,
    settings: (
      <>
        <circle cx="12" cy="12" r="3" />
        <path d="M12 2v3M12 19v3M2 12h3M19 12h3M4.9 4.9 7 7M17 17l2.1 2.1M4.9 19.1 7 17M17 7l2.1-2.1" />
      </>
    ),
    search: (
      <>
        <circle cx="11" cy="11" r="7" />
        <path d="m20 20-3.5-3.5" />
      </>
    ),
    import: <path d="M12 15V3M7 8l5-5 5 5M4 17v2a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-2" />,
    share: (
      <>
        <circle cx="18" cy="5" r="2.5" />
        <circle cx="6" cy="12" r="2.5" />
        <circle cx="18" cy="19" r="2.5" />
        <path d="m8.3 10.8 7.4-4.4M8.3 13.2l7.4 4.4" />
      </>
    ),
    signout: <path d="M10 4H5a1 1 0 0 0-1 1v14a1 1 0 0 0 1 1h5M15 8l4 4-4 4M19 12H9" />,
    signin: <path d="M14 4h5a1 1 0 0 1 1 1v14a1 1 0 0 1-1 1h-5M9 8l4 4-4 4M13 12H3" />,
    menu: <path d="M4 6h16M4 12h16M4 18h16" />,
    close: <path d="M6 6l12 12M18 6 6 18" />,
    collapse: <path d="M11 6l-6 6 6 6M19 6l-6 6 6 6" />,
    moon: <path d="M20 14.5A8 8 0 1 1 9.5 4a6.5 6.5 0 0 0 10.5 10.5Z" />,
    sun: (
      <>
        <circle cx="12" cy="12" r="4" />
        <path d="M12 2v2M12 20v2M2 12h2M20 12h2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4" />
      </>
    ),
    monitor: (
      <>
        <rect x="3" y="4" width="18" height="12" rx="2" />
        <path d="M8 20h8M12 16v4" />
      </>
    ),
    chevron: <path d="m9 6 6 6-6 6" />,
    alert: (
      <>
        <path d="M12 3 2 20h20L12 3Z" />
        <path d="M12 10v4M12 17h.01" />
      </>
    ),
    clock: (
      <>
        <circle cx="12" cy="12" r="9" />
        <path d="M12 7v5l3 2" />
      </>
    ),
    cart: (
      <>
        <path d="M3 4h2l2.4 11h11L21 7H6.2" />
        <circle cx="9" cy="20" r="1.3" />
        <circle cx="18" cy="20" r="1.3" />
      </>
    ),
    pause: (
      <>
        <rect x="6" y="5" width="4" height="14" rx="1" />
        <rect x="14" y="5" width="4" height="14" rx="1" />
      </>
    ),
    check: <path d="m5 12 5 5 9-10" />,
    plus: <path d="M12 5v14M5 12h14" />,
    grip: (
      <>
        <circle cx="9" cy="6" r="1" />
        <circle cx="15" cy="6" r="1" />
        <circle cx="9" cy="12" r="1" />
        <circle cx="15" cy="12" r="1" />
        <circle cx="9" cy="18" r="1" />
        <circle cx="15" cy="18" r="1" />
      </>
    ),
    archive: (
      <>
        <rect x="3" y="4" width="18" height="5" rx="1" />
        <path d="M5 9v10a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1V9M10 13h4" />
      </>
    ),
    restore: <path d="M3 12a9 9 0 1 0 3-6.7L3 8M3 3v5h5" />,
    play: <path d="M7 4v16l13-8L7 4Z" />,
    hand: <path d="M8 13V5.5a1.5 1.5 0 0 1 3 0V12M11 11V4.5a1.5 1.5 0 0 1 3 0V12M14 11.5V6a1.5 1.5 0 0 1 3 0v7c0 4-2.5 7-6 7s-5-2-6.5-4.5L3 12.5a1.5 1.5 0 0 1 2.5-1.5L8 13" />,
    swap: <path d="M7 4 3 8l4 4M3 8h14M17 20l4-4-4-4M21 16H7" />,
    drop: <path d="M12 3s6 6.5 6 11a6 6 0 0 1-12 0c0-4.5 6-11 6-11Z" />,
  };
  return (
    <svg viewBox="0 0 24 24" className={className} fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      {paths[name]}
    </svg>
  );
}

/** Projects you can open: yours (with a role) and public ones. */
export function useProjects() {
  const { signedIn } = useSession();
  return useQuery({
    queryKey: ["projects", signedIn],
    queryFn: () => api<ProjectListItem[]>("/api/projects"),
    staleTime: 60_000,
  });
}

/** Dark (the default), Light or Auto. In the rail it cycles through them with one button. */
function ThemeSwitch({ rail }: { rail: boolean }) {
  const [theme, setTheme] = useTheme();
  const opts: { id: Theme; label: string; icon: IconName }[] = [
    { id: "dark", label: "Dark", icon: "moon" },
    { id: "light", label: "Light", icon: "sun" },
    { id: "auto", label: "Auto", icon: "monitor" },
  ];
  if (rail) {
    const i = opts.findIndex((o) => o.id === theme);
    const next = opts[(i + 1) % opts.length];
    return (
      <button
        className="mx-auto grid h-10 w-10 place-items-center rounded-lg text-fg-muted hover:bg-surface-sunken hover:text-fg"
        onClick={() => setTheme(next.id)}
        title={`Theme: ${opts[i].label}. Switch to ${next.label}`}
        aria-label={`Theme: ${opts[i].label}. Switch to ${next.label}`}
      >
        <Icon name={opts[i].icon} />
      </button>
    );
  }
  return (
    <div className="px-1 pb-1">
      <div className="label px-2 pb-1">Theme</div>
      <div className="flex gap-0.5 rounded-lg bg-surface-control p-0.5" role="radiogroup" aria-label="Theme">
        {opts.map((o) => (
          <button
            key={o.id}
            role="radio"
            aria-checked={theme === o.id}
            onClick={() => setTheme(o.id)}
            className={`flex flex-1 items-center justify-center gap-1.5 rounded-md py-1.5 text-xs font-medium ${theme === o.id ? "bg-surface-raised text-fg shadow-sm" : "text-fg-muted hover:text-fg"}`}
          >
            <Icon name={o.icon} className="h-3.5 w-3.5" />
            {o.label}
          </button>
        ))}
      </div>
    </div>
  );
}

type NavItem = { to: string; label: string; icon: IconName; end?: boolean };

/** The workshop's pages, the same on every screen (PARSEC-T-16.2). */
function workspaceNav(hasLibrary: boolean): NavItem[] {
  return [
    { to: "/", label: "Home", icon: "home", end: true },
    { to: "/projects", label: "Projects", icon: "projects" },
    { to: "/schedule", label: "Schedule", icon: "schedule" },
    { to: "/printers", label: "Printers", icon: "printer" },
    { to: "/filament", label: "Filament", icon: "filament" },
    ...(hasLibrary ? [{ to: "/library", label: "Library", icon: "library" as const }] : []),
    { to: "/dropoffs", label: "Drop-offs", icon: "inbox" },
  ];
}

const RAIL_KEY = "parsec.sidebar.rail";
function readRail() {
  try {
    return localStorage.getItem(RAIL_KEY) === "1";
  } catch {
    return false;
  }
}

/**
 * The sidebar: the workshop's pages, then your projects, then theme and settings. At 1024 px and wider it sits beside
 * the page, 240 px or a 64 px strip of icons; narrower, it's a drawer behind the menu button.
 */
function Sidebar({ rail, onRail, drawer, onClose }: { rail: boolean; onRail?: () => void; drawer?: boolean; onClose?: () => void }) {
  const signOut = useSignOut();
  const { slug } = useProject();
  const libs = useQuery({
    queryKey: ["libraries"],
    queryFn: () => api<unknown[]>("/api/libraries"),
    staleTime: 5 * 60_000,
  });
  const projects = (useProjects().data ?? []).filter((p) => p.role && !p.archivedAt);
  const row = (active: boolean) =>
    `flex min-h-[38px] items-center gap-3 rounded-lg text-sm ${rail ? "justify-center px-0" : "px-3"} ${active ? "bg-surface-sunken font-medium text-fg" : "text-fg-secondary hover:bg-surface-sunken/60 hover:text-fg"}`;
  return (
    <div className="flex h-full flex-col gap-3 p-3">
      <div className={`flex items-center ${rail ? "flex-col gap-2" : "gap-2"}`}>
        <Link to="/" className="flex min-w-0 flex-1 items-center gap-2.5 px-1 py-1" aria-label="Parsec home">
          <Logo className="h-7 w-7 shrink-0" />
          {!rail && <span className="text-lg font-semibold tracking-tight">Parsec</span>}
        </Link>
        {drawer ? (
          <button className="grid h-10 w-10 shrink-0 place-items-center rounded-lg border border-edge text-fg-secondary hover:bg-surface-sunken" onClick={onClose} aria-label="Close the menu">
            <Icon name="close" />
          </button>
        ) : (
          <button
            className="grid h-8 w-8 place-items-center rounded-lg text-fg-muted hover:bg-surface-sunken hover:text-fg"
            onClick={onRail}
            aria-label={rail ? "Widen the sidebar" : "Narrow the sidebar to icons"}
            title={rail ? "Widen" : "Narrow to icons"}
          >
            <Icon name="collapse" className={`h-4 w-4 transition-transform ${rail ? "rotate-180" : ""}`} />
          </button>
        )}
      </div>
      <nav className="-mx-1 flex-1 space-y-4 overflow-y-auto px-1" aria-label="Pages">
        <div className="space-y-0.5">
          {workspaceNav((libs.data?.length ?? 0) > 0).map((n) => (
            <NavLink key={n.to} to={n.to} end={n.end} title={rail ? n.label : undefined} aria-label={rail ? n.label : undefined} className={({ isActive }) => `group ${row(isActive)}`}>
              {({ isActive }) => (
                <>
                  <span className={isActive ? "text-accent-teal" : "text-fg-muted group-hover:text-fg"}>
                    <Icon name={n.icon} className="h-[18px] w-[18px]" />
                  </span>
                  {!rail && <span className="truncate">{n.label}</span>}
                </>
              )}
            </NavLink>
          ))}
        </div>
        {projects.length > 0 && (
          <div className="space-y-0.5">
            {rail ? <div className="mx-3 border-t border-edge" /> : <div className="label px-3 pb-1">Your projects</div>}
            {projects.map((p) => (
              <Link
                key={p.id}
                to={`/p/${p.slug}`}
                title={rail ? p.name : undefined}
                aria-label={rail ? p.name : undefined}
                aria-current={slug === p.slug ? "page" : undefined}
                className={row(slug === p.slug)}
              >
                <span className="grid h-[18px] w-[18px] shrink-0 place-items-center rounded-[5px]" style={{ background: projectTint(p.id, 0.18) }}>
                  <span className="h-1.5 w-1.5 rounded-full" style={{ background: projectColour(p.id) }} />
                </span>
                {!rail && <span className="truncate">{p.name}</span>}
              </Link>
            ))}
          </div>
        )}
      </nav>
      <div className="space-y-1 border-t border-edge pt-2">
        <ThemeSwitch rail={rail} />
        <NavLink to="/account" title={rail ? "Settings" : undefined} aria-label={rail ? "Settings" : undefined} className={({ isActive }) => row(isActive)}>
          <Icon name="settings" className="h-[18px] w-[18px]" />
          {!rail && "Settings"}
        </NavLink>
        <button className={`w-full ${row(false)}`} onClick={signOut} title={rail ? "Sign out" : undefined} aria-label={rail ? "Sign out" : undefined}>
          <Icon name="signout" className="h-[18px] w-[18px]" />
          {!rail && "Sign out"}
        </button>
      </div>
    </div>
  );
}

type Jump = { label: string; hint: string; to: string; colour?: string };

/** Jump to any page or project from the keyboard (⌘K / Ctrl-K). Full-text search over parts and plates comes later. */
function JumpTo() {
  const nav = useNavigate();
  const projects = (useProjects().data ?? []).filter((p) => p.role && !p.archivedAt);
  const libs = useQuery({
    queryKey: ["libraries"],
    queryFn: () => api<unknown[]>("/api/libraries"),
    staleTime: 5 * 60_000,
  });
  const [q, setQ] = useState("");
  const [open, setOpen] = useState(false);
  const [sel, setSel] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        input.current?.focus();
      }
    };
    document.addEventListener("keydown", key);
    return () => document.removeEventListener("keydown", key);
  }, []);
  const items = useMemo(() => {
    const pages: Jump[] = [...workspaceNav((libs.data?.length ?? 0) > 0), { to: "/account", label: "Settings", icon: "settings" as const }].map((n) => ({ label: n.label, hint: "Page", to: n.to }));
    const tabs: [string, string][] = [
      ["Plates", "/queues"],
      ["Parts", "/parts"],
      ["Filament", "/stock"],
      ["Activity", "/log"],
      ["Settings", "/settings"],
    ];
    const proj: Jump[] = projects.flatMap((p) => [
      {
        label: p.name,
        hint: "Project",
        to: `/p/${p.slug}`,
        colour: projectColour(p.id),
      },
      ...tabs.map(([l, t]) => ({
        label: `${p.name} › ${l}`,
        hint: "",
        to: `/p/${p.slug}${t}`,
        colour: projectColour(p.id),
      })),
    ]);
    const s = q.trim().toLowerCase();
    const all = [...proj, ...pages];
    return (s ? all.filter((x) => x.label.toLowerCase().includes(s)) : all.filter((x) => x.hint)).slice(0, 9);
  }, [q, projects, libs.data]);
  useEffect(() => setSel(0), [q]);
  const go = (to: string) => {
    nav(to);
    setQ("");
    setOpen(false);
    input.current?.blur();
  };
  return (
    <div className="relative w-full max-w-md">
      <label className="flex items-center gap-2 rounded-lg border border-edge bg-surface-sunken px-3 py-1.5 text-fg-muted focus-within:border-accent-teal">
        <Icon name="search" className="h-4 w-4 shrink-0" />
        <input
          ref={input}
          value={q}
          onChange={(e) => setQ(e.target.value)}
          onFocus={() => setOpen(true)}
          onBlur={() => setTimeout(() => setOpen(false), 120)}
          onKeyDown={(e) => {
            if (e.key === "ArrowDown") {
              e.preventDefault();
              setSel((i) => Math.min(i + 1, items.length - 1));
            } else if (e.key === "ArrowUp") {
              e.preventDefault();
              setSel((i) => Math.max(i - 1, 0));
            } else if (e.key === "Enter" && items[sel]) go(items[sel].to);
            else if (e.key === "Escape") input.current?.blur();
          }}
          placeholder="Jump to a project or page…"
          aria-label="Jump to a project or page"
          className="min-w-0 flex-1 bg-transparent text-sm text-fg placeholder:text-fg-muted focus:outline-none"
        />
        <kbd className="hidden font-mono text-[11px] text-fg-muted sm:block">⌘K</kbd>
      </label>
      {open && items.length > 0 && (
        <ul className="absolute left-0 right-0 top-full z-50 mt-1 overflow-hidden rounded-xl border border-edge bg-surface-raised py-1 shadow-xl" role="listbox">
          {items.map((it, i) => (
            <li key={it.to} role="option" aria-selected={i === sel}>
              <button
                onMouseDown={(e) => {
                  e.preventDefault();
                  go(it.to);
                }}
                onMouseEnter={() => setSel(i)}
                className={`flex w-full items-center gap-2.5 px-3 py-2 text-left text-sm ${i === sel ? "bg-surface-sunken text-fg" : "text-fg-secondary"}`}
              >
                {it.colour ? <span className="h-2 w-2 shrink-0 rounded-full" style={{ background: it.colour }} /> : <span className="h-2 w-2 shrink-0" />}
                <span className="min-w-0 flex-1 truncate">{it.label}</span>
                {it.hint && <span className="text-xs text-fg-muted">{it.hint}</span>}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function initials(s: string) {
  const parts = s
    .replace(/@.*/, "")
    .split(/[\s._-]+/)
    .filter(Boolean);
  return ((parts[0]?.[0] ?? "") + (parts[1]?.[0] ?? "")).toUpperCase() || "·";
}

/** Signed in: sidebar, top bar with jump-to, and the page. */
function AppShell() {
  const { session } = useSession();
  const loc = useLocation();
  const [rail, setRail] = useState(readRail);
  const [drawer, setDrawer] = useState(false);
  const toggleRail = () =>
    setRail((r) => {
      try {
        localStorage.setItem(RAIL_KEY, r ? "0" : "1");
      } catch {
        // A private window: the choice lasts until reload.
      }
      return !r;
    });
  useEffect(() => setDrawer(false), [loc.pathname]);
  useEffect(() => {
    if (!drawer) return;
    const esc = (e: KeyboardEvent) => e.key === "Escape" && setDrawer(false);
    document.addEventListener("keydown", esc);
    const was = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.removeEventListener("keydown", esc);
      document.body.style.overflow = was;
    };
  }, [drawer]);
  const name = session?.user?.displayName || session?.user?.email || "";
  return (
    <div className="min-h-screen lg:flex">
      <aside className={`sticky top-0 z-30 hidden h-screen shrink-0 border-r border-edge bg-surface-raised lg:block ${rail ? "w-16" : "w-60"}`}>
        <Sidebar rail={rail} onRail={toggleRail} />
      </aside>
      {drawer && (
        <div className="fixed inset-0 z-50 lg:hidden" role="dialog" aria-modal="true" aria-label="Menu">
          <button className="absolute inset-0 bg-black/50" onClick={() => setDrawer(false)} aria-label="Close the menu" tabIndex={-1} />
          <div className="absolute inset-y-0 left-0 w-full border-r border-edge bg-surface-raised md:w-72">
            <Sidebar rail={false} drawer onClose={() => setDrawer(false)} />
          </div>
        </div>
      )}
      <div className="min-w-0 flex-1 pb-16">
        <header className="sticky top-0 z-40 flex items-center gap-3 border-b border-edge bg-surface-raised/90 px-3 py-2.5 backdrop-blur lg:px-8">
          <button
            className="grid h-9 w-9 shrink-0 place-items-center rounded-lg border border-edge text-fg-secondary hover:bg-surface-sunken lg:hidden"
            onClick={() => setDrawer(true)}
            aria-label="Open the menu"
            aria-expanded={drawer}
          >
            <Icon name="menu" />
          </button>
          <JumpTo />
          <div className="flex-1" />
          <Link
            to="/account"
            className="grid h-8 w-8 shrink-0 place-items-center rounded-full bg-accent-teal text-xs font-semibold text-fg-on-accent"
            title={session?.user?.email}
            aria-label="Settings"
          >
            {initials(name)}
          </Link>
        </header>
        {session && session.hasPassword && !session.totpEnrolled && (
          <div className="border-b border-status-warn/40 bg-status-warn/10 px-4 py-2 text-center text-sm">
            Two-factor sign-in isn't on yet.{" "}
            <Link className="font-medium text-accent-teal underline" to="/account#security">
              Set up an authenticator
            </Link>
          </div>
        )}
        <main className="mx-auto max-w-6xl px-4 py-6 lg:px-8">
          <Outlet />
        </main>
      </div>
    </div>
  );
}

/** Signed out, on a public project's pages: no workshop, just the project and a way to sign in. */
function PublicShell() {
  const loc = useLocation();
  return (
    <div className="min-h-screen">
      <header className="sticky top-0 z-40 flex items-center gap-3 border-b border-edge bg-surface-raised/90 px-4 py-2.5 backdrop-blur lg:px-8">
        <span className="flex items-center gap-2.5">
          <Logo className="h-7 w-7" />
          <span className="text-lg font-semibold tracking-tight">Parsec</span>
        </span>
        <div className="flex-1" />
        <Link className="btn-ghost min-h-[34px] px-3" to={`/signin?next=${encodeURIComponent(loc.pathname)}`}>
          <Icon name="signin" className="h-4 w-4" />
          Sign in
        </Link>
      </header>
      <main className="mx-auto max-w-6xl px-4 py-6 lg:px-8">
        <Outlet />
      </main>
    </div>
  );
}

/**
 * Every route that isn't the sign-in or a share page. Signed in: the workshop. Signed out: public project pages get
 * a bare frame; anything else (including / , which used to show the freighter) goes to sign-in (owner decision,
 * 5 Dec 2026).
 */
export function Layout() {
  const { signedIn, loading } = useSession();
  const loc = useLocation();
  if (loading) return null;
  if (signedIn) return <AppShell />;
  if (loc.pathname.startsWith("/p/")) return <PublicShell />;
  return <Navigate replace to={loc.pathname === "/" ? "/signin" : `/signin?next=${encodeURIComponent(loc.pathname + loc.search)}`} />;
}

/** The old root paths of the default project (/queues, /plates/12…) now live under /p/<its slug>. */
export function LegacyRedirect() {
  const loc = useLocation();
  const q = useQuery({
    queryKey: ["/api", "project"],
    queryFn: () => api<ProjectInfo>("/api/project"),
    staleTime: 60_000,
    retry: false,
  });
  if (q.isError) return <Navigate replace to="/" />;
  if (!q.data) return null;
  return <Navigate replace to={`/p/${q.data.slug}${loc.pathname}${loc.search}${loc.hash}`} />;
}

/** One project's pages: its header, its tabs, then the page (PARSEC-T-16.2). */
export function ProjectFrame() {
  const { info, to, falcon, canEdit, isOwner, missing } = useProject();
  const { signedIn } = useSession();
  const tabs: { to: string; label: string; end?: boolean }[] = [
    { to: to("/"), label: "Overview", end: true },
    { to: to("/queues"), label: "Plates" },
    falcon ? { to: to("/build"), label: "Build" } : { to: to("/steps"), label: "Steps" },
    { to: to("/parts"), label: "Parts" },
    falcon ? { to: to("/colours"), label: "Colours" } : { to: to("/materials"), label: "Materials" },
    { to: to("/stock"), label: "Filament" },
    { to: to("/log"), label: "Activity" },
    ...(isOwner ? [{ to: to("/settings"), label: "Settings" }] : []),
  ];
  // A missing or private project: no header, and the page's own ProjectGate says so. The wrapper and <Outlet> stay in
  // the same place either way; remounting them restarts the project query's watchers, which refetch, which loops.
  return (
    <div className="space-y-6">
      {!missing && (
        <div className="space-y-4 border-b border-edge">
          {signedIn && (
            <div className="flex items-center gap-1.5 text-sm text-fg-muted">
              <Link to="/projects" className="hover:text-fg">
                Projects
              </Link>
              <Icon name="chevron" className="h-3.5 w-3.5" />
              <span className="truncate text-fg-secondary">{info?.name ?? "…"}</span>
            </div>
          )}
          <div className="flex flex-wrap items-center gap-4">
            <span className="grid h-11 w-11 shrink-0 place-items-center rounded-xl" style={info ? { background: projectTint(info.id, 0.16) } : undefined}>
              {info && <span className="h-3 w-3 rounded-full" style={{ background: projectColour(info.id) }} />}
            </span>
            <div className="min-w-0 flex-1 space-y-1.5">
              <h1 className="text-2xl font-semibold sm:truncate">{info?.name ?? " "}</h1>
              {info && (
                <div className="flex flex-wrap gap-1.5">
                  <span className="chip">{info.materialName}</span>
                  <span className="chip">{info.public ? "Public progress page" : "Private"}</span>
                  {info.role && info.role !== "owner" && <span className="chip">{info.role === "edit" ? "You can edit" : "View only"}</span>}
                </div>
              )}
            </div>
            <div className="flex gap-2">
              {isOwner && (
                <Link className="btn-ghost" to={`${to("/settings")}#dropoffs`}>
                  <Icon name="share" className="h-4 w-4" />
                  Share
                </Link>
              )}
              {canEdit && !falcon && (
                <Link className="btn-primary" to={to("/import")}>
                  <Icon name="import" className="h-4 w-4" />
                  Import files
                </Link>
              )}
            </div>
          </div>
          <nav className="-mb-px flex gap-5 overflow-x-auto" aria-label="Project pages">
            {tabs.map((t) => (
              <NavLink
                key={t.label}
                to={t.to}
                end={t.end}
                className={({ isActive }) => `shrink-0 border-b-2 pb-2.5 text-sm ${isActive ? "border-accent-teal font-medium text-fg" : "border-transparent text-fg-muted hover:text-fg"}`}
              >
                {t.label}
              </NavLink>
            ))}
          </nav>
        </div>
      )}
      <Outlet />
      {falcon && (
        <p className="pt-4 text-xs text-fg-muted">
          A personal build log. Part renders are made from the STL files; no logos or booklet pages are shown publicly. Not affiliated with any toy company or film studio.
        </p>
      )}
    </div>
  );
}

/** Shown in place of a project page when the project is private or doesn't exist. */
export function ProjectGate({ children }: { children: React.ReactNode }) {
  const { missing } = useProject();
  const { signedIn } = useSession();
  const loc = useLocation();
  if (!missing) return <>{children}</>;
  return (
    <div className="card mx-auto max-w-md space-y-3 p-6 text-center">
      <h1 className="text-2xl font-semibold">Nothing to see here</h1>
      <p className="text-sm text-fg-muted">This project doesn't exist, or it's private and you're not a member.</p>
      {!signedIn && (
        <Link className="btn-primary" to={`/signin?next=${encodeURIComponent(loc.pathname)}`}>
          Sign in
        </Link>
      )}
    </div>
  );
}
