import { useQuery } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import { Link, NavLink, Outlet, useLocation } from "react-router-dom";
import { api, type ProjectListItem } from "../lib/api.ts";
import { useProject } from "../lib/project.tsx";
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
      <button className="mx-auto grid h-10 w-10 place-items-center rounded-lg text-muted hover:bg-card/60 hover:text-ink" onClick={() => setTheme(next.id)} title={`Theme: ${opts[i].label}. Switch to ${next.label}`} aria-label={`Theme: ${opts[i].label}. Switch to ${next.label}`}>
        <Icon name={opts[i].icon} />
      </button>
    );
  }
  return (
    <div className="px-1 pb-1">
      <div className="label px-2 pb-1">Theme</div>
      <div className="flex gap-0.5 rounded-lg bg-surface-control p-0.5" role="radiogroup" aria-label="Theme">
        {opts.map((o) => (
          <button key={o.id} role="radio" aria-checked={theme === o.id} onClick={() => setTheme(o.id)} className={`flex flex-1 items-center justify-center gap-1.5 rounded-md py-1.5 text-xs font-medium ${theme === o.id ? "bg-surface-raised text-fg shadow-sm" : "text-fg-muted hover:text-fg"}`}>
            <Icon name={o.icon} className="h-3.5 w-3.5" />
            {o.label}
          </button>
        ))}
      </div>
    </div>
  );
}

type IconName = "progress" | "log" | "queues" | "build" | "steps" | "parts" | "colours" | "filament" | "import" | "settings" | "library" | "projects" | "account" | "signout" | "signin" | "menu" | "close" | "collapse" | "moon" | "sun" | "monitor";

/** Line icons for the sidebar, drawn on a 24-unit grid with the text colour. */
function Icon({ name, className = "h-5 w-5" }: { name: IconName; className?: string }) {
  const paths: Record<IconName, React.ReactNode> = {
    progress: <path d="M4 20V10M10 20V4M16 20v-7M22 20H2" />,
    log: (
      <>
        <rect x="5" y="3" width="14" height="18" rx="2" />
        <path d="M9 8h6M9 12h6M9 16h4" />
      </>
    ),
    queues: <path d="M12 3 3 8l9 5 9-5-9-5ZM3 13l9 5 9-5M3 17.5l9 5 9-5" />,
    build: <path d="M14 6l4 4M3 21l8-8M12 4l8 8-3 3-8-8 3-3ZM9 15l-2-2" />,
    steps: <path d="M4 6h2M4 12h2M4 18h2M10 6h10M10 12h10M10 18h10" />,
    parts: <path d="M12 3 4 7.5v9L12 21l8-4.5v-9L12 3ZM4 7.5l8 4.5 8-4.5M12 12v9" />,
    colours: (
      <>
        <path d="M12 3a9 9 0 1 0 0 18c1.5 0 2-1 2-2s-1-1.5-1-2.5S14 15 15 15h2a4 4 0 0 0 4-4c0-4.4-4-8-9-8Z" />
        <circle cx="7.5" cy="11" r="1" />
        <circle cx="10" cy="7" r="1" />
        <circle cx="15" cy="7.5" r="1" />
      </>
    ),
    filament: (
      <>
        <circle cx="12" cy="12" r="9" />
        <circle cx="12" cy="12" r="3" />
        <path d="M12 3v6M12 15v6" />
      </>
    ),
    import: <path d="M12 3v12M7 10l5 5 5-5M4 17v2a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-2" />,
    settings: (
      <>
        <circle cx="12" cy="12" r="3" />
        <path d="M12 2v3M12 19v3M2 12h3M19 12h3M4.9 4.9 7 7M17 17l2.1 2.1M4.9 19.1 7 17M17 7l2.1-2.1" />
      </>
    ),
    library: <path d="M4 4h4v16H4zM10 4h4v16h-4zM16.5 4.5l3.8 1-3.9 14.5-3.8-1" />,
    projects: <path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7Z" />,
    account: (
      <>
        <circle cx="12" cy="8" r="4" />
        <path d="M4 21c1-4 4-6 8-6s7 2 8 6" />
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
  };
  return (
    <svg viewBox="0 0 24 24" className={className} fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      {paths[name]}
    </svg>
  );
}

/** Which project you're looking at, and the others you can open (PARSEC-T-5.4). */
function ProjectSwitcher({ rail }: { rail: boolean }) {
  const { info } = useProject();
  const { session, signedIn } = useSession();
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const loc = useLocation();
  const list = useQuery({ queryKey: ["projects", signedIn], queryFn: () => api<ProjectListItem[]>("/api/projects"), staleTime: 60_000 });
  useEffect(() => setOpen(false), [loc.pathname]);
  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => !ref.current?.contains(e.target as Node) && setOpen(false);
    const esc = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    document.addEventListener("mousedown", close);
    document.addEventListener("keydown", esc);
    return () => {
      document.removeEventListener("mousedown", close);
      document.removeEventListener("keydown", esc);
    };
  }, [open]);
  const projects = list.data ?? [];
  if (!signedIn && projects.length <= 1) return null;
  const mine = projects.filter((p) => p.role);
  const others = projects.filter((p) => !p.role);
  const href = (p: ProjectListItem) => `/p/${p.slug}`;
  const name = info?.name ?? "Projects";
  const initials = name
    .split(/\s+/)
    .slice(0, 2)
    .map((w) => w[0]?.toUpperCase())
    .join("");
  return (
    <div className="relative" ref={ref}>
      {rail ? (
        <button className="mx-auto grid h-10 w-10 place-items-center rounded-xl border border-line bg-card font-display text-sm font-bold text-ink2 hover:border-ginger/60" aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen(!open)} title={name} aria-label={`Project: ${name}`}>
          {initials}
        </button>
      ) : (
        <button className="flex w-full items-center gap-2 rounded-xl border border-line bg-card px-3 py-2 text-left hover:border-ginger/60" aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen(!open)}>
          <span className="min-w-0 flex-1">
            <span className="block text-[11px] uppercase tracking-wide text-muted">Project</span>
            <span className="line-clamp-2 text-sm font-semibold leading-snug text-ink">{name}</span>
          </span>
          <span aria-hidden className="text-muted">
            ▾
          </span>
        </button>
      )}
      {open && (
        <div role="menu" className={`absolute z-50 w-72 max-w-[calc(100vw-2rem)] rounded-2xl border border-line bg-card p-2 shadow-xl ${rail ? "left-full top-0 ml-2" : "left-0 top-full mt-1"}`}>
          {mine.length > 0 && <div className="label px-2 pb-1 pt-1">Your projects</div>}
          {mine.map((p) => (
            <Link key={p.id} role="menuitem" to={href(p)} className={`flex items-center justify-between gap-2 rounded-lg px-2 py-2 text-sm hover:bg-bg2 ${p.id === info?.id ? "bg-bg2 font-semibold" : ""}`}>
              <span className="truncate">{p.name}</span>
              <span className="shrink-0 text-xs text-muted">{p.role}</span>
            </Link>
          ))}
          {others.length > 0 && <div className="label px-2 pb-1 pt-2">Public</div>}
          {others.map((p) => (
            <Link key={p.id} role="menuitem" to={href(p)} className={`block truncate rounded-lg px-2 py-2 text-sm hover:bg-bg2 ${p.id === info?.id ? "bg-bg2 font-semibold" : ""}`}>
              {p.name}
            </Link>
          ))}
          <div className="mt-1 border-t border-line pt-1">
            <Link role="menuitem" to="/projects" className="block rounded-lg px-2 py-2 text-sm text-teal hover:bg-bg2">
              {session?.canCreateProjects ? "All projects · New project" : "All projects"}
            </Link>
          </div>
        </div>
      )}
    </div>
  );
}

type NavItem = { to: string; label: string; icon: IconName; end?: boolean };

const RAIL_KEY = "parsec.sidebar.rail";
function readRail() {
  try {
    return localStorage.getItem(RAIL_KEY) === "1";
  } catch {
    return false;
  }
}

/**
 * The sidebar: the project and its pages, then the workshop (libraries, all projects), then you. At 1024 px and wider
 * it sits beside the page, 240 px or a 64 px strip of icons; narrower, it's a drawer behind the menu button.
 */
function Sidebar({ rail, onRail, drawer, onClose }: { rail: boolean; onRail?: () => void; drawer?: boolean; onClose?: () => void }) {
  const { signedIn, session } = useSession();
  const signOut = useSignOut();
  const loc = useLocation();
  const { to, falcon, isOwner, canEdit, info, slug } = useProject();
  // Model libraries you own or reach through a project (PARSEC-REQ-030).
  const libs = useQuery({ queryKey: ["libraries"], queryFn: () => api<unknown[]>("/api/libraries"), enabled: signedIn, staleTime: 5 * 60_000 });
  const hasLibrary = (libs.data?.length ?? 0) > 0;
  // Account-level pages (/projects, /account) sit outside any project: the project pages point at the default project.
  const project: NavItem[] = [
    { to: to("/"), label: "Progress", icon: "progress", end: true },
    { to: to("/log"), label: "Log", icon: "log" },
    { to: to("/queues"), label: "Queues", icon: "queues" },
    ...(falcon ? [{ to: to("/build"), label: "Build", icon: "build" as const }] : info ? [{ to: to("/steps"), label: "Steps", icon: "steps" as const }] : []),
    { to: to("/parts"), label: "Parts", icon: "parts" },
    ...(falcon ? [{ to: to("/colours"), label: "Colours", icon: "colours" as const }] : info ? [{ to: to("/materials"), label: "Materials", icon: "colours" as const }] : []),
    { to: to("/stock"), label: "Filament", icon: "filament" },
    ...(canEdit && info && !falcon ? [{ to: to("/import"), label: "Import", icon: "import" as const }] : []),
    ...(isOwner ? [{ to: to("/settings"), label: "Settings", icon: "settings" as const }] : []),
  ];
  const workshop: NavItem[] = signedIn
    ? [
        { to: "/filament", label: "Filament shelf", icon: "filament" },
        ...(hasLibrary ? [{ to: "/library", label: "Library", icon: "library" as const }] : []),
        { to: "/projects", label: "All projects", icon: "projects" },
      ]
    : [];
  const item = (n: NavItem) => (
    <NavLink
      key={n.to + n.label}
      to={n.to}
      end={n.end}
      title={rail ? n.label : undefined}
      aria-label={rail ? n.label : undefined}
      className={({ isActive }) =>
        `flex min-h-[40px] items-center gap-3 rounded-lg text-sm font-medium ${rail ? "justify-center px-0" : "px-3"} ${isActive ? "bg-card text-ink shadow-[inset_3px_0_0_rgb(var(--ginger))]" : "text-muted hover:bg-card/60 hover:text-ink"}`
      }
    >
      <Icon name={n.icon} />
      {!rail && <span className="truncate">{n.label}</span>}
    </NavLink>
  );
  const group = (label: string, items: NavItem[]) =>
    items.length > 0 && (
      <div className="space-y-0.5">
        {rail ? <div className="mx-3 my-2 border-t border-line" /> : label ? <div className="label px-3 pb-1 pt-3">{label}</div> : <div className="h-1" />}
        {items.map(item)}
      </div>
    );
  const bottom = "flex min-h-[40px] w-full items-center gap-3 rounded-lg text-sm font-medium text-muted hover:bg-card/60 hover:text-ink";
  return (
    <div className="flex h-full flex-col gap-3 p-3">
      <div className={`flex items-center ${rail ? "flex-col gap-2" : "gap-2"}`}>
        <Link to={slug ? to("/") : "/"} className="flex min-w-0 flex-1 items-center gap-2 py-1" aria-label="Parsec home">
          <Logo className="h-8 w-8 shrink-0" />
          {!rail && <span className="font-display text-xl font-bold tracking-tight">Parsec</span>}
        </Link>
        {drawer ? (
          <button className="grid h-10 w-10 shrink-0 place-items-center rounded-xl border border-line text-ink2 hover:bg-card" onClick={onClose} aria-label="Close the menu">
            <Icon name="close" />
          </button>
        ) : (
          <button className="grid h-8 w-8 place-items-center rounded-lg text-muted hover:bg-card hover:text-ink" onClick={onRail} aria-label={rail ? "Widen the sidebar" : "Narrow the sidebar to icons"} title={rail ? "Widen" : "Narrow to icons"}>
            <Icon name="collapse" className={`h-4 w-4 transition-transform ${rail ? "rotate-180" : ""}`} />
          </button>
        )}
      </div>
      <ProjectSwitcher rail={rail} />
      <nav className="-mx-1 flex-1 space-y-1 overflow-y-auto px-1" aria-label="Pages">
        {/* The project's pages sit under its switcher, so they need no heading of their own. */}
        {group("", project)}
        {group("Workshop", workshop)}
      </nav>
      <div className="space-y-0.5 border-t border-line pt-2">
        <ThemeSwitch rail={rail} />
        {signedIn ? (
          <>
            <NavLink to="/account" title={rail ? "Account" : session?.user?.email} aria-label={rail ? "Account" : undefined} className={({ isActive }) => `${bottom} ${rail ? "justify-center" : "px-3"} ${isActive ? "bg-card text-ink" : ""}`}>
              <Icon name="account" />
              {!rail && (
                <span className="min-w-0 flex-1 text-left">
                  <span className="block">Account</span>
                  {session?.user?.email && <span className="block truncate text-xs font-normal text-muted">{session.user.email}</span>}
                </span>
              )}
            </NavLink>
            <button className={`${bottom} ${rail ? "justify-center" : "px-3"}`} onClick={signOut} title={rail ? "Sign out" : undefined} aria-label={rail ? "Sign out" : undefined}>
              <Icon name="signout" />
              {!rail && "Sign out"}
            </button>
          </>
        ) : (
          <Link to={`/signin?next=${encodeURIComponent(loc.pathname)}`} className={`${bottom} ${rail ? "justify-center" : "px-3"}`} title={rail ? "Sign in" : undefined} aria-label={rail ? "Sign in" : undefined}>
            <Icon name="signin" />
            {!rail && "Sign in"}
          </Link>
        )}
      </div>
    </div>
  );
}

export function Layout() {
  const { signedIn, session } = useSession();
  const loc = useLocation();
  const { falcon, info } = useProject();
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
  return (
    <div className="min-h-screen lg:flex">
      <aside className={`sticky top-0 z-30 hidden h-screen shrink-0 border-r border-line bg-bg2/60 lg:block ${rail ? "w-16" : "w-60"}`}>
        <Sidebar rail={rail} onRail={toggleRail} />
      </aside>
      {drawer && (
        <div className="fixed inset-0 z-50 lg:hidden" role="dialog" aria-modal="true" aria-label="Menu">
          <button className="absolute inset-0 bg-black/50" onClick={() => setDrawer(false)} aria-label="Close the menu" tabIndex={-1} />
          <div className="absolute inset-y-0 left-0 w-full border-r border-line bg-bg md:w-72">
            <Sidebar rail={false} drawer onClose={() => setDrawer(false)} />
          </div>
        </div>
      )}
      <div className="min-w-0 flex-1 pb-24">
        <header className="sticky top-0 z-40 flex items-center gap-2 border-b border-line bg-bg/90 px-3 py-2 backdrop-blur lg:hidden">
          <button className="grid h-10 w-10 shrink-0 place-items-center rounded-xl border border-line text-ink2 hover:bg-card" onClick={() => setDrawer(true)} aria-label="Open the menu" aria-expanded={drawer}>
            <Icon name="menu" />
          </button>
          <Logo className="h-7 w-7 shrink-0" />
          <span className="min-w-0 truncate font-display text-lg font-bold">{info?.name ?? "Parsec"}</span>
        </header>
        {signedIn && session && session.hasPassword && !session.totpEnrolled && (
          <div className="border-b border-warn/40 bg-warn/10 px-4 py-2 text-center text-sm">
            Two-factor sign-in isn't on yet.{" "}
            <Link className="font-semibold text-ginger underline" to="/account#security">
              Set up an authenticator
            </Link>
          </div>
        )}
        <main className="mx-auto max-w-6xl px-4 py-5">
          <Outlet />
        </main>
        <footer className="mx-auto max-w-6xl px-4 pb-6 text-xs text-muted">
          {falcon || !info
            ? "A personal build log. Part renders are made from the STL files; no logos or booklet pages are shown publicly. Not affiliated with any toy company or film studio."
            : `${info.name} · tracked with Parsec, a dormice.ai resident.`}
        </footer>
      </div>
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
      <h1 className="font-display text-2xl font-bold">Nothing to see here</h1>
      <p className="text-sm text-muted">This project doesn't exist, or it's private and you're not a member.</p>
      {!signedIn && (
        <Link className="btn-primary" to={`/signin?next=${encodeURIComponent(loc.pathname)}`}>
          Sign in
        </Link>
      )}
    </div>
  );
}
