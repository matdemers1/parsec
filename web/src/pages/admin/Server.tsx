import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { Link } from "react-router-dom";
import { Loading } from "../../components/bits.tsx";
import { Dialog, DialogActions, Switch, useAsk } from "../../components/dialog.tsx";
import { Icon } from "../../components/Layout.tsx";
import { api } from "../../lib/api.ts";
import { ago, date } from "../../lib/format.ts";
import { useSession } from "../../lib/session.tsx";
import { Block, bytes, Fact, Pick, plural, Rows, useAdminAction, useDo, when } from "./shared.tsx";

/** Admin › Server (PARSEC-P-36, T-46.4): what's working, backups, maintenance mode and what's taking up room. */
type Level = "ok" | "warn" | "bad";
interface Check {
  id: string;
  title: string;
  level: Level;
  summary: string;
  todo?: string;
  figures?: { label: string; value: string }[];
}
interface Health {
  level: Level;
  version: string;
  upSince: string;
  checks: Check[];
  dbSizes: { day: string; bytes: number }[];
}
interface Run {
  id: number;
  status: "requested" | "running" | "ok" | "failed";
  createdAt: string;
  startedAt: string | null;
  finishedAt: string | null;
  snapshot: string | null;
  file: string | null;
  bytes: number | null;
  addedBytes: number | null;
  error: string | null;
  by: string | null;
}
interface Backups {
  everyHours: number;
  keepDays: number;
  encrypted: boolean | null;
  serviceSeenAt: string | null;
  serviceRunning: boolean;
  lastOk: Run | null;
  overdue: boolean;
  warnings: string[];
  runs: Run[];
}
const DOT: Record<Level, string> = { ok: "bg-status-good", warn: "bg-status-warn", bad: "bg-status-bad" };
const RANK: Record<Level, number> = { bad: 0, warn: 1, ok: 2 };
const upFor = (iso: string) => {
  const h = (Date.now() - Date.parse(iso)) / 3_600_000;
  return h < 1 ? plural(Math.max(1, Math.round(h * 60)), "minute") : h < 48 ? plural(Math.round(h), "hour") : plural(Math.round(h / 24), "day");
};
const isBusy = (r: Run) => r.status === "requested" || r.status === "running";

export function ServerPage() {
  const { can } = useSession();
  const act = useAdminAction();
  const q = useQuery({ queryKey: ["admin", "health"], queryFn: () => api<Health>("/api/admin/health"), refetchInterval: 30_000 });
  const b = useQuery({
    queryKey: ["admin", "backups"],
    queryFn: () => api<Backups>("/api/admin/backups"),
    // Faster while one is asked for or running, so it's seen to move.
    refetchInterval: (query) => (query.state.data?.runs.some(isBusy) ? 5_000 : 60_000),
  });
  const busy = b.data?.runs.find(isBusy);
  const backUp = () => act(() => api("/api/admin/backups", { method: "POST" }), "Backup asked for. It starts within a minute");
  useDo(b.isSuccess, (d) => d.do === "backup" && !busy && void backUp());
  if (!q.data) return <Loading q={q} what="how the server is doing" />;
  const h = q.data;
  const checks = [...h.checks].sort((x, y) => RANK[x.level] - RANK[y.level]);
  const fine = checks.filter((c) => c.level === "ok").length;
  const button = (c: Check) =>
    c.id === "printers" || c.id === "errors" ? (
      can("admin.diagnostics") && (
        <Link className="btn-ghost btn-sm" to={c.id === "errors" ? "/admin/reports?level=error" : "/admin/reports"}>
          See them
        </Link>
      )
    ) : c.id.startsWith("disk:") ? (
      <a className="btn-ghost btn-sm" href="#room">
        What fills it
      </a>
    ) : null;
  return (
    <div className="space-y-3">
      <div className="flex min-h-[32px] flex-wrap items-center gap-x-3 gap-y-2 text-[13px]">
        <span className="font-semibold">
          {fine} of {checks.length} fine
        </span>
        <span className="text-fg-muted">
          Version {h.version}, running for <span title={`Since ${when(h.upSince)}`}>{upFor(h.upSince)}</span>, checked {ago(new Date(q.dataUpdatedAt).toISOString())}
        </span>
        <div className="ml-auto flex gap-1.5">
          <button className="btn-ghost btn-sm" disabled={q.isFetching} onClick={() => void q.refetch()}>
            <Icon name="restore" className="h-3.5 w-3.5" /> Check again
          </button>
          <button className="btn-primary btn-sm" disabled={!b.data || !!busy} onClick={() => void backUp()}>
            <Icon name="download" className="h-3.5 w-3.5" /> {busy ? (busy.status === "running" ? "Backing up…" : "Starting soon…") : "Back up now"}
          </button>
        </div>
      </div>
      <div className="grid grid-cols-1 items-start gap-3 xl:grid-cols-[minmax(0,1fr)_480px]">
        <div className="min-w-0 space-y-3">
          <Block title="Health" n={checks.length}>
            <ul className="divide-y divide-edge">
              {checks.map((c) => (
                <li key={c.id} className="flex min-h-[38px] items-center gap-3 px-3.5 py-1.5 text-[13px]">
                  <span className={`h-[7px] w-[7px] shrink-0 rounded-full ${DOT[c.level]}`} role="img" aria-label={c.level === "ok" ? "Fine" : c.level === "warn" ? "Needs a look" : "Not working"} />
                  <div className="grid grid-cols-1 min-w-0 flex-1 gap-x-3 sm:grid-cols-[150px_minmax(0,1fr)]">
                    <span className="font-semibold">{c.title}</span>
                    <div className="min-w-0">
                      <span className={c.level === "ok" ? "text-fg-secondary" : c.level === "warn" ? "text-status-warn" : "text-status-bad"}>{c.summary.charAt(0).toUpperCase() + c.summary.slice(1)}</span>
                      {c.todo && <p className="text-xs leading-relaxed text-fg-muted">{c.todo}</p>}
                    </div>
                  </div>
                  {button(c)}
                </li>
              ))}
            </ul>
          </Block>
          <Maintenance />
          <DatabaseSize sizes={h.dbSizes} />
        </div>
        <div className="min-w-0 space-y-3">
          {b.data ? <BackupBlock b={b.data} /> : <Loading q={b} what="the backups" />}
          <Room />
        </div>
      </div>
    </div>
  );
}

function BackupBlock({ b }: { b: Backups }) {
  const act = useAdminAction();
  const { confirm, prompt } = useAsk();
  const [how, setHow] = useState(false);
  const [all, setAll] = useState(false);
  const save = (json: { everyHours?: number; keepDays?: number }) => act(() => api("/api/admin/backups/settings", { method: "PUT", json }), "Backup times saved");
  const hours = (v: string) => (Number(v) % 24 === 0 ? plural(Number(v) / 24, "day") : plural(Number(v), "hour"));
  const other = (what: "everyHours" | "keepDays") =>
    prompt({ title: what === "everyHours" ? "Back up every how many hours?" : "Keep backups for how many days?", label: what === "everyHours" ? "Hours, 1 to 168" : "Days, 1 to 3650", number: true, value: String(b[what]), check: (x) => !(Number.isInteger(Number(x)) && Number(x) >= 1 && Number(x) <= (what === "everyHours" ? 168 : 3650)) && "A whole number in that range" });
  const change = async (what: "everyHours" | "keepDays", v: string) => {
    const n = v === "other" ? await other(what) : v;
    if (n === null) return;
    if (what === "keepDays" && Number(n) < b.keepDays && !(await confirm({ title: `Keep backups for ${plural(Number(n), "day")}?`, body: "Older ones are deleted after the next backup, for good.", action: "Keep fewer", bad: true }))) return;
    await save({ [what]: Number(n) });
  };
  return (
    <Block
      id="backups"
      title="Backups"
      right={
        <>
          Every
          <Pick label="Back up every" value={String(b.everyHours)} onChange={(v) => void change("everyHours", v)} options={[...["1", "3", "6", "12", "24", "48", "72", "168"].map((v) => [v, hours(v)] as [string, string]), ["other", "Other…"]]} other={hours} />
          keep
          <Pick label="Keep backups for" value={String(b.keepDays)} onChange={(v) => void change("keepDays", v)} options={[...["7", "14", "30", "60", "90", "180", "365"].map((v) => [v, `${v} days`] as [string, string]), ["other", "Other…"]]} other={(v) => plural(Number(v), "day")} />
        </>
      }
    >
      {b.warnings.map((w) => (
        <p key={w} className="flex items-start gap-2 border-b border-edge px-3.5 py-2 text-[13px]">
          <Icon name="notice" className="mt-0.5 h-4 w-4 shrink-0 text-status-warn" />
          <span>{w}</span>
        </p>
      ))}
      <Rows
        label="Recent backups"
        head={false}
        rows={all ? b.runs : b.runs.slice(0, 7)}
        rowKey={(r) => String(r.id)}
        empty="None yet."
        cols={[
          {
            head: "When",
            phone: "title",
            cell: (r) => (
              <span className="flex items-center gap-2.5 whitespace-nowrap text-fg">
                <span className={`h-[7px] w-[7px] shrink-0 rounded-full ${r.status === "ok" ? "bg-status-good" : r.status === "failed" ? "bg-status-bad" : "bg-fg-muted"}`} role="img" aria-label={r.status === "ok" ? "Worked" : r.status === "failed" ? "Failed" : "Under way"} />
                {when(r.startedAt ?? r.createdAt)}
              </span>
            ),
          },
          {
            head: "What happened",
            phone: "note",
            cell: (r) =>
              r.error ? (
                <span className="text-status-bad">{r.error}</span>
              ) : (
                <span title={r.snapshot ?? r.file ?? undefined}>{r.status === "requested" ? `Waiting${r.by ? `, asked for by ${r.by}` : ""}` : r.status === "running" ? "Running" : (r.by ?? "By itself")}</span>
              ),
          },
          { head: "Size", right: true, cell: (r) => (r.bytes ? <span className="whitespace-nowrap" title={r.addedBytes ? `${bytes(r.addedBytes)} new` : undefined}>{bytes(r.bytes)}</span> : null) },
          { head: "Took", right: true, cell: (r) => (r.startedAt && r.finishedAt ? <span className="whitespace-nowrap">{Math.max(1, Math.round((Date.parse(r.finishedAt) - Date.parse(r.startedAt)) / 1000)) < 120 ? `${Math.max(1, Math.round((Date.parse(r.finishedAt) - Date.parse(r.startedAt)) / 1000))} s` : `${Math.round((Date.parse(r.finishedAt) - Date.parse(r.startedAt)) / 60_000)} min`}</span> : null) },
        ]}
      />
      <div className="flex min-h-[40px] flex-wrap items-center justify-between gap-2 border-t border-edge px-3.5 py-1.5 text-xs text-fg-muted">
        <span>{b.encrypted === null ? "The backup service hasn't checked in" : b.encrypted ? "Encrypted, with files and the database" : "The database only, not encrypted"}</span>
        <span className="flex gap-1.5">
          {b.runs.length > 7 && (
            <button className="btn-quiet btn-sm" onClick={() => setAll(!all)}>
              {all ? "Show fewer" : `Show ${b.runs.length}`}
            </button>
          )}
          <button className="btn-ghost btn-sm" onClick={() => setHow(true)}>
            How to restore
          </button>
        </span>
      </div>
      {how && (
        <Dialog title="Putting a backup back" sub="It replaces everything in the database, so it's done on the server itself." onClose={() => setHow(false)}>
          <ol className="list-decimal space-y-2 pl-5 text-sm">
            <li>Turn on maintenance mode here, so nobody makes changes the restore would throw away.</li>
            <li>On the server, stop the app.</li>
            <li>
              Run <span className="font-mono text-[13px]">backup restore</span> with the tools container.
            </li>
            <li>Start the app again, look around, then turn maintenance mode off.</li>
          </ol>
          <DialogActions note="docs/RESTORE.md in the source has every step, and how to practice on a copy first.">
            <button className="btn-ghost" onClick={() => setHow(false)}>
              Done
            </button>
          </DialogActions>
        </Dialog>
      )}
    </Block>
  );
}

function Maintenance() {
  const { session } = useSession();
  const act = useAdminAction();
  const m = session?.maintenance ?? null;
  const [typed, setTyped] = useState<string | null>(null);
  const on = !!m;
  const text = typed ?? m?.message ?? "";
  const put = (next: boolean) =>
    act(async () => {
      await api("/api/admin/maintenance", { method: "PUT", json: { on: next, message: text } });
      setTyped(null);
    }, next ? (on ? "Message saved" : "Maintenance mode is on") : "Maintenance mode is off");
  return (
    <Block
      id="maintenance"
      title="Maintenance"
      right={
        <>
          {on && m?.since && <span className="text-status-warn">On since {when(m.since)}</span>}
          <Switch on={on} label="Maintenance mode" onChange={(v) => void put(v)} />
        </>
      }
    >
      <form
        className="space-y-2 px-3.5 py-3"
        onSubmit={(e) => {
          e.preventDefault();
          if (on) void put(true);
        }}
      >
        <div className="flex gap-2">
          <input className="input input-sm min-w-0 flex-1" maxLength={300} value={text} placeholder="Message for everyone, like “Back at 9”" aria-label="Message for everyone" onChange={(e) => setTyped(e.target.value)} />
          {on && (
            <button className="btn-ghost btn-sm" disabled={typed === null || typed === m?.message}>
              Save message
            </button>
          )}
        </div>
        <p className="text-xs leading-relaxed text-fg-muted">While it's on, everyone but admins can look but not change anything, and a banner shows your message. Printers keep printing.</p>
      </form>
    </Block>
  );
}

function DatabaseSize({ sizes }: { sizes: Health["dbSizes"] }) {
  if (sizes.length < 2) return null;
  const peak = Math.max(1, ...sizes.map((s) => s.bytes));
  const first = sizes[0], last = sizes[sizes.length - 1];
  const weekly = ((last.bytes - first.bytes) / Math.max(1, (Date.parse(last.day) - Date.parse(first.day)) / 86_400_000)) * 7;
  return (
    <Block title="Database size" right={`${bytes(last.bytes)}${weekly > 1024 ** 2 ? `, about ${bytes(weekly)} more each week` : ""}`}>
      <div className="px-3.5 py-3">
        <div className="flex h-14 items-end gap-[2px]" role="img" aria-label={`Database size, from ${bytes(first.bytes)} to ${bytes(last.bytes)}`}>
          {sizes.map((s) => (
            <div key={s.day} className="group relative flex h-full flex-1 items-end">
              <div className="w-full rounded-t-[3px] bg-accent-teal/70 group-hover:bg-accent-teal" style={{ height: `${Math.max(3, (100 * s.bytes) / peak)}%` }} />
              <span className="pointer-events-none absolute bottom-full left-1/2 z-10 mb-1 hidden -translate-x-1/2 whitespace-nowrap rounded-md bg-surface-control px-2 py-1 text-xs group-hover:block">
                {date(s.day)}: {bytes(s.bytes)}
              </span>
            </div>
          ))}
        </div>
        <div className="mt-1.5 flex justify-between text-xs text-fg-muted">
          <span>{date(first.day)}</span>
          <span>{date(last.day)}</span>
        </div>
      </div>
    </Block>
  );
}

interface Storage {
  room: { id: "projects" | "library" | "history" | "pictures" | "backups" | "database"; bytes: number }[];
  biggest: { slug: string; name: string; bytes: number }[];
  measuredAt: string;
  printerDays: number;
  tables: { name: string; bytes: number; rows: number; perPrinterDay: number | null }[];
  walBytes: number | null;
  raw: { printerId: number; name: string | null; days: number; gzBytes: number; perDay: number | null; todayBytes: number }[];
}
const ROOM: Record<Storage["room"][number]["id"], string> = { projects: "Projects: models and plates", library: "Library: models and their pictures", history: "Printer history and timelapses", pictures: "Photos and plate pictures", backups: "Backups", database: "Database" };

/** What fills the disk, biggest first, with what printer data costs a day behind it (PARSEC-T-24.5). */
function Room() {
  const q = useQuery({ queryKey: ["admin", "storage"], queryFn: () => api<Storage>("/api/admin/storage"), staleTime: 60_000 });
  const [more, setMore] = useState(false);
  const d = q.data;
  const shown = d?.room.filter((r) => r.bytes > 0) ?? [];
  const most = Math.max(1, ...shown.map((r) => r.bytes));
  return (
    <Block id="room" title="Taking up room" right={d && `Measured ${ago(d.measuredAt)}`}>
      {!d ? (
        <div className="p-3.5">
          <Loading q={q} what="what's taking up room" inline />
        </div>
      ) : (
        <>
          <ul className="px-3.5 py-2">
            {shown.map((r) => (
              <li key={r.id} className="py-1">
                <div className="flex justify-between gap-3 text-[13px]">
                  <span className="text-fg-secondary">{ROOM[r.id]}</span>
                  <span className="tabular font-semibold">{bytes(r.bytes)}</span>
                </div>
                <div className="mt-1 h-1 overflow-hidden rounded-full bg-surface-sunken" aria-hidden>
                  <div className="h-full rounded-full bg-accent-teal/70" style={{ width: `${Math.max(1, (100 * r.bytes) / most)}%` }} />
                </div>
              </li>
            ))}
          </ul>
          {d.biggest.length > 0 && (
            <div className="border-t border-edge px-3.5 py-2">
              <h3 className="mb-0.5 text-xs font-semibold text-fg-muted">Biggest projects</h3>
              {d.biggest.map((p) => (
                <Fact key={p.slug} k={<Link className="hover:text-fg hover:underline" to={`/p/${p.slug}`}>{p.name}</Link>}>
                  {bytes(p.bytes)}
                </Fact>
              ))}
            </div>
          )}
          <div className="border-t border-edge px-3.5 py-2">
            <button className="btn-ghost btn-sm" onClick={() => setMore(true)}>
              What printer data costs to keep
            </button>
          </div>
        </>
      )}
      {more && d && (
        <Dialog title="What printer data costs to keep" sub={`${plural(d.printerDays, "printer-day")} of readings so far. The raw messages are zipped after midnight UTC.`} width="lg" onClose={() => setMore(false)}>
          <div className="dense space-y-3">
            <Block title="In the database">
              <Rows
                label="Tables"
                rows={[...d.tables, { name: "Write-ahead log", rows: null, bytes: d.walBytes, perPrinterDay: null }]}
                rowKey={(t) => t.name}
                cols={[
                  { head: "Table", phone: "title", cell: (t) => <span className="font-mono text-xs text-fg">{t.name}</span> },
                  { head: "Rows", right: true, cell: (t) => t.rows?.toLocaleString() ?? "" },
                  { head: "Size", right: true, cell: (t) => (t.bytes === null ? "Can't see" : bytes(t.bytes)) },
                  { head: "Per printer a day", right: true, cell: (t) => (t.perPrinterDay === null ? "" : bytes(t.perPrinterDay)) },
                ]}
              />
            </Block>
            <Block title="Raw messages on disk">
              <Rows
                label="Raw messages"
                rows={d.raw}
                rowKey={(r) => String(r.printerId)}
                empty="None yet."
                cols={[
                  { head: "Printer", phone: "title", cell: (r) => <span className="text-fg">{r.name ?? `Printer ${r.printerId}, removed`}</span> },
                  { head: "Days", right: true, cell: (r) => r.days },
                  { head: "Zipped", right: true, cell: (r) => bytes(r.gzBytes) },
                  { head: "A day", right: true, cell: (r) => (r.perDay === null ? "" : bytes(r.perDay)) },
                  { head: "Today so far", right: true, cell: (r) => bytes(r.todayBytes) },
                ]}
              />
            </Block>
          </div>
        </Dialog>
      )}
    </Block>
  );
}
