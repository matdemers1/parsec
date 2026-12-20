import { useQuery, type UseQueryResult } from "@tanstack/react-query";
import { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { Empty, Loading } from "../../components/bits.tsx";
import { Check, Dialog, DialogActions, Field, Menu, MenuItem, useAsk } from "../../components/dialog.tsx";
import { Icon } from "../../components/Layout.tsx";
import { Pill, Segmented, type Tone } from "../../components/ui.tsx";
import { api, PLAN_BLURBS, PLAN_NAMES, type AdminUser, type Plan, type SiteRole } from "../../lib/api.ts";
import { BRAND } from "../../lib/brand.ts";
import { ago, date } from "../../lib/format.ts";
import { useSession } from "../../lib/session.tsx";
import { useToast } from "../../lib/toast.tsx";
import { isAdminPermission } from "../../../../src/shared/access.ts";
import { Initials, nameOf, useAdminAction, useRoles, type Role } from "./shared.tsx";

/**
 * People, sign-up requests and invite links (PARSEC-P-18, T-34.6): who has an account, their role and groups, and
 * everything an admin does to one, from a new password link to handing their things over and deleting the account.
 */

export type UsersQuery = UseQueryResult<{ users: AdminUser[]; pending: number }>;
export const useUsers = (enabled = true) => useQuery({ queryKey: ["admin", "users"], queryFn: () => api<{ users: AdminUser[]; pending: number }>("/api/admin/users"), enabled });

const PLANS: Plan[] = ["basic", "farm"];
const STATUS: Record<AdminUser["status"], { label: string; tone: Tone }> = {
  active: { label: "Active", tone: "good" },
  pending: { label: "Waiting", tone: "warn" },
  disabled: { label: "Off", tone: "bad" },
};
const holdsAdmin = (r?: Role) => !!r?.permissions.some(isAdminPermission);
const download = (href: string) => {
  const a = document.createElement("a");
  a.href = href;
  a.download = "";
  a.click();
};

type Sort = "name" | "seen" | "joined";

export function PeopleTab() {
  const all = useUsers();
  const users = all.data?.users;
  const { session, can, hosted } = useSession();
  const me = session?.user?.id ?? "";
  const roles = useRoles();
  const roleOf = (id: string) => roles.data?.roles.find((r) => r.id === id);
  const { confirm, prompt } = useAsk();
  const toast = useToast();
  const act = useAdminAction();
  const [q, setQ] = useState("");
  const [show, setShow] = useState<"all" | "active" | "disabled">("all");
  const [role, setRole] = useState("");
  const [sort, setSort] = useState<Sort>("name");
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [resets, setResets] = useState<Record<string, { url: string; expiresAt: string }>>({});
  const [offboard, setOffboard] = useState<AdminUser | null>(null);
  const canRoles = can("admin.roles");

  const setPlan = (u: AdminUser, json: { plan?: Plan; printers?: number | null }, done: string) =>
    act(async () => {
      const r = await api<{ switchedOff: string[] }>(`/api/admin/users/${u.id}`, { method: "PATCH", json });
      if (r.switchedOff.length) toast({ text: `Switched off to fit the plan: ${r.switchedOff.join(", ")}`, tone: "info" }, 20_000);
    }, done);
  const makeReset = (u: AdminUser) =>
    act(async () => {
      const link = await api<{ url: string; expiresAt: string }>(`/api/admin/users/${u.id}/reset-link`, { method: "POST" });
      setResets((r) => ({ ...r, [u.id]: link }));
    }, `Reset link made for ${nameOf(u)}`);
  const changeRole = async (us: AdminUser[], to: SiteRole) => {
    const r = roleOf(to);
    const who = us.length === 1 ? nameOf(us[0]) : `${us.length} people`;
    if (holdsAdmin(r) && !(await confirm({ title: `Give ${who} the ${r?.name ?? to} role?`, body: "It carries admin permissions: they'll be able to change other people's accounts.", action: "Give the role" }))) return;
    void act(async () => {
      for (const u of us) await api(`/api/admin/users/${u.id}`, { method: "PATCH", json: { role: to } });
    }, `${who} ${us.length === 1 ? "is" : "are"} now ${r?.name ?? to}`);
  };

  const list = useMemo(() => {
    const t = q.trim().toLowerCase();
    const rows = (users ?? [])
      .filter((u) => u.status !== "pending")
      .filter((u) => show === "all" || u.status === show)
      .filter((u) => !role || u.role === role || u.groups.some((g) => `g${g.id}` === role))
      .filter((u) => !t || `${u.displayName} ${u.email} ${u.roleName} ${u.groups.map((g) => g.name).join(" ")}`.toLowerCase().includes(t));
    const by: Record<Sort, (a: AdminUser, b: AdminUser) => number> = {
      name: (a, b) => nameOf(a).localeCompare(nameOf(b)),
      seen: (a, b) => (b.lastSeenAt ?? "").localeCompare(a.lastSeenAt ?? ""),
      joined: (a, b) => b.createdAt.localeCompare(a.createdAt),
    };
    return rows.sort(by[sort]);
  }, [users, q, show, role, sort]);
  const groups = useMemo(() => [...new Map((users ?? []).flatMap((u) => u.groups).map((g) => [g.id, g])).values()].sort((a, b) => a.name.localeCompare(b.name)), [users]);

  if (!users) return <Loading q={all} what="the people" />;
  const chosen = list.filter((u) => picked.has(u.id) && u.id !== me);
  const toggle = (id: string, on: boolean) => setPicked((s) => (on ? new Set(s).add(id) : new Set([...s].filter((x) => x !== id))));
  const allPicked = list.filter((u) => u.id !== me).every((u) => picked.has(u.id)) && list.length > 1;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <input className="input basis-full sm:max-w-xs sm:flex-1 sm:basis-0" type="search" placeholder="Find someone" aria-label="Find someone" value={q} onChange={(e) => setQ(e.target.value)} />
        <div className="w-56">
          <Segmented
            label="Which accounts"
            options={[
              { id: "all", label: "All" },
              { id: "active", label: "Active" },
              { id: "disabled", label: "Off" },
            ]}
            value={show}
            onChange={setShow}
          />
        </div>
        <select className="input w-auto" aria-label="Role or group" value={role} onChange={(e) => setRole(e.target.value)}>
          <option value="">Every role and group</option>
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
        <select className="input w-auto" aria-label="Sort by" value={sort} onChange={(e) => setSort(e.target.value as Sort)}>
          <option value="name">By name</option>
          <option value="seen">Last seen first</option>
          <option value="joined">Newest first</option>
        </select>
        <Link className="btn-ghost ml-auto" to="/admin/invites">
          <Icon name="plus" className="h-4 w-4" /> Invite someone
        </Link>
      </div>

      {chosen.length > 0 && (
        <div className="card flex flex-wrap items-center gap-2 px-4 py-2.5" role="region" aria-label="Chosen people">
          <span className="text-sm font-medium">{chosen.length} chosen</span>
          {canRoles && (
            <select
              className="input input-sm w-auto"
              aria-label="Give them a role"
              value=""
              onChange={(e) => {
                if (e.target.value) void changeRole(chosen, e.target.value);
              }}
            >
              <option value="">Give them a role…</option>
              {roles.data?.roles.map((r) => (
                <option key={r.id} value={r.id}>
                  {r.name}
                </option>
              ))}
            </select>
          )}
          <button
            className="btn-ghost btn-sm"
            onClick={() =>
              void act(async () => {
                for (const u of chosen) await api(`/api/admin/users/${u.id}/sign-out`, { method: "POST" });
              }, `${chosen.length} signed out everywhere`)
            }
          >
            Sign out everywhere
          </button>
          <button
            className="btn-ghost btn-sm text-status-bad"
            onClick={async () => {
              if (await confirm({ title: `Turn off ${chosen.length} accounts?`, body: "They're signed out at once and their API tokens stop working for good. Their projects stay.", action: "Turn them off", bad: true }))
                void act(async () => {
                  for (const u of chosen) await api(`/api/admin/users/${u.id}`, { method: "PATCH", json: { disabled: true } });
                }, `${chosen.length} accounts turned off`);
            }}
          >
            Turn off
          </button>
          <button className="btn-quiet btn-sm ml-auto" onClick={() => setPicked(new Set())}>
            Clear
          </button>
        </div>
      )}

      <section className="card divide-y divide-edge" aria-label="People">
        <div className="hidden grid-cols-[24px_minmax(0,1fr)_160px_minmax(0,200px)_170px] items-center gap-4 px-4 py-2.5 text-xs font-medium text-fg-muted xl:grid">
          <Check checked={allPicked} onChange={(v) => setPicked(v ? new Set(list.filter((u) => u.id !== me).map((u) => u.id)) : new Set())} label="Choose everyone shown" hideLabel />
          <span>Person</span>
          <span>Role</span>
          <span>Activity</span>
          <span />
        </div>
        {list.length === 0 && <p className="px-4 py-6 text-sm text-fg-muted">Nobody matches.</p>}
        {list.map((u) => {
          const self = u.id === me;
          const btn = "btn-ghost btn-sm whitespace-nowrap";
          const r = roleOf(u.role);
          return (
            <div key={u.id} className="flex flex-wrap items-center gap-x-4 gap-y-2.5 px-4 py-3 xl:grid xl:grid-cols-[24px_minmax(0,1fr)_160px_minmax(0,200px)_170px]">
              <div className="hidden xl:block">{!self && <Check checked={picked.has(u.id)} onChange={(v) => toggle(u.id, v)} label={`Choose ${nameOf(u)}`} hideLabel />}</div>
              <div className="flex min-w-0 basis-full items-center gap-3 xl:basis-auto">
                <Initials u={u} />
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                    <span className="truncate font-medium">{nameOf(u)}</span>
                    {self && <Pill tone="teal">You</Pill>}
                    <Pill tone={STATUS[u.status].tone} dot>
                      {STATUS[u.status].label}
                    </Pill>
                    {u.lockedUntil && (
                      <Pill tone="bad" title={`Locked after too many wrong passwords, until ${date(u.lockedUntil)}`}>
                        Locked
                      </Pill>
                    )}
                    {u.groups.map((g) => (
                      <Link key={g.id} to="/admin/groups" className="rounded-full border border-edge px-2 py-0.5 text-xs text-fg-secondary hover:text-fg">
                        {g.name}
                      </Link>
                    ))}
                  </div>
                  <div className="truncate text-xs text-fg-muted">
                    {u.displayName ? `${u.email} · ` : ""}
                    {u.totp ? "two-step on" : u.d3Auth ? "D3 Auth" : "no two-step"} · joined {date(u.createdAt)}
                  </div>
                </div>
              </div>
              <div className="flex flex-col gap-1.5">
                <select
                  className="input input-sm w-[160px]"
                  aria-label={`${nameOf(u)}'s role`}
                  value={u.role}
                  disabled={self || !canRoles}
                  title={self ? "Another admin has to change your role" : !canRoles ? "Changing roles needs the Roles permission" : r?.blurb}
                  onChange={(e) => void changeRole([u], e.target.value)}
                >
                  {(roles.data?.roles ?? [{ id: u.role, name: u.roleName } as Role]).map((x) => (
                    <option key={x.id} value={x.id}>
                      {x.name}
                    </option>
                  ))}
                </select>
                {hosted && (
                  <>
                    <select
                      className="input input-sm w-[160px]"
                      aria-label={`${nameOf(u)}'s plan`}
                      value={u.plan}
                      title={PLAN_BLURBS[u.plan]}
                      onChange={async (e) => {
                        const plan = e.target.value as Plan;
                        if (plan === "basic" && u.printerList.some((p) => p.connection !== "none") && !(await confirm({ title: `Move ${nameOf(u)} to Basic?`, body: "Their live printers are switched off.", action: "Move to Basic", bad: true }))) return;
                        void setPlan(u, { plan }, `${nameOf(u)} is on ${PLAN_NAMES[plan]}`);
                      }}
                    >
                      {PLANS.map((p) => (
                        <option key={p} value={p}>
                          {PLAN_NAMES[p]}
                        </option>
                      ))}
                    </select>
                    {u.plan === "farm" && (
                      <button
                        className="btn-quiet btn-sm self-start"
                        title="How many printers may be live at once"
                        onClick={async () => {
                          const v = await prompt({
                            title: `Live printers for ${nameOf(u)}`,
                            label: "How many may be live at once",
                            hint: "Blank: the plan's 10",
                            number: true,
                            value: u.planPrinters === null ? "" : String(u.planPrinters),
                            check: (x) => !/^(\d{0,3}|1000)$/.test(x) && "A whole number from 0 to 1000",
                          });
                          if (v === null) return;
                          const printers = v === "" ? null : Number(v);
                          void setPlan(u, { printers }, `${nameOf(u)} may have ${printers ?? 10} live printers`);
                        }}
                      >
                        {u.planPrinters ?? 10} live printers
                      </button>
                    )}
                  </>
                )}
              </div>
              <div className="min-w-0 text-xs leading-5 text-fg-secondary">
                <div>{u.lastSeenAt ? `Seen ${ago(u.lastSeenAt)}` : "Never signed in"}</div>
                <div className="text-fg-muted">
                  {u.projects} {u.projects === 1 ? "project" : "projects"}
                  {u.printers > 0 && ` · ${u.printers} ${u.printers === 1 ? "printer" : "printers"}`}
                  {u.sessions > 0 && ` · ${u.sessions} signed in`}
                  {u.tokens > 0 && ` · ${u.tokens} ${u.tokens === 1 ? "token" : "tokens"}`}
                </div>
              </div>
              <div className="ml-auto flex gap-1.5 xl:ml-0 xl:justify-end">
                {can("admin.audit") && (
                  <Link className={btn} to={`/admin/audit?user=${u.id}`} title="What they did, and what was done to their account">
                    Activity
                  </Link>
                )}
                {!self && u.status === "disabled" && (
                  <button className={btn} onClick={() => void act(() => api(`/api/admin/users/${u.id}`, { method: "PATCH", json: { disabled: false } }), `${nameOf(u)} can sign in again`)}>
                    Turn on
                  </button>
                )}
                <Menu label={`More for ${nameOf(u)}`} className={btn} width="w-72">
                  <MenuItem
                    hint="What Admin calls them."
                    onClick={async () => {
                      const v = await prompt({ title: `Rename ${nameOf(u)}`, label: "Name", value: u.displayName, hint: "Blank shows their email", check: (x) => x.length > 80 && "At most 80 characters" });
                      if (v !== null) void act(() => api(`/api/admin/users/${u.id}`, { method: "PATCH", json: { displayName: v.trim() } }), "Name saved");
                    }}
                  >
                    Rename
                  </MenuItem>
                  {!self && u.status !== "disabled" && (
                    <>
                      <MenuItem
                        hint="A link to choose a new password. You send it to them."
                        onClick={async () => {
                          if (!resets[u.id] || (await confirm({ title: `Make a new reset link for ${nameOf(u)}?`, body: "The one you made before stops working.", action: "Make a new link" }))) void makeReset(u);
                        }}
                      >
                        Reset password
                      </MenuItem>
                      {u.totp && (
                        <MenuItem
                          hint="When they've lost their phone. They set it up again."
                          onClick={async () => {
                            if (await confirm({ title: `Take away ${nameOf(u)}'s two-step sign-in?`, body: "They sign in with just their password until they set it up again. Do this only once you're sure it's them asking.", action: "Take it away", bad: true }))
                              void act(() => api(`/api/admin/users/${u.id}/totp`, { method: "DELETE" }), `${nameOf(u)}'s two-step sign-in is off`);
                          }}
                        >
                          Reset two-step sign-in
                        </MenuItem>
                      )}
                      {u.lockedUntil && (
                        <MenuItem hint="Locked after too many wrong passwords." onClick={() => void act(() => api(`/api/admin/users/${u.id}/unlock`, { method: "POST" }), `${nameOf(u)} is unlocked`)}>
                          Unlock
                        </MenuItem>
                      )}
                      <MenuItem hint="End every session; they sign in again." onClick={() => void act(() => api(`/api/admin/users/${u.id}/sign-out`, { method: "POST" }), `${nameOf(u)} is signed out everywhere`)}>
                        Sign out everywhere
                      </MenuItem>
                    </>
                  )}
                  <MenuItem hint="A zip of their account and projects, to keep or move." onClick={() => download(`/api/admin/users/${u.id}/export`)}>
                    Export their data
                  </MenuItem>
                  {!self && u.status !== "disabled" && (
                    <MenuItem
                      bad
                      hint="They can't sign in until you turn it back on."
                      onClick={async () => {
                        if (await confirm({ title: `Turn off ${nameOf(u)}'s account?`, body: "They're signed out at once and their API tokens stop working for good. Their projects stay. You can turn the account back on.", action: "Turn off account", bad: true }))
                          void act(() => api(`/api/admin/users/${u.id}`, { method: "PATCH", json: { disabled: true } }), `${nameOf(u)}'s account is off`);
                      }}
                    >
                      Turn off account
                    </MenuItem>
                  )}
                  {!self && (
                    <MenuItem bad hint="Hand over what they own, then delete the account." onClick={() => setOffboard(u)}>
                      Remove from {BRAND.name}…
                    </MenuItem>
                  )}
                </Menu>
              </div>
              <PersonDetails u={u} />
              {resets[u.id] && <ResetLink name={nameOf(u)} link={resets[u.id]} onClose={() => setResets(({ [u.id]: _, ...rest }) => rest)} />}
            </div>
          );
        })}
      </section>
      {offboard && <Offboard u={offboard} people={users.filter((x) => x.status === "active" && x.id !== offboard.id)} onClose={() => setOffboard(null)} />}
    </div>
  );
}

const BAMBU: Record<NonNullable<AdminUser["bambu"]>["status"], { label: string; tone: Tone }> = {
  linked: { label: "Bambu linked", tone: "good" },
  needs_signin: { label: "Bambu: sign in again", tone: "warn" },
  error: { label: "Bambu: problem", tone: "bad" },
};
const VIA = { lan: "LAN", cloud: "cloud", relay: "relay", none: "not watched" } as const;

/**
 * A person's printers and how each is watched, their Bambu link and open problem reports (PARSEC-T-21.6), so a
 * second printer owner can be helped from here and Diagnostics. Never their tokens: unlinking deletes them unseen.
 */
function PersonDetails({ u }: { u: AdminUser }) {
  const { confirm } = useAsk();
  const act = useAdminAction();
  if (!u.printerList.length && !u.bambu && !u.openReports) return null;
  const off = u.status === "disabled";
  return (
    <div className="flex basis-full flex-wrap items-center gap-x-4 gap-y-2 pl-12 text-xs text-fg-secondary xl:col-span-5 xl:pl-[76px]">
      {u.printerList.length > 0 && (
        <div className="flex flex-wrap items-center gap-1.5" aria-label={`${nameOf(u)}'s printers`}>
          {u.printerList.map((p) => {
            const live = p.connection !== "none" && p.connected && !off;
            return (
              <span key={p.id} className="inline-flex items-center gap-1.5 rounded-full border border-edge px-2 py-0.5" title={p.reportAt ? `Last report ${ago(p.reportAt)}` : "No report yet"}>
                <span className={`h-1.5 w-1.5 rounded-full ${live ? "bg-status-good" : p.connection === "none" || off ? "bg-fg-muted/50" : "bg-status-bad"}`} />
                {p.name}
                <span className="text-fg-muted">· {off && p.connection !== "none" ? "paused, account off" : VIA[p.connection]}</span>
              </span>
            );
          })}
        </div>
      )}
      {u.bambu && (
        <div className="flex flex-wrap items-center gap-1.5">
          <Pill tone={BAMBU[u.bambu.status].tone} dot>
            {BAMBU[u.bambu.status].label}
          </Pill>
          <span className="text-fg-muted" title={u.bambu.lastError ?? undefined}>
            {u.bambu.email}
            {u.bambu.region === "cn" ? " · China" : ""}
            {u.bambu.expiresAt ? ` · until ${date(u.bambu.expiresAt)}` : ""}
          </span>
          <button
            className="btn-ghost btn-sm text-status-bad"
            onClick={async () => {
              if (await confirm({ title: `Unlink ${nameOf(u)}'s Bambu account?`, body: `${BRAND.name} deletes its sign-in at once and stops watching their cloud printers. They can sign in to Bambu again from Settings.`, action: "Unlink", bad: true }))
                void act(() => api(`/api/admin/users/${u.id}/bambu`, { method: "DELETE" }), `${nameOf(u)}'s Bambu account is unlinked`);
            }}
          >
            Unlink
          </button>
        </div>
      )}
      {u.openReports > 0 && (
        <Link className="text-accent-ginger hover:underline" to="/admin/diagnostics">
          {u.openReports} open {u.openReports === 1 ? "report" : "reports"}
        </Link>
      )}
      <Link className="text-fg-muted hover:text-fg hover:underline" to={`/admin/diagnostics?user=${u.id}`}>
        Their events
      </Link>
    </div>
  );
}

/** A reset link, shown once under the person's row (PARSEC-T-18.6). */
function ResetLink({ name, link, onClose }: { name: string; link: { url: string; expiresAt: string }; onClose: () => void }) {
  const toast = useToast();
  return (
    <div className="basis-full space-y-2 rounded-lg border border-edge bg-surface-sunken p-3 xl:col-span-5">
      <div className="flex items-center gap-2">
        <input className="input min-w-0 flex-1 font-mono text-xs" readOnly aria-label={`Password reset link for ${name}`} value={link.url} onFocus={(e) => e.target.select()} />
        <button
          className="btn-primary btn-sm"
          onClick={() =>
            void navigator.clipboard.writeText(link.url).then(
              () => toast({ text: "Link copied", tone: "good" }),
              () => toast({ text: "Couldn't copy; select the link and copy it", tone: "bad" }),
            )
          }
        >
          Copy
        </button>
        <button className="btn-ghost btn-sm" aria-label="Hide the link" onClick={onClose}>
          Done
        </button>
      </div>
      <p className="text-xs text-status-warn">
        Send this to {name} yourself. It's shown once, works once, until {date(link.expiresAt)}. Setting a password signs them out everywhere.
      </p>
    </div>
  );
}

interface Holdings {
  projects: { id: number; slug: string; name: string; others: number }[];
  printers: { id: number; name: string }[];
  counts: { printers: number; libraries: number; kits: number; spools: number; filaments: number; relays: number; tokens: number; sessions: number; common: number };
}

/**
 * Someone leaving (PARSEC-T-34.6): what they own, handed to someone who stays, then the account deleted. Deleting
 * keeps the audit log's entries about them, without their email.
 */
function Offboard({ u, people, onClose }: { u: AdminUser; people: AdminUser[]; onClose: () => void }) {
  const q = useQuery({ queryKey: ["admin", "holdings", u.id], queryFn: () => api<Holdings>(`/api/admin/users/${u.id}/holdings`) });
  const act = useAdminAction();
  const [to, setTo] = useState("");
  const [typed, setTyped] = useState("");
  const [alsoOwned, setAlsoOwned] = useState(false);
  const [busy, setBusy] = useState(false);
  const h = q.data;
  const owns = !!h && (h.projects.length > 0 || h.counts.printers > 0);
  const things = h
    ? [
        [h.projects.length, "project", "projects"],
        [h.counts.printers, "printer", "printers"],
        [h.counts.libraries, "library", "libraries"],
        [h.counts.kits, "kit", "kits"],
        [h.counts.spools, "spool on the shelf", "spools on the shelf"],
        [h.counts.filaments, "own colour", "own colours"],
        [h.counts.relays, "relay", "relays"],
      ]
        .filter(([n]) => (n as number) > 0)
        .map(([n, one, many]) => `${n} ${n === 1 ? one : many}`)
    : [];
  const run = (fn: () => Promise<unknown>, done: string, close = false) => {
    setBusy(true);
    void act(fn, done).finally(() => {
      setBusy(false);
      void q.refetch();
      if (close) onClose();
    });
  };
  return (
    <Dialog title={`Remove ${nameOf(u)}`} sub={u.email} onClose={onClose} busy={busy}>
      {!h ? (
        <Loading q={q} what="what they own" />
      ) : (
        <div className="space-y-5">
          <section className="space-y-2">
            <h3 className="text-sm font-semibold">1. Hand over what they own</h3>
            {things.length ? (
              <>
                <p className="text-sm text-fg-secondary">They own {things.join(", ")}.</p>
                {h.projects.length > 0 && (
                  <ul className="space-y-0.5 text-sm text-fg-muted">
                    {h.projects.map((p) => (
                      <li key={p.id}>
                        {p.name}
                        {p.others > 0 && ` · shared with ${p.others}`}
                      </li>
                    ))}
                  </ul>
                )}
                <div className="flex flex-wrap items-end gap-2">
                  <Field label="Give it all to" className="min-w-0 flex-1">
                    <select className="input w-full" value={to} onChange={(e) => setTo(e.target.value)}>
                      <option value="">Choose someone…</option>
                      {people.map((p) => (
                        <option key={p.id} value={p.id}>
                          {nameOf(p)}
                        </option>
                      ))}
                    </select>
                  </Field>
                  <button className="btn-primary" disabled={!to || busy} onClick={() => run(() => api(`/api/admin/users/${u.id}/hand-over`, { method: "POST", json: { to } }), "Handed over")}>
                    Hand over
                  </button>
                </div>
                <p className="text-xs text-fg-muted">They stay on their old projects at edit until the account goes. Their common prints aren't moved.</p>
              </>
            ) : (
              <p className="text-sm text-fg-muted">They don't own anything that needs a new owner.</p>
            )}
          </section>
          <section className="space-y-2">
            <h3 className="text-sm font-semibold">2. Delete the account</h3>
            <p className="text-sm text-fg-secondary">
              Their sessions, tokens{h.counts.common > 0 ? ", common prints" : ""} and memberships go. The audit log keeps what happened, without their email.{" "}
              <a className="text-accent-teal" href={`/api/admin/users/${u.id}/export`} download>
                Export their data
              </a>{" "}
              first if it might be wanted.
            </p>
            {owns && <Check checked={alsoOwned} onChange={setAlsoOwned} label="Also delete what they still own" hint="Their projects and printers, with every file. This can't be undone." />}
            <Field label={`Type ${u.email} to confirm`}>
              <input className="input w-full" value={typed} autoComplete="off" onChange={(e) => setTyped(e.target.value)} />
            </Field>
          </section>
          <DialogActions note="Deleting can't be undone.">
            <button className="btn-ghost" onClick={onClose}>
              Close
            </button>
            <button
              className="btn-danger"
              disabled={busy || typed.trim().toLowerCase() !== u.email.toLowerCase() || (owns && !alsoOwned)}
              onClick={() => run(() => api(`/api/admin/users/${u.id}`, { method: "DELETE", json: { confirm: typed.trim(), deleteOwned: alsoOwned } }), `${nameOf(u)}'s account is deleted`, true)}
            >
              Delete account
            </button>
          </DialogActions>
        </div>
      )}
    </Dialog>
  );
}

export function RequestsTab() {
  const q = useUsers();
  const users = q.data?.users;
  const { confirm } = useAsk();
  const roles = useRoles();
  const settings = useQuery({ queryKey: ["admin", "settings"], queryFn: () => api<{ signupMode: string; defaultRole: SiteRole }>("/api/admin/settings") });
  const [picked, setPicked] = useState<Record<string, SiteRole>>({});
  const act = useAdminAction();
  if (!users) return <Loading q={q} what="the requests" />;
  const pending = users.filter((u) => u.status === "pending");
  const letIn = (roles.data?.roles ?? []).filter((r) => !holdsAdmin(r));
  if (!pending.length)
    return (
      <Empty title="No requests waiting">
        {settings.data?.signupMode === "closed" ? (
          <>
            Requests are closed, so only invite links make accounts. Open them in{" "}
            <Link className="text-accent-teal" to="/admin/security">
              Sign-up &amp; security
            </Link>
            .
          </>
        ) : (
          <>
            Anyone can ask at <span className="font-mono">/signup</span>. You'll get an alert here and on the channels set up under Settings → Alerts.
          </>
        )}
      </Empty>
    );
  return (
    <div className="max-w-3xl space-y-3">
      {pending.map((u) => {
        const role = picked[u.id] ?? settings.data?.defaultRole ?? "member";
        const r = letIn.find((x) => x.id === role);
        return (
          <section key={u.id} className="card space-y-3 p-4">
            <div className="flex items-start gap-3">
              <Initials u={u} />
              <div className="min-w-0 flex-1">
                <div className="font-medium">{nameOf(u)}</div>
                <div className="text-xs text-fg-muted">
                  {u.email} · asked {ago(u.createdAt)}
                </div>
              </div>
              <Pill tone="warn" dot>
                Waiting
              </Pill>
            </div>
            {u.signupNote ? <p className="rounded-lg bg-surface-sunken px-3 py-2 text-sm text-fg-secondary">“{u.signupNote}”</p> : <p className="text-sm text-fg-muted">They didn't say what it's for.</p>}
            <div className="flex flex-wrap items-center gap-2">
              <label className="flex items-center gap-2 text-sm">
                <span className="text-fg-muted">Let in as</span>
                <select className="input input-sm w-auto" value={role} onChange={(e) => setPicked((x) => ({ ...x, [u.id]: e.target.value }))}>
                  {letIn.map((x) => (
                    <option key={x.id} value={x.id}>
                      {x.name}
                    </option>
                  ))}
                </select>
              </label>
              <span className="text-xs text-fg-muted">{r?.blurb}</span>
              <div className="ml-auto flex gap-2">
                <button
                  className="btn-bad btn-sm"
                  onClick={async () => (await confirm({ title: `Decline ${nameOf(u)}?`, body: "The request is deleted. They can ask again.", action: "Decline", bad: true })) && void act(() => api(`/api/admin/users/${u.id}/decline`, { method: "POST" }), "Request declined")}
                >
                  Decline
                </button>
                <button className="btn-primary btn-sm" onClick={() => void act(() => api(`/api/admin/users/${u.id}/approve`, { method: "POST", json: { role } }), `${nameOf(u)} is in as ${r?.name ?? role}`)}>
                  Approve
                </button>
              </div>
            </div>
          </section>
        );
      })}
      <p className="text-xs text-fg-muted">{BRAND.name} doesn't send email: tell them they're in, and they sign in with the password they chose.</p>
    </div>
  );
}

interface OpenInvite {
  id: string;
  projectId: number | null;
  project: string | null;
  projectRole: string | null;
  siteRole: string | null;
  siteRoleName: string | null;
  note: string;
  by: string;
  createdAt: string;
  expiresAt: string;
}

/** Invite links still open, to the site or to a project, and new ones to the site with a role (PARSEC-T-34.6). */
export function InvitesTab() {
  const q = useQuery({ queryKey: ["admin", "invites"], queryFn: () => api<{ invites: OpenInvite[] }>("/api/admin/invites") });
  const roles = useRoles();
  const { confirm } = useAsk();
  const act = useAdminAction();
  const toast = useToast();
  const [note, setNote] = useState("");
  const [role, setRole] = useState("maker");
  const [link, setLink] = useState<string | null>(null);
  const letIn = (roles.data?.roles ?? []).filter((r) => !holdsAdmin(r));
  const make = () =>
    api<{ url: string }>("/api/invites", { method: "POST", json: { note, role } }).then(
      (r) => {
        setLink(r.url);
        setNote("");
        void q.refetch();
      },
      (e: Error) => toast({ text: e.message, tone: "bad" }),
    );
  return (
    <div className="max-w-3xl space-y-4">
      <section className="card space-y-3 p-4">
        <h2 className="text-base font-semibold">Invite someone</h2>
        <p className="text-sm text-fg-muted">The link skips the request queue: they're in as soon as they sign up, with the role you pick. To share one project, make the link from that project's Settings instead.</p>
        <div className="flex flex-wrap gap-2">
          <input className="input min-w-0 flex-1 basis-48" placeholder="Who it's for" value={note} maxLength={200} onChange={(e) => setNote(e.target.value)} />
          <select className="input w-auto" aria-label="Their role" value={role} onChange={(e) => setRole(e.target.value)}>
            {letIn.map((r) => (
              <option key={r.id} value={r.id}>
                {r.name}
              </option>
            ))}
          </select>
          <button className="btn-primary" onClick={() => void make()}>
            Make link
          </button>
        </div>
        {link && (
          <>
            <input className="input w-full font-mono text-xs" readOnly aria-label="The invite link" value={link} onFocus={(e) => e.target.select()} />
            <p className="text-xs text-status-warn">Shown once, works once, for 14 days. Send it to them yourself.</p>
          </>
        )}
      </section>
      <section className="card divide-y divide-edge" aria-label="Open invite links">
        <h2 className="px-4 py-3 text-sm font-semibold">Open links</h2>
        {!q.data ? (
          <div className="p-4">
            <Loading q={q} what="the invite links" inline />
          </div>
        ) : q.data.invites.length === 0 ? (
          <p className="px-4 py-5 text-sm text-fg-muted">No invite links are open.</p>
        ) : (
          q.data.invites.map((i) => (
            <div key={i.id} className="flex flex-wrap items-center gap-x-4 gap-y-1 px-4 py-3">
              <div className="min-w-0 flex-1">
                <div className="text-sm font-medium">{i.note || "No note"}</div>
                <div className="text-xs text-fg-muted">
                  {i.project ? `${i.project}, at ${i.projectRole}` : `To ${BRAND.name}, as ${i.siteRoleName ?? "Member"}`} · by {i.by} {ago(i.createdAt)} · until {date(i.expiresAt)}
                </div>
              </div>
              <button
                className="btn-ghost btn-sm text-status-bad"
                onClick={async () => {
                  if (await confirm({ title: "Stop this invite link?", body: "Anyone who has it can't use it any more.", action: "Stop the link", bad: true })) void act(() => api(`/api/admin/invites/${i.id}`, { method: "DELETE" }), "Invite link stopped");
                }}
              >
                Stop
              </button>
            </div>
          ))
        )}
      </section>
    </div>
  );
}
