import { useQuery } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import { Link, NavLink, Outlet, useLocation } from "react-router-dom";
import { api, type ProjectListItem } from "../lib/api.ts";
import { useProject } from "../lib/project.tsx";
import { useSession, useSignOut } from "../lib/session.tsx";

export function Logo({ className = "" }: { className?: string }) {
  return (
    <svg viewBox="0 0 64 64" className={className} aria-hidden>
      <circle cx="32" cy="34" r="17" fill="none" stroke="rgb(var(--ginger))" strokeWidth="4" />
      <rect x="25" y="13" width="14" height="8" rx="2" fill="rgb(var(--teal))" />
      <rect x="27" y="10" width="4" height="4" rx="1" fill="rgb(var(--teal))" />
      <rect x="33" y="10" width="4" height="4" rx="1" fill="rgb(var(--teal))" />
      <circle cx="32" cy="34" r="4" fill="rgb(var(--ink))" />
    </svg>
  );
}

/** Which project you're looking at, and the others you can open (PARSEC-T-5.4). */
function ProjectSwitcher() {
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
    document.addEventListener("mousedown", close);
    return () => document.removeEventListener("mousedown", close);
  }, [open]);
  const projects = list.data ?? [];
  if (!signedIn && projects.length <= 1) return null;
  const mine = projects.filter((p) => p.role);
  const others = projects.filter((p) => !p.role);
  const href = (p: ProjectListItem) => `/p/${p.slug}`;
  return (
    <div className="relative flex min-w-0" ref={ref}>
      <button className="flex min-w-0 max-w-[16rem] items-center gap-1 rounded-lg px-2 py-2 text-sm font-semibold text-ink2 hover:bg-card" aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen(!open)}>
        <span className="truncate">{info?.name ?? "Projects"}</span>
        <span aria-hidden className="text-muted">
          ▾
        </span>
      </button>
      {open && (
        <div role="menu" className="absolute left-0 top-full z-50 mt-1 w-72 max-w-[calc(100vw-2rem)] rounded-2xl border border-line bg-card p-2 shadow-xl">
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

export function Layout() {
  const { signedIn, session } = useSession();
  const signOut = useSignOut();
  const loc = useLocation();
  const { to, falcon, isOwner, canEdit, info, slug } = useProject();
  // Model libraries you own or reach through a project (PARSEC-REQ-030).
  const libs = useQuery({ queryKey: ["libraries"], queryFn: () => api<unknown[]>("/api/libraries"), enabled: signedIn, staleTime: 5 * 60_000 });
  const hasLibrary = (libs.data?.length ?? 0) > 0;
  // Account-level pages (/projects, /account) sit outside any project: their nav points at the default project.
  const NAV = [
    { to: to("/"), label: "Progress", end: true },
    { to: to("/log"), label: "Log" },
    { to: to("/queues"), label: "Queues" },
    ...(falcon ? [{ to: to("/build"), label: "Build" }] : info ? [{ to: to("/steps"), label: "Steps" }] : []),
    { to: to("/parts"), label: "Parts" },
    ...(falcon ? [{ to: to("/colours"), label: "Colours" }] : info ? [{ to: to("/materials"), label: "Materials" }] : []),
    { to: to("/stock"), label: "Filament" },
    ...(canEdit && info && !falcon ? [{ to: to("/import"), label: "Import" }] : []),
    ...(isOwner ? [{ to: to("/settings"), label: "Settings" }] : []),
  ];
  return (
    <div className="min-h-screen pb-24">
      <header className="sticky top-0 z-40 border-b border-line bg-bg/90 backdrop-blur">
        <div className="mx-auto flex max-w-6xl items-center gap-1 px-4 py-2 sm:gap-2">
          <Link to={slug ? to("/") : "/"} className="flex shrink-0 items-center gap-2 py-1">
            <Logo className="h-8 w-8" />
            <span className="hidden font-display text-xl font-bold tracking-tight sm:inline">Parsec</span>
          </Link>
          <ProjectSwitcher />
          <nav className="ml-2 hidden gap-1 xl:flex">
            {NAV.map((n) => (
              <NavLink key={n.to} to={n.to} end={n.end} className={({ isActive }) => `rounded-lg px-3 py-2 text-sm font-medium ${isActive ? "bg-card text-ink" : "text-muted hover:text-ink"}`}>
                {n.label}
              </NavLink>
            ))}
          </nav>
          <div className="ml-auto flex shrink-0 items-center gap-1">
            {signedIn ? (
              <>
                {hasLibrary && (
                  <Link to="/library" className="btn-ghost min-h-[40px] px-3 text-sm">
                    Library
                  </Link>
                )}
                <Link to="/account" className="btn-ghost min-h-[40px] px-3 text-sm" title={session?.user?.email}>
                  Account
                </Link>
                <button className="btn-ghost min-h-[40px] px-3 text-sm" onClick={signOut}>
                  Sign out
                </button>
              </>
            ) : (
              <Link to={`/signin?next=${encodeURIComponent(loc.pathname)}`} className="btn-ghost min-h-[40px] px-3 text-sm">
                Sign in
              </Link>
            )}
          </div>
        </div>
        <nav className="flex gap-1 overflow-x-auto px-3 pb-2 xl:hidden">
          {NAV.map((n) => (
            <NavLink key={n.to} to={n.to} end={n.end} className={({ isActive }) => `shrink-0 rounded-lg px-3 py-2 text-sm font-medium ${isActive ? "bg-card text-ink" : "text-muted"}`}>
              {n.label}
            </NavLink>
          ))}
        </nav>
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
