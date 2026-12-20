import type { ReactNode } from "react";
import { NavLink, useNavigate, useParams } from "react-router-dom";
import { Spinner } from "../components/bits.tsx";
import { PageHead } from "../components/ui.tsx";
import { useSession } from "../lib/session.tsx";
import type { Permission } from "../../../src/shared/access.ts";
import { Diagnostics } from "./Diagnostics.tsx";
import { AuditTab, AlertsTab, SessionsTab } from "./admin/Activity.tsx";
import { GroupsTab, RolesTab, WhoCanTab } from "./admin/Access.tsx";
import { BackupsTab, HealthTab, MaintenanceTab, SecurityTab } from "./admin/Instance.tsx";
import { InvitesTab, PeopleTab, RequestsTab, useUsers } from "./admin/People.tsx";

/**
 * The admin panel (PARSEC-P-18, P-34…P-36): people, what they may do, what happened, and the instance itself. Each
 * section shows to people whose role holds its permission; the server checks every call (src/auth/routes.ts).
 */

interface Section {
  id: string;
  label: string;
  need: Permission;
  page: () => ReactNode;
}
const GROUPS: { label: string; sections: Section[] }[] = [
  {
    label: "People",
    sections: [
      { id: "people", label: "People", need: "admin.users", page: () => <PeopleTab /> },
      { id: "requests", label: "Requests", need: "admin.users", page: () => <RequestsTab /> },
      { id: "invites", label: "Invites", need: "admin.users", page: () => <InvitesTab /> },
    ],
  },
  {
    label: "Access",
    sections: [
      { id: "roles", label: "Roles", need: "admin.roles", page: () => <RolesTab /> },
      { id: "groups", label: "Groups", need: "admin.roles", page: () => <GroupsTab /> },
      { id: "access", label: "Who can", need: "admin.roles", page: () => <WhoCanTab /> },
    ],
  },
  {
    label: "Activity",
    sections: [
      { id: "audit", label: "Audit log", need: "admin.audit", page: () => <AuditTab /> },
      { id: "alerts", label: "Alerts", need: "admin.audit", page: () => <AlertsTab /> },
      { id: "sessions", label: "Sessions & tokens", need: "admin.security", page: () => <SessionsTab /> },
    ],
  },
  {
    label: "Instance",
    sections: [
      { id: "security", label: "Sign-up & security", need: "admin.settings", page: () => <SecurityTab /> },
      { id: "health", label: "Health", need: "admin.system", page: () => <HealthTab /> },
      { id: "backups", label: "Backups", need: "admin.system", page: () => <BackupsTab /> },
      { id: "maintenance", label: "Maintenance", need: "admin.system", page: () => <MaintenanceTab /> },
      { id: "diagnostics", label: "Diagnostics", need: "admin.diagnostics", page: () => <Diagnostics /> },
    ],
  },
];
/** Old links: Sign-up moved into Sign-up & security. */
const MOVED: Record<string, string> = { signup: "security" };

export default function Admin() {
  const { tab: asked } = useParams();
  const navigate = useNavigate();
  const { session, loading, can } = useSession();
  const users = useUsers(can("admin.users"));
  if (loading) return <Spinner />;
  const groups = GROUPS.map((g) => ({ ...g, sections: g.sections.filter((s) => session?.authenticated && can(s.need)) })).filter((g) => g.sections.length);
  if (!groups.length)
    return (
      <div className="card max-w-xl space-y-2 p-5">
        <h1 className="text-lg font-semibold">Admins only</h1>
        <p className="text-sm text-fg-muted">Your role doesn't include the admin panel. Ask an admin if you need something changed.</p>
      </div>
    );
  const all = groups.flatMap((g) => g.sections);
  const id = MOVED[asked ?? ""] ?? asked ?? all[0].id;
  const here = all.find((s) => s.id === id) ?? all[0];
  const pending = users.data?.pending ?? session?.pendingRequests ?? 0;
  const alerts = session?.adminAlerts ?? 0;
  const count = (s: Section) => (s.id === "requests" ? pending : s.id === "alerts" ? alerts : 0);
  const to = (s: Section) => (s.id === all[0].id ? "/admin" : `/admin/${s.id}`);
  return (
    <div className="space-y-6">
      <PageHead title="Admin" sub="Who has an account and what they may do, what happened, and how this server is doing." />
      <div className="lg:grid lg:grid-cols-[200px_minmax(0,1fr)] lg:gap-8">
        <label className="mb-4 block lg:hidden">
          <span className="sr-only">Admin section</span>
          <select className="input w-full" value={here.id} onChange={(e) => navigate(to(all.find((s) => s.id === e.target.value)!))}>
            {groups.map((g) => (
              <optgroup key={g.label} label={g.label}>
                {g.sections.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.label}
                    {count(s) ? ` (${count(s)})` : ""}
                  </option>
                ))}
              </optgroup>
            ))}
          </select>
        </label>
        <nav aria-label="Admin sections" className="hidden space-y-5 lg:block">
          {groups.map((g) => (
            <div key={g.label} className="space-y-1">
              <h2 className="px-3 text-xs font-medium uppercase tracking-wide text-fg-muted">{g.label}</h2>
              {g.sections.map((s) => (
                <NavLink
                  key={s.id}
                  to={to(s)}
                  end
                  className={() => `flex items-center justify-between rounded-lg px-3 py-1.5 text-sm ${s.id === here.id ? "bg-surface-sunken font-medium text-fg" : "text-fg-secondary hover:bg-surface-sunken/60 hover:text-fg"}`}
                >
                  {s.label}
                  {count(s) > 0 && <span className="rounded-full bg-accent-ginger/15 px-1.5 text-xs font-semibold text-accent-ginger">{count(s)}</span>}
                </NavLink>
              ))}
            </div>
          ))}
        </nav>
        <main className="min-w-0 space-y-4">
          <h2 className="text-lg font-semibold">{here.label}</h2>
          {here.page()}
        </main>
      </div>
    </div>
  );
}
