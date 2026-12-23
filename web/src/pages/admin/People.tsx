import { useQuery } from "@tanstack/react-query";
import { useEffect, useMemo, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { Loading } from "../../components/bits.tsx";
import { Menu, MenuItem } from "../../components/dialog.tsx";
import { Icon } from "../../components/Layout.tsx";
import { download, useUsers } from "../../lib/adminUsers.ts";
import { api, type AdminUser } from "../../lib/api.ts";
import { ago, date } from "../../lib/format.ts";
import { useSession } from "../../lib/session.tsx";
import { Person } from "./Person.tsx";
import { usePersonActions } from "./personActions.tsx";
import { Acts, nameOf, OutcomeBar, plural, Rows, useDo, useForEach, useRoles, Who, type Col, type Outcome } from "./shared.tsx";

/**
 * Admin › People (PARSEC-P-18, T-34.6, T-46.3): who has an account, with what an admin does to one on its row, and the
 * same for several at once. Pressing a row opens everything about that person under the table.
 */
type Sort = "seen" | "name" | "joined";
const HERE_NOW = 5 * 60_000;

export function PeoplePage() {
  const all = useUsers();
  const users = all.data?.users;
  const { session, can } = useSession();
  const me = session?.user?.id ?? "";
  const roles = useRoles();
  const canRoles = can("admin.roles");
  const crew = useQuery({ queryKey: ["admin", "groups"], queryFn: () => api<{ groups: { id: number; name: string }[] }>("/api/admin/groups"), enabled: canRoles });
  const { run, menu, changeRole, askRole, ask, dialogs } = usePersonActions(users ?? []);
  const forEach = useForEach();
  const [params, setParams] = useSearchParams();
  const [q, setQ] = useState("");
  const [show, setShow] = useState("");
  const [role, setRole] = useState("");
  const [sort, setSort] = useState<Sort>("seen");
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [said, setSaid] = useState<Outcome | null>(null);
  const [busy, setBusy] = useState(false);
  const openId = params.get("person");
  const panel = useRef<HTMLDivElement>(null);
  const openPerson = (id: string | null) => setParams(id ? { person: id } : {}, { replace: true });
  useEffect(() => {
    // Only when it's off the screen, as on a phone.
    if (openId && users && panel.current && panel.current.getBoundingClientRect().top > innerHeight - 120) panel.current.scrollIntoView({ block: "start", behavior: "smooth" });
  }, [openId, !!users]);

  const rows = useMemo(() => {
    const t = q.trim().toLowerCase();
    const by: Record<Sort, (a: AdminUser, b: AdminUser) => number> = {
      seen: (a, b) => (b.lastSeenAt ?? "").localeCompare(a.lastSeenAt ?? "") || nameOf(a).localeCompare(nameOf(b)),
      name: (a, b) => nameOf(a).localeCompare(nameOf(b)),
      joined: (a, b) => b.createdAt.localeCompare(a.createdAt),
    };
    return (users ?? [])
      .filter((u) => u.status !== "pending")
      .filter((u) => !show || (show === "no2" ? u.status === "active" && u.hasPassword && !u.totp : show === "locked" ? !!u.lockedUntil : u.status === show))
      .filter((u) => !role || u.role === role || u.groups.some((g) => `g${g.id}` === role))
      .filter((u) => !t || `${u.displayName} ${u.email} ${u.roleName} ${u.groups.map((g) => g.name).join(" ")}`.toLowerCase().includes(t))
      .sort(by[sort]);
  }, [users, q, show, role, sort]);
  const groups = useMemo(() => [...new Map((users ?? []).flatMap((u) => u.groups).map((g) => [g.id, g])).values()].sort((a, b) => a.name.localeCompare(b.name)), [users]);
  const exportList = () => download("/api/admin/users/export");

  useDo(!!users && (!canRoles || !!roles.data), (d) => {
    if (d.do === "export-list") return exportList();
    const u = users!.find((x) => x.id === d.id);
    if (u) run(u, d.do);
  });

  if (!users) return <Loading q={all} what="the people" />;
  const chosen = rows.filter((u) => picked.has(u.id));
  const person = users.find((u) => u.id === openId && u.status !== "pending");
  const batch = async (what: (u: AdminUser) => Promise<unknown>, done: (n: number) => string) => {
    setBusy(true);
    setSaid(await forEach(chosen, nameOf, what, done));
    setBusy(false);
    setPicked(new Set());
  };
  const notMe = (u: AdminUser, why: string) => (u.id === me ? Promise.reject(new Error(why)) : null);

  const cols: Col<AdminUser>[] = [
    {
      head: "Person",
      phone: "title",
      cell: (u) => (
        <Who name={nameOf(u)} email={u.email}>
          {u.id === me && <span className="text-fg-muted"> (you)</span>}
          {(u.status === "disabled" || u.lockedUntil) && (
            <span className="font-semibold text-status-bad" title={u.lockedUntil ? `Too many wrong passwords; locked until ${date(u.lockedUntil)}` : undefined}>
              {" "}
              {[u.status === "disabled" && "Off", u.lockedUntil && "Locked"].filter(Boolean).join(", ")}
            </span>
          )}
        </Who>
      ),
    },
    {
      head: "Role",
      className: "w-[150px]",
      cell: (u) =>
        u.id === me || !canRoles ? (
          <span className="text-fg" title={u.id === me ? "Another admin has to change your role" : "Changing roles needs that permission"}>
            {u.roleName}
          </span>
        ) : (
          <select className="input input-sm w-[142px]" aria-label={`${nameOf(u)}'s role`} value={u.role} onChange={(e) => void changeRole(u, e.target.value)}>
            {(roles.data?.roles ?? [{ id: u.role, name: u.roleName }]).map((r) => (
              <option key={r.id} value={r.id}>
                {r.name}
              </option>
            ))}
          </select>
        ),
    },
    { head: "Groups", from: "lg", cell: (u) => <span className={u.groups.length ? "" : "text-fg-muted"}>{u.groups.map((g) => g.name).join(", ") || "None"}</span> },
    { head: "Two-step", from: "md", cell: (u) => (u.totp ? "On" : !u.hasPassword && u.d3Auth ? "D3 Auth" : <span className="text-status-warn">Off</span>) },
    { head: "Projects", from: "xl", cell: (u) => <span className="tabular">{u.projects}</span> },
    { head: "Printers", from: "xl", cell: (u) => <span className="tabular">{u.printers}</span> },
    { head: "Signed in", from: "xl", phone: "hide", cell: (u) => <span className="tabular" title={`${plural(u.sessions, "place")}`}>{u.sessions}</span> },
    { head: "Tokens", from: "xl", phone: "hide", cell: (u) => <span className="tabular">{u.tokens}</span> },
    {
      head: "Last seen",
      from: "md",
      cell: (u) => (!u.lastSeenAt ? "Never" : u.sessions && Date.now() - new Date(u.lastSeenAt).getTime() < HERE_NOW ? <span className="text-status-good">Here now</span> : <span className="whitespace-nowrap">{ago(u.lastSeenAt)}</span>),
    },
    {
      head: <span className="sr-only">Actions</span>,
      phone: "actions",
      cell: (u) => (
        <Acts>
          {u.status === "disabled" ? (
            <button className="btn-ghost btn-sm" onClick={() => run(u, "on")}>
              Turn on
            </button>
          ) : u.lockedUntil ? (
            <button className="btn-ghost btn-sm" onClick={() => run(u, "unlock")}>
              Unlock
            </button>
          ) : (
            can("admin.audit") && (
              <Link className="btn-ghost btn-sm" to={`/admin/activity?user=${u.id}`} title="What they did, and what was done to their account">
                Activity
              </Link>
            )
          )}
          <Menu label={`More for ${nameOf(u)}`} className="btn-ghost btn-sm" trigger={<Icon name="more" className="h-3.5 w-3.5" />} width="w-64">
            {menu(u).map((a) => (
              <MenuItem key={a.do} bad={a.bad} hint={a.hint} onClick={() => run(u, a.do)}>
                {a.label}
              </MenuItem>
            ))}
          </Menu>
        </Acts>
      ),
    },
  ];

  return (
    <div className="space-y-3">
      <div className="flex min-h-[32px] flex-wrap items-center gap-2" role={chosen.length ? "region" : undefined} aria-label={chosen.length ? "People picked" : undefined}>
        {chosen.length ? (
          <>
            <span className="pr-1 text-[13px] font-semibold">{chosen.length} picked</span>
            {canRoles && (
              <select
                className="input input-sm w-auto"
                aria-label="Give them a role"
                value=""
                disabled={busy}
                onChange={async (e) => {
                  const r = roles.data?.roles.find((x) => x.id === e.target.value);
                  if (r && (await askRole(chosen, r))) void batch((u) => notMe(u, "you can't change your own role") ?? api(`/api/admin/users/${u.id}`, { method: "PATCH", json: { role: r.id } }), (n) => `${plural(n, "person is", "people are")} now ${r.name}`);
                }}
              >
                <option value="">Give them a role</option>
                {roles.data?.roles.map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.name}
                  </option>
                ))}
              </select>
            )}
            {canRoles && !!crew.data?.groups.length && (
              <select
                className="input input-sm w-auto"
                aria-label="Add them to a group"
                value=""
                disabled={busy}
                onChange={(e) => {
                  const g = crew.data!.groups.find((x) => String(x.id) === e.target.value);
                  if (g) void batch((u) => api(`/api/admin/groups/${g.id}/members/${u.id}`, { method: "PUT" }), (n) => `${plural(n, "person", "people")} added to ${g.name}`);
                }}
              >
                <option value="">Add to a group</option>
                {crew.data.groups.map((g) => (
                  <option key={g.id} value={g.id}>
                    {g.name}
                  </option>
                ))}
              </select>
            )}
            <button className="btn-ghost btn-sm" disabled={busy} onClick={() => void batch((u) => notMe(u, "that's you, and it would sign you out here") ?? api(`/api/admin/users/${u.id}/sign-out`, { method: "POST" }), (n) => `${plural(n, "person", "people")} signed out everywhere`)}>
              Sign out everywhere
            </button>
            {chosen.some((u) => u.status === "disabled") && (
              <button className="btn-ghost btn-sm" disabled={busy} onClick={() => void batch((u) => api(`/api/admin/users/${u.id}`, { method: "PATCH", json: { disabled: false } }), (n) => `${plural(n, "account")} on`)}>
                Turn on
              </button>
            )}
            <button
              className="btn-bad btn-sm"
              disabled={busy}
              onClick={async () => {
                if (await ask({ title: `Turn off ${plural(chosen.length, "account")}?`, body: "They're signed out at once and their API tokens stop working for good. Their projects stay.", action: "Turn off", bad: true }))
                  void batch((u) => api(`/api/admin/users/${u.id}`, { method: "PATCH", json: { disabled: true } }), (n) => `${plural(n, "account")} turned off`);
              }}
            >
              Turn off
            </button>
            <button className="btn-quiet btn-sm" onClick={() => setPicked(new Set())}>
              Clear
            </button>
          </>
        ) : (
          <>
            <div className="relative w-full sm:w-[210px]">
              <Icon name="search" className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-fg-muted" />
              <input className="input input-sm pl-8" type="search" placeholder="Name or email" aria-label="Find someone" value={q} onChange={(e) => setQ(e.target.value)} />
            </div>
            <select className="input input-sm w-auto" aria-label="Which accounts" value={show} onChange={(e) => setShow(e.target.value)}>
              <option value="">On and off</option>
              <option value="active">On</option>
              <option value="disabled">Off</option>
              <option value="locked">Locked</option>
              <option value="no2">Without two-step</option>
            </select>
            <select className="input input-sm w-auto max-w-[180px]" aria-label="Role or group" value={role} onChange={(e) => setRole(e.target.value)}>
              <option value="">Any role or group</option>
              <optgroup label="Role">
                {roles.data?.roles.map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.name}
                  </option>
                ))}
              </optgroup>
              {groups.length > 0 && (
                <optgroup label="Group">
                  {groups.map((g) => (
                    <option key={g.id} value={`g${g.id}`}>
                      {g.name}
                    </option>
                  ))}
                </optgroup>
              )}
            </select>
            <select className="input input-sm w-auto" aria-label="Sort by" value={sort} onChange={(e) => setSort(e.target.value as Sort)}>
              <option value="seen">Last seen first</option>
              <option value="name">By name</option>
              <option value="joined">Newest first</option>
            </select>
          </>
        )}
        <div className="ml-auto flex gap-2">
          <button className="btn-ghost btn-sm" onClick={exportList}>
            <Icon name="download" className="h-3.5 w-3.5" /> Export the list
          </button>
          <Link className="btn-primary btn-sm" to="/admin#invites">
            <Icon name="plus" className="h-3.5 w-3.5" /> Invite someone
          </Link>
        </div>
      </div>
      {said && <OutcomeBar o={said} onClose={() => setSaid(null)} />}
      <section className="card overflow-hidden" aria-label="People">
        <Rows
          label="People"
          cols={cols}
          rows={rows}
          rowKey={(u) => u.id}
          empty="Nobody matches."
          picked={picked}
          onPick={(ks, on) => setPicked((s) => (on ? new Set([...s, ...ks]) : new Set([...s].filter((x) => !ks.includes(x)))))}
          onRow={(u) => openPerson(openId === u.id ? null : u.id)}
          open={person?.id}
        />
      </section>
      {person && (
        <div ref={panel} className="scroll-mt-4">
          <Person key={person.id} u={person} actions={menu(person)} run={(d) => run(person, d)} onClose={() => openPerson(null)} />
        </div>
      )}
      {dialogs}
    </div>
  );
}
