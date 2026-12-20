import { BRAND } from "../../lib/brand.ts";
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { AUDIT_ACTIONS, AUDIT_GROUPS, type AuditGroup } from "../../../../src/shared/auditActions.ts";
import { ADMIN_ALERT_KINDS, type AdminAlertKind } from "../../../../src/shared/alertKinds.ts";
import { Empty, LoadError, Spinner } from "../../components/bits.tsx";
import { Dialog, Field, Switch, useAsk } from "../../components/dialog.tsx";
import { DataTable, Panel, Pill } from "../../components/ui.tsx";
import { api, type AuditEntry } from "../../lib/api.ts";
import { ago } from "../../lib/format.ts";
import { useSession } from "../../lib/session.tsx";
import { useToast } from "../../lib/toast.tsx";
import { useAdminAction } from "./shared.tsx";

/**
 * Admin › Activity (PARSEC-T-34.2, T-34.3, T-34.5): the audit log, admin alerts, and everyone's sessions and API tokens.
 */

const full = (iso: string) => new Date(iso).toLocaleString();

function When({ at }: { at: string }) {
  return (
    <time dateTime={at} title={full(at)} className="tabular text-xs text-fg-muted">
      {ago(at)}
    </time>
  );
}

// ---------- the audit log ----------

interface AuditFilters {
  people: { id: string; name: string }[];
  projects: { id: number; name: string }[];
  printers: { id: number; name: string }[];
  groups: { id: AuditGroup; label: string }[];
  actions: { id: string; group: AuditGroup; text: string }[];
}

/** The URL's filters, as the server reads them. */
const FILTER_KEYS = ["q", "actor", "group", "action", "project", "printer", "from", "to", "user", "token"] as const;
type FilterKey = (typeof FILTER_KEYS)[number];

const asText = (v: unknown): string => {
  if (v === null || v === undefined || v === "") return "—";
  if (typeof v === "string") return v;
  if (typeof v === "number" || typeof v === "boolean") return String(v);
  return JSON.stringify(v);
};

/** One entry as a sentence: the action's words with its names filled in. */
function sentence(e: AuditEntry): ReactNode {
  const words = AUDIT_ACTIONS[e.action]?.text ?? e.action.replace(/[._]/g, " ");
  const d = e.detail ?? {};
  const fill = (name: string): ReactNode => {
    if (name === "target") return e.target ?? (typeof d.email === "string" ? d.email : "someone");
    if (name === "object") return e.object ?? e.project ?? e.printer ?? "something";
    if (name === "project") return e.project ?? (typeof d.project === "string" ? d.project : "a project");
    if (name === "printer") return e.printer ?? (typeof d.printer === "string" ? d.printer : "a printer");
    const v = d[name];
    if (v === undefined || v === null || v === "") return "…";
    return typeof v === "object" ? JSON.stringify(v) : String(v);
  };
  const parts = words.split(/(\{[a-zA-Z_]+\})/);
  return parts.map((p, i) => {
    const m = /^\{([a-zA-Z_]+)\}$/.exec(p);
    return m ? (
      <b key={i} className="font-medium text-fg">
        {fill(m[1]!)}
      </b>
    ) : (
      <span key={i}>{p}</span>
    );
  });
}

const actorName = (e: AuditEntry) => e.actor ?? (e.actorId ? "Someone since removed" : e.action.startsWith("auth.") || e.action.startsWith("signup.") ? "Someone signed out" : BRAND.name);

export function AuditTab() {
  const [params, setParams] = useSearchParams();
  const { can } = useSession();
  const filters = useQuery({ queryKey: ["admin", "audit", "filters"], queryFn: () => api<AuditFilters>("/api/admin/audit/filters") });
  const get = (k: FilterKey) => params.get(k) ?? "";
  const set = (k: FilterKey, v: string) =>
    setParams(
      (p) => {
        const n = new URLSearchParams(p);
        if (v) n.set(k, v);
        else n.delete(k);
        // An action belongs to a group: a new group clears it.
        if (k === "group") n.delete("action");
        n.delete("entry");
        return n;
      },
      { replace: true },
    );
  // Typing waits a moment before it asks the server.
  const [typed, setTyped] = useState(get("q"));
  useEffect(() => setTyped(get("q")), [params.get("q")]);
  useEffect(() => {
    if (typed === get("q")) return;
    const t = setTimeout(() => set("q", typed.trim()), 350);
    return () => clearTimeout(t);
  }, [typed]);

  const query = useMemo(() => {
    const q = new URLSearchParams();
    for (const k of FILTER_KEYS) {
      const v = params.get(k);
      if (!v) continue;
      // Dates are days; "to" takes in the whole day.
      if (k === "from") q.set(k, new Date(`${v}T00:00:00`).toISOString());
      else if (k === "to") q.set(k, new Date(`${v}T23:59:59.999`).toISOString());
      else q.set(k, v);
    }
    return q.toString();
  }, [params]);
  const filtered = query !== "";

  const log = useInfiniteQuery({
    queryKey: ["admin", "audit", "log", query],
    initialPageParam: 0,
    queryFn: ({ pageParam }) => api<{ entries: AuditEntry[]; more: boolean; keepDays: number | null }>(`/api/admin/audit?limit=50${pageParam ? `&before=${pageParam}` : ""}${query ? `&${query}` : ""}`),
    getNextPageParam: (last) => (last.more ? last.entries[last.entries.length - 1]?.id : undefined),
  });
  const entries = log.data?.pages.flatMap((p) => p.entries) ?? [];
  const keepDays = log.data?.pages[0]?.keepDays;

  // ?entry= opens one entry, wherever it is in the log (admin alerts link here).
  const entryId = Number(params.get("entry")) || null;
  const one = useQuery({
    queryKey: ["admin", "audit", "entry", entryId],
    queryFn: () => api<{ entries: AuditEntry[] }>(`/api/admin/audit?entry=${entryId}`),
    enabled: entryId !== null && !entries.some((e) => e.id === entryId),
  });
  const open = entryId === null ? null : (entries.find((e) => e.id === entryId) ?? one.data?.entries[0] ?? null);
  const openEntry = (id: number | null) =>
    setParams(
      (p) => {
        const n = new URLSearchParams(p);
        if (id) n.set("entry", String(id));
        else n.delete("entry");
        return n;
      },
      { replace: true },
    );

  const f = filters.data;
  const actions = (f?.actions ?? []).filter((a) => !get("group") || a.group === get("group"));
  const exportHref = (format: "csv" | "json") => `/api/admin/audit/export?format=${format}${query ? `&${query}` : ""}`;
  const personName = (id: string) => f?.people.find((p) => p.id === id)?.name ?? "one person";

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end gap-2" role="search" aria-label="Filter the audit log">
        <input className="input input-sm w-full sm:w-56" type="search" placeholder="Search names, emails, details" aria-label="Search" value={typed} onChange={(e) => setTyped(e.target.value)} maxLength={100} />
        <select className="input input-sm w-auto" aria-label="Who did it" value={get("actor")} onChange={(e) => set("actor", e.target.value)}>
          <option value="">Anyone</option>
          {f?.people.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
            </option>
          ))}
        </select>
        <select className="input input-sm w-auto" aria-label="Kind" value={get("group")} onChange={(e) => set("group", e.target.value)}>
          <option value="">Everything</option>
          {Object.entries(AUDIT_GROUPS).map(([id, label]) => (
            <option key={id} value={id}>
              {label}
            </option>
          ))}
        </select>
        <select className="input input-sm w-auto max-w-[16rem]" aria-label="Action" value={get("action")} onChange={(e) => set("action", e.target.value)}>
          <option value="">Any action</option>
          {actions.map((a) => (
            <option key={a.id} value={a.id}>
              {a.text.replace(/\{[a-zA-Z_]+\}/g, "…")}
            </option>
          ))}
        </select>
        {!!f?.projects.length && (
          <select className="input input-sm w-auto max-w-[14rem]" aria-label="Project" value={get("project")} onChange={(e) => set("project", e.target.value)}>
            <option value="">Any project</option>
            {f.projects.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
        )}
        {!!f?.printers.length && (
          <select className="input input-sm w-auto max-w-[14rem]" aria-label="Printer" value={get("printer")} onChange={(e) => set("printer", e.target.value)}>
            <option value="">Any printer</option>
            {f.printers.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
        )}
        <label className="flex items-center gap-1.5 text-xs text-fg-muted">
          From
          <input className="input input-sm w-auto" type="date" value={get("from")} max={get("to") || undefined} onChange={(e) => set("from", e.target.value)} />
        </label>
        <label className="flex items-center gap-1.5 text-xs text-fg-muted">
          to
          <input className="input input-sm w-auto" type="date" value={get("to")} min={get("from") || undefined} onChange={(e) => set("to", e.target.value)} />
        </label>
        {filtered && (
          <button className="btn-quiet btn-sm" onClick={() => setParams({}, { replace: true })}>
            Clear filters
          </button>
        )}
        <span className="flex-1" />
        <a className="btn-ghost btn-sm" href={exportHref("csv")} download>
          Export CSV
        </a>
        <a className="btn-ghost btn-sm" href={exportHref("json")} download>
          Export JSON
        </a>
      </div>

      {(get("user") || get("token")) && (
        <div className="flex flex-wrap items-center gap-2 text-sm">
          {get("user") && <Pill tone="teal">Only what involves {personName(get("user"))}</Pill>}
          {get("token") && <Pill tone="teal">Only token #{get("token")}</Pill>}
          <button
            className="btn-quiet btn-sm"
            onClick={() => {
              set("user", "");
              set("token", "");
            }}
          >
            Show everyone
          </button>
        </div>
      )}

      <section className="card divide-y divide-edge" aria-label="Audit log">
        {log.isLoading && <Spinner inline />}
        {log.isError && <LoadError inline what={entries.length ? "more of the audit log" : "the audit log"} error={log.error} retry={() => void (entries.length ? log.fetchNextPage() : log.refetch())} />}
        {log.isSuccess && entries.length === 0 && <p className="px-4 py-6 text-sm text-fg-muted">{filtered ? "Nothing matches these filters." : "Nothing recorded yet."}</p>}
        {entries.map((e) => (
          <button key={e.id} className="flex w-full flex-wrap items-baseline gap-x-3 gap-y-0.5 px-4 py-2.5 text-left text-sm hover:bg-surface-sunken" onClick={() => openEntry(e.id)}>
            <span className="w-24 shrink-0">
              <When at={e.at} />
            </span>
            <span className="min-w-0 flex-1 text-fg-secondary">
              <b className="font-medium text-fg">{actorName(e)}</b> {sentence(e)}
              {e.tokenId !== null && <span className="text-fg-muted"> · with a token</span>}
            </span>
            {e.project && <span className="max-w-[12rem] truncate text-xs text-fg-muted">{e.project}</span>}
            {!e.project && e.printer && <span className="max-w-[12rem] truncate text-xs text-fg-muted">{e.printer}</span>}
          </button>
        ))}
      </section>
      {log.hasNextPage && (
        <button className="btn-ghost" disabled={log.isFetchingNextPage} onClick={() => void log.fetchNextPage()}>
          {log.isFetchingNextPage ? "Loading…" : "Older"}
        </button>
      )}

      <Retention keepDays={keepDays} canEdit={can("admin.security")} />

      {entryId !== null && (open || one.isLoading) && (
        <Dialog title={open ? AUDIT_ACTIONS[open.action] ? <span>{actorName(open)} {sentence(open)}</span> : open.action : "Loading…"} label="Audit entry" width="lg" onClose={() => openEntry(null)}>
          {open ? <EntryDetails e={open} onFilter={(k, v) => (openEntry(null), set(k, v))} /> : <Spinner inline />}
        </Dialog>
      )}
      {entryId !== null && one.isSuccess && !open && (
        <Dialog title="Not found" onClose={() => openEntry(null)}>
          <p className="text-sm text-fg-muted">That entry isn't in the log any more: it may be past how long entries are kept.</p>
        </Dialog>
      )}
    </div>
  );
}

function Row({ k, children }: { k: string; children: ReactNode }) {
  return (
    <div className="grid grid-cols-[8rem_1fr] gap-3 py-1.5 text-sm">
      <dt className="text-fg-muted">{k}</dt>
      <dd className="min-w-0 break-words text-fg">{children}</dd>
    </div>
  );
}

function EntryDetails({ e, onFilter }: { e: AuditEntry; onFilter: (k: FilterKey, v: string) => void }) {
  const detail = Object.entries(e.detail ?? {});
  const group = AUDIT_ACTIONS[e.action]?.group;
  return (
    <div className="space-y-4">
      <dl className="divide-y divide-edge">
        <Row k="When">{full(e.at)}</Row>
        <Row k="Who">
          {e.actorId ? (
            <button className="text-accent-teal hover:underline" onClick={() => onFilter("actor", e.actorId!)}>
              {actorName(e)}
            </button>
          ) : (
            actorName(e)
          )}
          {e.actorEmail && e.actorEmail !== e.actor && <span className="text-fg-muted"> · {e.actorEmail}</span>}
        </Row>
        {e.target && (
          <Row k="About">
            {e.targetId ? (
              <button className="text-accent-teal hover:underline" onClick={() => onFilter("user", e.targetId!)}>
                {e.target}
              </button>
            ) : (
              e.target
            )}
          </Row>
        )}
        <Row k="Action">
          <span className="font-mono text-xs">{e.action}</span>
          {group && <span className="text-fg-muted"> · {AUDIT_GROUPS[group]}</span>}
        </Row>
        {e.object && <Row k="What">{e.object}</Row>}
        {e.project && <Row k="Project">{e.projectSlug ? <Link className="text-accent-teal hover:underline" to={`/p/${e.projectSlug}`}>{e.project}</Link> : e.project}</Row>}
        {e.printer && (
          <Row k="Printer">
            {e.printerId ? (
              <button className="text-accent-teal hover:underline" onClick={() => onFilter("printer", String(e.printerId))}>
                {e.printer}
              </button>
            ) : (
              e.printer
            )}
          </Row>
        )}
        {e.tokenId !== null && (
          <Row k="API token">
            <button className="text-accent-teal hover:underline" onClick={() => onFilter("token", String(e.tokenId))}>
              {e.token ?? `#${e.tokenId}`}
            </button>
          </Row>
        )}
        <Row k="From">{e.ip ? <span className="font-mono text-xs">{e.ip}</span> : "—"}</Row>
        {e.userAgent && (
          <Row k="Browser">
            {shortAgent(e.userAgent)}
            <span className="block text-xs text-fg-muted">{e.userAgent}</span>
          </Row>
        )}
        {e.requestId && (
          <Row k="Request">
            <span className="font-mono text-xs">{e.requestId}</span>
          </Row>
        )}
        <Row k="Entry">
          <span className="font-mono text-xs">#{e.id}</span>
        </Row>
      </dl>
      {detail.length > 0 && (
        <div>
          <h3 className="mb-1 text-xs font-semibold uppercase tracking-wide text-fg-muted">Details</h3>
          <dl className="divide-y divide-edge rounded-lg border border-edge px-3">
            {detail.map(([k, v]) => (
              <Row key={k} k={k}>
                {v !== null && typeof v === "object" ? <pre className="whitespace-pre-wrap font-mono text-xs text-fg-secondary">{JSON.stringify(v, null, 2)}</pre> : asText(v)}
              </Row>
            ))}
          </dl>
        </div>
      )}
    </div>
  );
}

const RETENTION = [
  { days: null, label: "Forever" },
  { days: 3650, label: "10 years" },
  { days: 1825, label: "5 years" },
  { days: 730, label: "2 years" },
  { days: 365, label: "1 year" },
  { days: 180, label: "6 months" },
  { days: 90, label: "90 days" },
  { days: 30, label: "30 days" },
] as const;

function Retention({ keepDays, canEdit }: { keepDays: number | null | undefined; canEdit: boolean }) {
  const qc = useQueryClient();
  const toast = useToast();
  const { confirm } = useAsk();
  const save = useMutation({
    mutationFn: (days: number | null) => api<{ keepDays: number | null }>("/api/admin/audit/settings", { method: "PUT", json: { keepDays: days } }),
    onSuccess: (r) => {
      toast({ text: r.keepDays === null ? "The audit log is kept forever" : `Entries are kept for ${r.keepDays} days`, tone: "good" });
      void qc.invalidateQueries({ queryKey: ["admin", "audit"] });
    },
    onError: (e: Error) => toast({ text: e.message, tone: "bad" }),
  });
  if (keepDays === undefined) return null;
  const label = (d: number | null) => RETENTION.find((r) => r.days === d)?.label ?? `${d} days`;
  const pick = async (v: string) => {
    const days = v === "" ? null : Number(v);
    if (days !== null && (keepDays === null || days < keepDays)) {
      const ok = await confirm({
        title: `Keep entries for ${label(days)}?`,
        body: "Entries older than that are deleted within the hour, and can't be brought back. Export the log first if you need them.",
        action: "Delete older entries",
        bad: true,
      });
      if (!ok) return;
    }
    save.mutate(days);
  };
  return (
    <Panel title="How long entries are kept">
      <div className="flex flex-wrap items-center gap-3 p-4 text-sm">
        <p className="min-w-0 flex-1 text-fg-muted">{keepDays === null ? "Every entry is kept forever. The log can't be edited or deleted from here, or in the database." : `Entries older than ${label(keepDays)} are deleted every hour. Nothing else can edit or delete them.`}</p>
        {canEdit ? (
          <Field label="Keep" className="w-40">
            <select className="input input-sm" value={keepDays ?? ""} disabled={save.isPending} onChange={(e) => void pick(e.target.value)}>
              {RETENTION.map((r) => (
                <option key={r.label} value={r.days ?? ""}>
                  {r.label}
                </option>
              ))}
              {keepDays !== null && !RETENTION.some((r) => r.days === keepDays) && <option value={keepDays}>{keepDays} days</option>}
            </select>
          </Field>
        ) : (
          <Pill>{label(keepDays)}</Pill>
        )}
      </div>
    </Panel>
  );
}

// ---------- alerts ----------

interface AdminAlert {
  id: number;
  at: string;
  kind: AdminAlertKind;
  title: string;
  body: string;
  auditId: number | null;
  seen: boolean;
}

export function AlertsTab() {
  const qc = useQueryClient();
  const toast = useToast();
  const q = useQuery({ queryKey: ["admin", "alerts"], queryFn: () => api<{ alerts: AdminAlert[]; muted: AdminAlertKind[]; unseen: number }>("/api/admin/alerts?limit=100") });
  const refresh = () => {
    void qc.invalidateQueries({ queryKey: ["admin", "alerts"] });
    void qc.invalidateQueries({ queryKey: ["session"] });
  };
  const seen = useMutation({ mutationFn: (ids: number[] | "all") => api("/api/admin/alerts/seen", { method: "POST", json: { ids } }), onSuccess: refresh, onError: (e: Error) => toast({ text: e.message, tone: "bad" }) });
  const mutes = useMutation({
    mutationFn: (muted: AdminAlertKind[]) => api("/api/admin/alerts/settings", { method: "PUT", json: { muted } }),
    onSuccess: refresh,
    onError: (e: Error) => toast({ text: e.message, tone: "bad" }),
  });
  if (q.isLoading) return <Spinner />;
  if (q.isError) return <LoadError what="alerts" error={q.error} retry={() => void q.refetch()} />;
  const { alerts, muted, unseen } = q.data!;
  const toggle = (k: AdminAlertKind, on: boolean) => mutes.mutate(on ? muted.filter((m) => m !== k) : [...muted, k]);
  return (
    <div className="grid gap-6 lg:grid-cols-[1fr_20rem]">
      <section className="space-y-3">
        <div className="flex items-center gap-3">
          <h3 className="text-base font-semibold">Last 30 days</h3>
          {unseen > 0 && <Pill tone="warn">{unseen} new</Pill>}
          <span className="flex-1" />
          {unseen > 0 && (
            <button className="btn-ghost btn-sm" disabled={seen.isPending} onClick={() => seen.mutate("all")}>
              Mark all seen
            </button>
          )}
        </div>
        {alerts.length === 0 ? (
          <Empty title="No alerts">When something needs an admin's eye, such as a sign-up request, repeated failed sign-ins or a new admin, it shows here and in your notifications.</Empty>
        ) : (
          <ul className="card divide-y divide-edge">
            {alerts.map((a) => (
              <li key={a.id} className="flex items-start gap-3 px-4 py-3 text-sm">
                <span className={`mt-1.5 h-2 w-2 shrink-0 rounded-full ${a.seen ? "bg-transparent" : "bg-status-warn"}`} aria-label={a.seen ? undefined : "New"} />
                <div className="min-w-0 flex-1">
                  <p className={a.seen ? "text-fg-secondary" : "font-medium text-fg"}>{a.title}</p>
                  {a.body && <p className="text-fg-muted">{a.body}</p>}
                  <p className="mt-0.5 flex flex-wrap items-center gap-x-3 text-xs text-fg-muted">
                    <When at={a.at} />
                    <span>{ADMIN_ALERT_KINDS[a.kind] ?? a.kind}</span>
                    {a.auditId && (
                      <Link className="text-accent-teal hover:underline" to={`/admin/audit?entry=${a.auditId}`} onClick={() => !a.seen && seen.mutate([a.id])}>
                        See the entry
                      </Link>
                    )}
                  </p>
                </div>
                {!a.seen && (
                  <button className="btn-quiet btn-sm" disabled={seen.isPending} onClick={() => seen.mutate([a.id])}>
                    Seen
                  </button>
                )}
              </li>
            ))}
          </ul>
        )}
      </section>
      <Panel title="Tell me when">
        <div className="space-y-3 p-4">
          {(Object.keys(ADMIN_ALERT_KINDS) as AdminAlertKind[]).map((k) => (
            <div key={k} className="flex items-center justify-between gap-3 text-sm">
              <span className="text-fg-secondary">{ADMIN_ALERT_KINDS[k]}</span>
              <Switch on={!muted.includes(k)} onChange={(on) => toggle(k, on)} label={ADMIN_ALERT_KINDS[k]} disabled={mutes.isPending} />
            </div>
          ))}
          <p className="pt-1 text-xs text-fg-muted">Just for you: other admins pick their own. Alerts come as notifications too, wherever yours are set to go.</p>
        </div>
      </Panel>
    </div>
  );
}

// ---------- sessions and tokens ----------

interface AdminSession {
  id: string;
  userId: string;
  method: "password" | "oidc";
  ip: string | null;
  userAgent: string | null;
  createdAt: string;
  lastSeenAt: string;
  expiresAt: string;
  email: string;
  name: string;
  current: boolean;
}
interface AdminToken {
  id: number;
  name: string;
  prefix: string;
  scope: "read" | "write";
  createdAt: string;
  lastUsedAt: string | null;
  expiresAt: string | null;
  userId: string;
  email: string;
  owner: string;
}

/** "Firefox on macOS" from a user agent: enough to tell sessions apart. */
export function shortAgent(ua: string | null): string {
  if (!ua) return "Unknown browser";
  if (/parsec|curl|python|node|undici|go-http|okhttp/i.test(ua) && !/mozilla/i.test(ua)) return ua.split(/[\s/]/)[0] ?? ua;
  const browser = /Edg\//.test(ua) ? "Edge" : /OPR\//.test(ua) ? "Opera" : /Firefox\//.test(ua) ? "Firefox" : /Chrome\//.test(ua) ? "Chrome" : /Safari\//.test(ua) ? "Safari" : "A browser";
  const os = /iPhone|iPad|iPod/.test(ua) ? "iOS" : /Android/.test(ua) ? "Android" : /Mac OS X|Macintosh/.test(ua) ? "macOS" : /Windows/.test(ua) ? "Windows" : /CrOS/.test(ua) ? "ChromeOS" : /Linux/.test(ua) ? "Linux" : "";
  return os ? `${browser} on ${os}` : browser;
}

export function SessionsTab() {
  const { confirm } = useAsk();
  const act = useAdminAction();
  const sessions = useQuery({ queryKey: ["admin", "sessions"], queryFn: () => api<{ sessions: AdminSession[] }>("/api/admin/sessions") });
  const tokens = useQuery({ queryKey: ["admin", "tokens"], queryFn: () => api<{ tokens: AdminToken[] }>("/api/admin/tokens") });
  const list = sessions.data?.sessions ?? [];
  const others = list.filter((s) => !s.current).length;
  const people = new Set(list.filter((s) => !s.current).map((s) => s.userId)).size;

  const revokeSession = async (s: AdminSession) => {
    const ok = await confirm({
      title: s.current ? "Sign yourself out here?" : `Sign ${s.name} out of this session?`,
      body: `${shortAgent(s.userAgent)}${s.ip ? ` from ${s.ip}` : ""}. They'll need to sign in again there; their other sessions stay.`,
      action: "Sign out",
      bad: true,
    });
    if (ok) await act(() => api(`/api/admin/sessions/${s.id}`, { method: "DELETE" }), `Signed ${s.name} out of that session`);
  };
  const endAll = async () => {
    const ok = await confirm({
      title: "Sign everyone else out?",
      body: `${others} session${others === 1 ? "" : "s"} for ${people} ${people === 1 ? "person" : "people"} end now, and they'll need to sign in again. You stay signed in here. API tokens keep working: revoke those below.`,
      action: "Sign everyone out",
      bad: true,
    });
    if (ok) await act(() => api("/api/admin/sessions/end-all", { method: "POST" }), "Everyone else is signed out");
  };
  const revokeToken = async (t: AdminToken) => {
    const ok = await confirm({
      title: `Revoke ${t.owner}'s token "${t.name}"?`,
      body: "Anything using it, such as a script or an MCP connection, stops working at once. This can't be undone: they'd make a new one.",
      action: "Revoke token",
      bad: true,
    });
    if (ok) await act(() => api(`/api/admin/tokens/${t.id}`, { method: "DELETE" }), `Revoked "${t.name}"`);
  };
  const tokenList = tokens.data?.tokens ?? [];
  const revokeAll = async () => {
    const ok = await confirm({
      title: `Revoke all ${tokenList.length} API tokens?`,
      body: "Every script, MCP connection (Claude and others) and automation that signs in with a token stops working at once, for everyone. People can make new tokens on their Account page. This can't be undone.",
      action: "Revoke all tokens",
      bad: true,
    });
    if (ok) await act(() => api("/api/admin/tokens/revoke-all", { method: "POST" }), "All API tokens revoked");
  };

  return (
    <div className="space-y-6">
      <Panel
        title="Signed in now"
        right={
          others > 0 && (
            <button className="btn-bad btn-sm" onClick={() => void endAll()}>
              Sign everyone else out
            </button>
          )
        }
      >
        {sessions.isLoading && <Spinner inline />}
        {sessions.isError && <LoadError inline what="sessions" error={sessions.error} retry={() => void sessions.refetch()} />}
        {sessions.isSuccess && (
          <DataTable
            label="Sessions"
            rows={list}
            rowKey={(s) => s.id}
            empty="Nobody is signed in."
            columns={[
              {
                head: "Person",
                cell: (s) => (
                  <span className="flex flex-wrap items-center gap-2">
                    <span className="font-medium text-fg">{s.name}</span>
                    {s.current && <Pill tone="teal">You, here</Pill>}
                  </span>
                ),
              },
              { head: "Device", cell: (s) => <span title={s.userAgent ?? undefined}>{shortAgent(s.userAgent)}</span> },
              { head: "From", cell: (s) => (s.ip ? <span className="font-mono text-xs">{s.ip}</span> : "—") },
              { head: "How", cell: (s) => (s.method === "oidc" ? "D3 Auth" : "Password") },
              { head: "Signed in", cell: (s) => <When at={s.createdAt} /> },
              { head: "Last seen", cell: (s) => <When at={s.lastSeenAt} /> },
              { head: "Ends", cell: (s) => <span title={full(s.expiresAt)} className="text-xs text-fg-muted">{new Date(s.expiresAt).toLocaleDateString()}</span> },
              {
                head: <span className="sr-only">Sign out</span>,
                right: true,
                cell: (s) => (
                  <button className="btn-quiet btn-sm" onClick={() => void revokeSession(s)}>
                    Sign out
                  </button>
                ),
              },
            ]}
          />
        )}
      </Panel>

      <Panel
        title="API tokens"
        right={
          tokenList.length > 0 && (
            <button className="btn-bad btn-sm" onClick={() => void revokeAll()}>
              Revoke all
            </button>
          )
        }
      >
        {tokens.isLoading && <Spinner inline />}
        {tokens.isError && <LoadError inline what="API tokens" error={tokens.error} retry={() => void tokens.refetch()} />}
        {tokens.isSuccess && (
          <DataTable
            label="API tokens"
            rows={tokenList}
            rowKey={(t) => t.id}
            empty="Nobody has an API token. People make them on their Account page, for scripts and MCP."
            columns={[
              { head: "Name", cell: (t) => <span className="font-medium text-fg">{t.name}</span> },
              { head: "Whose", cell: (t) => t.owner },
              { head: "Can", cell: (t) => (t.scope === "write" ? <Pill tone="warn">Read and change</Pill> : <Pill>Read only</Pill>) },
              { head: "Starts with", cell: (t) => <span className="font-mono text-xs">{t.prefix}…</span> },
              { head: "Last used", cell: (t) => (t.lastUsedAt ? <When at={t.lastUsedAt} /> : <span className="text-xs text-fg-muted">Never</span>) },
              { head: "Expires", cell: (t) => (t.expiresAt ? <span title={full(t.expiresAt)} className="text-xs text-fg-muted">{new Date(t.expiresAt).toLocaleDateString()}</span> : <span className="text-xs text-fg-muted">Never</span>) },
              {
                head: <span className="sr-only">Revoke</span>,
                right: true,
                cell: (t) => (
                  <span className="flex justify-end gap-1">
                    <Link className="btn-quiet btn-sm" to={`/admin/audit?token=${t.id}`}>
                      Activity
                    </Link>
                    <button className="btn-quiet btn-sm" onClick={() => void revokeToken(t)}>
                      Revoke
                    </button>
                  </span>
                ),
              },
            ]}
          />
        )}
      </Panel>
    </div>
  );
}

