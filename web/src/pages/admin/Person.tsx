import { useQuery } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { Link } from "react-router-dom";
import { Loading } from "../../components/bits.tsx";
import { useAsk } from "../../components/dialog.tsx";
import { Icon } from "../../components/Layout.tsx";
import { api, PLAN_BLURBS, PLAN_NAMES, type AdminUser, type AuditEntry, type Plan } from "../../lib/api.ts";
import { ago, date } from "../../lib/format.ts";
import { useSession } from "../../lib/session.tsx";
import { useToast } from "../../lib/toast.tsx";
import { BRAND } from "../../lib/brand.ts";
import { LEVELS, whyList, type PersonAccess } from "./reach.ts";
import { plain, shortAgent } from "./entries.tsx";
import type { Action } from "./personActions.tsx";
import { Fact, list, nameOf, plural, useAdminAction } from "./shared.tsx";

const VIA = { lan: "your network", cloud: "Bambu cloud", relay: "relay", none: "not watched" } as const;
const PLANS: Plan[] = ["basic", "farm"];

function Part({ title, right, children, className = "" }: { title: string; right?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <div className={`min-w-0 bg-surface-raised px-3.5 py-3 ${className}`}>
      <div className="mb-1 flex min-h-[27px] items-center justify-between gap-2">
        <h3 className="text-xs font-semibold text-fg-muted">{title}</h3>
        {right}
      </div>
      {children}
    </div>
  );
}

/**
 * Everything about one person, under the people table (PARSEC-T-46.3): what to do, what they can reach and why, where
 * they're signed in, their printers and Bambu account (never its sign-in), and what they did lately.
 */
export function Person({ u, actions, run, onClose }: { u: AdminUser; actions: Action[]; run: (what: string) => void; onClose: () => void }) {
  const { can, hosted } = useSession();
  const access = useQuery({ queryKey: ["admin", "access", "user", u.id], queryFn: () => api<PersonAccess>(`/api/admin/access?user=${u.id}`), enabled: can("admin.roles") });
  const sessions = useQuery({ queryKey: ["admin", "sessions", u.id], queryFn: () => api<{ sessions: { id: string; userAgent: string | null; lastSeenAt: string }[] }>(`/api/admin/sessions?user=${u.id}`), enabled: can("admin.security") });
  const log = useQuery({ queryKey: ["admin", "audit", "person", u.id], queryFn: () => api<{ entries: AuditEntry[] }>(`/api/admin/audit?user=${u.id}&limit=6`), enabled: can("admin.audit") });
  const owns = [u.projects > 0 && plural(u.projects, "project"), u.printers > 0 && plural(u.printers, "printer")].filter((x): x is string => !!x);
  const reach = access.data ? [...access.data.printers.map((p) => ({ ...p, key: `p${p.id}`, to: null })), ...access.data.projects.map((p) => ({ ...p, key: `j${p.id}`, to: `/p/${p.slug}` }))] : [];
  return (
    <section className="card overflow-hidden" aria-label={nameOf(u)}>
      <div className="flex min-h-[44px] flex-wrap items-center gap-x-2.5 gap-y-1 border-b border-edge px-3.5 py-1.5">
        <h2 className="text-[15px] font-semibold">{nameOf(u)}</h2>
        <span className="text-[13px] text-fg-muted">
          {u.displayName && `${u.email}, `}joined {date(u.createdAt)}
          {u.reviewedBy && `, let in by ${u.reviewedBy}`}
        </span>
        <div className="ml-auto flex items-center gap-1.5">
          {can("admin.audit") && (
            <Link className="btn-ghost btn-sm" to={`/admin/activity?user=${u.id}`}>
              See everything they did
            </Link>
          )}
          <button className="btn-ghost btn-sm" onClick={onClose} aria-label="Close">
            <Icon name="close" className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>
      <div className="grid grid-cols-1 gap-px bg-edge md:grid-cols-2 xl:grid-cols-[250px_minmax(0,1.5fr)_minmax(0,1fr)_minmax(0,1fr)]">
        <Part title="Do something">
          <div className="flex flex-wrap gap-1.5">
            {actions.map((a) => (
              <button key={a.do} className={`${a.bad ? "btn-bad" : "btn-ghost"} btn-sm`} title={a.hint} onClick={() => run(a.do)}>
                {a.label}
              </button>
            ))}
          </div>
          {owns.length > 0 && actions.some((a) => a.do === "remove") && <p className="mt-3 text-xs leading-relaxed text-fg-muted">Removing asks who gets what's theirs first. They're on {list(owns)}.</p>}
          {hosted && <PlanRow u={u} />}
        </Part>
        {can("admin.roles") && (
          <Part
            title="Can reach"
            right={
              <Link className="btn-ghost btn-sm" to={`/admin/access/who?user=${u.id}`}>
                Why?
              </Link>
            }
          >
            {!access.data ? (
              <Loading q={access} what="what they can reach" inline />
            ) : reach.length === 0 ? (
              <p className="text-[13px] text-fg-muted">No projects or printers.</p>
            ) : (
              <>
                {reach.slice(0, 7).map((r) => (
                  <div key={r.key} className="grid min-h-[27px] grid-cols-[minmax(0,1.2fr)_72px_minmax(0,1.4fr)] items-center gap-2 text-[13px]">
                    {r.to ? (
                      <Link className="truncate font-medium hover:underline" to={r.to}>
                        {r.name}
                      </Link>
                    ) : (
                      <span className="truncate font-medium">{r.name}</span>
                    )}
                    <span>{LEVELS[r.level] ?? r.level}</span>
                    <span className="truncate text-fg-muted" title={whyList(r.why)}>
                      {whyList(r.why)}
                    </span>
                  </div>
                ))}
                {reach.length > 7 && <p className="pt-1 text-xs text-fg-muted">And {reach.length - 7} more.</p>}
              </>
            )}
          </Part>
        )}
        <Part title="Signed in">
          {can("admin.security") ? (
            !sessions.data ? (
              <Loading q={sessions} what="where they're signed in" inline />
            ) : sessions.data.sessions.length ? (
              sessions.data.sessions.slice(0, 4).map((s) => (
                <Fact key={s.id} k={shortAgent(s.userAgent)}>
                  {ago(s.lastSeenAt)}
                </Fact>
              ))
            ) : (
              <p className="text-[13px] text-fg-muted">Nowhere.</p>
            )
          ) : (
            <Fact k="Places">{u.sessions}</Fact>
          )}
          <Fact k="API tokens">{u.tokens || "None"}</Fact>
          {(u.printerList.length > 0 || u.bambu) && <h3 className="mb-0.5 mt-2 text-xs font-semibold text-fg-muted">Printers</h3>}
          {u.printerList.map((p) => {
            const paused = u.status === "disabled" && p.connection !== "none";
            return (
              <Fact key={p.id} k={`${p.name}, ${VIA[p.connection]}`} tone={paused || p.connection === "none" ? undefined : p.connected ? "good" : "warn"}>
                {paused ? "paused, account off" : p.connection === "none" ? "off" : p.connected ? "live" : p.reportAt ? `quiet since ${ago(p.reportAt)}` : "no report yet"}
              </Fact>
            );
          })}
          {u.bambu && <BambuLink u={u} />}
        </Part>
        {can("admin.audit") && (
          <Part title="Lately">
            {!log.data ? (
              <Loading q={log} what="what they did" inline />
            ) : log.data.entries.length ? (
              log.data.entries.map((e) => (
                <Link key={e.id} to={`/admin/activity?user=${u.id}&entry=${e.id}`} className="group flex min-h-[27px] items-center justify-between gap-3 text-[13px]" title={plain(e)}>
                  <span className="min-w-0 truncate text-fg-secondary group-hover:text-fg">{plain(e)}</span>
                  <span className="shrink-0 text-xs text-fg-muted">{ago(e.at)}</span>
                </Link>
              ))
            ) : (
              <p className="text-[13px] text-fg-muted">Nothing yet.</p>
            )}
            {can("admin.diagnostics") && (
              <div className="mt-2 flex flex-wrap gap-1.5">
                {u.openReports > 0 && (
                  <Link className="btn-ghost btn-sm text-status-warn" to="/admin/reports">
                    {plural(u.openReports, "open report")}
                  </Link>
                )}
                <Link className="btn-ghost btn-sm" to={`/admin/reports?user=${u.id}`}>
                  Their events
                </Link>
              </div>
            )}
          </Part>
        )}
      </div>
    </section>
  );
}

const BAMBU = { linked: "linked", needs_signin: "has to sign in again", error: "not working" } as const;

/** State only: an admin can unlink it, which deletes its sign-in unseen (PARSEC-T-21.6). */
function BambuLink({ u }: { u: AdminUser }) {
  const b = u.bambu!;
  const { confirm } = useAsk();
  const act = useAdminAction();
  return (
    <div title={b.lastError ?? undefined}>
      <Fact k={`Bambu, ${b.email}${b.region === "cn" ? " (China)" : ""}`} tone={b.status === "linked" ? undefined : "warn"}>
        {BAMBU[b.status]}
        {b.status === "linked" && b.expiresAt ? ` until ${date(b.expiresAt)}` : ""}
      </Fact>
      <button
        className="btn-bad btn-sm"
        onClick={async () => {
          if (await confirm({ title: `Unlink ${nameOf(u)}'s Bambu account?`, body: `${BRAND.name} deletes its sign-in at once and stops watching their cloud printers. They can sign in to Bambu again from Settings.`, action: "Unlink", bad: true }))
            void act(() => api(`/api/admin/users/${u.id}/bambu`, { method: "DELETE" }), `${nameOf(u)}'s Bambu account is unlinked`);
        }}
      >
        Unlink Bambu
      </button>
    </div>
  );
}

/** Their plan, on a hosted install (PARSEC-T-23.2). */
function PlanRow({ u }: { u: AdminUser }) {
  const { confirm, prompt } = useAsk();
  const act = useAdminAction();
  const toast = useToast();
  const set = (json: { plan?: Plan; printers?: number | null }, done: string) =>
    act(async () => {
      const r = await api<{ switchedOff: string[] }>(`/api/admin/users/${u.id}`, { method: "PATCH", json });
      if (r.switchedOff.length) toast({ text: `Switched off to fit the plan: ${r.switchedOff.join(", ")}`, tone: "info" }, 20_000);
    }, done);
  return (
    <div className="mt-3 flex flex-wrap items-center gap-1.5">
      <select
        className="input input-sm w-auto"
        aria-label={`${nameOf(u)}'s plan`}
        title={PLAN_BLURBS[u.plan]}
        value={u.plan}
        onChange={async (e) => {
          const plan = e.target.value as Plan;
          if (plan === "basic" && u.printerList.some((p) => p.connection !== "none") && !(await confirm({ title: `Move ${nameOf(u)} to Basic?`, body: "Their live printers are switched off.", action: "Move to Basic", bad: true }))) return;
          void set({ plan }, `${nameOf(u)} is on ${PLAN_NAMES[plan]}`);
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
          className="btn-ghost btn-sm"
          title="How many printers may be live at once"
          onClick={async () => {
            const v = await prompt({ title: `Live printers for ${nameOf(u)}`, label: "How many may be live at once", hint: "Blank: the plan's 10", number: true, value: u.planPrinters === null ? "" : String(u.planPrinters), check: (x) => !/^(\d{0,3}|1000)$/.test(x) && "A whole number from 0 to 1000" });
            if (v === null) return;
            const printers = v === "" ? null : Number(v);
            void set({ printers }, `${nameOf(u)} may have ${printers ?? 10} live printers`);
          }}
        >
          {u.planPrinters ?? 10} live printers
        </button>
      )}
    </div>
  );
}
