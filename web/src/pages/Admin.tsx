import { ACCESS_INFO } from "../components/sharing.tsx";
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Link, useNavigate, useParams, useSearchParams } from "react-router-dom";
import { LoadError, Spinner } from "../components/bits.tsx";
import { Icon } from "../components/Layout.tsx";
import { PageHead, Pill, Segmented, type Tone } from "../components/ui.tsx";
import { api, PLAN_BLURBS, PLAN_NAMES, type AdminUser, type AuditEntry, type Permission, type Plan, type SiteRole } from "../lib/api.ts";
import { ago, date } from "../lib/format.ts";
import { useSession } from "../lib/session.tsx";
import { useToast } from "../lib/toast.tsx";
import { AdminInvite, ROLE_BLURBS, ROLE_NAMES } from "./Account.tsx";
import { Diagnostics } from "./Diagnostics.tsx";
import { BRAND } from "../lib/brand.ts";

const PLANS: Plan[] = ["basic", "farm"];

/**
 * The admin panel (PARSEC-P-18): people and their roles, sign-up requests, what each role may do, who may ask for an
 * account, and the audit log. Only for accounts whose role carries the admin permissions; the server checks each call.
 */

type Tab = "people" | "requests" | "roles" | "signup" | "audit" | "diagnostics";
const ROLES: SiteRole[] = ["admin", "maker", "member", "viewer"];

export default function Admin() {
  const { tab = "people" } = useParams();
  const nav = useNavigate();
  const { session, loading, can } = useSession();
  const users = useQuery({ queryKey: ["admin", "users"], queryFn: () => api<{ users: AdminUser[]; pending: number }>("/api/admin/users"), enabled: can("admin.users") });
  if (loading) return <Spinner />;
  if (!session?.authenticated || !can("admin.users"))
    return (
      <div className="card max-w-xl space-y-2 p-5">
        <h1 className="text-lg font-semibold">Admins only</h1>
        <p className="text-sm text-fg-muted">Your role doesn't include the admin panel. Ask an admin if you need something changed.</p>
      </div>
    );
  const pending = users.data?.pending ?? session.pendingRequests ?? 0;
  const tabs: { id: Tab; label: string }[] = [
    { id: "people", label: "People" },
    { id: "requests", label: pending ? `Requests (${pending})` : "Requests" },
    { id: "roles", label: "Roles" },
    ...(can("admin.settings") ? [{ id: "signup" as const, label: "Sign-up" }] : []),
    ...(can("admin.audit") ? [{ id: "audit" as const, label: "Audit log" }] : []),
    ...(can("admin.audit") ? [{ id: "diagnostics" as const, label: "Diagnostics" }] : []),
  ];
  return (
    <div className="space-y-6">
      <PageHead title="Admin" sub="Who has an account, what their role lets them do, and who may ask for one." />
      <div className="max-w-2xl overflow-x-auto">
        <Segmented label="Admin sections" options={tabs} value={tab as Tab} onChange={(t) => nav(t === "people" ? "/admin" : `/admin/${t}`)} />
      </div>
      {tab === "people" && <People users={users.data?.users} loading={users.isLoading} me={session.user!.id} />}
      {tab === "requests" && <Requests users={users.data?.users} loading={users.isLoading} />}
      {tab === "roles" && <Roles users={users.data?.users} />}
      {tab === "signup" && <SignUpSettings />}
      {tab === "audit" && <Audit />}
      {tab === "diagnostics" && <Diagnostics />}
    </div>
  );
}

const STATUS: Record<AdminUser["status"], { label: string; tone: Tone }> = {
  active: { label: "Active", tone: "good" },
  pending: { label: "Waiting", tone: "warn" },
  disabled: { label: "Off", tone: "bad" },
};

function useAdminAction() {
  const qc = useQueryClient();
  const toast = useToast();
  return (fn: () => Promise<unknown>, done: string) =>
    fn()
      .then(() => {
        toast({ text: done, tone: "good" });
        void qc.invalidateQueries({ queryKey: ["admin"] });
        void qc.invalidateQueries({ queryKey: ["session"] });
      })
      .catch((e: Error) => toast({ text: e.message, tone: "bad" }));
}

const nameOf = (u: Pick<AdminUser, "displayName" | "email">) => u.displayName || u.email;

function Initials({ u }: { u: Pick<AdminUser, "displayName" | "email"> }) {
  const n = nameOf(u)
    .split(/[\s@.]+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]!.toUpperCase())
    .join("");
  return <span className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-surface-sunken text-xs font-semibold text-fg-secondary">{n}</span>;
}

function People({ users, loading, me }: { users?: AdminUser[]; loading: boolean; me: string }) {
  const [q, setQ] = useState("");
  const [show, setShow] = useState<"all" | "active" | "disabled">("all");
  const [inviting, setInviting] = useState(false);
  const [resets, setResets] = useState<Record<string, { url: string; expiresAt: string }>>({});
  const act = useAdminAction();
  // Plans on hosted Parsec (PARSEC-T-23.2), set by hand until billing.
  const { hosted } = useSession();
  const setPlan = (u: AdminUser, json: { plan?: Plan; printers?: number | null }, done: string) =>
    act(async () => {
      const r = await api<{ switchedOff: string[] }>(`/api/admin/users/${u.id}`, { method: "PATCH", json });
      if (r.switchedOff.length) alert(`Switched off to fit the plan: ${r.switchedOff.join(", ")}`);
    }, done);
  const makeReset = (u: AdminUser) =>
    act(async () => {
      const link = await api<{ url: string; expiresAt: string }>(`/api/admin/users/${u.id}/reset-link`, { method: "POST" });
      setResets((r) => ({ ...r, [u.id]: link }));
    }, `Reset link made for ${nameOf(u)}`);
  const list = useMemo(
    () =>
      (users ?? [])
        .filter((u) => u.status !== "pending")
        .filter((u) => show === "all" || u.status === show)
        .filter((u) => !q.trim() || `${u.displayName} ${u.email}`.toLowerCase().includes(q.trim().toLowerCase())),
    [users, q, show],
  );
  if (loading) return <Spinner />;
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <input className="input max-w-xs flex-1" type="search" placeholder="Find someone" aria-label="Find someone" value={q} onChange={(e) => setQ(e.target.value)} />
        <div className="w-60">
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
        <button className="btn-ghost ml-auto" onClick={() => setInviting((v) => !v)}>
          <Icon name="plus" className="h-4 w-4" /> Invite a Maker
        </button>
      </div>
      {inviting && <AdminInvite />}
      <section className="card divide-y divide-edge" aria-label="People">
        <div className="hidden grid-cols-[minmax(0,1fr)_140px_minmax(0,200px)_190px] gap-4 px-4 py-2.5 text-xs font-medium text-fg-muted xl:grid">
          <span>Person</span>
          <span>Role</span>
          <span>Activity</span>
          <span />
        </div>
        {list.length === 0 && <p className="px-4 py-6 text-sm text-fg-muted">Nobody matches.</p>}
        {list.map((u) => {
          const self = u.id === me;
          const btn = "btn-ghost min-h-[32px] whitespace-nowrap px-2.5 py-0.5 text-xs";
          return (
            <div key={u.id} className="flex flex-wrap items-center gap-x-4 gap-y-2.5 px-4 py-3 xl:grid xl:grid-cols-[minmax(0,1fr)_140px_minmax(0,200px)_190px]">
              <div className="flex min-w-0 basis-full items-center gap-3 xl:basis-auto">
                <Initials u={u} />
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                    <span className="truncate font-medium">{nameOf(u)}</span>
                    {self && <Pill tone="teal">You</Pill>}
                    <Pill tone={STATUS[u.status].tone} dot>
                      {STATUS[u.status].label}
                    </Pill>
                  </div>
                  <div className="truncate text-xs text-fg-muted">
                    {u.displayName ? `${u.email} · ` : ""}
                    {u.totp ? "2FA on" : u.d3Auth ? "D3 Auth" : "no 2FA"} · joined {date(u.createdAt)}
                  </div>
                </div>
              </div>
              <div className="flex flex-col gap-1.5">
              <select
                className="input !w-[140px] min-h-[34px] py-1 text-sm"
                aria-label={`${nameOf(u)}'s role`}
                value={u.role}
                disabled={self}
                title={self ? "Another admin has to change your role" : ROLE_BLURBS[u.role]}
                onChange={(e) => {
                  const role = e.target.value as SiteRole;
                  if (role === "admin" && !confirm(`Make ${nameOf(u)} an admin? They'll be able to change anyone's role, including yours.`)) return;
                  void act(() => api(`/api/admin/users/${u.id}`, { method: "PATCH", json: { role } }), `${nameOf(u)} is now a ${ROLE_NAMES[role]}`);
                }}
              >
                {ROLES.map((r) => (
                  <option key={r} value={r}>
                    {ROLE_NAMES[r]}
                  </option>
                ))}
              </select>
              {hosted && (
                <>
                  <select
                    className="input !w-[140px] min-h-[34px] py-1 text-sm"
                    aria-label={`${nameOf(u)}'s plan`}
                    value={u.plan}
                    title={PLAN_BLURBS[u.plan]}
                    onChange={(e) => {
                      const plan = e.target.value as Plan;
                      if (plan === "basic" && u.printerList.some((p) => p.connection !== "none") && !confirm(`Move ${nameOf(u)} to Basic? Their live printers will be switched off.`)) return;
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
                      className="self-start text-xs text-accent-teal"
                      title="How many printers may be live at once"
                      onClick={() => {
                        const v = prompt(`Live printers for ${nameOf(u)} (blank: the plan's 10)`, u.planPrinters === null ? "" : String(u.planPrinters));
                        if (v === null) return;
                        const printers = v.trim() === "" ? null : Number(v);
                        if (printers !== null && !(Number.isInteger(printers) && printers >= 0 && printers <= 1000)) return alert("A whole number from 0 to 1000");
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
                  {u.tokens > 0 && ` · ${u.tokens} ${u.tokens === 1 ? "token" : "tokens"}`}
                </div>
              </div>
              <div className="ml-auto flex gap-1.5 xl:ml-0 xl:justify-end">
                <Link className={btn} to={`/admin/audit?user=${u.id}`} title="What they did, and what was done to their account">
                  Activity
                </Link>
                {!self &&
                  (u.status === "disabled" ? (
                    <button className={btn} onClick={() => void act(() => api(`/api/admin/users/${u.id}`, { method: "PATCH", json: { disabled: false } }), `${nameOf(u)} can sign in again`)}>
                      Turn on
                    </button>
                  ) : (
                    <RowMenu label={`More for ${nameOf(u)}`} className={btn}>
                      {(close) => (
                        <>
                          <MenuItem
                            hint="A link to choose a new password. You send it to them."
                            onClick={() => {
                              close();
                              if (!resets[u.id] || confirm(`Make a new reset link for ${nameOf(u)}? The one you made before stops working.`)) void makeReset(u);
                            }}
                          >
                            Reset password
                          </MenuItem>
                          <MenuItem
                            hint="End every session; they sign in again."
                            onClick={() => {
                              close();
                              void act(() => api(`/api/admin/users/${u.id}/sign-out`, { method: "POST" }), `${nameOf(u)} is signed out everywhere`);
                            }}
                          >
                            Sign out everywhere
                          </MenuItem>
                          <MenuItem
                            bad
                            hint="They can't sign in until you turn it back on."
                            onClick={() => {
                              close();
                              if (confirm(`Turn off ${nameOf(u)}'s account? They're signed out at once and their API tokens stop working for good. Their projects stay. You can turn it back on.`))
                                void act(() => api(`/api/admin/users/${u.id}`, { method: "PATCH", json: { disabled: true } }), `${nameOf(u)}'s account is off`);
                            }}
                          >
                            Turn off account
                          </MenuItem>
                        </>
                      )}
                    </RowMenu>
                  ))}
              </div>
              <PersonDetails u={u} />
              {resets[u.id] && <ResetLink name={nameOf(u)} link={resets[u.id]} onClose={() => setResets(({ [u.id]: _, ...rest }) => rest)} />}
            </div>
          );
        })}
      </section>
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
  const act = useAdminAction();
  if (!u.printerList.length && !u.bambu && !u.openReports) return null;
  const off = u.status === "disabled";
  return (
    <div className="flex basis-full flex-wrap items-center gap-x-4 gap-y-2 pl-12 text-xs text-fg-secondary xl:col-span-4">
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
            className="btn-ghost min-h-[26px] px-2 py-0 text-xs text-status-bad"
            onClick={() => {
              if (confirm(`Unlink ${nameOf(u)}'s Bambu account? ${BRAND.name} deletes its sign-in at once and stops watching their cloud printers. They can sign in to Bambu again from Settings.`))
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

/** A small "More" menu for a row's less common actions. Closes on a pick, a click elsewhere, or Escape. */
function RowMenu({ label, className, children }: { label: string; className: string; children: (close: () => void) => ReactNode }) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const away = (e: MouseEvent) => !box.current?.contains(e.target as Node) && setOpen(false);
    const esc = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    document.addEventListener("mousedown", away);
    document.addEventListener("keydown", esc);
    return () => {
      document.removeEventListener("mousedown", away);
      document.removeEventListener("keydown", esc);
    };
  }, [open]);
  return (
    <div ref={box} className="relative">
      <button className={className} aria-label={label} aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
        More <Icon name="down" className="h-3.5 w-3.5" />
      </button>
      {open && (
        <div role="menu" className="absolute right-0 z-20 mt-1 w-64 rounded-lg border border-edge bg-surface-raised p-1 shadow-lg">
          {children(() => setOpen(false))}
        </div>
      )}
    </div>
  );
}

function MenuItem({ children, hint, bad, onClick }: { children: ReactNode; hint?: string; bad?: boolean; onClick: () => void }) {
  return (
    <button role="menuitem" className="block w-full rounded-md px-2.5 py-2 text-left hover:bg-surface-sunken focus:bg-surface-sunken focus:outline-none" onClick={onClick}>
      <span className={`block text-sm font-medium ${bad ? "text-status-bad" : ""}`}>{children}</span>
      {hint && <span className="block text-xs text-fg-muted">{hint}</span>}
    </button>
  );
}

/** A reset link, shown once under the person's row (PARSEC-T-18.6). */
function ResetLink({ name, link, onClose }: { name: string; link: { url: string; expiresAt: string }; onClose: () => void }) {
  const toast = useToast();
  return (
    <div className="basis-full space-y-2 rounded-lg border border-edge bg-surface-sunken p-3 xl:col-span-4">
      <div className="flex items-center gap-2">
        <input className="input min-w-0 flex-1 font-mono text-xs" readOnly aria-label={`Password reset link for ${name}`} value={link.url} onFocus={(e) => e.target.select()} />
        <button
          className="btn-primary min-h-[34px] px-3 py-1 text-sm"
          onClick={() =>
            void navigator.clipboard.writeText(link.url).then(
              () => toast({ text: "Link copied", tone: "good" }),
              () => toast({ text: "Couldn't copy; select the link and copy it", tone: "bad" }),
            )
          }
        >
          Copy
        </button>
        <button className="btn-ghost min-h-[34px] px-2.5 py-1 text-sm" aria-label="Hide the link" onClick={onClose}>
          Done
        </button>
      </div>
      <p className="text-xs text-status-warn">
        Send this to {name} yourself. It's shown once, works once, until {date(link.expiresAt)}. Setting a password signs them out everywhere.
      </p>
    </div>
  );
}

function Requests({ users, loading }: { users?: AdminUser[]; loading: boolean }) {
  const settings = useQuery({ queryKey: ["admin", "settings"], queryFn: () => api<{ signupMode: string; defaultRole: SiteRole }>("/api/admin/settings") });
  const [roles, setRoles] = useState<Record<string, SiteRole>>({});
  const act = useAdminAction();
  if (loading) return <Spinner />;
  const pending = (users ?? []).filter((u) => u.status === "pending");
  if (!pending.length)
    return (
      <div className="card max-w-2xl space-y-1 p-5">
        <h2 className="font-semibold">No requests waiting</h2>
        <p className="text-sm text-fg-muted">
          {settings.data?.signupMode === "closed" ? (
            <>
              Requests are closed, so only invite links make accounts. Open them in <Link className="text-accent-teal" to="/admin/signup">Sign-up</Link>.
            </>
          ) : (
            <>
              Anyone can ask at <span className="font-mono">/signup</span>. You'll get a push here and on the channels set up under Settings → Alerts.
            </>
          )}
        </p>
      </div>
    );
  return (
    <div className="max-w-3xl space-y-3">
      {pending.map((u) => {
        const role = roles[u.id] ?? settings.data?.defaultRole ?? "member";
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
                <select className="input !w-auto min-h-[36px] py-1" value={role} onChange={(e) => setRoles((r) => ({ ...r, [u.id]: e.target.value as SiteRole }))}>
                  {ROLES.filter((r) => r !== "admin").map((r) => (
                    <option key={r} value={r}>
                      {ROLE_NAMES[r]}
                    </option>
                  ))}
                </select>
              </label>
              <span className="text-xs text-fg-muted">{ROLE_BLURBS[role]}</span>
              <div className="ml-auto flex gap-2">
                <button
                  className="btn-bad min-h-[36px] py-1"
                  onClick={() => confirm(`Decline ${nameOf(u)}? The request is deleted; they can ask again.`) && void act(() => api(`/api/admin/users/${u.id}/decline`, { method: "POST" }), "Request declined")}
                >
                  Decline
                </button>
                <button className="btn-primary min-h-[36px] py-1" onClick={() => void act(() => api(`/api/admin/users/${u.id}/approve`, { method: "POST", json: { role } }), `${nameOf(u)} is in as a ${ROLE_NAMES[role]}`)}>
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

function Roles({ users }: { users?: AdminUser[] }) {
  const q = useQuery({
    queryKey: ["admin", "roles"],
    queryFn: () => api<{ roles: { id: SiteRole; name: string; blurb: string; permissions: Permission[] }[]; permissions: { id: Permission; label: string }[] }>("/api/admin/roles"),
  });
  if (!q.data) return <Spinner />;
  const count = (r: SiteRole) => (users ?? []).filter((u) => u.role === r && u.status === "active").length;
  return (
    <div className="max-w-4xl space-y-4">
      <section className="card overflow-x-auto">
        <table className="w-full min-w-[560px] text-sm">
          <thead>
            <tr className="border-b border-edge text-left">
              <th className="px-4 py-3 font-medium text-fg-muted">What they can do</th>
              {q.data.roles.map((r) => (
                <th key={r.id} className="px-3 py-3 text-center">
                  <div className="font-semibold">{r.name}</div>
                  <div className="text-xs font-normal text-fg-muted">
                    {count(r.id)} {count(r.id) === 1 ? "person" : "people"}
                  </div>
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-edge">
            {q.data.permissions.map((p) => (
              <tr key={p.id}>
                <td className="px-4 py-2.5 text-fg-secondary">{p.label}</td>
                {q.data.roles.map((r) => (
                  <td key={r.id} className="px-3 py-2.5 text-center">
                    {r.permissions.includes(p.id) ? (
                      <Icon name="check" className="mx-auto h-4 w-4 text-accent-teal" />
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
        </table>
      </section>
      <div className="grid gap-3 sm:grid-cols-2">
        <Note title="Roles sit on top of project roles">
          Inside a project, its owner still decides who can view or edit. A Viewer is read-only in every project even if a project gives them edit; anyone else gets the access the project gives them.
        </Note>
        <Note title="Roles are fixed">
          Each role is a set of permissions built into {BRAND.name}, so what a role means can't drift. Give someone a different role to change what they can do.
        </Note>
      </div>
    </div>
  );
}

function Note({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="card space-y-1 p-4">
      <h3 className="text-sm font-semibold">{title}</h3>
      <p className="text-sm text-fg-muted">{children}</p>
    </div>
  );
}

function SignUpSettings() {
  const qc = useQueryClient();
  const toast = useToast();
  const q = useQuery({ queryKey: ["admin", "settings"], queryFn: () => api<{ signupMode: "approval" | "closed"; defaultRole: SiteRole; turnstile: boolean; baseUrl: string }>("/api/admin/settings") });
  const save = useMutation({
    mutationFn: (b: { signupMode?: string; defaultRole?: string }) => api("/api/admin/settings", { method: "PUT", json: b }),
    onSuccess: () => {
      toast({ text: "Saved", tone: "good" });
      void qc.invalidateQueries({ queryKey: ["admin"] });
    },
    onError: (e) => toast({ text: (e as Error).message, tone: "bad" }),
  });
  if (!q.data) return <Spinner />;
  const s = q.data;
  return (
    <div className="max-w-2xl space-y-4">
      <section className="card space-y-4 p-4">
        <div>
          <h2 className="font-semibold">Who can ask for an account</h2>
          <p className="text-sm text-fg-muted">Invite links always work, whichever you pick.</p>
        </div>
        <div className="grid gap-2 sm:grid-cols-2" role="radiogroup" aria-label="Sign-up">
          {(
            [
              ["approval", "Anyone, then you approve", `A form at ${new URL(s.baseUrl).host}/signup. Nobody gets in until an admin says so.`],
              ["closed", "Invite links only", "The form says accounts are invite only."],
            ] as const
          ).map(([id, label, sub]) => (
            <button
              key={id}
              role="radio"
              aria-checked={s.signupMode === id}
              onClick={() => save.mutate({ signupMode: id })}
              className={`space-y-1 rounded-xl border p-3 text-left ${s.signupMode === id ? "border-accent-teal bg-accent-teal/10 ring-1 ring-accent-teal" : "border-edge hover:border-edge-strong"}`}
            >
              <span className="block text-sm font-medium">{label}</span>
              <span className="block text-xs text-fg-muted">{sub}</span>
            </button>
          ))}
        </div>
        <label className="flex flex-wrap items-center gap-2 text-sm">
          <span>New requests are let in as</span>
          <select className="input !w-auto min-h-[36px] py-1" value={s.defaultRole} onChange={(e) => save.mutate({ defaultRole: e.target.value })}>
            {ROLES.filter((r) => r !== "admin").map((r) => (
              <option key={r} value={r}>
                {ROLE_NAMES[r]}
              </option>
            ))}
          </select>
          <span className="text-xs text-fg-muted">unless you pick another when approving.</span>
        </label>
      </section>
      <section className="card flex items-start gap-3 p-4">
        <span className={`mt-0.5 grid h-8 w-8 shrink-0 place-items-center rounded-lg ${s.turnstile ? "bg-status-good/15 text-status-good" : "bg-status-warn/15 text-status-warn"}`}>
          <Icon name={s.turnstile ? "check" : "alert"} className="h-4 w-4" />
        </span>
        <div className="space-y-1">
          <h2 className="font-semibold">Human check (Cloudflare Turnstile)</h2>
          <p className="text-sm text-fg-muted">
            {s.turnstile
              ? "On for the sign-up form, invite sign-ups and drop-off links. Bots that can't pass it can't ask for accounts or send files."
              : "Not set up: the sign-up form and drop-off links refuse until TURNSTILE_SITE_KEY and TURNSTILE_SECRET_KEY are in the server's environment."}
          </p>
        </div>
      </section>
    </div>
  );
}

const describe = (e: AuditEntry): ReactNode => {
  const d = e.detail as Record<string, string | number | Record<string, string>>;
  const who = <b className="font-medium text-fg">{e.target ?? (d.email as string) ?? "someone"}</b>;
  switch (e.action) {
    case "signup.requested":
      return "asked for an account";
    case "signup.invited":
      return "signed up from an invite link";
    case "signup.approved":
      return (
        <>
          let {who} in as {ROLE_NAMES[d.role as SiteRole] ?? d.role}
        </>
      );
    case "signup.declined":
      return <>declined {d.email as string}'s request</>;
    case "user.plan_changed":
      return (
        <>
          put {who} on {PLAN_NAMES[d.to as Plan] ?? d.to} <span className="text-fg-muted">(was {PLAN_NAMES[d.from as Plan] ?? d.from})</span>
        </>
      );
    case "user.role_changed":
      return (
        <>
          made {who} a {ROLE_NAMES[d.to as SiteRole]} <span className="text-fg-muted">(was {ROLE_NAMES[d.from as SiteRole]})</span>
        </>
      );
    case "user.disabled":
      return <>turned off {who}'s account</>;
    case "user.enabled":
      return <>turned {who}'s account back on</>;
    case "user.signed_out":
      return (
        <>
          signed {who} out everywhere <span className="text-fg-muted">({d.sessions as number} sessions)</span>
        </>
      );
    case "user.password_changed":
      return "changed their password";
    case "user.totp_enrolled":
      return "set up an authenticator";
    case "settings.changed": {
      const from = d.from as Record<string, string>;
      const to = d.to as Record<string, string>;
      const bits = [
        from.signupMode !== to.signupMode && (to.signupMode === "closed" ? "closed requests (invite links only)" : "opened requests with approval"),
        from.defaultRole !== to.defaultRole && `set new requests to ${ROLE_NAMES[to.defaultRole as SiteRole]}`,
      ].filter(Boolean);
      return bits.join(", ") || "saved sign-up settings";
    }
    case "project.member_added":
      return (
        <>
          added {who} to <b className="font-medium text-fg">{d.project as string}</b> ({d.role as string})
        </>
      );
    case "project.member_role":
      return (
        <>
          made {who} {d.role as string} in <b className="font-medium text-fg">{d.project as string}</b> <span className="text-fg-muted">(was {d.from as string})</span>
        </>
      );
    case "printer.shared":
      return (
        <>
          shared <b className="font-medium text-fg">{d.printer as string}</b> with {who} ({ACCESS_INFO[d.access as "watch"]?.name ?? d.access})
        </>
      );
    case "printer.share_changed":
      return (
        <>
          changed {who}'s access to <b className="font-medium text-fg">{d.printer as string}</b> to {ACCESS_INFO[d.access as "watch"]?.name ?? d.access}{" "}
          <span className="text-fg-muted">(was {ACCESS_INFO[d.from as "watch"]?.name ?? d.from})</span>
        </>
      );
    case "printer.unshared":
      return (
        <>
          stopped sharing <b className="font-medium text-fg">{d.printer as string}</b> with {who}
        </>
      );
    case "printer.added":
      return <>added a printer ({(d.name as string) || (d.model as string)})</>;
    case "printer.removed":
      return <>removed printer #{d.printerId as number}</>;
    case "printer.lan_saved":
      return (
        <>
          saved LAN settings for printer #{d.printerId as number} <span className="text-fg-muted">({d.host as string}{d.newCode ? ", new access code" : ""}{d.enabled ? "" : ", watching off"})</span>
        </>
      );
    case "printer.lan_removed":
      return <>removed LAN settings from printer #{d.printerId as number}</>;
    case "printer.connection":
      return (
        <>
          switched printer #{d.printerId as number} from {d.from as string} to {d.to as string}
        </>
      );
    case "printer.cloud_attached":
      return (
        <>
          linked <b className="font-medium text-fg">{d.printer as string}</b> to Bambu printer {d.device as string}
        </>
      );
    case "printer.cloud_detached":
      return (
        <>
          unlinked <b className="font-medium text-fg">{d.printer as string}</b> from Bambu
        </>
      );
    case "bambu.linked":
      return "linked their Bambu account";
    case "bambu.relinked":
      return "signed in to Bambu again";
    case "bambu.unlinked":
      return d.by === "admin" ? <>unlinked {who}'s Bambu account</> : "unlinked their Bambu account";
    default:
      return e.action;
  }
};

function Audit() {
  const [params, setParams] = useSearchParams();
  const user = params.get("user");
  const q = useInfiniteQuery({
    queryKey: ["admin", "audit", user],
    initialPageParam: 0,
    queryFn: ({ pageParam }) => api<{ entries: AuditEntry[]; more: boolean }>(`/api/admin/audit?limit=50${pageParam ? `&before=${pageParam}` : ""}${user ? `&user=${user}` : ""}`),
    getNextPageParam: (last) => (last.more ? last.entries[last.entries.length - 1]?.id : undefined),
  });
  const entries = q.data?.pages.flatMap((p) => p.entries) ?? [];
  const focus = user && entries.find((e) => e.targetId === user || e.actorId === user);
  return (
    <div className="max-w-4xl space-y-3">
      {user && (
        <div className="flex items-center gap-2 text-sm">
          <Pill tone="teal">Only {focus ? (focus.targetId === user ? focus.target : focus.actor) : "one person"}</Pill>
          <button className="text-accent-teal" onClick={() => setParams({})}>
            Show everyone
          </button>
        </div>
      )}
      <section className="card divide-y divide-edge">
        {q.isLoading && <Spinner />}
        {q.isError && <LoadError what={entries.length ? "more of the audit log" : "the audit log"} error={q.error} retry={() => void (entries.length ? q.fetchNextPage() : q.refetch())} />}
        {q.isSuccess && entries.length === 0 && <p className="px-4 py-6 text-sm text-fg-muted">Nothing recorded yet.</p>}
        {entries.map((e) => (
          <div key={e.id} className="flex flex-wrap items-baseline gap-x-3 gap-y-0.5 px-4 py-2.5 text-sm">
            <span className="w-28 shrink-0 text-xs tabular text-fg-muted" title={new Date(e.at).toLocaleString()}>
              {ago(e.at)}
            </span>
            <span className="min-w-0 flex-1 text-fg-secondary">
              <b className="font-medium text-fg">{e.actor ?? (typeof e.detail.email === "string" ? e.detail.email : "Someone since removed")}</b> {describe(e)}
            </span>
            {e.ip && <span className="font-mono text-xs text-fg-muted">{e.ip}</span>}
          </div>
        ))}
      </section>
      {q.hasNextPage && (
        <button className="btn-ghost" disabled={q.isFetchingNextPage} onClick={() => void q.fetchNextPage()}>
          {q.isFetchingNextPage ? "Loading…" : "Older"}
        </button>
      )}
    </div>
  );
}
