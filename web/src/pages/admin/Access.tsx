import { useQuery } from "@tanstack/react-query";
import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { Link, useParams, useSearchParams } from "react-router-dom";
import { Empty, Loading } from "../../components/bits.tsx";
import { Check, Dialog, DialogActions, Field, Menu, MenuItem, useAsk } from "../../components/dialog.tsx";
import { Icon } from "../../components/Layout.tsx";
import { LinkTabs, Pill, Segmented } from "../../components/ui.tsx";
import { api, type AdminUser } from "../../lib/api.ts";
import { useSession } from "../../lib/session.tsx";
import { useToast } from "../../lib/toast.tsx";
import { isAdminPermission, PERMISSION_GROUPS, type Permission } from "../../../../src/shared/access.ts";
import { LEVELS, whyList, why, type PersonAccess, type Source } from "./reach.ts";
import { Block, holdsAdmin, nameOf, plural, Rows, useAdminAction, useDo, useRoles, type Role } from "./shared.tsx";

/**
 * Admin › Access (PARSEC-T-35.2…T-35.4, T-46.3): the roles and what each may do, groups of people, and who can reach
 * what and why. The server checks every call; this only hides what the person signed in couldn't do anyway.
 */
export function AccessPage() {
  const { sub } = useParams();
  const tabs = [
    { to: "/admin/access", label: "Roles", end: true },
    { to: "/admin/access/groups", label: "Groups" },
    { to: "/admin/access/who", label: "Who can" },
  ];
  const strip = <LinkTabs label="Access" tabs={tabs} />;
  return sub === "groups" ? <Groups strip={strip} /> : sub === "who" ? <div className="space-y-3">{strip}<WhoCan /></div> : <Roles strip={strip} />;
}

// ---------- roles ----------

/** Every role beside every permission. A role made here changes with a press; the built-in ones are copied. */
function Roles({ strip }: { strip: React.ReactNode }) {
  const q = useRoles();
  const { session } = useSession();
  const mine = new Set(session?.permissions ?? []);
  const { confirm } = useAsk();
  const act = useAdminAction();
  const toast = useToast();
  const [editing, setEditing] = useState<{ role: Role | null; copyOf?: Role } | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  useDo(!!q.data, (d) => d.do === "new" && setEditing({ role: null }));
  if (!q.data) return <Loading q={q} what="the roles" />;
  const { roles, permissions } = q.data;

  const save = async (r: Role, next: Permission[]) => {
    setBusy(r.id);
    const ok = await api(`/api/admin/roles/${r.id}`, { method: "PUT", json: { permissions: next } }).then(
      () => true,
      (e: Error) => (toast({ text: e.message, tone: "bad" }), false),
    );
    await q.refetch();
    setBusy(null);
    return ok;
  };
  const toggle = async (r: Role, p: { id: Permission; label: string }) => {
    const on = !r.permissions.includes(p.id);
    if (on && isAdminPermission(p.id) && !(await confirm({ title: `Let ${r.name} into Admin?`, body: `${p.label}. ${plural(r.people, "person has", "people have")} this role${r.groups ? `, and ${plural(r.groups, "group gives", "groups give")} it` : ""}.`, action: "Give the permission" }))) return;
    const before = r.permissions;
    if (await save(r, on ? [...before, p.id] : before.filter((x) => x !== p.id))) toast({ text: `${r.name} ${on ? "can now" : "can't now"}: ${p.label.charAt(0).toLowerCase()}${p.label.slice(1)}`, tone: "good", action: { label: "Undo", run: async () => void (await save(r, before)) } });
  };
  const remove = async (r: Role) => {
    if (r.people || r.groups) {
      await confirm({ title: `${r.name} is in use`, body: `${plural(r.people, "person has", "people have")} this role and ${plural(r.groups, "group gives", "groups give")} it. Move them to another role first, then it can be deleted.`, action: "OK", cancel: "Close" });
      return;
    }
    if (!(await confirm({ title: `Delete the ${r.name} role?`, body: "Nobody has it, so nothing changes for anyone. This can't be undone.", action: "Delete role", bad: true }))) return;
    await act(() => api(`/api/admin/roles/${r.id}`, { method: "DELETE" }), `${r.name} deleted`);
  };
  const col = "w-[104px] min-w-[84px] px-1 text-center";
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        {strip}
        <span className="min-w-0 flex-1 basis-60 text-xs text-fg-muted lg:text-right">A role is the most someone can do. Sharing decides which projects and printers.</span>
        <button className="btn-primary btn-sm" onClick={() => setEditing({ role: null })}>
          <Icon name="plus" className="h-3.5 w-3.5" /> New role
        </button>
      </div>
      <section className="card overflow-x-auto">
        <table className="w-full text-[13px]" aria-label="What each role can do">
          <thead>
            <tr className="border-b border-edge align-middle">
              <th scope="col" className="sticky left-0 min-w-[190px] bg-surface-raised px-3.5 py-2.5 text-left text-xs font-normal text-fg-muted">
                Press a tick to change it. Built-in roles can only be copied.
              </th>
              {roles.map((r) => (
                <th key={r.id} scope="col" className={`${col} py-2 font-normal`} title={r.blurb}>
                  <Menu
                    label={`${r.name}: more`}
                    className="btn-quiet btn-sm mx-auto max-w-full !px-1.5"
                    trigger={
                      <span className="flex min-w-0 items-center gap-1 text-[13px] font-semibold text-fg">
                        <span className="truncate">{r.name}</span>
                        <Icon name="down" className="h-3 w-3 shrink-0 text-fg-muted" />
                      </span>
                    }
                  >
                    {r.blurb && <p className="px-2.5 pb-1.5 pt-1 text-left text-xs text-fg-muted">{r.blurb}</p>}
                    {!r.builtin && (
                      <MenuItem hint="Its name, what it's for and what it can do" onClick={() => setEditing({ role: r })}>
                        Edit
                      </MenuItem>
                    )}
                    <MenuItem hint="A new role that starts with the same permissions" onClick={() => setEditing({ role: null, copyOf: r })}>
                      Copy
                    </MenuItem>
                    {!r.builtin && (
                      <MenuItem bad onClick={() => void remove(r)}>
                        Delete
                      </MenuItem>
                    )}
                  </Menu>
                  <div className="text-[11px] text-fg-muted">
                    {r.people ? plural(r.people, "person", "people") : r.groups ? "" : "Nobody"}
                    {r.groups > 0 && `${r.people ? ", " : ""}${plural(r.groups, "group")}`}
                  </div>
                </th>
              ))}
            </tr>
          </thead>
          {permissions.map((g) => (
            <tbody key={g.group}>
              <tr className="bg-surface-sunken">
                <th scope="rowgroup" className="sticky left-0 bg-surface-sunken px-3.5 py-1 text-left text-xs font-semibold text-fg-muted">
                  {g.group}
                </th>
                <td colSpan={roles.length} />
              </tr>
              {g.permissions.map((p) => (
                <tr key={p.id} className="h-[29px] border-b border-edge last:border-b-0">
                  <th scope="row" className="sticky left-0 bg-surface-raised px-3.5 py-0.5 text-left font-normal">
                    {p.label}
                  </th>
                  {roles.map((r) => {
                    const on = r.permissions.includes(p.id);
                    const mark = on ? <Icon name="check" className="h-[15px] w-[15px] text-status-good" /> : <span className="h-[2px] w-2 rounded bg-edge-strong" />;
                    return (
                      <td key={r.id} className={`${col} py-0`}>
                        {r.builtin ? (
                          <span className="grid h-[28px] place-items-center" role="img" aria-label={on ? "Yes" : "No"}>
                            {mark}
                          </span>
                        ) : (
                          <button
                            type="button"
                            role="checkbox"
                            aria-checked={on}
                            aria-label={`${r.name}: ${p.label}`}
                            disabled={busy === r.id || !mine.has(p.id)}
                            title={mine.has(p.id) ? undefined : "Your own role doesn't have this, so you can't give it or take it away"}
                            className="mx-auto grid h-[26px] w-12 place-items-center rounded-md hover:bg-surface-control disabled:cursor-not-allowed disabled:opacity-50"
                            onClick={() => void toggle(r, p)}
                          >
                            {mark}
                          </button>
                        )}
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          ))}
        </table>
      </section>
      <p className="px-1 text-xs text-fg-muted">Someone in a group that gives a role can do everything their own role allows, plus everything the group's role allows. Nobody can hand out a permission they don't have themselves.</p>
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
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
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
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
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

const line = "flex min-h-[38px] flex-wrap items-center gap-x-3 gap-y-1 px-3.5 py-1.5 text-[13px]";
const of = "w-[88px] shrink-0 text-fg-muted";

function Groups({ strip }: { strip: React.ReactNode }) {
  const q = useQuery({ queryKey: ["admin", "groups"], queryFn: () => api<{ groups: Group[] }>("/api/admin/groups") });
  const roles = useRoles();
  const act = useAdminAction();
  const { confirm } = useAsk();
  const [editing, setEditing] = useState<Group | "new" | null>(null);
  const [adding, setAdding] = useState<Group | null>(null);
  useDo(!!q.data, (d) => d.do === "new" && setEditing("new"));
  if (!q.data) return <Loading q={q} what="the groups" />;
  const groups = q.data.groups;
  const remove = async (g: Group) => {
    const shared = [g.projects.length && plural(g.projects.length, "project"), g.printers.length && plural(g.printers.length, "printer")].filter(Boolean).join(" and ");
    if (
      !(await confirm({
        title: `Delete ${g.name}?`,
        body: `Its ${plural(g.members.length, "member")} keep their accounts, but lose what the group gave them${shared ? `: ${shared} shared with it` : ""}${g.roleName ? ` and the ${g.roleName} role` : ""}.`,
        action: "Delete group",
        bad: true,
      }))
    )
      return;
    await act(() => api(`/api/admin/groups/${g.id}`, { method: "DELETE" }), `${g.name} deleted`);
  };
  const drop = async (g: Group, m: Group["members"][number]) => {
    if (await confirm({ title: `Take ${m.name} out of ${g.name}?`, body: "They lose what the group gave them straight away.", action: "Take out", bad: true })) await act(() => api(`/api/admin/groups/${g.id}/members/${m.id}`, { method: "DELETE" }), `${m.name} taken out of ${g.name}`);
  };
  const setRole = async (g: Group, to: string) => {
    const r = roles.data?.roles.find((x) => x.id === to);
    if (holdsAdmin(r) && !(await confirm({ title: `Let ${g.name} into Admin?`, body: `${r!.name} carries admin permissions, and ${plural(g.members.length, "person gets", "people get")} them at once.`, action: "Give the role" }))) return;
    await act(() => api(`/api/admin/groups/${g.id}`, { method: "PATCH", json: { roleId: to || null } }), r ? `${g.name} now gives ${r.name}` : `${g.name} gives no role now`);
  };
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        {strip}
        <button className="btn-primary btn-sm ml-auto" onClick={() => setEditing("new")}>
          <Icon name="plus" className="h-3.5 w-3.5" /> New group
        </button>
      </div>
      <div className="grid grid-cols-1 items-start gap-3 xl:grid-cols-[minmax(0,1fr)_480px]">
        <div className="min-w-0 space-y-3">
          {!groups.length && <Empty title="No groups yet">Make one for a team, a class or a shift, then share projects and printers with all of them at once, or have it give its people a role.</Empty>}
          {groups.map((g) => (
            <Block
              key={g.id}
              title={g.name}
              n={g.members.length ? plural(g.members.length, "person", "people") : "Nobody yet"}
              right={
                <>
                  <button className="btn-ghost btn-sm" onClick={() => setAdding(g)}>
                    <Icon name="plus" className="h-3.5 w-3.5" /> Add people
                  </button>
                  <button className="btn-ghost btn-sm" onClick={() => setEditing(g)}>
                    Edit
                  </button>
                  <button className="btn-bad btn-sm" onClick={() => void remove(g)}>
                    Delete
                  </button>
                </>
              }
            >
              <div className="divide-y divide-edge">
                {g.note && <p className={`${line} text-fg-secondary`}>{g.note}</p>}
                <div className={line}>
                  <span className={of}>Role it adds</span>
                  <select className="input input-sm w-auto" aria-label={`Role ${g.name} adds`} value={g.roleId ?? ""} onChange={(e) => void setRole(g, e.target.value)}>
                    <option value="">None</option>
                    {(roles.data?.roles ?? (g.roleId ? [{ id: g.roleId, name: g.roleName }] : [])).map((r) => (
                      <option key={r.id} value={r.id}>
                        {r.name}
                      </option>
                    ))}
                  </select>
                </div>
                {g.members.length > 0 && (
                  <div className={line}>
                    <span className={of}>People</span>
                    <span className="flex min-w-0 flex-1 flex-wrap gap-1.5">
                      {g.members.map((m) => (
                        <span key={m.id} className="inline-flex h-[27px] items-center gap-1 rounded-lg bg-surface-sunken pl-2.5 pr-1" title={m.email}>
                          {m.name}
                          <button className="grid h-5 w-5 place-items-center rounded text-fg-muted hover:bg-surface-control hover:text-fg" aria-label={`Take ${m.name} out of ${g.name}`} onClick={() => void drop(g, m)}>
                            <Icon name="close" className="h-3 w-3" />
                          </button>
                        </span>
                      ))}
                    </span>
                  </div>
                )}
                {g.projects.length > 0 && (
                  <div className={line}>
                    <span className={of}>Projects</span>
                    <span className="flex min-w-0 flex-1 flex-wrap gap-x-4 gap-y-1">
                      {g.projects.map((p) => (
                        <span key={p.id}>
                          <Link className="font-medium hover:underline" to={`/p/${p.slug}/settings`}>
                            {p.name}
                          </Link>{" "}
                          <span className="text-fg-muted">{(LEVELS[p.role] ?? p.role).toLowerCase()}</span>
                        </span>
                      ))}
                    </span>
                  </div>
                )}
                {g.printers.length > 0 && (
                  <div className={line}>
                    <span className={of}>Printers</span>
                    <span className="flex min-w-0 flex-1 flex-wrap gap-x-4 gap-y-1">
                      {g.printers.map((p) => (
                        <span key={p.id}>
                          <span className="font-medium">{p.name}</span> <span className="text-fg-muted">{(LEVELS[p.access] ?? p.access).toLowerCase()}</span>
                        </span>
                      ))}
                    </span>
                  </div>
                )}
                {!g.projects.length && !g.printers.length && <p className={`${line} text-fg-muted`}>Nothing shared with it. Share from the project's or the printer's own page.</p>}
              </div>
            </Block>
          ))}
        </div>
        <div className="hidden xl:block">
          <WhoCan />
        </div>
      </div>
      {editing && <GroupEditor group={editing === "new" ? null : editing} onClose={() => setEditing(null)} />}
      {adding && <AddMembers group={adding} onClose={() => setAdding(null)} />}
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
  const people = useDirectory();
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

interface PeopleAccess {
  people: { id: string; name: string; level: string; why: Source[] }[];
}
type PrinterAccess = PeopleAccess & { printer: { id: number; name: string; ownerId: string; owner: string } };
type ProjectAccess = PeopleAccess & { project: { id: number; slug: string; name: string; public: boolean } };
type Kind = "user" | "printer" | "project";

/** Pick a person, a printer or a project: who reaches what with it, how far, and why. */
function WhoCan() {
  const dir = useDirectory();
  const [params] = useSearchParams();
  const asked = params.get("user");
  const [kind, setKind] = useState<Kind>(asked ? "user" : "printer");
  const [picked, setPicked] = useState<string | null>(asked);
  const [q, setQ] = useState("");
  const [open, setOpen] = useState(false);
  const [sel, setSel] = useState(0);
  const field = useRef<HTMLInputElement>(null);
  const options = useMemo(() => {
    const users = dir.data?.users.filter((u) => u.status !== "pending") ?? [];
    if (kind === "user") return users.map((u) => ({ id: u.id, label: nameOf(u), sub: `${u.email}, ${u.roleName}` }));
    if (kind === "printer") return users.flatMap((u) => u.printerList.map((p) => ({ id: String(p.id), label: p.name, sub: `${nameOf(u)}'s ${p.model.toUpperCase()}` }))).sort((a, b) => a.label.localeCompare(b.label));
    return (dir.data?.projects ?? []).map((p) => ({ id: String(p.id), label: p.name, sub: p.owner ? `${p.owner}'s` : p.slug }));
  }, [kind, dir.data]);
  const it = options.find((o) => o.id === picked) ?? (kind === "user" && !asked ? undefined : options[0]);
  const shown = options.filter((o) => `${o.label} ${o.sub}`.toLowerCase().includes(q.trim().toLowerCase())).slice(0, 50);
  useEffect(() => setSel(0), [q, kind]);
  const pick = (id: string) => {
    setPicked(id);
    setOpen(false);
    setQ("");
    field.current?.blur();
  };
  return (
    <section className="card" aria-label="Who can use…">
      <div className="flex min-h-[40px] flex-wrap items-center gap-2 rounded-t-[14px] bg-surface-sunken px-3.5 py-1">
        <h2 className="mr-auto text-[13px] font-semibold">Who can use…</h2>
        <Segmented
          label="What to look at"
          options={[
            { id: "user", label: "Person" },
            { id: "printer", label: "Printer" },
            { id: "project", label: "Project" },
          ]}
          value={kind}
          onChange={(k: Kind) => {
            setKind(k);
            setPicked(null);
            setQ("");
          }}
        />
      </div>
      <div className="relative border-b border-edge px-3.5 py-2" onBlur={(e) => !e.currentTarget.contains(e.relatedTarget as Node) && setOpen(false)}>
        <Icon name="search" className="pointer-events-none absolute left-6 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-fg-muted" />
        <input
          ref={field}
          role="combobox"
          aria-expanded={open}
          aria-controls="who-can-list"
          aria-label={kind === "user" ? "Find a person" : `Find a ${kind}`}
          className="input input-sm pl-8"
          placeholder={kind === "user" ? "Find a person" : `Find a ${kind}`}
          value={open ? q : (it?.label ?? "")}
          onFocus={() => setOpen(true)}
          onChange={(e) => (setOpen(true), setQ(e.target.value))}
          onKeyDown={(e) => {
            if (e.key === "ArrowDown" || e.key === "ArrowUp") {
              e.preventDefault();
              setSel((i) => Math.max(0, Math.min(shown.length - 1, i + (e.key === "ArrowDown" ? 1 : -1))));
            } else if (e.key === "Enter" && shown[sel]) pick(shown[sel].id);
            else if (e.key === "Escape") field.current?.blur();
          }}
        />
        {open && (
          <ul id="who-can-list" role="listbox" className="absolute inset-x-3.5 top-full z-20 -mt-1 max-h-72 overflow-y-auto rounded-xl border border-edge-strong bg-surface-sunken p-1 shadow-2xl">
            {shown.map((o, i) => (
              <li key={o.id} role="option" aria-selected={i === sel}>
                <button type="button" tabIndex={-1} onMouseDown={(e) => e.preventDefault()} onClick={() => pick(o.id)} onMouseMove={() => setSel(i)} className={`flex min-h-[32px] w-full items-center gap-2 rounded-lg px-2.5 text-left text-[13px] ${i === sel ? "bg-surface-control" : ""}`}>
                  <span className="shrink-0 font-medium">{o.label}</span>
                  <span className="truncate text-fg-muted">{o.sub}</span>
                </button>
              </li>
            ))}
            {!shown.length && <li className="px-2.5 py-2 text-[13px] text-fg-muted">Nothing matches.</li>}
          </ul>
        )}
      </div>
      {!dir.data ? (
        <div className="p-3.5">
          <Loading q={dir} what="the list" inline />
        </div>
      ) : it ? (
        <Explain key={`${kind}:${it.id}`} kind={kind} id={it.id} />
      ) : (
        <p className="px-3.5 py-5 text-[13px] text-fg-muted">{options.length ? "Pick someone to see everything they can reach, and why." : kind === "printer" ? "No printers yet." : "No projects yet."}</p>
      )}
    </section>
  );
}

const Level = ({ l }: { l: string }) => <span className="whitespace-nowrap text-fg">{LEVELS[l] ?? l}</span>;

function Explain({ kind, id }: { kind: Kind; id: string }) {
  const q = useQuery({ queryKey: ["admin", "access", kind, id], queryFn: () => api<PersonAccess | PrinterAccess | ProjectAccess>(`/api/admin/access?${kind}=${encodeURIComponent(id)}`) });
  if (!q.data)
    return (
      <div className="p-3.5">
        <Loading q={q} what="who can do what" inline />
      </div>
    );
  if (kind === "user") return <ExplainPerson a={q.data as PersonAccess} />;
  const d = q.data as PrinterAccess | ProjectAccess;
  return (
    <>
      {"project" in d && d.project.public && (
        <p className="flex items-center gap-2 border-b border-edge px-3.5 py-2 text-[13px]">
          <Pill tone="teal">Public</Pill> Anyone with the address can look at its progress.
        </p>
      )}
      <Rows
        label="Who can"
        head={false}
        rows={d.people}
        rowKey={(p) => p.id}
        empty="Nobody."
        cols={[
          { head: "Who", phone: "title", cell: (p) => <span className="font-semibold text-fg">{p.name}</span> },
          { head: "How far", cell: (p) => <Level l={p.level} /> },
          { head: "Why", phone: "note", cell: (p) => whyList(p.why) },
        ]}
      />
    </>
  );
}

function ExplainPerson({ a }: { a: PersonAccess }) {
  const things = [...a.printers.map((p) => ({ ...p, key: `p${p.id}`, what: "Printer", to: null, capped: false })), ...a.projects.map((p) => ({ ...p, key: `j${p.id}`, what: "Project", to: `/p/${p.slug}` }))];
  const held = a.permissions.filter((p) => p.held);
  const not = a.permissions.filter((p) => !p.held);
  return (
    <div className="overflow-hidden rounded-b-[14px]">
      <p className="border-b border-edge px-3.5 py-2 text-[13px] text-fg-secondary">
        <span className="font-semibold text-fg">{a.person.roleName}</span>
        {a.person.status !== "active" && ", account is off"}
        {a.groups.length ? `, in ${a.groups.map((g) => (g.roleName ? `${g.name} (gives ${g.roleName})` : g.name)).join(", ")}` : ", in no groups"}
      </p>
      <Rows
        label="What they can reach"
        head={false}
        rows={things}
        rowKey={(t) => t.key}
        empty="No projects or printers."
        cols={[
          {
            head: "What",
            phone: "title",
            cell: (t) =>
              t.to ? (
                <Link className="font-semibold text-fg hover:underline" to={t.to}>
                  {t.name}
                </Link>
              ) : (
                <span className="font-semibold text-fg">{t.name}</span>
              ),
          },
          { head: "How far", cell: (t) => <Level l={t.level} /> },
          { head: "Why", phone: "note", cell: (t) => `${whyList(t.why)}${t.capped ? ". Their role keeps them to viewing" : ""}` },
        ]}
      />
      <h3 className="bg-surface-sunken px-3.5 py-1.5 text-xs font-semibold text-fg-muted">What they may do anywhere</h3>
      <ul className="divide-y divide-edge">
        {held.map((p) => (
          <li key={p.id} className="flex min-h-[29px] items-center gap-2.5 px-3.5 py-1 text-[13px]">
            <Icon name="check" className="h-3.5 w-3.5 shrink-0 text-status-good" />
            <span className="min-w-0 flex-1">{p.label}</span>
            <span className="text-right text-xs text-fg-muted">{p.from.map(why).join(" and ")}</span>
          </li>
        ))}
      </ul>
      {not.length > 0 && <p className="border-t border-edge px-3.5 py-2 text-xs leading-relaxed text-fg-muted">Not: {not.map((p) => p.label.charAt(0).toLowerCase() + p.label.slice(1)).join("; ")}.</p>}
    </div>
  );
}
