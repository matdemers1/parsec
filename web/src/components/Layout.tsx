import { Link, NavLink, Outlet, useLocation } from "react-router-dom";
import { useSession, useSignOut } from "../lib/session.tsx";

const NAV = [
  { to: "/", label: "Progress", end: true },
  { to: "/log", label: "Log" },
  { to: "/queues", label: "Queues" },
  { to: "/build", label: "Build" },
  { to: "/parts", label: "Parts" },
  { to: "/colours", label: "Colours" },
  { to: "/stock", label: "Filament" },
];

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

export function Layout() {
  const { owner, session } = useSession();
  const signOut = useSignOut();
  const loc = useLocation();
  return (
    <div className="min-h-screen pb-24">
      <header className="sticky top-0 z-40 border-b border-line bg-bg/90 backdrop-blur">
        <div className="mx-auto flex max-w-6xl items-center gap-3 px-4 py-2">
          <Link to="/" className="flex items-center gap-2 py-1">
            <Logo className="h-8 w-8" />
            <span className="font-display text-xl font-bold tracking-tight">Parsec</span>
          </Link>
          <nav className="ml-4 hidden gap-1 md:flex">
            {[...NAV, ...(owner ? [{ to: "/settings", label: "Settings" }] : [])].map((n) => (
              <NavLink key={n.to} to={n.to} end={n.end} className={({ isActive }) => `rounded-lg px-3 py-2 text-sm font-medium ${isActive ? "bg-card text-ink" : "text-muted hover:text-ink"}`}>
                {n.label}
              </NavLink>
            ))}
          </nav>
          <div className="ml-auto flex items-center gap-2">
            {owner ? (
              <>
                <span className="hidden text-xs text-muted sm:inline">{session?.user?.email}</span>
                <button className="btn-ghost min-h-[40px] px-3 text-sm" onClick={signOut}>
                  Sign out
                </button>
              </>
            ) : (
              <Link to={`/signin?next=${encodeURIComponent(loc.pathname)}`} className="btn-ghost min-h-[40px] px-3 text-sm">
                Owner sign-in
              </Link>
            )}
          </div>
        </div>
        <nav className="flex gap-1 overflow-x-auto px-3 pb-2 md:hidden">
          {[...NAV, ...(owner ? [{ to: "/settings", label: "Settings" }] : [])].map((n) => (
            <NavLink key={n.to} to={n.to} end={n.end} className={({ isActive }) => `shrink-0 rounded-lg px-3 py-2 text-sm font-medium ${isActive ? "bg-card text-ink" : "text-muted"}`}>
              {n.label}
            </NavLink>
          ))}
        </nav>
      </header>
      {owner && session && !session.totpEnrolled && (
        <div className="border-b border-warn/40 bg-warn/10 px-4 py-2 text-center text-sm">
          Two-factor sign-in isn't on yet. <Link className="font-semibold text-ginger underline" to="/settings#security">Set up an authenticator</Link>
        </div>
      )}
      <main className="mx-auto max-w-6xl px-4 py-5">
        <Outlet />
      </main>
      <footer className="mx-auto max-w-6xl px-4 pb-6 text-xs text-muted">
        A personal build log. Part renders are made from the STL files; no logos or booklet pages are shown publicly. Not affiliated with any toy company or film studio.
      </footer>
    </div>
  );
}
