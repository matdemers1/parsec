import { useQuery } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { Navigate, NavLink, useLocation, useParams } from "react-router-dom";
import { Empty, Spinner } from "../components/bits.tsx";
import { Hold } from "../components/Hold.tsx";
import { Icon } from "../components/Layout.tsx";
import { TabStrip } from "../components/ui.tsx";
import { useUsers } from "../lib/adminUsers.ts";
import { api } from "../lib/api.ts";
import { openFind } from "../lib/find.ts";
import { useSession } from "../lib/session.tsx";
import type { Permission } from "../../../src/shared/access.ts";
import { AccessPage } from "./admin/Access.tsx";
import { ActivityPage } from "./admin/Activity.tsx";
import { PeoplePage } from "./admin/People.tsx";
import { ReportsPage } from "./admin/Reports.tsx";
import { RulesPage } from "./admin/Rules.tsx";
import { ServerPage } from "./admin/Server.tsx";
import { SigninsPage } from "./admin/Signins.tsx";
import { Todo } from "./admin/Todo.tsx";
import { Key } from "./admin/shared.tsx";

/**
 * Admin (PARSEC-P-18, P-34…P-36, T-46.3, T-46.4): dense and quick, with what waits first. Each page shows to people whose
 * role holds one of its permissions; the server checks every call (src/auth/routes.ts).
 */
interface Page {
  id: string;
  label: string;
  /** Any one of these. */
  need: Permission[];
  page: () => ReactNode;
}
const PAGES: Page[] = [
  { id: "", label: "To do", need: ["admin.users", "admin.audit"], page: () => <Todo /> },
  { id: "people", label: "People", need: ["admin.users"], page: () => <PeoplePage /> },
  { id: "access", label: "Access", need: ["admin.roles"], page: () => <AccessPage /> },
  { id: "activity", label: "Activity", need: ["admin.audit"], page: () => <ActivityPage /> },
  { id: "signins", label: "Sign-ins", need: ["admin.security"], page: () => <SigninsPage /> },
  { id: "rules", label: "Rules", need: ["admin.settings", "admin.security"], page: () => <RulesPage /> },
  { id: "server", label: "Server", need: ["admin.system"], page: () => <ServerPage /> },
  { id: "reports", label: "Reports", need: ["admin.diagnostics"], page: () => <ReportsPage /> },
];
/** Where the pages before 1.22 went, so links in old alerts and bookmarks still land. */
const MOVED: Record<string, string> = {
  requests: "/admin",
  alerts: "/admin",
  invites: "/admin#invites",
  roles: "/admin/access",
  groups: "/admin/access/groups",
  audit: "/admin/activity",
  sessions: "/admin/signins",
  security: "/admin/rules",
  instance: "/admin/rules",
  signup: "/admin/rules",
  health: "/admin/server",
  backups: "/admin/server#backups",
  maintenance: "/admin/server#maintenance",
  diagnostics: "/admin/reports",
};

const LEVEL = { ok: ["bg-status-good", "Server fine"], warn: ["bg-status-warn", "Server needs a look"], bad: ["bg-status-bad", "Something's not working"] } as const;

/** How the server is doing, on every page of Admin. */
function ServerDot() {
  const q = useQuery({ queryKey: ["admin", "health"], queryFn: () => api<{ level: keyof typeof LEVEL }>("/api/admin/health"), refetchInterval: 60_000, staleTime: 30_000 });
  if (!q.data) return null;
  const [dot, words] = LEVEL[q.data.level];
  return (
    <NavLink to="/admin/server" className="flex items-center gap-1.5 whitespace-nowrap text-xs text-fg-secondary hover:text-fg">
      <span className={`h-[7px] w-[7px] rounded-full ${dot}`} />
      {words}
    </NavLink>
  );
}

export default function Admin() {
  const { tab: asked = "" } = useParams();
  const loc = useLocation();
  const { session, loading, can } = useSession();
  const users = useUsers(can("admin.users"));
  const reports = useQuery({ queryKey: ["admin", "diag", "summary"], queryFn: () => api<{ openReports: number }>("/api/admin/diag/summary"), enabled: can("admin.diagnostics"), staleTime: 60_000 });
  if (loading) return <Spinner />;
  const pages = PAGES.filter((p) => session?.authenticated && p.need.some(can));
  if (!pages.length)
    return (
      <Empty title="Admins only">
        Your role doesn't include Admin. Ask an admin if you need something changed.
      </Empty>
    );
  if (MOVED[asked]) {
    const [to, hash] = MOVED[asked].split("#");
    return <Navigate replace to={{ pathname: to, search: loc.search, hash: hash ?? loc.hash }} />;
  }
  const here = pages.find((p) => p.id === asked);
  // Someone who may only read the log opens Admin on the log, not on an empty page.
  if (!here) return <Navigate replace to={`/admin/${pages[0].id}`} />;
  const waiting = (can("admin.users") ? (users.data?.pending ?? session?.pendingRequests ?? 0) : 0) + (can("admin.audit") ? (session?.adminAlerts ?? 0) : 0);
  const count: Record<string, [n: number, amber?: boolean]> = { "": [waiting, true], people: [users.data?.users.filter((u) => u.status !== "pending").length ?? 0], reports: [reports.data?.openReports ?? 0, true] };
  return (
    <div className="dense space-y-3">
      <header className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <h1 className="text-xl font-semibold tracking-tight">Admin</h1>
        <div className="order-last min-w-0 basis-full xl:order-none xl:flex-1 xl:basis-0">
          <TabStrip label="Admin pages" at={here.id} bare>
            {pages.map((p) => {
              const [n, amber] = count[p.id] ?? [0];
              return (
                <NavLink
                  key={p.id}
                  to={p.id ? `/admin/${p.id}` : "/admin"}
                  end={!p.id}
                  className={({ isActive }) => `flex h-[30px] shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg px-2.5 text-[13px] font-medium ${isActive ? "bg-surface-selected text-fg" : "text-fg-secondary hover:bg-surface-sunken hover:text-fg"}`}
                >
                  {p.label}
                  {n > 0 && <span className={`tabular text-[11px] font-semibold ${amber ? "text-status-warn" : "text-fg-muted"}`}>{n}</span>}
                </NavLink>
              );
            })}
          </TabStrip>
        </div>
        <div className="ml-auto flex items-center gap-3">
          {can("admin.system") && <ServerDot />}
          <button type="button" onClick={openFind} className="hidden h-[30px] items-center gap-2 rounded-lg bg-surface-sunken pl-2.5 pr-1.5 text-[13px] text-fg-muted hover:text-fg sm:flex xl:w-[200px]">
            <Icon name="search" className="h-3.5 w-3.5" />
            <span className="flex-1 whitespace-nowrap text-left">Find or do anything</span>
            <Key>⌘K</Key>
          </button>
        </div>
      </header>
      <Hold name={`tab ${loc.pathname}`}>{here.page()}</Hold>
    </div>
  );
}
