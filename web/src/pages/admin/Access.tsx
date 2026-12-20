import { useQuery } from "@tanstack/react-query";
import { useMemo, useState, type FormEvent, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { Empty, Loading } from "../../components/bits.tsx";
import { Check, Dialog, DialogActions, Field, Menu, MenuItem, useAsk } from "../../components/dialog.tsx";
import { Icon } from "../../components/Layout.tsx";
import { Panel, Pill, Segmented } from "../../components/ui.tsx";
import { api, type AdminUser } from "../../lib/api.ts";
import { useSession } from "../../lib/session.tsx";
import { isAdminPermission, PERMISSION_GROUPS, type Permission } from "../../../../src/shared/access.ts";
import { Initials, nameOf, Note, useAdminAction, useRoles, type Role } from "./shared.tsx";

/**
 * Admin › Access (PARSEC-T-35.2…T-35.4): the roles and what each may do, groups of people, and who can do what and why.
 * The server checks every call; this only hides what the person signed in couldn't do anyway.
 */

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

// ---------- roles ----------

export function RolesTab() {
  const q = useRoles();
  const { can } = useSession();
  const { confirm } = useAsk();
  const act = useAdminAction();
  const [editing, setEditing] = useState<{ role: Role | null; copyOf?: Role } | null>(null);
  if (!q.data) return <Loading q={q} what="the roles" />;
  const { roles, permissions } = q.data;
  const edit = can("admin.roles");
  const remove = async (r: Role) => {
    if (r.people || r.groups) {
      await confirm({
        title: `${r.name} is in use`,
        body: `${plural(r.people, "person has", "people have")} this role and ${plural(r.groups, "group gives", "groups give")} it. Move them to another role first, then it can be deleted.`,
        action: "OK",
        cancel: "Close",
      });
      return;
    }
    if (!(await confirm({ title: `Delete the ${r.name} role?`, body: "Nobody has it, so nothing changes for anyone. This can't be undone.", action: "Delete role", bad: true }))) return;
    await act(() => api(`/api/admin/roles/${r.id}`, { method: "DELETE" }), `${r.name} deleted`);
  };
  return (
    <div className="space-y-4">
      <Panel
        title="Roles"
        right={
          edit && (
            <button className="btn-primary btn-sm" onClick={() => setEditing({ role: null })}>
              New role
            </button>
          )
        }
      >
        <ul className="divide-y divide-edge">
          {roles.map((r) => (
            <li key={r.id} className="flex flex-wrap items-center gap-x-4 gap-y-2 px-5 py-3">
              <div className="min-w-0 flex-1 basis-full sm:basis-0">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-medium">{r.name}</span>
                  {r.builtin && <Pill>Built in</Pill>}
                  {r.permissions.some(isAdminPermission) && <Pill tone="ginger">Admin</Pill>}
                </div>
                {r.blurb && <p className="text-sm text-fg-muted">{r.blurb}</p>}
              </div>
              <span className="text-sm text-fg-muted tabular">
                {plural(r.people, "person", "people")}
                {r.groups ? ` · ${plural(r.groups, "group")}` : ""} · {plural(r.permissions.length, "permission")}
              </span>
              {edit && (
                <Menu label={`More for ${r.name}`}>
                  {!r.builtin && <MenuItem onClick={() => setEditing({ role: r })}>Edit</MenuItem>}
                  <MenuItem hint="A new role that starts with the same permissions" onClick={() => setEditing({ role: null, copyOf: r })}>
                    Copy
                  </MenuItem>
                  {!r.builtin && (
                    <MenuItem bad onClick={() => void remove(r)}>
                      Delete
                    </MenuItem>
                  )}
                </Menu>
              )}
            </li>
          ))}
        </ul>
      </Panel>

      <section className="card overflow-x-auto">
        <table className="w-full text-xs sm:text-sm" aria-label="What each role can do">
          <thead>
            <tr className="border-b border-edge text-left">
              <th scope="col" className="label px-4 py-3 font-medium">
                What they can do
              </th>
              {roles.map((r) => (
                <th key={r.id} scope="col" className="px-1.5 py-3 text-center font-semibold sm:px-3">
                  {r.name}
                </th>
              ))}
            </tr>
          </thead>
          {permissions.map((g) => (
            <tbody key={g.group} className="divide-y divide-edge border-b border-edge last:border-b-0">
              <tr>
                <th scope="rowgroup" colSpan={roles.length + 1} className="bg-surface-sunken px-4 py-2 text-left text-xs font-semibold text-fg-secondary">
                  {g.group}
                </th>
              </tr>
              {g.permissions.map((p) => (
                <tr key={p.id}>
                  <th scope="row" className="px-4 py-2.5 text-left font-normal text-fg-secondary">
                    {p.label}
                  </th>
                  {roles.map((r) => (
                    <td key={r.id} className="px-1.5 py-2.5 text-center sm:px-3">
                      {r.permissions.includes(p.id) ? (
                        <span role="img" aria-label="yes">
                          <Icon name="check" className="mx-auto h-4 w-4 text-accent-teal" />
                        </span>
                      ) : (
                        <span className="text-fg-muted" aria-label="no">
                          –
                        </span>
                      )}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          ))}
        </table>
      </section>

      <div className="grid gap-3 sm:grid-cols-2">
        <Note title="Roles sit on top of projects and printers">
          Inside a project its owner still decides who can view or edit, and a printer's sharing still decides who can watch, use or control it. A role is the most they can ever get: someone without "Change projects" stays view only, whatever a project gives them.
        </Note>
        <Note title="Groups add to a role">
          Someone in a group that gives a role can do everything their own role allows, plus everything the group's role allows. Nobody can hand out a permission they don't have themselves.
        </Note>
      </div>

      {editing && <RoleEditor role={editing.role} copyOf={editing.copyOf} onClose={() => setEditing(null)} />}
    </div>
  );
}

function RoleEditor({ role, copyOf, onClose }: { role: Role | null; copyOf?: Role; onClose: () => void }) {
  const { session } = useSession();
  const act = useAdminAction();
  const mine = new Set(session?.permissions ?? []);
  const start = role ?? copyOf;
  const [name, setName] = useState(role?.name ?? (copyOf ? `${copyOf.name} (copy)` : ""));
  const [blurb, setBlurb] = useState(start?.blurb ?? "");
  const [picked, setPicked] = useState<Set<Permission>>(() => new Set(start?.permissions ?? []));
  const [busy, setBusy] = useState(false);
  const [tried, setTried] = useState(false);
  const wrong = name.trim() ? null : "Give it a name";
  const toggle = (p: Permission, on: boolean) =>
    setPicked((s) => {
      const n = new Set(s);
      if (on) n.add(p);
      else n.delete(p);
      return n;
    });
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (wrong) return setTried(true);
    setBusy(true);
    const json = { name: name.trim(), blurb: blurb.trim(), permissions: [...picked] };
    await act(async () => {
      await api(role ? `/api/admin/roles/${role.id}` : "/api/admin/roles", { method: role ? "PUT" : "POST", json });
      onClose();
    }, role ? `${json.name} saved` : `${json.name} made`);
    setBusy(false);
  };
  const admin = [...picked].some(isAdminPermission);
  return (
    <Dialog title={role ? `Edit ${role.name}` : copyOf ? `Copy ${copyOf.name}` : "New role"} sub="Pick what people with this role may do." width="lg" busy={busy} onClose={onClose}>
      <form className="space-y-5" onSubmit={submit}>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Name" error={tried ? wrong : null}>
            <input className="input" value={name} maxLength={40} autoFocus onChange={(e) => setName(e.target.value)} aria-invalid={tried && !!wrong} />
          </Field>
          <Field label="What it's for" hint="A line people see beside the role">
            <input className="input" value={blurb} maxLength={200} onChange={(e) => setBlurb(e.target.value)} />
          </Field>
        </div>
        <div className="space-y-4">
          {(Object.entries(PERMISSION_GROUPS) as [string, Record<Permission, string>][]).map(([group, ps]) => (
            <fieldset key={group} className="space-y-2">
              <legend className="label mb-1">{group}</legend>
              <div className="grid gap-2 sm:grid-cols-2">
                {(Object.entries(ps) as [Permission, string][]).map(([id, label]) => {
                  const off = !mine.has(id) && !picked.has(id);
                  return (
                    <Check
                      key={id}
                      checked={picked.has(id)}
                      disabled={off}
                      onChange={(v) => toggle(id, v)}
                      label={
                        <>
                          {label}
                          {isAdminPermission(id) && (
                            <span className="ml-1.5 align-middle">
                              <Pill tone="ginger">Admin</Pill>
                            </span>
                          )}
                        </>
                      }
                      hint={off ? "You can't give this: your own role doesn't have it" : undefined}
                    />
                  );
                })}
              </div>
            </fieldset>
          ))}
        </div>
        <DialogActions note={admin ? "This role can reach the admin panel." : `${plural(picked.size, "permission")} picked`}>
          <button type="button" className="btn-ghost" onClick={onClose} disabled={busy}>
            Cancel
          </button>
          <button className="btn-primary" disabled={busy}>
            {role ? "Save" : "Make role"}
          </button>
        </DialogActions>
      </form>
    </Dialog>
  );
}

// ---------- groups ----------

interface Group {
  id: number;
  name: string;
  note: string;
  roleId: string | null;
  roleName: string | null;
  members: { id: string; name: string; email: string }[];
  projects: { id: number; slug: string; name: string; role: "view" | "edit" }[];
  printers: { id: number; name: string; access: "watch" | "use" | "control" }[];
}

const LEVEL: Record<string, string> = { owner: "Owner", edit: "Can edit", view: "Can view", watch: "Watch", use: "Use", control: "Control" };

/** Everyone, every project and every printer, by name: what these pages pick from. */
interface DirUser {
  id: string;
  email: string;
  displayName: string;
  status: AdminUser["status"];
  roleName: string;
  printerList: { id: number; name: string; model: string }[];
}
function useDirectory() {
  return useQuery({ queryKey: ["admin", "directory"], queryFn: () => api<{ users: DirUser[]; projects: { id: number; slug: string; name: string; owner: string | null }[] }>("/api/admin/directory"), staleTime: 30_000 });
}
const usePeople = (_enabled?: boolean) => useDirectory();

export function GroupsTab() {
  const { can } = useSession();
  const q = useQuery({ queryKey: ["admin", "groups"], queryFn: () => api<{ groups: Group[] }>("/api/admin/groups") });
  const act = useAdminAction();
  const { confirm } = useAsk();
  const [editing, setEditing] = useState<Group | "new" | null>(null);
  const [adding, setAdding] = useState<Group | null>(null);
  if (!q.data) return <Loading q={q} what="the groups" />;
  const groups = q.data.groups;
  const edit = can("admin.roles");
  const remove = async (g: Group) => {
    if (
      !(await confirm({
        title: `Delete ${g.name}?`,
        body: `Its ${plural(g.members.length, "member")} keep their accounts, but lose what the group gave them${g.projects.length || g.printers.length ? `: ${[g.projects.length && plural(g.projects.length, "project"), g.printers.length && plural(g.printers.length, "printer")].filter(Boolean).join(" and ")} shared with it` : ""}${g.roleName ? ` and the ${g.roleName} role` : ""}.`,
        action: "Delete group",
        bad: true,
      }))
    )
      return;
    await act(() => api(`/api/admin/groups/${g.id}`, { method: "DELETE" }), `${g.name} deleted`);
  };
  const drop = async (g: Group, m: Group["members"][number]) => {
    if (!(await confirm({ title: `Take ${m.name} out of ${g.name}?`, body: "They lose what the group gave them straight away.", action: "Take out", bad: true }))) return;
    await act(() => api(`/api/admin/groups/${g.id}/members/${m.id}`, { method: "DELETE" }), `${m.name} taken out of ${g.name}`);
  };
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-3">
        <p className="min-w-0 flex-1 text-sm text-fg-muted">A group is a few people at once: share a project or printer with it from that project's or printer's page, or have it give its members a role.</p>
        {edit && (
          <button className="btn-primary btn-sm" onClick={() => setEditing("new")}>
            New group
          </button>
        )}
      </div>
      {!groups.length && <Empty title="No groups yet">Make one for a team, a class or a shift, then share projects and printers with all of them at once.</Empty>}
      {groups.map((g) => (
        <Panel
          key={g.id}
          title={g.name}
          right={
            <div className="flex items-center gap-2">
              {g.roleName ? <Pill tone="teal">Gives {g.roleName}</Pill> : <Pill>No role</Pill>}
              {edit && (
                <Menu label={`More for ${g.name}`}>
                  <MenuItem onClick={() => setEditing(g)}>Edit</MenuItem>
                  <MenuItem onClick={() => setAdding(g)}>Add people</MenuItem>
                  <MenuItem bad onClick={() => void remove(g)}>
                    Delete
                  </MenuItem>
                </Menu>
              )}
            </div>
          }
        >
          {g.note && <p className="border-b border-edge px-5 py-3 text-sm text-fg-secondary">{g.note}</p>}
          <div className="grid gap-0 divide-y divide-edge md:grid-cols-3 md:divide-x md:divide-y-0">
            <div className="space-y-2 px-5 py-4">
              <div className="flex items-center justify-between gap-2">
                <h3 className="label">{plural(g.members.length, "member")}</h3>
                {edit && (
                  <button className="btn-ghost btn-sm" onClick={() => setAdding(g)}>
                    Add
                  </button>
                )}
              </div>
              {g.members.length ? (
                <ul className="space-y-1.5">
                  {g.members.map((m) => (
                    <li key={m.id} className="flex items-center gap-2 text-sm">
                      <Initials u={{ displayName: m.name, email: m.email }} size="h-7 w-7" />
                      <span className="min-w-0 flex-1 truncate" title={m.email}>
                        {m.name}
                      </span>
                      {edit && (
                        <button className="btn-ghost btn-sm" aria-label={`Take ${m.name} out of ${g.name}`} onClick={() => void drop(g, m)}>
                          <Icon name="close" className="h-3.5 w-3.5" />
                        </button>
                      )}
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="text-sm text-fg-muted">Nobody yet.</p>
              )}
            </div>
            <Shared title="Projects" empty="No projects shared with it.">
              {g.projects.map((p) => (
                <li key={p.id} className="flex items-center justify-between gap-2 text-sm">
                  <Link className="text-accent-teal hover:underline min-w-0 truncate" to={`/p/${p.slug}`}>
                    {p.name}
                  </Link>
                  <span className="text-fg-muted">{LEVEL[p.role]}</span>
                </li>
              ))}
            </Shared>
            <Shared title="Printers" empty="No printers shared with it.">
              {g.printers.map((p) => (
                <li key={p.id} className="flex items-center justify-between gap-2 text-sm">
                  <span className="min-w-0 truncate">{p.name}</span>
                  <span className="text-fg-muted">{LEVEL[p.access]}</span>
                </li>
              ))}
            </Shared>
          </div>
        </Panel>
      ))}
      {editing && <GroupEditor group={editing === "new" ? null : editing} onClose={() => setEditing(null)} />}
      {adding && <AddMembers group={adding} onClose={() => setAdding(null)} />}
    </div>
  );
}

function Shared({ title, empty, children }: { title: string; empty: string; children: ReactNode[] }) {
  return (
    <div className="space-y-2 px-5 py-4">
      <h3 className="label">{title}</h3>
      {children.length ? <ul className="space-y-1.5">{children}</ul> : <p className="text-sm text-fg-muted">{empty}</p>}
    </div>
  );
}

function GroupEditor({ group, onClose }: { group: Group | null; onClose: () => void }) {
  const roles = useRoles();
  const act = useAdminAction();
  const [name, setName] = useState(group?.name ?? "");
  const [note, setNote] = useState(group?.note ?? "");
  const [roleId, setRoleId] = useState(group?.roleId ?? "");
  const [busy, setBusy] = useState(false);
  const [tried, setTried] = useState(false);
  const wrong = name.trim() ? null : "Give it a name";
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (wrong) return setTried(true);
    setBusy(true);
    const json = { name: name.trim(), note: note.trim(), roleId: roleId || null };
    await act(async () => {
      await api(group ? `/api/admin/groups/${group.id}` : "/api/admin/groups", { method: group ? "PATCH" : "POST", json });
      onClose();
    }, group ? `${json.name} saved` : `${json.name} made`);
    setBusy(false);
  };
  return (
    <Dialog title={group ? `Edit ${group.name}` : "New group"} busy={busy} onClose={onClose}>
      <form className="space-y-4" onSubmit={submit}>
        <Field label="Name" error={tried ? wrong : null}>
          <input className="input" value={name} maxLength={60} autoFocus onChange={(e) => setName(e.target.value)} aria-invalid={tried && !!wrong} />
        </Field>
        <Field label="Note" hint="Who it's for, so the next admin knows">
          <input className="input" value={note} maxLength={300} onChange={(e) => setNote(e.target.value)} />
        </Field>
        <Field label="Role it gives" hint="Its members can also do everything this role allows, on top of their own role.">
          <select className="input" value={roleId} onChange={(e) => setRoleId(e.target.value)}>
            <option value="">No role: only what's shared with the group</option>
            {roles.data?.roles.map((r) => (
              <option key={r.id} value={r.id}>
                {r.name}
              </option>
            ))}
          </select>
        </Field>
        <DialogActions>
          <button type="button" className="btn-ghost" onClick={onClose} disabled={busy}>
            Cancel
          </button>
          <button className="btn-primary" disabled={busy}>
            {group ? "Save" : "Make group"}
          </button>
        </DialogActions>
      </form>
    </Dialog>
  );
}

function AddMembers({ group, onClose }: { group: Group; onClose: () => void }) {
  const people = usePeople();
  const act = useAdminAction();
  const [q, setQ] = useState("");
  const inIt = new Set(group.members.map((m) => m.id));
  const [added, setAdded] = useState<Set<string>>(new Set());
  const list = (people.data?.users ?? [])
    .filter((u) => u.status === "active" && !inIt.has(u.id))
    .filter((u) => !q.trim() || `${u.displayName} ${u.email}`.toLowerCase().includes(q.trim().toLowerCase()));
  const add = (u: DirUser) =>
    act(async () => {
      await api(`/api/admin/groups/${group.id}/members/${u.id}`, { method: "PUT" });
      setAdded((s) => new Set(s).add(u.id));
    }, `${nameOf(u)} added to ${group.name}`);
  return (
    <Dialog title={`Add people to ${group.name}`} onClose={onClose}>
      {!people.data ? (
        <Loading q={people} what="people" inline />
      ) : (
        <div className="space-y-3">
          <input className="input" placeholder="Find someone by name or email" value={q} autoFocus onChange={(e) => setQ(e.target.value)} aria-label="Find someone" />
          <ul className="max-h-80 divide-y divide-edge overflow-y-auto rounded-lg border border-edge">
            {list.map((u) => (
              <li key={u.id} className="flex items-center gap-3 px-3 py-2">
                <Initials u={u} size="h-7 w-7" />
                <div className="min-w-0 flex-1">
                  <div className="truncate text-sm font-medium">{nameOf(u)}</div>
                  <div className="truncate text-xs text-fg-muted">
                    {u.email} · {u.roleName}
                  </div>
                </div>
                {added.has(u.id) ? (
                  <span className="text-xs text-fg-muted">Added</span>
                ) : (
                  <button className="btn-ghost btn-sm" onClick={() => void add(u)}>
                    Add
                  </button>
                )}
              </li>
            ))}
            {!list.length && <li className="px-3 py-4 text-sm text-fg-muted">{q.trim() ? "Nobody by that name." : "Everyone's already in it."}</li>}
          </ul>
        </div>
      )}
      <DialogActions>
        <button type="button" className="btn-primary" onClick={onClose}>
          Done
        </button>
      </DialogActions>
    </Dialog>
  );
}

// ---------- who can ----------

type Source = { kind: "role" | "group" | "owner" | "member" | "share"; name: string; level?: string };
interface PersonAccess {
  person: { id: string; email: string; name: string; status: string; role: string; roleName: string };
  groups: { id: number; name: string; roleName: string | null }[];
  permissions: { id: Permission; label: string; held: boolean; from: Source[] }[];
  projects: { id: number; slug: string; name: string; level: string; why: Source[]; capped: boolean }[];
  printers: { id: number; name: string; level: string; why: Source[] }[];
}
interface PeopleAccess {
  people: { id: string; name: string; level: string; why: Source[] }[];
}
interface PrinterAccess extends PeopleAccess {
  printer: { id: number; name: string; ownerId: string; owner: string };
}
interface ProjectAccess extends PeopleAccess {
  project: { id: number; slug: string; name: string; public: boolean };
}

type Kind = "user" | "printer" | "project";

/** Where something comes from, in words. */
function why(s: Source): string {
  const lvl = s.level ? LEVEL[s.level] ?? s.level : null;
  switch (s.kind) {
    case "role":
      return `their role, ${s.name}`;
    case "group":
      return lvl ? `the group ${s.name} (${lvl.toLowerCase()})` : `the group ${s.name}`;
    case "owner":
      return "they own it";
    case "member":
      return lvl ? `added to the project (${lvl.toLowerCase()})` : "added to the project";
    case "share":
      return lvl ? `shared with them (${lvl.toLowerCase()})` : "shared with them";
  }
}
const whyList = (ss: Source[]) => (ss.length ? ss.map(why).join("; ") : "nothing gives it");

export function WhoCanTab() {
  const people = useDirectory();
  const projects = { ...people, data: people.data?.projects };
  const [kind, setKind] = useState<Kind>("user");
  const [q, setQ] = useState("");
  const [picked, setPicked] = useState<{ kind: Kind; id: string } | null>(null);

  const options = useMemo(() => {
    const users = people.data?.users.filter((u) => u.status !== "pending") ?? [];
    if (kind === "user") return users.map((u) => ({ id: u.id, label: nameOf(u), sub: `${u.email} · ${u.roleName}` }));
    if (kind === "printer")
      return users.flatMap((u) => u.printerList.map((p) => ({ id: String(p.id), label: p.name, sub: `${nameOf(u)}'s ${p.model.toUpperCase()}` }))).sort((a, b) => a.label.localeCompare(b.label));
    return (projects.data ?? []).map((p) => ({ id: String(p.id), label: p.name, sub: p.owner ? `${p.owner}'s` : p.slug }));
  }, [kind, people.data, projects.data]);
  const shown = options.filter((o) => !q.trim() || `${o.label} ${o.sub}`.toLowerCase().includes(q.trim().toLowerCase())).slice(0, 50);

  const kinds: { id: Kind; label: string }[] = [
    { id: "user", label: "A person" },
    { id: "printer", label: "A printer" },
    { id: "project", label: "A project" },
  ];
  return (
    <div className="max-w-3xl space-y-4">
      <p className="text-sm text-fg-muted">Pick someone or something to see who can do what with it, and why: their role, a group, owning it, or being added or shared with.</p>
      <div className="card space-y-3 p-4">
        <div className="max-w-sm">
          <Segmented
            label="What to look at"
            options={kinds}
            value={kind}
            onChange={(k) => {
              setKind(k);
              setQ("");
            }}
          />
        </div>
        <input className="input" placeholder={kind === "user" ? "Find a person" : kind === "printer" ? "Find a printer" : "Find a project"} value={q} onChange={(e) => setQ(e.target.value)} aria-label="Find" />
        {(kind === "project" ? !projects.data : !people.data) ? (
          <Loading q={kind === "project" ? projects : people} what="the list" inline />
        ) : (
          <ul className="max-h-64 divide-y divide-edge overflow-y-auto rounded-lg border border-edge" aria-label="Pick one">
            {shown.map((o) => {
              const on = picked?.kind === kind && picked.id === o.id;
              return (
                <li key={o.id}>
                  <button type="button" aria-pressed={on} onClick={() => setPicked({ kind, id: o.id })} className={`block w-full px-3 py-2 text-left hover:bg-surface-sunken ${on ? "bg-surface-selected" : ""}`}>
                    <span className="block truncate text-sm font-medium">{o.label}</span>
                    <span className="block truncate text-xs text-fg-muted">{o.sub}</span>
                  </button>
                </li>
              );
            })}
            {!shown.length && <li className="px-3 py-4 text-sm text-fg-muted">Nothing matches.</li>}
          </ul>
        )}
      </div>
      {picked && <Explain key={`${picked.kind}:${picked.id}`} kind={picked.kind} id={picked.id} />}
    </div>
  );
}

function Explain({ kind, id }: { kind: Kind; id: string }) {
  const q = useQuery({ queryKey: ["admin", "access", kind, id], queryFn: () => api<PersonAccess | PrinterAccess | ProjectAccess>(`/api/admin/access?${kind}=${encodeURIComponent(id)}`) });
  if (!q.data) return <Loading q={q} what="who can do what" />;
  if (kind === "user") return <ExplainPerson a={q.data as PersonAccess} />;
  const d = q.data as PrinterAccess | ProjectAccess;
  const title = "printer" in d ? d.printer.name : d.project.name;
  return (
    <Panel title={`Who reaches ${title}`} right={"project" in d && d.project.public ? <Pill tone="teal">Public: anyone can look</Pill> : undefined}>
      <ul className="divide-y divide-edge">
        {d.people.map((p) => (
          <li key={p.id} className="flex flex-wrap items-baseline gap-x-3 gap-y-0.5 px-5 py-3 text-sm">
            <span className="min-w-0 flex-1 font-medium">{p.name}</span>
            <Pill tone={p.level === "owner" ? "teal" : "muted"}>{LEVEL[p.level] ?? p.level}</Pill>
            <span className="basis-full text-fg-muted">Because {whyList(p.why)}.</span>
          </li>
        ))}
        {!d.people.length && <li className="px-5 py-4 text-sm text-fg-muted">Nobody.</li>}
      </ul>
    </Panel>
  );
}

function ExplainPerson({ a }: { a: PersonAccess }) {
  const groups = Object.keys(PERMISSION_GROUPS);
  const byGroup = (g: string) => a.permissions.filter((p) => p.id in PERMISSION_GROUPS[g as keyof typeof PERMISSION_GROUPS]);
  return (
    <div className="space-y-4">
      <Panel title={a.person.name} right={<Pill>{a.person.roleName}</Pill>}>
        <p className="px-5 py-3 text-sm text-fg-secondary">
          {a.person.email}
          {a.person.status !== "active" && " · account is off"}
          {a.groups.length ? ` · in ${a.groups.map((g) => (g.roleName ? `${g.name} (gives ${g.roleName})` : g.name)).join(", ")}` : " · in no groups"}
        </p>
      </Panel>
      <Panel title="What they can do">
        {groups.map((g) => (
          <div key={g} className="border-b border-edge last:border-b-0">
            <h3 className="label bg-surface-sunken px-5 py-2">{g}</h3>
            <ul className="divide-y divide-edge">
              {byGroup(g).map((p) => (
                <li key={p.id} className="flex items-start gap-3 px-5 py-2.5 text-sm">
                  {p.held ? <Icon name="check" className="mt-0.5 h-4 w-4 shrink-0 text-accent-teal" /> : <span className="w-4 shrink-0 text-center text-fg-muted">–</span>}
                  <div className="min-w-0">
                    <div className={p.held ? "" : "text-fg-muted"}>{p.label}</div>
                    {p.held && <div className="text-xs text-fg-muted">From {p.from.map(why).join(" and ")}</div>}
                  </div>
                </li>
              ))}
            </ul>
          </div>
        ))}
      </Panel>
      <Panel title={`Projects (${a.projects.length})`}>
        <ul className="divide-y divide-edge">
          {a.projects.map((p) => (
            <li key={p.id} className="flex flex-wrap items-baseline gap-x-3 gap-y-0.5 px-5 py-3 text-sm">
              <Link className="text-accent-teal hover:underline min-w-0 flex-1 font-medium" to={`/p/${p.slug}`}>
                {p.name}
              </Link>
              <Pill tone={p.level === "owner" ? "teal" : "muted"}>{LEVEL[p.level] ?? p.level}</Pill>
              <span className="basis-full text-fg-muted">
                Because {whyList(p.why)}.{p.capped && " Their role keeps them to viewing, though the project gives more."}
              </span>
            </li>
          ))}
          {!a.projects.length && <li className="px-5 py-4 text-sm text-fg-muted">None.</li>}
        </ul>
      </Panel>
      <Panel title={`Printers (${a.printers.length})`}>
        <ul className="divide-y divide-edge">
          {a.printers.map((p) => (
            <li key={p.id} className="flex flex-wrap items-baseline gap-x-3 gap-y-0.5 px-5 py-3 text-sm">
              <span className="min-w-0 flex-1 font-medium">{p.name}</span>
              <Pill tone={p.level === "owner" ? "teal" : "muted"}>{LEVEL[p.level] ?? p.level}</Pill>
              <span className="basis-full text-fg-muted">Because {whyList(p.why)}.</span>
            </li>
          ))}
          {!a.printers.length && <li className="px-5 py-4 text-sm text-fg-muted">None.</li>}
        </ul>
      </Panel>
    </div>
  );
}
