import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { ADMIN_ALERT_KINDS, type AdminAlertKind } from "../../../../src/shared/alertKinds.ts";
import { Loading } from "../../components/bits.tsx";
import { Switch, useAsk } from "../../components/dialog.tsx";
import { Icon } from "../../components/Layout.tsx";
import type { Do } from "../../lib/adminCommands.ts";
import { useUsers } from "../../lib/adminUsers.ts";
import { api, type AdminUser, type SiteRole } from "../../lib/api.ts";
import { BRAND } from "../../lib/brand.ts";
import { ago, date } from "../../lib/format.ts";
import { useSession } from "../../lib/session.tsx";
import { useToast } from "../../lib/toast.tsx";
import { CopyLink, usePersonActions } from "./personActions.tsx";
import { Acts, Bar, Block, holdsAdmin, Key, nameOf, OutcomeBar, plural, Rows, useAdminAction, useDo, useForEach, useKeys, useRoles, Who, type Outcome } from "./shared.tsx";

/**
 * Admin › To do (PARSEC-T-46.3): everything waiting for an admin in one place. People who asked for an account, people who
 * can't sign in (T-46.2), and what an admin should have a look at (T-34.5), each with its answer on the row and on a key.
 */
interface HelpRequest {
  id: number;
  userId: string;
  name: string;
  email: string;
  kind: "password" | "phone";
  askedAt: string;
}
interface AdminAlert {
  id: number;
  at: string;
  kind: AdminAlertKind;
  title: string;
  body: string;
  auditId: number | null;
  seen: boolean;
  person: { id: string; name: string; locked: boolean } | null;
  token: { id: number; name: string } | null;
}

export function Todo() {
  const { can } = useSession();
  const people = can("admin.users");
  const checks = can("admin.audit");
  const qc = useQueryClient();
  const toast = useToast();
  const { confirm } = useAsk();
  const act = useAdminAction();
  const forEach = useForEach();
  const users = useUsers(people);
  const roles = useRoles();
  const help = useQuery({ queryKey: ["admin", "signin-help"], queryFn: () => api<{ requests: HelpRequest[] }>("/api/admin/signin-help"), enabled: people });
  const settings = useQuery({ queryKey: ["admin", "settings"], queryFn: () => api<{ signupMode: string; defaultRole: SiteRole }>("/api/admin/settings"), enabled: people && can("admin.settings") });
  const alerts = useQuery({ queryKey: ["admin", "alerts"], queryFn: () => api<{ alerts: AdminAlert[]; muted: AdminAlertKind[] }>("/api/admin/alerts?limit=100"), enabled: checks });
  const { run, dialogs } = usePersonActions(users.data?.users ?? []);

  const [as, setAs] = useState<Record<string, SiteRole>>({});
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [at, setAt] = useState<string | null>(null);
  const [said, setSaid] = useState<Outcome | null>(null);
  const [busy, setBusy] = useState(false);
  const [earlier, setEarlier] = useState(false);

  const waiting = useMemo(() => (users.data?.users ?? []).filter((u) => u.status === "pending"), [users.data]);
  const helps = help.data?.requests ?? [];
  const fresh = (alerts.data?.alerts ?? []).filter((a) => !a.seen);
  const old = (alerts.data?.alerts ?? []).filter((a) => a.seen);
  const letIn = (roles.data?.roles ?? []).filter((r) => !holdsAdmin(r));
  const roleFor = (id: string) => as[id] ?? settings.data?.defaultRole ?? "member";
  const roleName = (id: string) => letIn.find((r) => r.id === id)?.name ?? id;
  const inIt = (what: AdminUser[]) => what.filter((u) => picked.has(u.id));
  const chosen = inIt(waiting);

  // Every row on the page in order, for J and K.
  const order = [...waiting.map((u) => `u${u.id}`), ...helps.map((h) => `h${h.id}`), ...fresh.map((a) => `a${a.id}`)];
  const here = at && order.includes(at) ? at : null;
  const move = (by: number) => {
    const i = here ? order.indexOf(here) + by : by > 0 ? 0 : order.length - 1;
    const next = order[Math.max(0, Math.min(order.length - 1, i))] ?? null;
    setAt(next);
    if (next) [...document.querySelectorAll<HTMLElement>(`[data-row="${next.slice(1)}"]`)].find((e) => e.offsetParent)?.scrollIntoView({ block: "nearest" });
  };
  /** The people picked, or the one the keys are on. */
  const subjects = () => (chosen.length ? chosen : waiting.filter((u) => `u${u.id}` === here));

  const answer = async (us: AdminUser[], what: "approve" | "decline") => {
    if (!us.length || busy) return;
    if (what === "decline" && !(await confirm({ title: us.length === 1 ? `Decline ${nameOf(us[0])}?` : `Decline ${plural(us.length, "request")}?`, body: "The request is deleted. They can ask again.", action: "Decline", bad: true }))) return;
    setBusy(true);
    // The keys stay where they are: on whoever comes next.
    const next = order.slice(order.indexOf(`u${us[us.length - 1].id}`) + 1).find((k) => !us.some((u) => `u${u.id}` === k));
    const o = await forEach(us, nameOf, (u) => (what === "approve" ? api(`/api/admin/users/${u.id}/approve`, { method: "POST", json: { role: roleFor(u.id) } }) : api(`/api/admin/users/${u.id}/decline`, { method: "POST" })), (n) => (us.length === 1 && n ? (what === "approve" ? `${nameOf(us[0])} is in as ${roleName(roleFor(us[0].id))}` : "Request declined") : what === "approve" ? `${plural(n, "person", "people")} let in` : `${plural(n, "request")} declined`));
    if (o.refused.length || us.length > 1) setSaid(o);
    else toast({ text: o.done, tone: "good" });
    setPicked(new Set());
    if (here) setAt(next ?? null);
    setBusy(false);
  };
  const seen = useMutation({
    mutationFn: (ids: number[] | "all") => api("/api/admin/alerts/seen", { method: "POST", json: { ids } }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ["admin", "alerts"] });
      void qc.invalidateQueries({ queryKey: ["session"] });
    },
    onError: (e: Error) => toast({ text: e.message, tone: "bad" }),
  });
  const see = (id: number) => {
    if (here === `a${id}`) setAt(order[order.indexOf(here) + 1] ?? order[order.indexOf(here) - 1] ?? null);
    seen.mutate([id]);
  };

  useKeys({
    j: () => move(1),
    k: () => move(-1),
    x: () => here?.startsWith("u") && setPicked((s) => (s.has(here.slice(1)) ? new Set([...s].filter((x) => x !== here.slice(1))) : new Set(s).add(here.slice(1)))),
    a: () => void answer(subjects(), "approve"),
    d: () => void answer(subjects(), "decline"),
    s: () => here?.startsWith("a") && see(Number(here.slice(1))),
  });
  // With one thing waiting there's nothing to move to: the keys start on it.
  useEffect(() => {
    if (!at && order.length) setAt(order[0]);
  }, [order.length]);

  useDo(!!users.data && !!roles.data && (!can("admin.settings") || !!settings.data), (d: Do) => {
    const u = waiting.find((x) => x.id === d.id);
    if (u) void answer([u], d.do === "decline" ? "decline" : "approve");
  });

  if ((people && !users.data) || (checks && !alerts.data)) return <Loading q={people && !users.data ? users : alerts} what="what's waiting" />;
  const same = chosen.length > 0 && chosen.every((u) => roleFor(u.id) === roleFor(chosen[0].id));
  const nothing = !order.length;
  const seeEntry = (a: AdminAlert) =>
    a.auditId && (
      <Link className="btn-ghost btn-sm" to={`/admin/activity?entry=${a.auditId}`}>
        See it
      </Link>
    );

  return (
    <div className="flex flex-col gap-3">
      <div className={`min-h-[27px] flex-wrap items-center gap-2 ${chosen.length ? "flex" : nothing ? "hidden" : "hidden lg:flex"}`}>
        {chosen.length > 0 && (
          <>
            <button className="btn-primary btn-sm" disabled={busy} onClick={() => void answer(chosen, "approve")}>
              <Icon name="check" className="h-3.5 w-3.5" /> Let in {chosen.length}
              {same && ` as ${roleName(roleFor(chosen[0].id))}`}
            </button>
            <button className="btn-ghost btn-sm" disabled={busy} onClick={() => void answer(chosen, "decline")}>
              Decline {chosen.length}
            </button>
            <span className="pl-1 text-xs text-fg-muted">{chosen.length} picked</span>
          </>
        )}
        {!nothing && (
          <div className="ml-auto hidden items-center gap-3 text-xs text-fg-muted lg:flex" aria-label="Keys">
            <span className="flex items-center gap-1.5">
              <Key>J</Key>
              <Key>K</Key> move
            </span>
            {waiting.length > 0 &&
              (
                [
                  ["X", "pick"],
                  ["A", "let in"],
                  ["D", "decline"],
                ] as const
              ).map(([k, w]) => (
                <span key={k} className="flex items-center gap-1.5">
                  <Key>{k}</Key> {w}
                </span>
              ))}
            {fresh.length > 0 && (
              <span className="flex items-center gap-1.5">
                <Key>S</Key> seen
              </span>
            )}
          </div>
        )}
      </div>
      {said && <OutcomeBar o={said} onClose={() => setSaid(null)} />}

      <div className="card overflow-hidden">
        {nothing && (
          <div className="px-3.5 py-6 text-[13px] text-fg-secondary">
            <p className="text-sm font-semibold text-fg">Nothing's waiting</p>
            {people &&
              (settings.data?.signupMode === "closed" ? (
                <p>
                  Nobody can ask for an account, so only invite links make one. Change that in{" "}
                  <Link className="link" to="/admin/rules">
                    Rules
                  </Link>
                  .
                </p>
              ) : (
                <p>
                  Anyone can ask for an account at <span className="font-mono text-xs">{location.host}/signup</span>. They show up here, and you get a message.
                </p>
              ))}
          </div>
        )}
        {waiting.length > 0 && (
          <>
            <Bar title="Asked for an account" n={waiting.length} right={`${BRAND.name} doesn't email them, so tell them yourself`} />
            <Rows
              label="People who asked for an account"
              head={false}
              fixed
              rows={waiting}
              rowKey={(u) => u.id}
              at={here?.startsWith("u") ? here.slice(1) : null}
              picked={picked}
              onPick={(ks, on) => setPicked((s) => (on ? new Set([...s, ...ks]) : new Set([...s].filter((x) => !ks.includes(x)))))}
              cols={[
                { head: "Who", phone: "title", className: "w-[27%]", cell: (u) => <Who name={nameOf(u)} email={u.email} /> },
                { head: "Why", phone: "note", cell: (u) => (u.signupNote ? <>“{u.signupNote}”</> : <span className="text-fg-muted">No message</span>) },
                { head: "", className: "w-[104px] whitespace-nowrap", cell: (u) => <span className="text-fg-muted">{ago(u.createdAt)}</span> },
                {
                  head: "Answer",
                  phone: "actions",
                  className: "w-[270px]",
                  cell: (u) => (
                    <Acts>
                      <select className="input input-sm w-auto" aria-label={`${nameOf(u)}'s role`} value={roleFor(u.id)} title={letIn.find((r) => r.id === roleFor(u.id))?.blurb} onChange={(e) => setAs((x) => ({ ...x, [u.id]: e.target.value }))}>
                        {letIn.map((r) => (
                          <option key={r.id} value={r.id}>
                            {r.name}
                          </option>
                        ))}
                      </select>
                      <button className={`btn-sm ${chosen.length ? "btn-ghost" : waiting[0].id === u.id ? "btn-primary" : "btn-ghost"}`} disabled={busy} onClick={() => void answer([u], "approve")}>
                        Let in
                      </button>
                      <button className="btn-quiet btn-sm" disabled={busy} onClick={() => void answer([u], "decline")}>
                        Decline
                      </button>
                    </Acts>
                  ),
                },
              ]}
            />
          </>
        )}
        {helps.length > 0 && (
          <>
            <Bar title="Can't sign in" n={helps.length} right="Check it's really them first: call, or ask in person" />
            <Rows
              label="People who can't sign in"
              head={false}
              fixed
              rows={helps}
              rowKey={(h) => String(h.id)}
              at={here?.startsWith("h") ? here.slice(1) : null}
              cols={[
                { head: "Who", phone: "title", className: "w-[27%]", cell: (h) => <Who name={h.name} email={h.email} /> },
                { head: "What", phone: "note", cell: (h) => (h.kind === "password" ? "Forgot their password" : "Lost the phone with their sign-in codes") },
                { head: "", className: "w-[104px] whitespace-nowrap", cell: (h) => <span className="text-fg-muted">{ago(h.askedAt)}</span> },
                {
                  head: "Answer",
                  phone: "actions",
                  className: "w-[270px]",
                  cell: (h) => {
                    const u = users.data?.users.find((x) => x.id === h.userId);
                    return (
                      <Acts>
                        <button className="btn-ghost btn-sm" disabled={!u} onClick={() => u && void run(u, h.kind === "password" ? "reset" : "totp")}>
                          {h.kind === "password" ? "Make a reset link" : "Take away two-step"}
                        </button>
                        <button className="btn-quiet btn-sm" title="Not them, or already sorted out" onClick={() => void act(() => api(`/api/admin/signin-help/${h.id}`, { method: "DELETE" }), "Request closed")}>
                          Close
                        </button>
                      </Acts>
                    );
                  },
                },
              ]}
            />
          </>
        )}
        {fresh.length > 0 && (
          <>
            <Bar
              title="Check these"
              n={fresh.length}
              right={
                <button className="btn-ghost btn-sm" disabled={seen.isPending} onClick={() => seen.mutate("all")}>
                  Mark all seen
                </button>
              }
            />
            <Rows
              label="Things to check"
              head={false}
              fixed
              rows={fresh}
              rowKey={(a) => String(a.id)}
              at={here?.startsWith("a") ? here.slice(1) : null}
              cols={[
                { head: "What", phone: "title", className: "w-[27%]", cell: (a) => <span className="font-semibold text-fg">{a.title}</span> },
                { head: "Details", phone: "note", cell: (a) => a.body },
                { head: "", className: "w-[104px] whitespace-nowrap", cell: (a) => <span className="text-fg-muted" title={new Date(a.at).toLocaleString()}>{ago(a.at)}</span> },
                {
                  head: "Answer",
                  phone: "actions",
                  className: "w-[270px]",
                  cell: (a) => (
                    <Acts>
                      {seeEntry(a)}
                      {a.person && people && a.person.locked && (
                        <button className="btn-ghost btn-sm" onClick={() => void act(() => api(`/api/admin/users/${a.person!.id}/unlock`, { method: "POST" }), `${a.person!.name} is unlocked`)}>
                          Unlock
                        </button>
                      )}
                      {a.token && can("admin.security") && (
                        <button
                          className="btn-bad btn-sm"
                          onClick={async () => {
                            if (await confirm({ title: `Revoke “${a.token!.name}”?`, body: "Anything using it, such as a script or an MCP connection, stops working at once. This can't be undone: they'd make a new one.", action: "Revoke token", bad: true }))
                              await act(() => api(`/api/admin/tokens/${a.token!.id}`, { method: "DELETE" }), `Revoked “${a.token!.name}”`);
                          }}
                        >
                          Revoke
                        </button>
                      )}
                      <button className="btn-ghost btn-sm" disabled={seen.isPending} onClick={() => see(a.id)}>
                        Seen
                      </button>
                    </Acts>
                  ),
                },
              ]}
            />
          </>
        )}
        {old.length > 0 && (
          <>
            <button className="flex min-h-[36px] w-full items-center gap-2 border-t border-edge px-3.5 text-left text-xs text-fg-muted hover:text-fg" aria-expanded={earlier} onClick={() => setEarlier((v) => !v)}>
              <Icon name={earlier ? "down" : "chevron"} className="h-3.5 w-3.5" /> {plural(old.length, "earlier one")} you've seen
            </button>
            {earlier && (
              <Rows
                label="Seen"
                head={false}
              fixed
                rows={old}
                rowKey={(a) => `old${a.id}`}
                cols={[
                  { head: "What", phone: "title", className: "w-[27%]", cell: (a) => a.title },
                  { head: "Details", phone: "note", cell: (a) => <span className="text-fg-muted">{a.body}</span> },
                  { head: "", className: "w-[104px] whitespace-nowrap", cell: (a) => <span className="text-fg-muted">{ago(a.at)}</span> },
                  { head: "", phone: "actions", className: "w-[270px]", cell: (a) => <Acts>{seeEntry(a)}</Acts> },
                ]}
              />
            )}
          </>
        )}
      </div>

      <div className="grid grid-cols-1 items-start gap-3 lg:grid-cols-[minmax(0,1fr)_360px]">
        {people && <Invites />}
        {checks && alerts.data && <TellMe muted={alerts.data.muted} />}
      </div>
      {dialogs}
    </div>
  );
}

/** Which of these each admin hears about: their own choice, for the list above and for messages to their devices. */
function TellMe({ muted }: { muted: AdminAlertKind[] }) {
  const qc = useQueryClient();
  const toast = useToast();
  const save = useMutation({
    mutationFn: (next: AdminAlertKind[]) => api("/api/admin/alerts/settings", { method: "PUT", json: { muted: next } }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ["admin", "alerts"] });
      void qc.invalidateQueries({ queryKey: ["session"] });
    },
    onError: (e: Error) => toast({ text: e.message, tone: "bad" }),
  });
  return (
    <Block title="Tell me when" right="Only for you">
      <div className="divide-y divide-edge">
        {(Object.keys(ADMIN_ALERT_KINDS) as AdminAlertKind[]).map((k) => (
          <div key={k} className="flex min-h-[38px] items-center justify-between gap-3 px-3.5 text-[13px]">
            <span>{ADMIN_ALERT_KINDS[k]}</span>
            <Switch on={!muted.includes(k)} onChange={(on) => save.mutate(on ? muted.filter((m) => m !== k) : [...muted, k])} label={ADMIN_ALERT_KINDS[k]} disabled={save.isPending} />
          </div>
        ))}
      </div>
    </Block>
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

/** A link that skips the queue, with the role it gives, and every link still open, to here or to a project (T-34.6). */
function Invites() {
  const q = useQuery({ queryKey: ["admin", "invites"], queryFn: () => api<{ invites: OpenInvite[] }>("/api/admin/invites") });
  const roles = useRoles();
  const { confirm } = useAsk();
  const act = useAdminAction();
  const [note, setNote] = useState("");
  const [role, setRole] = useState("maker");
  const [link, setLink] = useState<string | null>(null);
  const letIn = (roles.data?.roles ?? []).filter((r) => !holdsAdmin(r));
  const make = () =>
    act(async () => {
      setLink((await api<{ url: string }>("/api/invites", { method: "POST", json: { note, role } })).url);
      setNote("");
    }, "Invite link made");
  return (
    <div className="space-y-3">
      <Block title="Invite someone" id="invites" right="They're in as soon as they sign up">
        <form
          className="flex flex-wrap items-center gap-2 px-3.5 py-3"
          onSubmit={(e) => {
            e.preventDefault();
            void make();
          }}
        >
          <input className="input input-sm min-w-0 flex-1 basis-40" placeholder="Who it's for" aria-label="Who it's for" value={note} maxLength={200} onChange={(e) => setNote(e.target.value)} />
          <select className="input input-sm w-auto" aria-label="Their role" title={letIn.find((r) => r.id === role)?.blurb} value={role} onChange={(e) => setRole(e.target.value)}>
            {letIn.map((r) => (
              <option key={r.id} value={r.id}>
                {r.name}
              </option>
            ))}
          </select>
          <button className="btn-ghost btn-sm">
            <Icon name="link" className="h-3.5 w-3.5" /> Make a link
          </button>
        </form>
        {link && (
          <div className="space-y-1.5 px-3.5 pb-3">
            <CopyLink url={link} label="The invite link" />
            <p className="text-xs text-status-warn">Shown once, works once, for 14 days. Send it to them yourself.</p>
          </div>
        )}
      </Block>
      <Block title="Open invite links" n={q.data?.invites.length}>
        {!q.data ? (
          <div className="p-3.5">
            <Loading q={q} what="the invite links" inline />
          </div>
        ) : (
          <Rows
            label="Open invite links"
            rows={q.data.invites}
            rowKey={(i) => i.id}
            empty="None. A link to one project is made in that project's Settings."
            cols={[
              { head: "For", phone: "title", cell: (i) => <span className="text-fg">{i.note || "Not said"}</span> },
              { head: "They get", cell: (i) => (i.project ? `Can ${i.projectRole} ${i.project}` : (i.siteRoleName ?? "Member")) },
              { head: "Made by", from: "md", cell: (i) => <span title={ago(i.createdAt)}>{i.by}</span> },
              { head: "Ends", cell: (i) => <span className="whitespace-nowrap">{date(i.expiresAt)}</span> },
              {
                head: <span className="sr-only">Stop it</span>,
                phone: "actions",
                cell: (i) => (
                  <Acts>
                    <button
                      className="btn-ghost btn-sm"
                      onClick={async () => {
                        if (await confirm({ title: "Stop this invite link?", body: "Anyone who has it can't use it any more.", action: "Stop the link", bad: true })) void act(() => api(`/api/admin/invites/${i.id}`, { method: "DELETE" }), "Invite link stopped");
                      }}
                    >
                      Stop
                    </button>
                  </Acts>
                ),
              },
            ]}
          />
        )}
      </Block>
    </div>
  );
}
