import { useQuery } from "@tanstack/react-query";
import { useMaterials } from "../lib/materials.ts";
import { Suspense, useEffect, useMemo, useState, type ReactNode } from "react";
import { Link, Navigate, NavLink, Outlet, useLocation, useNavigate } from "react-router-dom";
import { api, type ProjectInfo, type ProjectListItem } from "../lib/api.ts";
import { useProject } from "../lib/project.tsx";
import { projectColour } from "../lib/projectColour.ts";
import { adminCommands, adminPages } from "../lib/adminCommands.ts";
import { onFind } from "../lib/find.ts";
import { useUsers } from "../lib/adminUsers.ts";
import { seesAdmin, useSession } from "../lib/session.tsx";
import { useToday } from "../lib/today.ts";
import { AccountButton, Avatar, useWho } from "./Account.tsx";
import { Empty, Spinner } from "./bits.tsx";
import { Hold, ShapeOf } from "./Hold.tsx";
import { shapeOf } from "../lib/shape.ts";
import { Dialog, dialogOpen } from "./dialog.tsx";
import { needsYou, PrintersPanel, RailCards, usePrinterCards } from "./PrinterCards.tsx";
import { Icon, type IconName } from "./icons.tsx";
import { ErrorBoundary } from "./ReportProblem.tsx";
import { BRAND } from "../lib/brand.ts";
import { Count } from "./ui.tsx";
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

export { Icon, type IconName } from "./icons.tsx";

/** Projects you can open: yours (with a role) and public ones. */
export function useProjects() {
  const { signedIn } = useSession();
  return useQuery({
    queryKey: ["projects", signedIn],
    queryFn: () => api<ProjectListItem[]>("/api/projects"),
    staleTime: 60_000,
  });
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

/** The workshop's pages (PARSEC-T-38.3). Printers has the panel under them; Drop-offs, Settings and Admin are under your name. */
function workspaceNav({ library, printers, filament }: { library: boolean; printers: boolean; filament: boolean }): NavItem[] {
  return [
    { to: "/", label: "Today", icon: "home", end: true },
    { to: "/projects", label: "Projects", icon: "projects", also: ["/p/"] },
    ...(filament ? ([{ to: "/filament", label: "Filament", icon: "filament" }] as NavItem[]) : []),
    ...(library ? ([{ to: "/library", label: "Library", icon: "library" }] as NavItem[]) : []),
    ...(printers ? ([{ to: "/stats", label: "Stats", icon: "stats" }] as NavItem[]) : []),
  ];
}

function useNav() {
  const { can } = useSession();
  const printers = useSeesPrinters();
  const libs = useQuery({ queryKey: ["libraries"], queryFn: () => api<unknown[]>("/api/libraries"), staleTime: 5 * 60_000 });
  const filament = can("printers.manage");
  return { nav: workspaceNav({ library: (libs.data?.length ?? 0) > 0 || can("common.print"), printers, filament }), printers };
}

const RAIL_KEY = "parsec.sidebar.rail";
function readRail() {
  try {
    return localStorage.getItem(RAIL_KEY) === "1";
  } catch {
    return false;
  }
}

/** Things to do right now, for the number beside Today. */
function useNow() {
  // A plate whose file you've taken is on its way: it isn't counted.
  return useToday().data?.todo.filter((t) => !t.taken).length ?? 0;
}

/**
 * The sidebar, 1024 px and wider: the pages, your printers as they are right now, and you. 248 px, or a 76 px strip of
 * icons and pictures.
 */
function Sidebar({ rail, onRail, onFind }: { rail: boolean; onRail: () => void; onFind: () => void }) {
  const { can, session } = useSession();
  const { pathname } = useLocation();
  const { nav, printers } = useNav();
  const cards = usePrinterCards(printers);
  const now = useNow();
  return (
    <div className={`flex h-full flex-col gap-1 pb-4 pt-[22px] ${rail ? "items-center px-2" : "px-3.5"}`}>
      <div className={`group/top flex pb-4 ${rail ? "flex-col items-center gap-2" : "items-center gap-1 pl-2"}`}>
        <Link to="/" className="flex min-w-0 flex-1 items-center gap-2.5" aria-label={`${BRAND.name}: Today`}>
          <Logo className="h-7 w-7 shrink-0" />
          {!rail && <span className="truncate text-[17px] font-bold">{BRAND.name}</span>}
        </Link>
        <button type="button" className="icon-btn" onClick={onFind} aria-label="Go to a page or project" title="Go to… (⌘K)">
          <Icon name="search" className="h-4 w-4" />
        </button>
        <button type="button" className={`icon-btn ${rail ? "" : "opacity-0 focus-visible:opacity-100 group-hover/top:opacity-100"}`} onClick={onRail} aria-label={rail ? "Widen the sidebar" : "Narrow the sidebar"} title={rail ? "Widen" : "Narrow"}>
          <Icon name={rail ? "widen" : "collapse"} className="h-4 w-4" />
        </button>
      </div>
      <nav className={`min-h-0 flex-1 space-y-1 overflow-y-auto ${rail ? "" : "w-full"}`} aria-label="Pages">
        {nav.map((n) => (
          <NavLink key={n.to} to={n.to} end={n.end} title={rail ? n.label : undefined} aria-label={n.to === "/" && now ? `Today, ${now} to do now` : rail ? n.label : undefined}>
            {({ isActive }) => {
              const on = isActive || !!n.also?.some((a) => pathname.startsWith(a));
              return (
                <span className={`relative flex items-center rounded-[10px] text-sm ${rail ? "h-10 w-11 justify-center" : "h-[38px] gap-3 px-2.5"} ${on ? "bg-surface-sunken font-semibold text-fg" : "font-medium text-fg-secondary hover:bg-surface-sunken/60 hover:text-fg"}`}>
                  <Icon name={n.icon} className={`h-[18px] w-[18px] ${on ? "text-fg" : "text-fg-muted"}`} />
                  {!rail && <span className="flex-1 truncate">{n.label}</span>}
                  {n.to === "/" && now > 0 && (rail ? <span className="absolute right-1.5 top-1.5 h-2 w-2 rounded-full bg-accent-ginger" /> : <Count n={now} />)}
                </span>
              );
            }}
          </NavLink>
        ))}
      </nav>
      {printers && cards && (rail ? <RailCards cards={cards} /> : (cards.length > 0 || can("printers.manage")) && <PrintersPanel cards={cards} canAdd={can("printers.manage")} />)}
      <div className={`pt-1.5 ${rail ? "" : "w-full"}`}>{session?.user && <AccountButton rail={rail} />}</div>
    </div>
  );
}

type Jump = { label: string; hint: string; to: string; colour?: string; state?: unknown };

/** Any page, project or printer from the keyboard, and what an admin can do: ⌘K, or the search button. */
function JumpTo({ onClose }: { onClose: () => void }) {
  const nav = useNavigate();
  const projects = (useProjects().data ?? []).filter((p) => p.role && !p.archivedAt);
  const { can, session } = useSession();
  const people = useUsers(can("admin.users"));
  const { nav: pages_, printers } = useNav();
  const cards = usePrinterCards(printers);
  const [q, setQ] = useState("");
  const [sel, setSel] = useState(0);
  const items = useMemo(() => {
    const pages: Jump[] = [
      ...pages_.map((n) => ({ to: n.to, label: n.label })),
      ...(printers ? [{ to: "/printers", label: "Printers" }, { to: "/printers?view=schedule", label: "Printer schedule" }] : []),
      ...(can("printers.manage") ? [{ to: "/filament/buy", label: "Filament to buy" }, { to: "/printers/new", label: "Add a printer" }] : []),
      ...(can("projects.create") ? [{ to: "/projects/new", label: "New project" }] : []),
      { to: "/dropoffs", label: "Drop-offs" },
      { to: "/account", label: "Settings" },
      { to: "/changes", label: "What's new" },
      ...adminPages(can),
    ].map((n) => ({ ...n, hint: "Page" }));
    const prs: Jump[] = (cards ?? []).map((c) => ({ label: c.name, hint: c.text, to: `/printers/${c.ref}` }));
    const tabs: [string, string][] = [
      ["Pieces", "/parts"],
      ["Build steps", "/steps"],
      ["Filament", "/stock"],
      ["Activity", "/log"],
      ["Settings", "/settings"],
    ];
    const proj: Jump[] = projects.flatMap((p) => [
      { label: p.name, hint: "Project", to: `/p/${p.slug}`, colour: projectColour(p.id) },
      ...tabs.map(([l, t]) => ({ label: `${p.name}: ${l.toLowerCase()}`, hint: "", to: `/p/${p.slug}${t}`, colour: projectColour(p.id) })),
    ]);
    const words = q.trim().toLowerCase().split(/\s+/).filter(Boolean);
    const acts: Jump[] = seesAdmin(can) ? adminCommands(can, people.data?.users ?? [], session?.user?.id ?? "").map((c) => ({ ...c, hint: words.length ? "Admin" : "" })) : [];
    const all = [...proj, ...prs, ...pages, ...acts];
    return (words.length ? all.filter((x) => words.every((w) => x.label.toLowerCase().includes(w))) : all.filter((x) => x.hint)).slice(0, 10);
  }, [q, projects, can, pages_, printers, cards, people.data]);
  useEffect(() => setSel(0), [q]);
  const go = (it: Jump) => {
    onClose();
    nav(it.to, { state: it.state ?? null });
  };
  return (
    <Dialog title="Go to" label="Go to a page or project" onClose={onClose}>
      <input
        autoFocus
        className="input"
        value={q}
        placeholder={seesAdmin(can) ? "A project, printer or page, or something to do" : "A project, printer or page"}
        aria-label="What to find"
        onChange={(e) => setQ(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "ArrowDown" || e.key === "ArrowUp") {
            e.preventDefault();
            setSel((i) => Math.max(0, Math.min(items.length - 1, i + (e.key === "ArrowDown" ? 1 : -1))));
          } else if (e.key === "Enter" && items[sel]) go(items[sel]);
        }}
      />
      <ul role="listbox" aria-label="Results" className="-mx-2 !mt-2">
        {items.map((it, i) => (
          <li key={it.to + it.label} role="option" aria-selected={i === sel}>
            <button type="button" tabIndex={-1} onClick={() => go(it)} onMouseMove={() => setSel(i)} className={`flex min-h-[40px] w-full items-center gap-3 rounded-xl px-3 text-left text-[15px] ${i === sel ? "bg-surface-control" : ""}`}>
              <span className="h-2 w-2 shrink-0 rounded-full" style={{ background: it.colour ?? "rgb(var(--border-strong))" }} />
              <span className="min-w-0 flex-1 truncate">{it.label}</span>
              {it.hint && <span className="text-[13px] text-fg-muted">{it.hint}</span>}
            </button>
          </li>
        ))}
        {items.length === 0 && <li className="px-3 py-4 text-sm text-fg-muted">Nothing called that.</li>}
      </ul>
    </Dialog>
  );
}

/** Two-step sign-in required and its grace over (PARSEC-T-34.4): nothing else works until it's set up. */
export const twoStepOverdue = (s: ReturnType<typeof useSession>["session"]) => !!s?.twoFactorDue && new Date(s.twoFactorDue).getTime() <= Date.now() && !s.totpEnrolled;

/** Signed in: the sidebar and the page; on a phone, a bar of tabs under it. */
function AppShell() {
  const { session, can } = useSession();
  const loc = useLocation();
  const [rail, setRail] = useState(readRail);
  const [finding, setFinding] = useState(false);
  const { name, waiting } = useWho();
  const toggleRail = () =>
    setRail((r) => {
      try {
        localStorage.setItem(RAIL_KEY, r ? "0" : "1");
      } catch {
        // A private window: the choice lasts until reload.
      }
      return !r;
    });
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (!(e.metaKey || e.ctrlKey) || e.key.toLowerCase() !== "k") return;
      e.preventDefault();
      if (!dialogOpen()) setFinding(true);
    };
    document.addEventListener("keydown", key);
    const stop = onFind(() => setFinding(true));
    return () => {
      stop();
      document.removeEventListener("keydown", key);
    };
  }, []);
  // Links to a section (/dropoffs#trench-run, /account/connections#bambu): scroll to it once the page has drawn it.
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
  return (
    <div className="min-h-screen lg:flex">
      <aside aria-label="Menu" className={`sticky top-0 z-30 hidden h-screen shrink-0 lg:block ${rail ? "w-[76px]" : "w-[248px]"}`}>
        <Hold name={sideName(rail)} until="side" quiet className="h-full">
          <Sidebar rail={rail} onRail={toggleRail} onFind={() => setFinding(true)} />
        </Hold>
      </aside>
      <div className="min-w-0 flex-1 pb-24 lg:pb-10">
        <header className="flex items-center gap-1 px-4 pb-1 pt-[max(0.75rem,env(safe-area-inset-top))] lg:hidden">
          <Link to="/" className="mr-auto flex items-center gap-2.5" aria-label={`${BRAND.name}: Today`}>
            <Logo className="h-7 w-7" />
            <span className="font-bold">{BRAND.name}</span>
          </Link>
          <button type="button" className="icon-btn" onClick={() => setFinding(true)} aria-label="Go to a page or project">
            <Icon name="search" className="h-5 w-5" />
          </button>
          <Link to="/you" className="relative p-1" aria-label={waiting ? `You, ${waiting} waiting in Admin` : "You"}>
            <Avatar name={name} className="h-8 w-8 text-xs" />
            {waiting > 0 && <span className="absolute right-0 top-0 h-2.5 w-2.5 rounded-full bg-accent-ginger ring-2 ring-surface-canvas" />}
          </Link>
        </header>
        <Hold name="notices" quiet>
          <div className={NOTICES}>
            {session?.maintenance && (
              <Notice>
                <b className="font-semibold">{BRAND.name} is in maintenance.</b> {session.maintenance.message || "You can look around; changes wait until it's back."}
                {can("admin.system") && (
                  <>
                    {" "}
                    <Link className="font-semibold underline" to="/admin/server#maintenance">
                      Maintenance
                    </Link>
                  </>
                )}
              </Notice>
            )}
            {session && session.hasPassword && !session.totpEnrolled && (
              <Notice>
                {session.twoFactorDue ? `Two-step sign-in is required from ${new Date(session.twoFactorDue).toLocaleDateString()}.` : "Two-step sign-in isn't on yet."}{" "}
                <Link className="font-semibold underline" to="/account/security">
                  Set up an authenticator
                </Link>
              </Notice>
            )}
            <CheckInBanner />
          </div>
        </Hold>
        <main className={MAIN}>
          <Hold name={pageName(loc)} until={frameOf(loc.pathname)}>
            <ErrorBoundary resetKey={loc.pathname}>
              <Suspense fallback={<Spinner />}>
                <Outlet />
              </Suspense>
            </ErrorBoundary>
          </Hold>
        </main>
      </div>
      <TabBar />
      {finding && <JumpTo onClose={() => setFinding(false)} />}
    </div>
  );
}

function Notice({ children }: { children: ReactNode }) {
  return (
    <div role="status" className="rounded-2xl bg-accent-ginger/[0.14] px-4 py-2.5 text-sm">
      {children}
    </div>
  );
}

/** Narrower than 1024 px: the pages you reach for at the printer. The rest are under your name, top right. */
function TabBar() {
  const { pathname } = useLocation();
  const { nav, printers } = useNav();
  const cards = usePrinterCards(printers);
  const now = useNow();
  const tabs: NavItem[] = [nav[0], ...(printers ? ([{ to: "/printers", label: "Printers", icon: "printer", also: ["/schedule"] }] as NavItem[]) : []), ...nav.slice(1, 3)];
  const on = (t: NavItem) => (t.end ? pathname === t.to : pathname.startsWith(t.to) || !!t.also?.some((a) => pathname.startsWith(a)));
  return (
    <nav className={TABS} aria-label="Main">
      <Hold name="tabs" until="tabs" quiet>
        <div className="flex">
          {tabs.map((t) => {
            const dot = t.to === "/printers" ? cards?.some(needsYou) : t.to === "/" ? now > 0 : false;
            return (
              <Link key={t.to} to={t.to} className={`flex flex-1 flex-col items-center gap-1 pb-1.5 pt-2.5 text-[11px] font-medium ${on(t) ? "font-semibold text-fg" : "text-fg-muted"}`} aria-current={on(t) ? "page" : undefined}>
                <span className="relative">
                  <Icon name={t.icon} className="h-[22px] w-[22px]" />
                  {dot && <span className="absolute -right-1.5 -top-1 h-2.5 w-2.5 rounded-full bg-status-warn ring-2 ring-surface-canvas" aria-label="needs you" />}
                </span>
                {t.label}
              </Link>
            );
          })}
        </div>
      </Hold>
    </nav>
  );
}

const NOTICES = "space-y-2 px-4 pt-2 empty:hidden lg:pl-5 lg:pr-9 lg:pt-4";
const MAIN = "mx-auto max-w-[1240px] px-4 py-5 lg:pb-10 lg:pl-5 lg:pr-9 lg:pt-8";
const TABS = "fixed inset-x-0 bottom-0 z-40 bg-surface-canvas/95 pb-[max(0.35rem,env(safe-area-inset-bottom))] backdrop-blur lg:hidden";
const sideName = (rail: boolean) => (rail ? "side narrow" : "side");
/** What a page's shape is kept under: its address, with the tab or view it's on. */
const pageName = ({ pathname, search }: { pathname: string; search: string }) => {
  const q = new URLSearchParams(search);
  return pathname + ["tab", "view"].map((k) => (q.get(k) ? `?${k}=${q.get(k)}` : "")).join("");
};
/** Pages that share a heading and tabs, which stay put as you go from one to the next: those hold only what's under them. */
const frameOf = (path: string) => /^\/p\/[^/]+(?=(\/(queues|parts|stock|log|build|steps))?\/?$)/.exec(path)?.[0] ?? /^\/admin(?=\/|$)/.exec(path)?.[0] ?? /^\/account(?=(\/(security|connections))?$)/.exec(path)?.[0] ?? path;

/** Signed out, on a public project's pages: no workshop, just the project and a way to sign in. */
function PublicShell({ waiting }: { waiting?: boolean }) {
  const loc = useLocation();
  return (
    <div className="min-h-screen">
      <header className="mx-auto flex max-w-6xl items-center gap-3 px-4 pt-5 lg:px-8">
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
        {waiting ? (
          <ShapeOf name={`public ${pageName(loc)}`} />
        ) : (
          <Hold name={`public ${pageName(loc)}`} until={frameOf(loc.pathname)}>
            <ErrorBoundary resetKey={loc.pathname}>
              <Suspense fallback={<Spinner />}>
                <Outlet />
              </Suspense>
            </ErrorBoundary>
          </Hold>
        )}
      </main>
    </div>
  );
}

/**
 * Until we know who you are: the frame you had last time, in the same places. Someone who wasn't signed in here gets an
 * empty page for that moment, or a public project's frame.
 */
function Opening() {
  const loc = useLocation();
  const rail = readRail();
  if (!shapeOf(sideName(rail)) && !shapeOf("notices")) return loc.pathname.startsWith("/p/") ? <PublicShell waiting /> : null;
  return (
    <div className="min-h-screen lg:flex">
      <aside className={`sticky top-0 hidden h-screen shrink-0 lg:block ${rail ? "w-[76px]" : "w-[248px]"}`}>
        <ShapeOf name={sideName(rail)} quiet />
      </aside>
      <div className="min-w-0 flex-1 pb-24 lg:pb-10">
        <header className="flex items-center gap-2.5 px-4 pb-1 pt-[max(0.75rem,env(safe-area-inset-top))] lg:hidden">
          <Logo className="h-7 w-7" />
          <span className="mr-auto font-bold">{BRAND.name}</span>
          <span className="m-1 h-8 w-8 rounded-full bg-surface-raised" />
        </header>
        <ShapeOf name="notices" quiet />
        <main className={MAIN}>
          <ShapeOf name={pageName(loc)} />
        </main>
      </div>
      <div className={TABS}>
        <ShapeOf name="tabs" quiet />
      </div>
    </div>
  );
}

/**
 * Every route that isn't the sign-in or a share page. Signed in: the workshop. Signed out: public project pages get
 * a bare frame; anything else (including / , which used to show the freighter) goes to sign-in (owner decision,
 * 5 Dec 2026).
 */
export function Layout() {
  const { session, signedIn, loading } = useSession();
  const loc = useLocation();
  useMaterials(); // fills the material names materialLabel reads anywhere (PARSEC-T-22.2)
  if (loading) return <Opening />;
  // Nothing else works until it's set up, so nothing else is shown.
  if (twoStepOverdue(session)) return <Navigate replace to="/two-step" />;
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
    <Empty
      title="There's nothing here"
      action={
        signedIn ? undefined : (
          <Link className="btn-ghost" to={`/signin?next=${encodeURIComponent(loc.pathname)}`}>
            Sign in
          </Link>
        )
      }
    >
      {signedIn ? "The project was deleted, or it's private and you're not in it." : "The link may have ended, or the project isn't public. Ask whoever sent it for a new one."}
    </Empty>
  );
}
