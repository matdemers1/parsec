import { useInfiniteQuery, useQuery } from "@tanstack/react-query";
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { AUDIT_ACTIONS, AUDIT_GROUPS, type AuditGroup } from "../../../../src/shared/auditActions.ts";
import { Loading, LoadError, Spinner } from "../../components/bits.tsx";
import { Dialog, useAsk } from "../../components/dialog.tsx";
import { Icon } from "../../components/Layout.tsx";
import { api, type AuditEntry } from "../../lib/api.ts";
import { ago, date } from "../../lib/format.ts";
import { useWide } from "../../lib/road.ts";
import { useSession } from "../../lib/session.tsx";
import { useAfterTyping } from "../../lib/typing.ts";
import { actorName, plain, shortAgent } from "./entries.tsx";
import { Block, dayName, Find, Pick, timeOf, useAdminAction, useKeys } from "./shared.tsx";

/**
 * Admin › Activity (PARSEC-T-34.2, T-46.4): the audit log by day, with the entry you press beside it. Filters live in the
 * address, so a filtered log can be linked to.
 */
interface AuditFilters {
  people: { id: string; name: string }[];
  projects: { id: number; name: string }[];
  printers: { id: number; name: string }[];
  groups: { id: AuditGroup; label: string }[];
  actions: { id: string; group: AuditGroup; text: string }[];
}
interface AuditPage {
  entries: AuditEntry[];
  more: boolean;
  keepDays: number | null;
  total?: number;
  oldest?: string | null;
}

/** The URL's filters, as the server reads them, and `last`: a number of days back. */
const SERVER_KEYS = ["q", "actor", "group", "action", "project", "printer", "from", "to", "user", "token"] as const;
type FilterKey = (typeof SERVER_KEYS)[number] | "last";
const FILTER_KEYS: FilterKey[] = [...SERVER_KEYS, "last"];

/** Something went wrong, or someone tried what they may not: worth an eye. */
const AMBER = new Set(["auth.failed", "auth.locked"]);

/** Where it happened and with which token, unless the sentence already says so. */
const beside = (e: AuditEntry) =>
  [...[e.project, e.printer].filter((x) => x && !plain(e).includes(x)), e.tokenId !== null && (e.token ? `token “${e.token}”` : "with a token")].filter(Boolean).join(", ");

const NARROW = "w-auto max-w-[132px]";

export function ActivityPage() {
  const [params, setParams] = useSearchParams();
  const wide = useWide();
  const { can } = useSession();
  const filters = useQuery({ queryKey: ["admin", "audit", "filters"], queryFn: () => api<AuditFilters>("/api/admin/audit/filters") });
  const get = (k: FilterKey) => params.get(k) ?? "";
  const change = (next: Partial<Record<FilterKey | "entry", string>>) =>
    setParams(
      (p) => {
        const n = new URLSearchParams(p);
        for (const [k, v] of Object.entries(next)) {
          if (v) n.set(k, v);
          else n.delete(k);
        }
        return n;
      },
      { replace: true },
    );
  // Typing waits a moment before it asks the server.
  const [typed, setTyped] = useState(get("q"));
  useEffect(() => setTyped(get("q")), [params.get("q")]);
  useAfterTyping(typed, () => typed.trim() !== get("q") && change({ q: typed.trim(), entry: "" }));

  const query = useMemo(() => {
    const q = new URLSearchParams();
    for (const k of SERVER_KEYS) {
      const v = params.get(k);
      if (!v) continue;
      // Dates are days; "to" takes in the whole day.
      if (k === "from") q.set(k, new Date(`${v}T00:00:00`).toISOString());
      else if (k === "to") q.set(k, new Date(`${v}T23:59:59.999`).toISOString());
      else q.set(k, v);
    }
    const last = Number(params.get("last"));
    if (last > 0) {
      const d = new Date();
      q.set("from", new Date(d.getFullYear(), d.getMonth(), d.getDate() - last + 1).toISOString());
    }
    return q.toString();
  }, [params]);
  const filtered = FILTER_KEYS.some((k) => params.get(k));

  const log = useInfiniteQuery({
    queryKey: ["admin", "audit", "log", query],
    initialPageParam: 0,
    queryFn: ({ pageParam }) => api<AuditPage>(`/api/admin/audit?limit=50${pageParam ? `&before=${pageParam}` : ""}${query ? `&${query}` : ""}`),
    getNextPageParam: (last) => (last.more ? last.entries[last.entries.length - 1]?.id : undefined),
  });
  const entries = useMemo(() => log.data?.pages.flatMap((p) => p.entries) ?? [], [log.data]);
  const first = log.data?.pages[0];
  const days = useMemo(() => {
    const out: { day: string; entries: AuditEntry[] }[] = [];
    for (const e of entries) {
      const day = dayName(e.at);
      if (out[out.length - 1]?.day !== day) out.push({ day, entries: [] });
      out[out.length - 1].entries.push(e);
    }
    return out;
  }, [entries]);

  // ?entry= opens one entry, wherever it is in the log (links from To do and People).
  const entryId = Number(params.get("entry")) || null;
  const one = useQuery({
    queryKey: ["admin", "audit", "entry", entryId],
    queryFn: () => api<AuditPage>(`/api/admin/audit?entry=${entryId}`),
    enabled: entryId !== null && log.isSuccess && !entries.some((e) => e.id === entryId),
  });
  const open = entryId === null ? null : (entries.find((e) => e.id === entryId) ?? one.data?.entries[0] ?? null);
  const step = (by: number) => {
    const i = entries.findIndex((e) => e.id === entryId);
    const next = entries[i < 0 ? 0 : Math.max(0, Math.min(entries.length - 1, i + by))];
    if (!next) return;
    change({ entry: String(next.id) });
    document.getElementById(`entry-${next.id}`)?.scrollIntoView({ block: "nearest" });
  };
  useKeys({ j: () => step(1), k: () => step(-1) });

  const f = filters.data;
  const exportHref = (format: "csv" | "json") => `/api/admin/audit/export?format=${format}${query ? `&${query}` : ""}`;
  const personName = (id: string) => f?.people.find((p) => p.id === id)?.name ?? "one person";
  const kind = get("action") ? `a:${get("action")}` : get("group") ? `g:${get("group")}` : "";
  const span = get("from") || get("to") || params.has("dates") ? "dates" : get("last");
  const details = open ? <Entry e={open} only={(n) => change({ ...n, entry: "" })} /> : null;
  const missing = entryId !== null && one.isSuccess && !open;

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2" role="search" aria-label="Filter the activity">
        <Find label="Search the activity" placeholder="Person, printer, project or word" value={typed} onChange={setTyped} />
        <Pick className={NARROW} label="Who did it" value={get("actor")} onChange={(v) => change({ actor: v, entry: "" })} options={[["", "Anyone"], ...(f?.people ?? []).map((p) => [p.id, p.name] as const)]} other={personName} />
        <select
          className={`input input-sm ${NARROW}`}
          aria-label="Kind"
          value={kind}
          onChange={(e) => {
            const [t, v] = [e.target.value.slice(0, 1), e.target.value.slice(2)];
            change({ group: t === "g" ? v : "", action: t === "a" ? v : "", entry: "" });
          }}
        >
          <option value="">Any kind</option>
          {(Object.entries(AUDIT_GROUPS) as [AuditGroup, string][]).map(([id, label]) => (
            <optgroup key={id} label={label}>
              <option value={`g:${id}`}>{label}: all of it</option>
              {(f?.actions ?? [])
                .filter((a) => a.group === id)
                .map((a) => (
                  <option key={a.id} value={`a:${a.id}`}>
                    {(a.text.charAt(0).toUpperCase() + a.text.slice(1)).replace(/\{[a-zA-Z_]+\}/g, "…")}
                  </option>
                ))}
            </optgroup>
          ))}
        </select>
        {!!f?.projects.length && <Pick className={NARROW} label="Project" value={get("project")} onChange={(v) => change({ project: v, entry: "" })} options={[["", "Any project"], ...f.projects.map((p) => [String(p.id), p.name] as const)]} />}
        {!!f?.printers.length && <Pick className={NARROW} label="Printer" value={get("printer")} onChange={(v) => change({ printer: v, entry: "" })} options={[["", "Any printer"], ...f.printers.map((p) => [String(p.id), p.name] as const)]} />}
        <Pick
          label="When"
          value={span}
          onChange={(v) => {
            const today = new Date(Date.now() - new Date().getTimezoneOffset() * 60_000).toISOString().slice(0, 10);
            change({ last: v === "dates" ? "" : v, from: v === "dates" ? today : "", to: v === "dates" ? today : "", entry: "" });
          }}
          options={[
            ["", "Any time"],
            ["1", "Today"],
            ["7", "Last 7 days"],
            ["30", "Last 30 days"],
            ["dates", "Between two days"],
          ]}
          other={(v) => `Last ${v} days`}
        />
        {span === "dates" && (
          <span className="flex items-center gap-1.5 text-xs text-fg-muted">
            <input className="input input-sm w-auto" type="date" aria-label="From" value={get("from")} max={get("to") || undefined} onChange={(e) => change({ from: e.target.value, entry: "" })} />
            to
            <input className="input input-sm w-auto" type="date" aria-label="To" value={get("to")} min={get("from") || undefined} onChange={(e) => change({ to: e.target.value, entry: "" })} />
          </span>
        )}
        {get("user") && (
          <button className="btn-ghost btn-sm" title="Show everyone" onClick={() => change({ user: "" })}>
            About {personName(get("user"))} <Icon name="close" className="h-3 w-3" />
          </button>
        )}
        {get("token") && (
          <button className="btn-ghost btn-sm" title="Show everything" onClick={() => change({ token: "" })}>
            One token <Icon name="close" className="h-3 w-3" />
          </button>
        )}
        {filtered && (
          <button className="btn-quiet btn-sm" onClick={() => setParams({}, { replace: true })}>
            Clear
          </button>
        )}
        <div className="ml-auto flex gap-1.5">
          {(["csv", "json"] as const).map((x) => (
            <a key={x} className="btn-ghost btn-sm" href={exportHref(x)} download title={`Everything that matches, as ${x.toUpperCase()}`}>
              <Icon name="download" className="h-3.5 w-3.5" /> {x.toUpperCase()}
            </a>
          ))}
        </div>
      </div>

      <div className="grid grid-cols-1 items-start gap-3 min-[1120px]:grid-cols-[minmax(0,1fr)_352px]">
        <section className="card overflow-hidden" aria-label="Activity">
          {!log.data && (
            <div className="p-3.5">
              <Loading q={log} what="the activity" inline />
            </div>
          )}
          {log.data && !entries.length && <p className="px-3.5 py-6 text-[13px] text-fg-muted">{filtered ? "Nothing matches." : "Nothing yet."}</p>}
          {days.map((d, i) => (
            <div key={d.day}>
              <h2 className="flex min-h-[32px] items-center gap-2 bg-surface-sunken px-3.5 text-[13px] font-semibold">
                {d.day}
                {/* The last day may go on past what's loaded, so it isn't counted yet. */}
                {(i < days.length - 1 || !log.hasNextPage) && <span className="tabular text-xs font-normal text-fg-muted">{d.entries.length}</span>}
              </h2>
              <ul className="divide-y divide-edge">
                {d.entries.map((e) => (
                  <li key={e.id} id={`entry-${e.id}`}>
                    <button
                      className={`grid min-h-[32px] w-full grid-cols-[64px_minmax(0,1fr)] items-center gap-x-3 px-3.5 py-1 text-left text-[13px] sm:grid-cols-[64px_minmax(90px,150px)_minmax(0,1fr)_fit-content(35%)] ${e.id === entryId ? "bg-surface-control" : "hover:bg-surface-sunken"}`}
                      aria-current={e.id === entryId || undefined}
                      onClick={() => change({ entry: e.id === entryId ? "" : String(e.id) })}
                    >
                      <time className="tabular text-xs text-fg-muted" dateTime={e.at} title={new Date(e.at).toLocaleString()}>
                        {timeOf(e.at)}
                      </time>
                      <span className="truncate font-semibold">{actorName(e)}</span>
                      <span className={`col-start-2 sm:col-start-auto sm:truncate ${AMBER.has(e.action) ? "text-status-warn" : "text-fg-secondary"}`} title={plain(e)}>
                        {plain(e)}
                      </span>
                      <span className="col-start-2 truncate text-fg-muted empty:hidden sm:col-start-auto">{beside(e)}</span>
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          ))}
          {log.isError && log.data && (
            <div className="p-3.5">
              <LoadError inline what="older entries" error={log.error} retry={() => void log.fetchNextPage()} />
            </div>
          )}
          {entries.length > 0 && (
            <div className="flex min-h-[40px] items-center justify-between gap-3 border-t border-edge px-3.5 py-1.5 text-xs text-fg-muted">
              <span className="tabular">
                {entries.length.toLocaleString()} of {(first?.total ?? entries.length).toLocaleString()}
              </span>
              {log.hasNextPage && (
                <button className="btn-ghost btn-sm" disabled={log.isFetchingNextPage} onClick={() => void log.fetchNextPage()}>
                  {log.isFetchingNextPage ? "Loading…" : "Older"}
                </button>
              )}
            </div>
          )}
        </section>

        <aside aria-label="Details" className="space-y-3 min-[1120px]:sticky min-[1120px]:top-4">
          {wide && open && (
            <Block
              title={<span className="line-clamp-2">{plain(open)}</span>}
              right={
                <button className="btn-quiet btn-sm" aria-label="Close" onClick={() => change({ entry: "" })}>
                  <Icon name="close" className="h-3.5 w-3.5" />
                </button>
              }
            >
              {details}
            </Block>
          )}
          {wide && missing && <Gone />}
          {first && <Retention keepDays={first.keepDays} oldest={first.oldest ?? null} canEdit={can("admin.security")} />}
        </aside>
      </div>

      {!wide && entryId !== null && (
        <Dialog title={open ? plain(open) : missing ? "Not in the log" : "One moment"} width="lg" onClose={() => change({ entry: "" })}>
          {details ?? (missing ? <Gone /> : <Spinner inline />)}
        </Dialog>
      )}
    </div>
  );
}

const Gone = () => <p className="card px-3.5 py-3 text-[13px] text-fg-muted">That entry isn't in the log any more. It may be older than entries are kept for.</p>;

function Line({ k, children }: { k: string; children: ReactNode }) {
  return (
    <div className="flex min-h-[30px] items-start justify-between gap-4 py-1.5">
      <dt className="shrink-0 text-fg-muted">{k}</dt>
      <dd className="min-w-0 break-words text-right font-medium">{children}</dd>
    </div>
  );
}

/** A detail's name in words: "keepDays" is "Keep days". */
const inWords = (k: string) => {
  const w = k.replace(/([a-z])([A-Z0-9])/g, "$1 $2").replace(/[_.]/g, " ").toLowerCase();
  return w.charAt(0).toUpperCase() + w.slice(1);
};
const asText = (v: unknown): string => (v === null || v === undefined || v === "" ? "None" : typeof v === "boolean" ? (v ? "Yes" : "No") : typeof v === "string" && /^\d{4}-\d\d-\d\dT[\d:.]+Z$/.test(v) ? new Date(v).toLocaleString() : String(v));

function Entry({ e, only }: { e: AuditEntry; only: (n: Partial<Record<FilterKey, string>>) => void }) {
  const { can } = useSession();
  const { confirm } = useAsk();
  const act = useAdminAction();
  // The token it's about, or the one it was done with, while it still works.
  const tokenId = Number(e.detail?.tokenId) || e.tokenId;
  const tokens = useQuery({ queryKey: ["admin", "tokens"], queryFn: () => api<{ tokens: { id: number; name: string }[] }>("/api/admin/tokens"), enabled: !!tokenId && can("admin.security") });
  const live = tokens.data?.tokens.find((t) => t.id === tokenId);
  const group = AUDIT_ACTIONS[e.action]?.group;
  const name = actorName(e);
  return (
    <div className="text-[13px]">
      <dl className="divide-y divide-edge px-3.5">
        <Line k="When">{new Date(e.at).toLocaleString()}</Line>
        <Line k="Who">
          {name}
          {e.actorEmail && e.actorEmail !== e.actor && <span className="block font-normal text-fg-muted">{e.actorEmail}</span>}
        </Line>
        {e.target && <Line k="About">{e.target}</Line>}
        {e.object && <Line k="What">{e.object}</Line>}
        {e.project && (
          <Line k="Project">
            {e.projectSlug ? (
              <Link className="link" to={`/p/${e.projectSlug}`}>
                {e.project}
              </Link>
            ) : (
              e.project
            )}
          </Line>
        )}
        {e.printer && <Line k="Printer">{e.printer}</Line>}
        {e.tokenId !== null && <Line k="With the token">{e.token ?? `Number ${e.tokenId}`}</Line>}
        {Object.entries(e.detail ?? {}).map(([k, v]) => (
          <Line key={k} k={inWords(k)}>
            {v !== null && typeof v === "object" ? <pre className="max-h-60 overflow-auto whitespace-pre-wrap text-left font-mono text-[11px] font-normal text-fg-secondary">{JSON.stringify(v, null, 2)}</pre> : asText(v)}
          </Line>
        ))}
        <Line k="Kind">
          {group ? AUDIT_GROUPS[group] : "Other"}
          <span className="block font-mono text-[11px] font-normal text-fg-muted">{e.action}</span>
        </Line>
        <Line k="From">{e.ip ? <span className="font-mono text-xs">{e.ip}</span> : "Not known"}</Line>
        {e.userAgent && (
          <Line k="Browser">
            <span title={e.userAgent}>{shortAgent(e.userAgent)}</span>
          </Line>
        )}
        {e.requestId && (
          <Line k="Request">
            <span className="break-all font-mono text-xs">{e.requestId}</span>
          </Line>
        )}
        <Line k="Entry">{e.id.toLocaleString()}</Line>
      </dl>
      <div className="flex flex-wrap gap-1.5 border-t border-edge px-3.5 py-2.5">
        {live && (
          <button
            className="btn-bad btn-sm"
            onClick={async () => {
              if (await confirm({ title: `Revoke “${live.name}”?`, body: "Anything using it, such as a script or an MCP connection, stops working at once. This can't be undone: they'd make a new one.", action: "Revoke token", bad: true }))
                await act(() => api(`/api/admin/tokens/${live.id}`, { method: "DELETE" }), `Revoked “${live.name}”`);
            }}
          >
            Revoke the token
          </button>
        )}
        {e.actorId && (
          <button className="btn-ghost btn-sm" onClick={() => only({ actor: e.actorId! })}>
            Only {name}
          </button>
        )}
        {e.targetId && e.targetId !== e.actorId && (
          <button className="btn-ghost btn-sm" onClick={() => only({ user: e.targetId! })}>
            About {e.target}
          </button>
        )}
        {e.projectId && (
          <button className="btn-ghost btn-sm" onClick={() => only({ project: String(e.projectId) })}>
            Only this project
          </button>
        )}
        {e.printerId && (
          <button className="btn-ghost btn-sm" onClick={() => only({ printer: String(e.printerId) })}>
            Only this printer
          </button>
        )}
        {tokenId && (
          <button className="btn-ghost btn-sm" onClick={() => only({ token: String(tokenId) })}>
            Only this token
          </button>
        )}
        <button className="btn-ghost btn-sm" onClick={() => only({ action: e.action, group: "" })}>
          Only this kind
        </button>
      </div>
    </div>
  );
}

const RETENTION: [string, string][] = [
  ["", "Forever"],
  ["3650", "10 years"],
  ["1825", "5 years"],
  ["730", "2 years"],
  ["365", "1 year"],
  ["180", "6 months"],
  ["90", "90 days"],
  ["30", "30 days"],
];

function Retention({ keepDays, oldest, canEdit }: { keepDays: number | null; oldest: string | null; canEdit: boolean }) {
  const { confirm } = useAsk();
  const act = useAdminAction();
  const label = (d: string) => RETENTION.find(([v]) => v === d)?.[1] ?? `${d} days`;
  const now = keepDays === null ? "" : String(keepDays);
  const pick = async (v: string) => {
    const days = v === "" ? null : Number(v);
    if (days !== null && (keepDays === null || days < keepDays)) {
      const ok = await confirm({
        title: `Keep entries for ${label(v)}?`,
        body: "Entries older than that are deleted within the hour, and can't be brought back. Export them first if you need them.",
        action: "Delete older entries",
        bad: true,
      });
      if (!ok) return;
    }
    await act(() => api("/api/admin/audit/settings", { method: "PUT", json: { keepDays: days } }), days === null ? "Entries are kept forever" : `Entries are kept for ${label(v)}`);
  };
  return (
    <Block title="How long entries are kept" right={canEdit ? <Pick label="Keep entries for" value={now} onChange={(v) => void pick(v)} options={RETENTION} other={label} /> : <span className="font-semibold text-fg">{label(now)}</span>}>
      <p className="px-3.5 py-2.5 text-xs leading-relaxed text-fg-muted">
        {oldest && `The oldest is from ${date(oldest)} (${ago(oldest)}). `}
        {canEdit ? "A shorter time deletes older entries for good. " : ""}
        Nobody can edit an entry or delete just one.
      </p>
    </Block>
  );
}
