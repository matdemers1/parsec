import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { useSearchParams } from "react-router-dom";
import { Spinner } from "../components/bits.tsx";
import { Panel, Pill, Segmented, type Tone } from "../components/ui.tsx";
import { api } from "../lib/api.ts";
import { ago } from "../lib/format.ts";
import { useToast } from "../lib/toast.tsx";
import { BRAND } from "../lib/brand.ts";

/**
 * Admin → Diagnostics (PARSEC-T-21.2): how each printer's connection is holding up, the problems people reported, and
 * every diagnostic event (connections, failed requests, browser errors, sends), filterable by person, printer and kind.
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

const LEVEL_TONE: Record<Level, Tone> = { debug: "muted", info: "teal", warn: "warn", error: "bad" };
const KINDS = [
  { id: "", label: "Everything" },
  { id: "conn.", label: "Connections" },
  { id: "api.", label: "Server errors" },
  { id: "client.", label: "Browser errors" },
  { id: "send.", label: "Sends" },
  { id: "command.", label: "Commands" },
  { id: "problem.", label: "Reports" },
  { id: "bambu.", label: "Bambu account" },
];
const TRANSPORT: Record<Health["transport"], string> = { lan: "LAN", cloud: "Cloud", relay: "Relay", none: "Not connected" };
const pct = (v: number | null) => (v === null ? "—" : `${(v * 100).toFixed(v > 0.999 || v < 0.001 ? 0 : 1)}%`);

export function Diagnostics() {
  const summary = useQuery({ queryKey: ["admin", "diag", "summary"], queryFn: () => api<{ openReports: number; errors24h: number; drops24h: number }>("/api/admin/diag/summary"), refetchInterval: 30_000 });
  return (
    <div className="space-y-6">
      <div className="grid grid-cols-3 gap-3 sm:max-w-xl">
        <Figure label="Open reports" value={summary.data?.openReports} tone={summary.data?.openReports ? "ginger" : undefined} />
        <Figure label="Errors, 24 h" value={summary.data?.errors24h} tone={summary.data?.errors24h ? "bad" : undefined} />
        <Figure label="Printer drops, 24 h" value={summary.data?.drops24h} tone={summary.data?.drops24h ? "warn" : undefined} />
      </div>
      <Connections />
      <Storage />
      <Reports />
      <Events />
    </div>
  );
}

function Figure({ label, value, tone }: { label: string; value?: number; tone?: Tone }) {
  const colour = tone === "bad" ? "text-status-bad" : tone === "warn" ? "text-status-warn" : tone === "ginger" ? "text-accent-ginger" : "text-fg";
  return (
    <div className="card px-4 py-3">
      <div className="label">{label}</div>
      <div className={`text-2xl font-semibold tabular ${colour}`}>{value ?? "…"}</div>
    </div>
  );
}

interface StorageReport {
  database: { bytes: number };
  printerDays: number;
  tables: { name: string; bytes: number; rows: number; perPrinterDay: number | null }[];
  walBytes: number | null;
  raw: { printerId: number; days: number; gzBytes: number; perDay: number | null; todayBytes: number }[];
}
const size = (b: number | null | undefined) =>
  b == null ? "—" : b >= 2 ** 30 ? `${(b / 2 ** 30).toFixed(1)} GB` : b >= 2 ** 20 ? `${(b / 2 ** 20).toFixed(1)} MB` : `${Math.round(b / 1024)} KB`;

/** What printer data costs to keep, per printer per day (PARSEC-T-24.5): sizes hosted servers' disks. */
function Storage() {
  const q = useQuery({ queryKey: ["admin", "diag", "storage"], queryFn: () => api<StorageReport>("/api/admin/diag/storage"), staleTime: 60_000 });
  const d = q.data;
  return (
    <Panel title="Storage" right={<span className="text-xs text-fg-muted">{d ? `Database ${size(d.database.bytes)} · ${d.printerDays} printer-days of readings` : ""}</span>}>
      {q.isLoading && <Spinner />}
      {d && (
        <div className="grid gap-4 p-4 lg:grid-cols-2">
          <table className="w-full text-sm">
            <thead>
              <tr className="label text-left">
                <th className="py-1 font-medium">Table</th>
                <th className="py-1 text-right font-medium">Rows</th>
                <th className="py-1 text-right font-medium">Size</th>
                <th className="py-1 text-right font-medium">Per printer-day</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-edge">
              {d.tables.map((t) => (
                <tr key={t.name}>
                  <td className="py-1.5 font-mono text-xs">{t.name}</td>
                  <td className="py-1.5 text-right tabular">{t.rows.toLocaleString()}</td>
                  <td className="py-1.5 text-right tabular">{size(t.bytes)}</td>
                  <td className="py-1.5 text-right tabular">{size(t.perPrinterDay)}</td>
                </tr>
              ))}
              <tr>
                <td className="py-1.5 font-mono text-xs">WAL (pg_wal)</td>
                <td />
                <td className="py-1.5 text-right tabular">{d.walBytes === null ? "can't see" : size(d.walBytes)}</td>
                <td />
              </tr>
            </tbody>
          </table>
          <table className="w-full text-sm">
            <thead>
              <tr className="label text-left">
                <th className="py-1 font-medium">Raw archive</th>
                <th className="py-1 text-right font-medium">Days</th>
                <th className="py-1 text-right font-medium">Gzipped</th>
                <th className="py-1 text-right font-medium">Per day</th>
                <th className="py-1 text-right font-medium" title="Today's file, written as messages arrive and gzipped after midnight UTC">
                  Today so far
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-edge">
              {d.raw.length === 0 && (
                <tr>
                  <td colSpan={5} className="py-2 text-fg-muted">
                    Nothing archived yet.
                  </td>
                </tr>
              )}
              {d.raw.map((r) => (
                <tr key={r.printerId}>
                  <td className="py-1.5">Printer {r.printerId}</td>
                  <td className="py-1.5 text-right tabular">{r.days}</td>
                  <td className="py-1.5 text-right tabular">{size(r.gzBytes)}</td>
                  <td className="py-1.5 text-right tabular">{size(r.perDay)}</td>
                  <td className="py-1.5 text-right tabular">{size(r.todayBytes)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Panel>
  );
}

function Connections() {
  const q = useQuery({ queryKey: ["admin", "diag", "health"], queryFn: () => api<{ printers: Health[] }>("/api/admin/diag/health"), refetchInterval: 30_000 });
  const printers = q.data?.printers ?? [];
  return (
    <Panel title="Printer connections" right={<span className="text-xs text-fg-muted">From the change log; uptime counts only while {BRAND.name} watched it</span>}>
      {q.isLoading && <Spinner />}
      {!q.isLoading && !printers.length && <p className="px-4 py-6 text-sm text-fg-muted">No printers yet.</p>}
      {printers.length > 0 && (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[640px] text-sm">
            <thead>
              <tr className="label text-left">
                <th className="px-4 py-2 font-medium">Printer</th>
                <th className="px-2 py-2 font-medium">Connection</th>
                <th className="px-2 py-2 text-right font-medium">Up, 24 h</th>
                <th className="px-2 py-2 text-right font-medium">Up, 7 d</th>
                <th className="px-2 py-2 text-right font-medium" title="Connections that came up and then dropped">
                  Drops, 7 d
                </th>
                <th className="px-2 py-2 text-right font-medium" title="Failed connection attempts (at most one per 10 minutes is kept)">
                  Errors, 7 d
                </th>
                <th className="px-4 py-2 text-right font-medium">Last report</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-edge">
              {printers.map((p) => {
                const [day, week] = [p.windows.find((w) => w.hours === 24), p.windows.find((w) => w.hours === 168)];
                // Connected but nothing heard for 15 minutes: a session that's open but silent, worth a look.
                const quiet = p.connected && (!p.lastReportAt || Date.now() - Date.parse(p.lastReportAt) > 15 * 60_000);
                return (
                  <tr key={p.printerId} className="align-top">
                    <td className="px-4 py-2.5">
                      <div className="font-medium">{p.name}</div>
                      <div className="text-xs text-fg-muted">{p.ownerEmail}</div>
                      {p.error && !p.connected && <div className="mt-1 max-w-sm text-xs text-status-bad">{p.error}</div>}
                    </td>
                    <td className="px-2 py-2.5">
                      <Pill tone={p.transport === "none" ? "muted" : quiet ? "warn" : p.connected ? "good" : "bad"} dot title={quiet ? "Connected, but no report for over 15 minutes" : undefined}>
                        {TRANSPORT[p.transport]}
                        {p.transport !== "none" && (quiet ? " · up, quiet" : p.connected ? " · up" : " · down")}
                      </Pill>
                    </td>
                    <td className="px-2 py-2.5 text-right tabular">{pct(day?.uptime ?? null)}</td>
                    <td className="px-2 py-2.5 text-right tabular">{pct(week?.uptime ?? null)}</td>
                    <td className={`px-2 py-2.5 text-right tabular ${week?.drops ? "text-status-warn" : ""}`}>{week?.drops ?? 0}</td>
                    <td className={`px-2 py-2.5 text-right tabular ${week?.errors ? "text-status-bad" : ""}`}>{week?.errors ?? 0}</td>
                    <td className="px-4 py-2.5 text-right text-xs text-fg-muted" title={p.lastReportAt ? new Date(p.lastReportAt).toLocaleString() : undefined}>
                      {p.lastReportAt ? ago(p.lastReportAt) : "never"}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </Panel>
  );
}

function Reports() {
  const [params, setParams] = useSearchParams();
  const [status, setStatus] = useState<"open" | "closed">("open");
  const openId = Number(params.get("report")) || null;
  const q = useQuery({ queryKey: ["admin", "diag", "reports", status], queryFn: () => api<{ reports: Report[] }>(`/api/admin/diag/reports?status=${status}`) });
  const reports = q.data?.reports ?? [];
  const toggle = (id: number) => {
    const next = new URLSearchParams(params);
    if (openId === id) next.delete("report");
    else next.set("report", String(id));
    setParams(next, { replace: true });
  };
  return (
    <Panel title="Problem reports" right={<Segmented label="Which reports" options={[{ id: "open", label: "Open" }, { id: "closed", label: "Closed" }]} value={status} onChange={setStatus} />}>
      {q.isLoading && <Spinner />}
      {!q.isLoading && !reports.length && <p className="px-4 py-6 text-sm text-fg-muted">{status === "open" ? "Nothing open." : "None closed yet."}</p>}
      <div className="divide-y divide-edge">
        {reports.map((r) => (
          <div key={r.id}>
            <button className="flex w-full flex-wrap items-baseline gap-x-3 gap-y-0.5 px-4 py-2.5 text-left text-sm hover:bg-surface-sunken/60" onClick={() => toggle(r.id)} aria-expanded={openId === r.id}>
              <span className="w-24 shrink-0 text-xs tabular text-fg-muted" title={new Date(r.at).toLocaleString()}>
                {ago(r.at)}
              </span>
              <span className="font-medium">{r.userEmail ?? "Someone since removed"}</span>
              <span className="min-w-0 flex-1 truncate text-fg-secondary">{r.note}</span>
              <span className="text-xs text-fg-muted">#{r.id}</span>
            </button>
            {openId === r.id && <ReportDetail id={r.id} />}
          </div>
        ))}
      </div>
    </Panel>
  );
}

function ReportDetail({ id }: { id: number }) {
  const qc = useQueryClient();
  const toast = useToast();
  const q = useQuery({ queryKey: ["admin", "diag", "report", id], queryFn: () => api<Report & { events: DiagEvent[] }>(`/api/admin/diag/reports/${id}`) });
  const [reply, setReply] = useState<string | null>(null);
  const save = useMutation({
    mutationFn: (status: "open" | "closed") => api(`/api/admin/diag/reports/${id}`, { method: "PATCH", json: { status, reply: reply ?? q.data?.reply ?? "" } }),
    onSuccess: (_d, status) => {
      toast({ text: status === "closed" ? "Report closed" : "Report reopened", tone: "good" });
      void qc.invalidateQueries({ queryKey: ["admin", "diag"] });
    },
    onError: (e) => toast({ text: (e as Error).message, tone: "bad" }),
  });
  if (q.isLoading || !q.data) return <Spinner />;
  const r = q.data;
  return (
    <div className="space-y-4 bg-surface-sunken/40 px-4 py-4 text-sm">
      <p className="whitespace-pre-wrap">{r.note}</p>
      <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-xs">
        <dt className="text-fg-muted">Page</dt>
        <dd className="font-mono">{r.page || "—"}</dd>
        <dt className="text-fg-muted">Build</dt>
        <dd className="font-mono">{r.build || "—"}</dd>
        <dt className="text-fg-muted">Browser</dt>
        <dd className="break-all">{r.userAgent || "—"}</dd>
        <dt className="text-fg-muted">Screen</dt>
        <dd>
          {r.client.screen ?? "—"}
          {r.client.theme ? ` · ${r.client.theme}` : ""}
        </dd>
      </dl>
      {!!r.client.requests?.length && (
        <div className="space-y-1">
          <div className="label">Failed requests in their tab</div>
          {r.client.requests.map((x, i) => (
            <div key={i} className="font-mono text-xs">
              <span className={x.status >= 500 || x.status === 0 ? "text-status-bad" : "text-status-warn"}>{x.status || "—"}</span> {x.method} {x.path}
              {x.requestId && <span className="text-fg-muted"> · {x.requestId}</span>}
              {x.error && <span className="text-fg-secondary"> · {x.error}</span>}
            </div>
          ))}
        </div>
      )}
      {!!r.client.errors?.length && (
        <div className="space-y-1">
          <div className="label">Errors in their tab</div>
          {r.client.errors.map((x, i) => (
            <details key={i} className="text-xs">
              <summary className="cursor-pointer font-mono text-status-bad">{x.message}</summary>
              {x.stack && <pre className="mt-1 overflow-x-auto whitespace-pre-wrap text-[11px] text-fg-muted">{x.stack}</pre>}
            </details>
          ))}
        </div>
      )}
      <div className="space-y-1">
        <div className="label">What {BRAND.name} saw: their events in the hour before, and those requests</div>
        {r.events.length ? <EventList events={r.events} /> : <p className="text-xs text-fg-muted">Nothing recorded.</p>}
      </div>
      <label className="block space-y-1">
        <span className="label">Note (what it was, what fixed it)</span>
        <textarea className="input min-h-[64px] py-2 text-sm" value={reply ?? r.reply} onChange={(e) => setReply(e.target.value)} />
      </label>
      <div className="flex gap-2">
        {r.status === "open" ? (
          <button className="btn-primary" disabled={save.isPending} onClick={() => save.mutate("closed")}>
            Close it
          </button>
        ) : (
          <button className="btn-ghost" disabled={save.isPending} onClick={() => save.mutate("open")}>
            Reopen
          </button>
        )}
      </div>
    </div>
  );
}

function Events() {
  // ?user=… from Admin → People (PARSEC-T-21.6): one person's events.
  const [params, setParams] = useSearchParams();
  const user = params.get("user") ?? "";
  const [kind, setKind] = useState("");
  const [level, setLevel] = useState<Level | "">("");
  const [printer, setPrinter] = useState("");
  const [request, setRequest] = useState("");
  const health = useQuery({ queryKey: ["admin", "diag", "health"], queryFn: () => api<{ printers: Health[] }>("/api/admin/diag/health") });
  const qs = new URLSearchParams({ limit: "50", ...(kind ? { kind } : {}), ...(level ? { level } : {}), ...(printer ? { printer } : {}), ...(request.trim() ? { request: request.trim() } : {}), ...(user ? { user } : {}) });
  const q = useInfiniteQuery({
    queryKey: ["admin", "diag", "events", qs.toString()],
    initialPageParam: 0,
    queryFn: ({ pageParam }) => api<{ events: DiagEvent[] }>(`/api/admin/diag/events?${qs}${pageParam ? `&before=${pageParam}` : ""}`),
    getNextPageParam: (last) => (last.events.length === 50 ? last.events[last.events.length - 1].id : undefined),
    refetchInterval: 30_000,
  });
  const events = q.data?.pages.flatMap((p) => p.events) ?? [];
  return (
    <Panel title="Events" right={<span className="text-xs text-fg-muted">Kept 30 days</span>}>
      <div className="flex flex-wrap gap-2 border-b border-edge px-4 py-3">
        <select className="input w-auto" value={kind} onChange={(e) => setKind(e.target.value)} aria-label="Kind">
          {KINDS.map((k) => (
            <option key={k.id} value={k.id}>
              {k.label}
            </option>
          ))}
        </select>
        <select className="input w-auto" value={level} onChange={(e) => setLevel(e.target.value as Level | "")} aria-label="Level">
          <option value="">Any level</option>
          <option value="info">Info and up</option>
          <option value="warn">Warnings and errors</option>
          <option value="error">Errors only</option>
        </select>
        <select className="input w-auto" value={printer} onChange={(e) => setPrinter(e.target.value)} aria-label="Printer">
          <option value="">Every printer</option>
          {(health.data?.printers ?? []).map((p) => (
            <option key={p.printerId} value={p.printerId}>
              {p.name}
            </option>
          ))}
        </select>
        <input className="input w-44 font-mono" placeholder="Problem ID" value={request} onChange={(e) => setRequest(e.target.value)} aria-label="Problem ID" />
        {user && (
          <button
            className="btn-ghost text-xs"
            onClick={() => {
              const next = new URLSearchParams(params);
              next.delete("user");
              setParams(next, { replace: true });
            }}
          >
            One person's events · show everyone's
          </button>
        )}
      </div>
      {q.isLoading && <Spinner />}
      {!q.isLoading && !events.length && <p className="px-4 py-6 text-sm text-fg-muted">Nothing matches.</p>}
      {events.length > 0 && (
        <div className="px-4 py-2">
          <EventList events={events} />
        </div>
      )}
      {q.hasNextPage && (
        <div className="border-t border-edge px-4 py-3">
          <button className="btn-ghost" disabled={q.isFetchingNextPage} onClick={() => void q.fetchNextPage()}>
            {q.isFetchingNextPage ? "Loading…" : "Older"}
          </button>
        </div>
      )}
    </Panel>
  );
}

function EventList({ events }: { events: DiagEvent[] }) {
  return (
    <div className="divide-y divide-edge">
      {events.map((e) => (
        <details key={e.id} className="group py-2 text-sm">
          <summary className="flex cursor-pointer list-none flex-wrap items-baseline gap-x-3 gap-y-0.5">
            <span className="w-24 shrink-0 text-xs tabular text-fg-muted" title={new Date(e.at).toLocaleString()}>
              {ago(e.at)}
            </span>
            <Pill tone={LEVEL_TONE[e.level]}>{e.kind}</Pill>
            <span className="min-w-0 flex-1 truncate text-fg-secondary">{e.message || "—"}</span>
            <span className="text-xs text-fg-muted">{[e.printerName, e.userEmail].filter(Boolean).join(" · ")}</span>
          </summary>
          <div className="mt-2 space-y-1 pl-0 sm:pl-[108px]">
            <div className="text-xs text-fg-muted">
              {new Date(e.at).toLocaleString()}
              {e.requestId && <span className="font-mono"> · {e.requestId}</span>}
            </div>
            {Object.keys(e.detail).length > 0 && <pre className="overflow-x-auto whitespace-pre-wrap rounded-lg bg-surface-sunken p-2 text-[11px] text-fg-secondary">{JSON.stringify(e.detail, null, 2)}</pre>}
          </div>
        </details>
      ))}
    </div>
  );
}
