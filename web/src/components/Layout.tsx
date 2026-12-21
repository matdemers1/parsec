import { useQuery } from "@tanstack/react-query";
import { useMaterials } from "../lib/materials.ts";
import { useEffect, useMemo, useRef, useState } from "react";
import { Link, Navigate, NavLink, Outlet, useLocation, useNavigate } from "react-router-dom";
import { api, type ProjectInfo, type ProjectListItem } from "../lib/api.ts";
import { useProject } from "../lib/project.tsx";
import { projectColour, projectTint } from "../lib/projectColour.ts";
import { seesAdmin, useSession, useSignOut } from "../lib/session.tsx";
import { TwoStep } from "../pages/Account.tsx";
import { useTheme, type Theme } from "../lib/theme.ts";
import { useUnseen, VERSION } from "../lib/whatsNew.ts";
import { ErrorBoundary, ReportProblemDialog } from "./ReportProblem.tsx";
import { BRAND } from "../lib/brand.ts";
import { LinkTabs } from "./ui.tsx";
import { CheckInBanner, CheckInProvider } from "./CheckIn.tsx";

/** The Parsec mark: a spool on a teal tile. Fixed colours, the same in both themes (PARSEC-T-16.1). A configured brand
 * icon (PARSEC-T-24.4) takes its place. */
export function Logo({ className = "" }: { className?: string }) {
  if (BRAND.logo) return <img src={BRAND.logo} alt="" className={`${className} rounded-[25%] object-contain`} aria-hidden />;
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
  | "stats"
  | "filament"
  | "repeat"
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
  | "chevron"
  | "wifi"
  | "thermo"
  | "fan"
  | "light"
  | "door"
  | "external"
  | "eye"
  | "expand"
  | "stop"
  | "lock"
  | "up"
  | "down"
  | "left"
  | "right"
  | "bell"
  | "cloud"
  | "download";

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
    stats: <path d="M4 20V10M10 20V4M16 20v-7M22 20H2" />,
    filament: (
      <>
        <circle cx="12" cy="12" r="9" />
        <circle cx="12" cy="12" r="3" />
        <path d="M12 3v6M12 15v6" />
      </>
    ),
    library: <path d="M4 4h4v16H4zM10 4h4v16h-4zM16.5 4.5l3.8 1-3.9 14.5-3.8-1" />,
    repeat: <path d="M17 2l4 4-4 4M3 11V9a3 3 0 0 1 3-3h15M7 22l-4-4 4-4M21 13v2a3 3 0 0 1-3 3H3" />,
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
    wifi: <path d="M2 8.5a15 15 0 0 1 20 0M5 12a10 10 0 0 1 14 0M8.5 15.5a5 5 0 0 1 7 0M12 19h.01" />,
    cloud: <path d="M7 18a4.5 4.5 0 0 1-.6-8.96A6 6 0 0 1 18 9a4.5 4.5 0 0 1-.5 9H7Z" />,
    download: <path d="M12 4v11m0 0-4-4m4 4 4-4M5 19h14" />,
    thermo: <path d="M14 14V5a2 2 0 0 0-4 0v9a4 4 0 1 0 4 0Z" />,
    fan: (
      <>
        <circle cx="12" cy="12" r="2" />
        <path d="M12 10c0-4 1-7 4-7 2 0 3 2 2 4l-4 3M14 12c4 0 7 1 7 4 0 2-2 3-4 2l-3-4M12 14c0 4-1 7-4 7-2 0-3-2-2-4l4-3M10 12c-4 0-7-1-7-4 0-2 2-3 4-2l3 4" />
      </>
    ),
    light: <path d="M9 18h6M10 21h4M12 3a6 6 0 0 0-3.5 10.9c.6.5 1 1.2 1 2.1h5c0-.9.4-1.6 1-2.1A6 6 0 0 0 12 3Z" />,
    door: <path d="M5 21V4a1 1 0 0 1 1-1h9l4 3v15M3 21h18M14 12h.01" />,
    external: <path d="M14 4h6v6M20 4l-9 9M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5" />,
    expand: <path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5" />,
    stop: <rect x="6" y="6" width="12" height="12" rx="1.5" />,
    lock: (
      <>
        <rect x="5" y="11" width="14" height="10" rx="2" />
        <path d="M8 11V7a4 4 0 0 1 8 0v4" />
      </>
    ),
    up: <path d="m6 15 6-6 6 6" />,
    down: <path d="m6 9 6 6 6-6" />,
    left: <path d="m15 6-6 6 6 6" />,
    right: <path d="m9 6 6 6-6 6" />,
    bell: <path d="M6 8a6 6 0 1 1 12 0c0 7 3 8 3 8H3s3-1 3-8M10 20a2 2 0 0 0 4 0" />,
    eye: (
      <>
        <path d="M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12Z" />
        <circle cx="12" cy="12" r="3" />
      </>
    ),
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

/** `also`: other paths that light this item up, such as the tabs inside it. */
type NavItem = { to: string; label: string; icon: IconName; end?: boolean; also?: string[] };

/** Whether to show Printers: to roles that run them, and to anyone a printer is shared with (PARSEC-P-19). */
function useSeesPrinters() {
  const { can, session } = useSession();
  const runs = can("printers.manage");
  const q = useQuery({ queryKey: ["printers"], queryFn: () => api<unknown[]>("/api/printers"), staleTime: 5 * 60_000, enabled: !!session?.user && !runs });
  return runs || (q.data?.length ?? 0) > 0;
}

/**
 * The workshop's pages, the same on every screen (PARSEC-T-16.2). Stats is a tab of Printers and Common prints a tab of
 * Library, so the list stays short; their own URLs still work and light up the page they sit under.
 */
function workspaceNav(hasLibrary: boolean, runsPrinters = true, seesPrinters = runsPrinters): NavItem[] {
  return [
    { to: "/", label: "Home", icon: "home", end: true },
    { to: "/projects", label: "Projects", icon: "projects" },
    { to: "/schedule", label: "Schedule", icon: "schedule" },
    // Printers (with Stats) for roles that run them, and for anyone a printer is shared with (PARSEC-P-18, P-19).
    ...(seesPrinters ? ([{ to: "/printers", label: "Printers", icon: "printer", also: ["/stats"] }] as NavItem[]) : []),
    ...(runsPrinters ? ([{ to: "/filament", label: "Filament", icon: "filament" }] as NavItem[]) : []),
    // Library holds model libraries and, for roles that run printers, Common prints.
    ...(hasLibrary || runsPrinters ? ([{ to: hasLibrary ? "/library" : "/common", label: "Library", icon: "library", also: ["/library", "/common"] }] as NavItem[]) : []),
    { to: "/dropoffs", label: "Drop-offs", icon: "inbox" },
  ];
}

/** Printers · Stats, at the top of both pages. */
export function PrintersTabs() {
  return (
    <LinkTabs
      label="Printers sections"
      tabs={[
        { to: "/printers", label: "Printers", end: true },
        { to: "/stats", label: "Stats" },
      ]}
    />
  );
}

/** Library · Common prints, at the top of both pages, each only to those who have it. */
export function LibraryTabs() {
  const { can } = useSession();
  const libs = useQuery({ queryKey: ["libraries"], queryFn: () => api<unknown[]>("/api/libraries"), staleTime: 5 * 60_000 });
  return (
    <LinkTabs
      label="Library sections"
      tabs={[
        ...((libs.data?.length ?? 0) > 0 ? [{ to: "/library", label: "Model libraries" }] : []),
        ...(can("printers.manage") ? [{ to: "/common", label: "Common prints" }] : []),
      ]}
    />
  );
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
 * The sidebar: the workshop's pages, then your projects. Settings, Admin, theme and sign-out live in the account menu. At 1024 px and wider it sits beside
 * the page, 240 px or a 64 px strip of icons; narrower, it's a drawer behind the tab bar's More.
 */
function Sidebar({ rail, onRail, drawer, onClose }: { rail: boolean; onRail?: () => void; drawer?: boolean; onClose?: () => void }) {
  const { can } = useSession();
  const { slug } = useProject();
  const { pathname } = useLocation();
  const seesPrinters = useSeesPrinters();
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
        <Link to="/" className="flex min-w-0 flex-1 items-center gap-2.5 px-1 py-1" aria-label={`${BRAND.name} home`}>
          <Logo className="h-7 w-7 shrink-0" />
          {!rail && <span className="text-lg font-semibold tracking-tight">{BRAND.name}</span>}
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
          {workspaceNav((libs.data?.length ?? 0) > 0, can("printers.manage"), seesPrinters).map((n) => (
            <NavLink
              key={n.to}
              to={n.to}
              end={n.end}
              title={rail ? n.label : undefined}
              aria-label={rail ? n.label : undefined}
              className={({ isActive }) => `group ${row(isActive || !!n.also?.some((a) => pathname.startsWith(a)))}`}
            >
              {({ isActive: exact }) => {
                const isActive = exact || !!n.also?.some((a) => pathname.startsWith(a));
                return (
                  <>
                    <span className={isActive ? "text-accent-teal" : "text-fg-muted group-hover:text-fg"}>
                      <Icon name={n.icon} className="h-[18px] w-[18px]" />
                    </span>
                    {!rail && <span className="truncate">{n.label}</span>}
                  </>
                );
              }}
            </NavLink>
          ))}
        </div>
        {seesAdmin(can) && <AdminLink rail={rail} row={row} />}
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
      <VersionLink rail={rail} />
    </div>
  );
}

/** The version, at the foot of the sidebar: opens What's new, with a dot until this browser has seen this version's changes. */
function VersionLink({ rail }: { rail: boolean }) {
  const unseen = useUnseen();
  const label = unseen ? `${BRAND.name} ${VERSION}: see what's new` : `${BRAND.name} ${VERSION}: what's new`;
  return (
    <Link
      to="/changes"
      title={label}
      aria-label={label}
      className={`flex items-center gap-2 rounded-lg py-1.5 text-xs text-fg-muted hover:bg-surface-sunken/60 hover:text-fg ${rail ? "justify-center px-0" : "px-3"}`}
    >
      <span className="font-mono">{rail ? `v${VERSION.split(".").slice(0, 2).join(".")}` : `v${VERSION}`}</span>
      {!rail && <span className="flex-1 truncate">What's new</span>}
      {unseen && <span className="h-2 w-2 shrink-0 rounded-full bg-accent-ginger" aria-hidden />}
    </Link>
  );
}

type Jump = { label: string; hint: string; to: string; colour?: string };

/** Jump to any page or project from the keyboard (⌘K / Ctrl-K). Full-text search over parts and plates comes later. */
function JumpTo() {
  const nav = useNavigate();
  const projects = (useProjects().data ?? []).filter((p) => p.role && !p.archivedAt);
  const { can } = useSession();
  const seesPrinters = useSeesPrinters();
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
    const pages: Jump[] = [
      ...workspaceNav((libs.data?.length ?? 0) > 0, can("printers.manage"), seesPrinters),
      ...(seesPrinters ? [{ to: "/stats", label: "Stats", icon: "stats" as const }] : []),
      ...(can("printers.manage") ? [{ to: "/common", label: "Common prints", icon: "repeat" as const }] : []),
      { to: "/account", label: "Settings", icon: "settings" as const },
      ...(seesAdmin(can) ? [{ to: "/admin", label: "Admin", icon: "lock" as const }] : []),
    ].map((n) => ({ label: n.label, hint: "Page", to: n.to }));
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
  }, [q, projects, libs.data, can, seesPrinters]);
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

/** The avatar's menu: who you are, Settings, Admin, theme, reporting a problem and signing out. */
function AccountMenu({ name }: { name: string }) {
  const { session, can } = useSession();
  const signOut = useSignOut();
  const loc = useLocation();
  const [open, setOpen] = useState(false);
  const [reporting, setReporting] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const waiting = (can("admin.users") ? (session?.pendingRequests ?? 0) : 0) + (can("admin.audit") ? (session?.adminAlerts ?? 0) : 0);
  const unseen = useUnseen();
  useEffect(() => setOpen(false), [loc.pathname]);
  useEffect(() => {
    if (!open) return;
    const away = (e: MouseEvent) => !box.current?.contains(e.target as Node) && setOpen(false);
    const esc = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    document.addEventListener("mousedown", away);
    document.addEventListener("keydown", esc);
    return () => {
      document.removeEventListener("mousedown", away);
      document.removeEventListener("keydown", esc);
    };
  }, [open]);
  const item = "flex min-h-[38px] w-full items-center gap-3 rounded-lg px-2.5 text-sm text-fg-secondary hover:bg-surface-sunken hover:text-fg";
  return (
    <div ref={box} className="relative shrink-0">
      <button
        className="relative grid h-8 w-8 place-items-center rounded-full bg-accent-teal text-xs font-semibold text-fg-on-accent"
        onClick={() => setOpen((o) => !o)}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={waiting > 0 ? `Account menu, ${waiting} waiting in Admin` : "Account menu"}
        title={session?.user?.email}
      >
        {initials(name)}
        {waiting > 0 && <span className="absolute -right-0.5 -top-0.5 h-2.5 w-2.5 rounded-full bg-accent-ginger ring-2 ring-surface-raised" />}
      </button>
      {open && (
        <div role="menu" className="absolute right-0 z-50 mt-2 w-64 space-y-1 rounded-xl border border-edge bg-surface-raised p-1.5 shadow-xl">
          <div className="px-2.5 pb-1.5 pt-1">
            <div className="truncate text-sm font-medium">{session?.user?.displayName || session?.user?.email}</div>
            {session?.user?.displayName && <div className="truncate text-xs text-fg-muted">{session.user.email}</div>}
          </div>
          <div className="border-t border-edge" />
          <Link role="menuitem" to="/account" className={item}>
            <Icon name="settings" className="h-[18px] w-[18px]" />
            Settings
          </Link>
          {seesAdmin(can) && (
            <Link role="menuitem" to="/admin" className={item}>
              <Icon name="lock" className="h-[18px] w-[18px]" />
              <span className="flex-1">Admin</span>
              {waiting > 0 && (
                <span className="grid min-w-[20px] place-items-center rounded-full bg-accent-ginger px-1.5 text-[11px] font-semibold leading-5 text-surface-canvas" aria-label={`${waiting} waiting`}>
                  {waiting}
                </span>
              )}
            </Link>
          )}
          <div className="pt-1">
            <ThemeSwitch rail={false} />
          </div>
          <div className="border-t border-edge" />
          <Link role="menuitem" to="/changes" className={item}>
            <Icon name="inbox" className="h-[18px] w-[18px]" />
            <span className="flex-1">What's new</span>
            <span className="font-mono text-xs text-fg-muted">{VERSION}</span>
            {unseen && <span className="h-2 w-2 rounded-full bg-accent-ginger" aria-label="New changes" />}
          </Link>
          <button
            role="menuitem"
            className={item}
            onClick={() => {
              setOpen(false);
              setReporting(true);
            }}
          >
            <Icon name="alert" className="h-[18px] w-[18px]" />
            Report a problem
          </button>
          <button role="menuitem" className={item} onClick={signOut}>
            <Icon name="signout" className="h-[18px] w-[18px]" />
            Sign out
          </button>
        </div>
      )}
      {reporting && <ReportProblemDialog onClose={() => setReporting(false)} />}
    </div>
  );
}

/** Admin, in the sidebar for anyone whose role has an admin permission, with what's waiting there. */
function AdminLink({ rail, row }: { rail: boolean; row: (active: boolean) => string }) {
  const { session, can } = useSession();
  const waiting = (can("admin.users") ? (session?.pendingRequests ?? 0) : 0) + (can("admin.audit") ? (session?.adminAlerts ?? 0) : 0);
  return (
    <div className="space-y-0.5">
      <NavLink to="/admin" title={rail ? "Admin" : undefined} aria-label={rail ? (waiting ? `Admin, ${waiting} waiting` : "Admin") : undefined} className={({ isActive }) => `group relative ${row(isActive)}`}>
        {({ isActive }) => (
          <>
            <span className={isActive ? "text-accent-teal" : "text-fg-muted group-hover:text-fg"}>
              <Icon name="lock" className="h-[18px] w-[18px]" />
            </span>
            {!rail && <span className="flex-1 truncate">Admin</span>}
            {waiting > 0 &&
              (rail ? (
                <span className="absolute right-2 top-1.5 h-2 w-2 rounded-full bg-accent-ginger" />
              ) : (
                <span className="grid min-w-[20px] place-items-center rounded-full bg-accent-ginger px-1.5 text-[11px] font-semibold leading-5 text-surface-canvas">{waiting}</span>
              ))}
          </>
        )}
      </NavLink>
    </div>
  );
}

/** Two-step sign-in is required and the grace is over: set it up here, before anything else (PARSEC-T-34.4). */
function TwoStepRequired() {
  return (
    <div className="card mx-auto max-w-xl space-y-4 p-5">
      <div className="space-y-1">
        <h1 className="text-lg font-semibold">Set up two-step sign-in</h1>
        <p className="text-sm text-fg-muted">
          Your admin requires a code from an authenticator app as well as your password. Set it up to carry on: it takes a minute, and you'll be asked for a code each time you sign in.
        </p>
      </div>
      <TwoStep />
    </div>
  );
}

/** Two-step sign-in required and its grace over (PARSEC-T-34.4): nothing else works until it's set up. */
export const twoStepOverdue = (s: ReturnType<typeof useSession>["session"]) => !!s?.twoFactorDue && new Date(s.twoFactorDue).getTime() <= Date.now() && !s.totpEnrolled;

/** Signed in: sidebar, top bar with jump-to, and the page. */
function AppShell() {
  const { session, can } = useSession();
  const twoStepDue = twoStepOverdue(session);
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
  // Links to a section (/dropoffs#trench-run, /account#security): scroll to it once the page has drawn it.
  useEffect(() => {
    if (!loc.hash) return;
    const id = decodeURIComponent(loc.hash.slice(1));
    let tries = 0;
    const t = setInterval(() => {
      const el = document.getElementById(id);
      if (el || ++tries > 20) {
        clearInterval(t);
        el?.scrollIntoView({ behavior: "smooth", block: "start" });
      }
    }, 100);
    return () => clearInterval(t);
  }, [loc.hash, loc.pathname]);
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
      <div className="min-w-0 flex-1 pb-24 lg:pb-16">
        <header className="sticky top-0 z-40 flex items-center gap-3 border-b border-edge bg-surface-raised/90 px-3 py-2.5 backdrop-blur lg:px-8">
          <Link to="/" className="shrink-0 lg:hidden" aria-label="Home">
            <Logo className="h-8 w-8" />
          </Link>
          <JumpTo />
          <div className="flex-1" />
          <AccountMenu name={name} />
        </header>
        {session?.maintenance && (
          <div role="status" className="border-b border-accent-ginger/40 bg-accent-ginger/10 px-4 py-2 text-center text-sm">
            <b>{BRAND.name} is in maintenance.</b> {session.maintenance.message || "You can look around; changes wait until it's back."}
            {seesAdmin(can) && can("admin.system") && (
              <>
                {" "}
                <Link className="font-medium text-accent-teal underline" to="/admin/maintenance">
                  Maintenance
                </Link>
              </>
            )}
          </div>
        )}
        {session && session.hasPassword && !session.totpEnrolled && !twoStepDue && (
          <div className="border-b border-status-warn/40 bg-status-warn/10 px-4 py-2 text-center text-sm">
            {session.twoFactorDue ? `Two-step sign-in is required from ${new Date(session.twoFactorDue).toLocaleDateString()}.` : "Two-step sign-in isn't on yet."}{" "}
            <Link className="font-medium text-accent-teal underline" to="/account#security">
              Set up an authenticator
            </Link>
          </div>
        )}
        <CheckInBanner />
        <main className="mx-auto max-w-6xl px-4 py-6 lg:px-8">
          <ErrorBoundary resetKey={loc.pathname}>{twoStepDue ? <TwoStepRequired /> : <Outlet />}</ErrorBoundary>
        </main>
      </div>
      <TabBar more={drawer} onMore={() => setDrawer(true)} />
    </div>
  );
}

const TABS: (NavItem & { also?: string[] })[] = [
  { to: "/", label: "Home", icon: "home", end: true },
  { to: "/schedule", label: "Schedule", icon: "schedule" },
  { to: "/projects", label: "Projects", icon: "projects", also: ["/p/"] },
  { to: "/filament", label: "Filament", icon: "filament" },
];

/** Narrower than 1024 px: the four pages you reach for at the printer, and the rest behind More (PARSEC-T-16.8). */
function TabBar({ more, onMore }: { more: boolean; onMore: () => void }) {
  const loc = useLocation();
  const on = (t: (typeof TABS)[number]) => (t.end ? loc.pathname === t.to : loc.pathname.startsWith(t.to) || !!t.also?.some((a) => loc.pathname.startsWith(a)));
  const elsewhere = !TABS.some(on);
  const cls = (active: boolean) => `flex flex-1 flex-col items-center gap-0.5 pb-1.5 pt-2 text-[11px] font-medium ${active ? "text-accent-teal" : "text-fg-muted"}`;
  return (
    <nav className="fixed inset-x-0 bottom-0 z-40 flex border-t border-edge bg-surface-raised/95 pb-[env(safe-area-inset-bottom)] backdrop-blur lg:hidden" aria-label="Main">
      {TABS.map((t) => (
        <Link key={t.to} to={t.to} className={cls(on(t))} aria-current={on(t) ? "page" : undefined}>
          <Icon name={t.icon} className="h-5 w-5" />
          {t.label}
        </Link>
      ))}
      <button className={cls(more || elsewhere)} onClick={onMore} aria-expanded={more} aria-label="More pages">
        <Icon name="menu" className="h-5 w-5" />
        More
      </button>
    </nav>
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
          <span className="text-lg font-semibold tracking-tight">{BRAND.name}</span>
        </span>
        <div className="flex-1" />
        <Link className="btn-ghost btn-sm" to={`/signin?next=${encodeURIComponent(loc.pathname)}`}>
          <Icon name="signin" className="h-4 w-4" />
          Sign in
        </Link>
      </header>
      <main className="mx-auto max-w-6xl px-4 py-6 lg:px-8">
        <ErrorBoundary resetKey={loc.pathname}>
          <Outlet />
        </ErrorBoundary>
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
  useMaterials(); // fills the material names materialLabel reads anywhere (PARSEC-T-22.2)
  if (loading) return null;
  if (signedIn)
    return (
      <CheckInProvider>
        <AppShell />
      </CheckInProvider>
    );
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

/** Shown in place of a project page when the project is private or doesn't exist. */
export function ProjectGate({ children }: { children: React.ReactNode }) {
  const { missing } = useProject();
  const { signedIn } = useSession();
  const loc = useLocation();
  if (!missing) return <>{children}</>;
  return (
    <div className="card mx-auto max-w-md space-y-3 p-6 text-center">
      <h1 className="title">Nothing to see here</h1>
      <p className="text-sm text-fg-muted">This project doesn't exist, or it's private and you're not a member.</p>
      {!signedIn && (
        <Link className="btn-primary" to={`/signin?next=${encodeURIComponent(loc.pathname)}`}>
          Sign in
        </Link>
      )}
    </div>
  );
}
