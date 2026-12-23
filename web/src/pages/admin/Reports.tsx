import { useInfiniteQuery, useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { Loading } from "../../components/bits.tsx";
import { Icon } from "../../components/Layout.tsx";
import { useUsers } from "../../lib/adminUsers.ts";
import { api } from "../../lib/api.ts";
import { BRAND } from "../../lib/brand.ts";
import { ago } from "../../lib/format.ts";
import { useSession } from "../../lib/session.tsx";
import { shortAgent } from "./entries.tsx";
import { Acts, Bar, Block, dayName, Fact, Find, nameOf, Pick, Rows, timeOf, useAdminAction } from "./shared.tsx";

/**
 * Admin › Reports (PARSEC-T-21.2, T-46.4): how each printer's connection holds up, the problems people reported, and
 * every event (connections, failed requests, browser errors, sends), by person, printer and kind.
 */
type Level = "debug" | "info" | "warn" | "error";
interface DiagEvent {
  id: number;
  at: string;
  level: Level;
  kind: string;
  userId: string | null;
  userEmail: string | null;
  printerId: number | null;
  printerName: string | null;
  requestId: string | null;
  message: string;
  detail: Record<string, unknown>;
}
interface Health {
  printerId: number;
  name: string;
  ownerEmail: string;
  transport: "lan" | "cloud" | "relay" | "none";
  connected: boolean;
  error: string | null;
  lastReportAt: string | null;
  windows: { hours: number; uptime: number | null; drops: number; errors: number }[];
}
interface Report {
  id: number;
  at: string;
  userId: string | null;
  userEmail: string | null;
  note: string;
  page: string;
  userAgent: string;
  build: string;
  client: { requests?: { at: string; method: string; path: string; status: number; requestId?: string; error?: string }[]; errors?: { at: string; message: string; stack?: string; page?: string }[]; screen?: string; theme?: string };
  status: "open" | "closed";
  closedAt: string | null;
  reply: string;
}

const KINDS: [string, string][] = [
  ["", "Any kind"],
  ["conn.", "Connections"],
  ["api.", "Server errors"],
  ["client.", "Browser errors"],
  ["send.", "Sends"],
  ["command.", "Commands"],
  ["problem.", "Reports"],
  ["bambu.", "Bambu account"],
];
const KIND: Record<string, string> = { conn: "Connection", api: "Server error", client: "Browser error", send: "Send", command: "Command", problem: "Report", bambu: "Bambu account" };
const kindName = (k: string) => KIND[k.split(".")[0]] ?? k;
const LEVELS: [string, string][] = [
  ["", "Any level"],
  ["info", "Info and up"],
  ["warn", "Warnings and errors"],
  ["error", "Errors only"],
];
const TRANSPORT: Record<Health["transport"], string> = { lan: "Your network", cloud: "Bambu cloud", relay: "Relay", none: "Not watched" };
const QUIET = 15 * 60_000;
const pct = (v: number | null | undefined) => (v === null || v === undefined ? "Not known" : `${(v * 100).toFixed(v > 0.999 || v < 0.001 ? 0 : 1)}%`);
const over = (p: Health, hours: number) => p.windows.find((w) => w.hours === hours);
/** Connected but nothing heard for 15 minutes: a line that's open but silent, worth a look. */
const quiet = (p: Health) => p.connected && (!p.lastReportAt || Date.now() - Date.parse(p.lastReportAt) > QUIET);

export function ReportsPage() {
  const [params, setParams] = useSearchParams();
  const get = (k: string) => params.get(k) ?? "";
  const set = (k: string, v: string) =>
    setParams(
      (p) => {
        const n = new URLSearchParams(p);
        if (v) n.set(k, v);
        else n.delete(k);
        return n;
      },
      { replace: true },
    );
  const sum = useQuery({ queryKey: ["admin", "diag", "summary"], queryFn: () => api<{ openReports: number; errors24h: number; drops24h: number }>("/api/admin/diag/summary"), refetchInterval: 30_000 });
  const health = useQuery({ queryKey: ["admin", "diag", "health"], queryFn: () => api<{ printers: Health[] }>("/api/admin/diag/health"), refetchInterval: 30_000 });
  const figure = (n: number | undefined, one: string, many: string, tone: string) =>
    n === undefined ? null : (
      <span>
        <span className={`tabular font-semibold ${n ? tone : ""}`}>{n}</span> <span className="text-fg-secondary">{n === 1 ? one : many}</span>
      </span>
    );
  return (
    <div className="space-y-3">
      <div className="flex min-h-[27px] flex-wrap items-center gap-x-5 gap-y-1 text-[13px]">
        {figure(sum.data?.openReports, "open report", "open reports", "text-status-warn")}
        {figure(sum.data?.errors24h, "error today", "errors today", "text-status-bad")}
        {figure(sum.data?.drops24h, "printer drop today", "printer drops today", "text-status-warn")}
      </div>
      <Block title="Printer connections" n={health.data?.printers.length} right={<span className="hidden sm:inline">Counted only while {BRAND.name} watched them</span>}>
        {!health.data ? (
          <div className="p-3.5">
            <Loading q={health} what="the connections" inline />
          </div>
        ) : (
          <Rows
            label="Printer connections"
            rows={health.data.printers}
            rowKey={(p) => String(p.printerId)}
            empty="No printers yet."
            cols={[
              {
                head: "Printer",
                phone: "title",
                cell: (p) => (
                  <span className="flex items-center gap-2.5">
                    <span className={`h-[7px] w-[7px] shrink-0 rounded-full ${p.transport === "none" ? "bg-fg-muted" : quiet(p) ? "bg-status-warn" : p.connected ? "bg-status-good" : "bg-status-bad"}`} role="img" aria-label={p.transport === "none" ? "Not watched" : quiet(p) ? "Quiet" : p.connected ? "Connected" : "Not connected"} />
                    <span className="min-w-0">
                      <span className="font-semibold text-fg">{p.name}</span>
                      {p.error && !p.connected && <span className="block max-w-md text-xs text-status-bad">{p.error}</span>}
                    </span>
                  </span>
                ),
              },
              { head: "Owner", from: "md", cell: (p) => p.ownerEmail },
              { head: "Connected by", cell: (p) => `${TRANSPORT[p.transport]}${p.transport === "none" ? "" : quiet(p) ? ", quiet" : p.connected ? "" : ", down"}` },
              { head: "Up today", right: true, cell: (p) => pct(over(p, 24)?.uptime) },
              { head: "Up 7 days", right: true, from: "md", cell: (p) => pct(over(p, 168)?.uptime) },
              { head: <span title="Times it came up and then dropped, in 7 days">Drops</span>, right: true, cell: (p) => <span className={over(p, 168)?.drops ? "text-status-warn" : ""}>{over(p, 168)?.drops ?? 0}</span> },
              { head: <span title="Failed tries to connect in 7 days, at most one kept every 10 minutes">Errors</span>, right: true, cell: (p) => <span className={over(p, 168)?.errors ? "text-status-bad" : ""}>{over(p, 168)?.errors ?? 0}</span> },
              { head: "Last heard", right: true, cell: (p) => (p.lastReportAt ? <span className="whitespace-nowrap" title={new Date(p.lastReportAt).toLocaleString()}>{ago(p.lastReportAt)}</span> : "Never") },
              {
                head: <span className="sr-only">Its events</span>,
                phone: "actions",
                cell: (p) => (
                  <Acts>
                    <button className="btn-ghost btn-sm" aria-pressed={get("printer") === String(p.printerId)} onClick={() => set("printer", get("printer") === String(p.printerId) ? "" : String(p.printerId))}>
                      Its events
                    </button>
                  </Acts>
                ),
              },
            ]}
          />
        )}
      </Block>
      <div className="grid grid-cols-1 items-start gap-3 xl:grid-cols-2">
        <Problems openId={Number(get("report")) || null} setOpen={(id) => set("report", id ? String(id) : "")} />
        <Events get={get} set={set} printers={health.data?.printers ?? []} />
      </div>
    </div>
  );
}

function Problems({ openId, setOpen }: { openId: number | null; setOpen: (id: number | null) => void }) {
  const q = useQuery({ queryKey: ["admin", "diag", "reports"], queryFn: () => api<{ reports: Report[] }>("/api/admin/diag/reports") });
  const [status, setStatus] = useState<"open" | "closed">("open");
  const all = q.data?.reports ?? [];
  const open = all.filter((r) => r.status === "open").length;
  // A link to a closed report shows it wherever it is.
  const shown = all.filter((r) => r.status === status || r.id === openId);
  return (
    <Block
      title="Problem reports"
      right={
        <Pick
          label="Which reports"
          value={status}
          onChange={(v) => setStatus(v as "open" | "closed")}
          options={[
            ["open", `${open} open`],
            ["closed", `${all.length - open} closed`],
          ]}
        />
      }
    >
      {!q.data ? (
        <div className="p-3.5">
          <Loading q={q} what="the reports" inline />
        </div>
      ) : (
        !shown.length && <p className="px-3.5 py-5 text-[13px] text-fg-muted">{status === "open" ? `Nothing open. People send these with “Report a problem”, in the menu under their name.` : "None closed yet."}</p>
      )}
      <ul className="divide-y divide-edge">
        {shown.map((r) => (
          <li key={r.id}>
            <button className={`flex min-h-[38px] w-full items-center gap-3 px-3.5 py-1.5 text-left text-[13px] ${openId === r.id ? "bg-surface-control" : "hover:bg-surface-sunken"}`} onClick={() => setOpen(openId === r.id ? null : r.id)} aria-expanded={openId === r.id}>
              <span className="tabular shrink-0 text-xs text-fg-muted">#{r.id}</span>
              <span className={`min-w-0 flex-1 font-semibold ${openId === r.id ? "" : "truncate"}`}>“{r.note}”</span>
              <span className="hidden max-w-[35%] shrink-0 truncate text-fg-secondary sm:block">{r.userEmail ?? "Someone since removed"}</span>
              <span className="shrink-0 whitespace-nowrap text-xs text-fg-muted" title={new Date(r.at).toLocaleString()}>
                {ago(r.at)}
              </span>
            </button>
            {openId === r.id && <Problem id={r.id} />}
          </li>
        ))}
      </ul>
    </Block>
  );
}

function Problem({ id }: { id: number }) {
  const act = useAdminAction();
  const { can } = useSession();
  const q = useQuery({ queryKey: ["admin", "diag", "report", id], queryFn: () => api<Report & { events: DiagEvent[] }>(`/api/admin/diag/reports/${id}`) });
  const [reply, setReply] = useState<string | null>(null);
  const [more, setMore] = useState(false);
  if (!q.data)
    return (
      <div className="p-3.5">
        <Loading inline q={q} what="this report" />
      </div>
    );
  const r = q.data;
  const save = (status: "open" | "closed", said: string) => act(() => api(`/api/admin/diag/reports/${id}`, { method: "PATCH", json: { status, reply: reply ?? r.reply } }), said);
  const failed = r.client.requests ?? [], errors = r.client.errors ?? [];
  const note = reply ?? r.reply;
  return (
    <div className="space-y-2.5 border-t border-edge px-3.5 py-3">
      <div>
        <Fact k="Page">{r.page.startsWith("/") ? <Link className="link" to={r.page}>{r.page}</Link> : r.page || "Not known"}</Fact>
        <Fact k="Browser">
          <span title={r.userAgent}>
            {[shortAgent(r.userAgent), r.client.screen, r.client.theme].filter(Boolean).join(", ")}
          </span>
        </Fact>
        <Fact k="Version">{r.build || "Not known"}</Fact>
        <Fact k="Failed requests">{failed.length || "None"}</Fact>
        <Fact k="Errors in their tab">{errors.length ? errors[0].message : "None"}</Fact>
        <Fact k="Same hour">{r.events.length ? `${r.events.length} ${r.events.length === 1 ? "event" : "events"}` : "Nothing else"}</Fact>
        {r.closedAt && <Fact k="Closed">{new Date(r.closedAt).toLocaleString()}</Fact>}
      </div>
      <textarea className="input min-h-[56px] py-1.5 text-[13px]" placeholder="A note for the other admins: what it was, what fixed it" aria-label="Note for the other admins" maxLength={4000} value={note} onChange={(e) => setReply(e.target.value)} />
      <div className="flex flex-wrap gap-1.5">
        {r.status === "open" ? (
          <button className="btn-primary btn-sm" onClick={() => void save("closed", "Report closed")}>
            Close it
          </button>
        ) : (
          <button className="btn-ghost btn-sm" onClick={() => void save("open", "Report open again")}>
            Open it again
          </button>
        )}
        {reply !== null && reply !== r.reply && (
          <button className="btn-ghost btn-sm" onClick={() => void save(r.status, "Note saved")}>
            Save the note
          </button>
        )}
        {(failed.length > 0 || errors.length > 0 || r.events.length > 0) && (
          <button className="btn-ghost btn-sm" aria-expanded={more} onClick={() => setMore(!more)}>
            {more ? "Hide what happened" : "See what happened"}
          </button>
        )}
        {r.userEmail && (
          <a className="btn-ghost btn-sm" href={`mailto:${r.userEmail}?subject=${encodeURIComponent(`Your ${BRAND.name} report #${r.id}`)}`}>
            Email them
          </a>
        )}
        {r.userId && can("admin.users") && (
          <Link className="btn-ghost btn-sm" to={`/admin/people?person=${r.userId}`}>
            Who they are
          </Link>
        )}
      </div>
      {more && (
        <div className="space-y-3 pt-1 text-xs">
          {failed.length > 0 && (
            <div className="space-y-1">
              <h3 className="font-semibold text-fg-muted">Requests that failed in their tab</h3>
              {failed.map((x, i) => (
                <div key={i} className="break-words font-mono">
                  <span className={x.status >= 500 || !x.status ? "text-status-bad" : "text-status-warn"}>{x.status || "No answer"}</span> {x.method} {x.path}
                  {x.requestId && <span className="text-fg-muted"> {x.requestId}</span>}
                  {x.error && <span className="text-fg-secondary"> {x.error}</span>}
                </div>
              ))}
            </div>
          )}
          {errors.length > 0 && (
            <div className="space-y-1">
              <h3 className="font-semibold text-fg-muted">Errors in their tab</h3>
              {errors.map((x, i) => (
                <details key={i}>
                  <summary className="cursor-pointer font-mono text-status-bad">{x.message}</summary>
                  {x.stack && <pre className="mt-1 overflow-x-auto whitespace-pre-wrap text-[11px] text-fg-muted">{x.stack}</pre>}
                </details>
              ))}
            </div>
          )}
          {r.events.length > 0 && (
            <div className="-mx-3.5">
              <Bar title={`What ${BRAND.name} saw`} right="Their hour before, and those requests" />
              <EventList events={r.events} />
            </div>
          )}
        </div>
      )}
    </div>
  );
}

function Events({ get, set, printers }: { get: (k: string) => string; set: (k: string, v: string) => void; printers: Health[] }) {
  const { can } = useSession();
  const user = get("user");
  const users = useUsers(!!user && can("admin.users"));
  const who = users.data?.users.find((u) => u.id === user);
  const [request, setRequest] = useState("");
  const qs = new URLSearchParams({ limit: "50" });
  for (const k of ["kind", "level", "printer", "user"]) if (get(k)) qs.set(k, get(k));
  if (request.trim()) qs.set("request", request.trim());
  const q = useInfiniteQuery({
    queryKey: ["admin", "diag", "events", qs.toString()],
    initialPageParam: 0,
    queryFn: ({ pageParam }) => api<{ events: DiagEvent[] }>(`/api/admin/diag/events?${qs}${pageParam ? `&before=${pageParam}` : ""}`),
    getNextPageParam: (last) => (last.events.length === 50 ? last.events[last.events.length - 1].id : undefined),
    refetchInterval: 30_000,
  });
  const events = q.data?.pages.flatMap((p) => p.events) ?? [];
  return (
    <Block title="Events" right="Kept for 30 days">
      <div className="flex flex-wrap gap-1.5 border-b border-edge px-3.5 py-2">
        <Pick label="Kind" value={get("kind")} onChange={(v) => set("kind", v)} options={KINDS} />
        <Pick label="Level" value={get("level")} onChange={(v) => set("level", v)} options={LEVELS} />
        <Pick label="Printer" value={get("printer")} onChange={(v) => set("printer", v)} options={[["", "Any printer"], ...printers.map((p) => [String(p.printerId), p.name] as const)]} />
        <Find label="Problem ID" value={request} onChange={setRequest} className="w-full sm:w-[150px]" />
        {user && (
          <button className="btn-ghost btn-sm" title="Show everyone's" onClick={() => set("user", "")}>
            {who ? nameOf(who) : "One person"} <Icon name="close" className="h-3 w-3" />
          </button>
        )}
      </div>
      {!q.data && (
        <div className="p-3.5">
          <Loading inline q={q} what="the events" />
        </div>
      )}
      {q.data && !events.length && <p className="px-3.5 py-5 text-[13px] text-fg-muted">{qs.size > 1 ? "Nothing matches." : "Nothing in the last 30 days."}</p>}
      <EventList events={events} />
      {q.hasNextPage && (
        <div className="border-t border-edge px-3.5 py-2">
          <button className="btn-ghost btn-sm" disabled={q.isFetchingNextPage} onClick={() => void q.fetchNextPage()}>
            {q.isFetchingNextPage ? "Loading…" : "Older"}
          </button>
        </div>
      )}
    </Block>
  );
}

function EventList({ events }: { events: DiagEvent[] }) {
  return (
    <ul className="divide-y divide-edge">
      {events.map((e, i) => (
        <li key={e.id}>
          {(i === 0 || dayName(events[i - 1].at) !== dayName(e.at)) && <h3 className="bg-surface-sunken px-3.5 py-1 text-xs font-semibold text-fg-muted">{dayName(e.at)}</h3>}
          <details className="text-[13px] open:bg-surface-control">
            <summary className="grid min-h-[32px] cursor-pointer list-none grid-cols-[64px_minmax(0,1fr)] items-center gap-x-3 px-3.5 py-1 hover:bg-surface-sunken sm:grid-cols-[64px_104px_minmax(0,110px)_minmax(0,1fr)]">
              <time className="tabular text-xs text-fg-muted" dateTime={e.at} title={new Date(e.at).toLocaleString()}>
                {timeOf(e.at)}
              </time>
              <span className={e.level === "error" ? "text-status-bad" : e.level === "warn" ? "text-status-warn" : "text-fg-secondary"}>{kindName(e.kind)}</span>
              <span className="col-start-2 truncate empty:hidden sm:col-start-auto sm:empty:block">{e.printerName ?? e.userEmail}</span>
              <span className="col-start-2 truncate text-fg-secondary sm:col-start-auto" title={e.message}>
                {e.message || "No message"}
              </span>
            </summary>
            <div className="space-y-1.5 px-3.5 pb-3 pt-1 text-xs">
              <p className="break-words">{e.message}</p>
              <p className="break-words text-fg-muted">
                {[new Date(e.at).toLocaleString(), e.kind, e.printerName, e.userEmail].filter(Boolean).join(", ")}
                {e.requestId && <span className="font-mono">, {e.requestId}</span>}
              </p>
              {Object.keys(e.detail).length > 0 && <pre className="max-h-72 overflow-auto whitespace-pre-wrap rounded-lg bg-surface-sunken p-2 text-[11px] text-fg-secondary">{JSON.stringify(e.detail, null, 2)}</pre>}
            </div>
          </details>
        </li>
      ))}
    </ul>
  );
}
