import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState, type ReactNode } from "react";
import { Loading } from "../../components/bits.tsx";
import { Field, Switch, useAsk } from "../../components/dialog.tsx";
import { Icon } from "../../components/Layout.tsx";
import { Panel, Pill, Segmented, type Tone } from "../../components/ui.tsx";
import { api } from "../../lib/api.ts";
import { ago, date } from "../../lib/format.ts";
import { useSession } from "../../lib/session.tsx";
import { useToast } from "../../lib/toast.tsx";
import { isAdminPermission } from "../../../../src/shared/access.ts";
import { useAdminAction, useRoles } from "./shared.tsx";
const Note = ({ title, children }: { title: string; children: ReactNode }) => (<div className="card p-4"><h3>{title}</h3>{children}</div>);

/**
 * Admin › Instance (PARSEC-P-34, P-36): sign-up and security rules, the health page, backups and maintenance mode.
 * The server checks every call; these screens only hide what the person's role can't use.
 */

const when = (iso: string) => new Date(iso).toLocaleString(undefined, { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" });
const GB = 1024 ** 3;
const bytes = (b: number) => (b >= GB ? `${(b / GB).toFixed(1)} GB` : b >= 1024 ** 2 ? `${Math.round(b / 1024 ** 2)} MB` : `${Math.max(1, Math.round(b / 1024))} KB`);
const span = (ms: number) => (ms < 60_000 ? `${Math.max(1, Math.round(ms / 1000))} s` : ms < 3_600_000 ? `${Math.round(ms / 60_000)} min` : `${(ms / 3_600_000).toFixed(1)} h`);

function NotYours({ what }: { what: string }) {
  return (
    <div className="card max-w-xl space-y-1 p-5">
      <h2 className="font-semibold">Not part of your role</h2>
      <p className="text-sm text-fg-muted">Your role doesn't include {what}. Ask an admin if you need something changed.</p>
    </div>
  );
}

/** A setting's row: words on the left, its control on the right; stacked on a phone. */
function Rule({ title, sub, children }: { title: string; sub: ReactNode; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-2 py-3 sm:flex-row sm:items-center sm:justify-between sm:gap-6">
      <div className="min-w-0 space-y-0.5">
        <div className="text-sm font-medium">{title}</div>
        <div className="text-xs text-fg-muted">{sub}</div>
      </div>
      <div className="shrink-0">{children}</div>
    </div>
  );
}

// ---------- Sign-up & security ----------

interface SiteSettings {
  signupMode: "approval" | "closed";
  defaultRole: string;
  turnstile: boolean;
  baseUrl: string;
}
interface Security {
  require2fa: "off" | "admins" | "everyone";
  require2faFrom: string | null;
  passwordMin: number;
  idleMinutes: number;
  sessionMaxDays: number | null;
  tokenMaxDays: number | null;
  lockoutAfter: number | null;
  lockoutMinutes: number;
  auditDays: number | null;
  /** Active people with a password and no two-step sign-in, of all active people (GET only). */
  without2fa?: number;
  people?: number;
}

const IDLE: { minutes: number; label: string }[] = [
  { minutes: 15, label: "15 minutes" },
  { minutes: 60, label: "1 hour" },
  { minutes: 480, label: "8 hours" },
  { minutes: 1440, label: "1 day" },
  { minutes: 10_080, label: "7 days" },
  { minutes: 43_200, label: "30 days" },
  { minutes: 129_600, label: "90 days" },
];
const idleLabel = (m: number) => IDLE.find((o) => o.minutes === m)?.label ?? (m % 1440 === 0 ? `${m / 1440} days` : m % 60 === 0 ? `${m / 60} hours` : `${m} minutes`);
const SESSION_DAYS = [1, 7, 14, 30, 90, 365];
const TOKEN_DAYS = [30, 90, 180, 365, 730];
const LOCK_MINUTES = [5, 15, 30, 60, 240, 1440];

export function SecurityTab() {
  const { can } = useSession();
  if (!can("admin.settings") && !can("admin.security")) return <NotYours what="sign-up or security settings" />;
  return (
    <div className="max-w-3xl space-y-4">
      {can("admin.settings") && <SignUp />}
      {can("admin.security") && <SecurityRules />}
    </div>
  );
}

function SignUp() {
  const qc = useQueryClient();
  const toast = useToast();
  const roles = useRoles();
  const q = useQuery({ queryKey: ["admin", "settings"], queryFn: () => api<SiteSettings>("/api/admin/settings") });
  const save = useMutation({
    mutationFn: (b: { signupMode?: string; defaultRole?: string }) => api("/api/admin/settings", { method: "PUT", json: b }),
    onSuccess: () => {
      toast({ text: "Saved", tone: "good" });
      void qc.invalidateQueries({ queryKey: ["admin"] });
    },
    onError: (e) => toast({ text: (e as Error).message, tone: "bad" }),
  });
  if (!q.data) return <Loading q={q} what="the sign-up settings" />;
  const s = q.data;
  // A new account never starts with admin permissions: those are given by hand.
  const choices = (roles.data?.roles ?? []).filter((r) => !r.permissions.some(isAdminPermission));
  const host = (() => {
    try {
      return new URL(s.baseUrl).host;
    } catch {
      return "this site";
    }
  })();
  return (
    <>
      <section className="card space-y-4 p-4">
        <div>
          <h2 className="font-semibold">Who can ask for an account</h2>
          <p className="text-sm text-fg-muted">Invite links always work, whichever you pick.</p>
        </div>
        <div className="grid gap-2 sm:grid-cols-2" role="radiogroup" aria-label="Sign-up">
          {(
            [
              ["approval", "Anyone, then you approve", `A form at ${host}/signup. Nobody gets in until an admin says so.`],
              ["closed", "Invite links only", "The form says accounts are invite only."],
            ] as const
          ).map(([id, label, sub]) => (
            <button
              key={id}
              type="button"
              role="radio"
              aria-checked={s.signupMode === id}
              disabled={save.isPending}
              onClick={() => save.mutate({ signupMode: id })}
              className={`space-y-1 rounded-xl border p-3 text-left ${s.signupMode === id ? "border-accent-teal bg-accent-teal/10 ring-1 ring-accent-teal" : "border-edge hover:border-edge-strong"}`}
            >
              <span className="block text-sm font-medium">{label}</span>
              <span className="block text-xs text-fg-muted">{sub}</span>
            </button>
          ))}
        </div>
        <label className="flex flex-wrap items-center gap-2 text-sm">
          <span>New accounts start as</span>
          <select className="input input-sm w-auto" value={s.defaultRole} disabled={save.isPending} onChange={(e) => save.mutate({ defaultRole: e.target.value })}>
            {!choices.some((r) => r.id === s.defaultRole) && <option value={s.defaultRole}>{s.defaultRole}</option>}
            {choices.map((r) => (
              <option key={r.id} value={r.id}>
                {r.name}
              </option>
            ))}
          </select>
          <span className="text-xs text-fg-muted">unless you pick another when approving. Roles with admin permissions can't be the default.</span>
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
    </>
  );
}

type Draft = Omit<Security, "without2fa" | "people" | "require2faFrom" | "auditDays"> & { graceDays: number };

function SecurityRules() {
  const qc = useQueryClient();
  const toast = useToast();
  const { confirm } = useAsk();
  const q = useQuery({ queryKey: ["admin", "security"], queryFn: () => api<Security>("/api/admin/security") });
  const [d, setD] = useState<Draft | null>(null);
  const fromServer = (s: Security): Draft => ({
    require2fa: s.require2fa,
    passwordMin: s.passwordMin,
    idleMinutes: s.idleMinutes,
    sessionMaxDays: s.sessionMaxDays,
    tokenMaxDays: s.tokenMaxDays,
    lockoutAfter: s.lockoutAfter,
    lockoutMinutes: s.lockoutMinutes,
    graceDays: 7,
  });
  useEffect(() => {
    if (q.data && !d) setD(fromServer(q.data));
  }, [q.data, d]);
  const save = useMutation({
    mutationFn: (b: Partial<Draft>) => api<Security>("/api/admin/security", { method: "PUT", json: b }),
    onSuccess: (s) => {
      toast({ text: "Security rules saved", tone: "good" });
      setD(fromServer(s));
      void qc.invalidateQueries({ queryKey: ["admin", "security"] });
      void qc.invalidateQueries({ queryKey: ["session"] });
    },
    onError: (e) => toast({ text: (e as Error).message, tone: "bad" }),
  });
  if (!q.data || !d) return <Loading q={q} what="the security rules" />;
  const s = q.data;
  const set = <K extends keyof Draft>(k: K, v: Draft[K]) => setD({ ...d, [k]: v });
  const turningOn = d.require2fa !== "off" && s.require2fa === "off";
  const changed = JSON.stringify({ ...fromServer(s), graceDays: 0 }) !== JSON.stringify({ ...d, graceDays: 0 });
  const submit = async () => {
    const { graceDays, ...rest } = d;
    if (turningOn && graceDays === 0) {
      const ok = await confirm({
        title: "Require two-step sign-in now?",
        body: `${s.without2fa ?? 0} ${s.without2fa === 1 ? "person has" : "people have"} no two-step sign-in yet. With no grace, they can't do anything else until they set it up, starting with their next page.`,
        action: "Require it now",
      });
      if (!ok) return;
    }
    save.mutate(turningOn ? { ...rest, graceDays } : rest);
  };
  const due = s.require2faFrom ? new Date(s.require2faFrom) : null;
  return (
    <section className="card p-4">
      <div className="mb-1 flex flex-wrap items-start justify-between gap-2">
        <div>
          <h2 className="font-semibold">Security rules</h2>
          <p className="text-sm text-fg-muted">They apply to everyone on this server. Each change is written to the audit log.</p>
        </div>
      </div>
      <div className="divide-y divide-edge">
        <div className="space-y-3 py-3">
          <div className="space-y-0.5">
            <div className="text-sm font-medium">Two-step sign-in</div>
            <div className="text-xs text-fg-muted">
              A code from an authenticator app as well as the password. People who sign in with D3 Auth aren't asked: that sign-in has its own.
            </div>
          </div>
          <Segmented
            label="Who must use two-step sign-in"
            value={d.require2fa}
            onChange={(v) => set("require2fa", v)}
            options={[
              { id: "off", label: "Not required" },
              { id: "admins", label: "Admins" },
              { id: "everyone", label: "Everyone" },
            ]}
          />
          {turningOn && (
            <label className="flex flex-wrap items-center gap-2 text-sm">
              <span>Give people</span>
              <select className="input input-sm w-auto" value={d.graceDays} onChange={(e) => set("graceDays", Number(e.target.value))}>
                {[0, 1, 3, 7, 14, 30].map((n) => (
                  <option key={n} value={n}>
                    {n === 0 ? "no time" : `${n} day${n === 1 ? "" : "s"}`}
                  </option>
                ))}
              </select>
              <span className="text-xs text-fg-muted">to set it up. Until then they see a reminder; after, they set it up before anything else.</span>
            </label>
          )}
          {s.require2fa !== "off" && due && (
            <p className="text-xs text-fg-muted">{due.getTime() > Date.now() ? `Required from ${date(due.toISOString())}; asked for until then.` : `Required since ${date(due.toISOString())}.`}</p>
          )}
          {s.people !== undefined && (
            <p className="text-xs">
              {s.without2fa ? (
                <Pill tone="warn">
                  {s.without2fa} of {s.people} active {s.people === 1 ? "person" : "people"} {s.without2fa === 1 ? "doesn't" : "don't"} have it yet
                </Pill>
              ) : (
                <Pill tone="good">Everyone with a password has it</Pill>
              )}
            </p>
          )}
        </div>

        <Rule title="Shortest password" sub="For new passwords and changes; passwords set before keep working until they're changed.">
          <input
            type="number"
            className="input input-sm w-24"
            min={12}
            max={64}
            value={d.passwordMin}
            aria-label="Shortest password, in characters"
            onChange={(e) => set("passwordMin", Math.max(12, Math.min(64, Number(e.target.value) || 12)))}
          />
          <span className="ml-2 text-xs text-fg-muted">characters</span>
        </Rule>

        <Rule title="Sign out after not using it for" sub="Each browser is signed out once it hasn't been used for this long.">
          <select className="input input-sm w-auto" value={d.idleMinutes} onChange={(e) => set("idleMinutes", Number(e.target.value))} aria-label="Idle sign-out">
            {!IDLE.some((o) => o.minutes === d.idleMinutes) && <option value={d.idleMinutes}>{idleLabel(d.idleMinutes)}</option>}
            {IDLE.map((o) => (
              <option key={o.minutes} value={o.minutes}>
                {o.label}
              </option>
            ))}
          </select>
        </Rule>

        <Rule title="Longest session" sub="Sign in again this long after signing in, even if it's used every day.">
          <select
            className="input input-sm w-auto"
            value={d.sessionMaxDays ?? ""}
            onChange={(e) => set("sessionMaxDays", e.target.value ? Number(e.target.value) : null)}
            aria-label="Longest session"
          >
            <option value="">No limit while it's used</option>
            {[...new Set([...SESSION_DAYS, ...(d.sessionMaxDays ? [d.sessionMaxDays] : [])])]
              .sort((a, b) => a - b)
              .map((n) => (
                <option key={n} value={n}>
                  {n === 1 ? "1 day" : `${n} days`}
                </option>
              ))}
          </select>
        </Rule>

        <Rule title="Longest API token life" sub="New tokens stop working this long after they're made; older ones stop then too.">
          <select
            className="input input-sm w-auto"
            value={d.tokenMaxDays ?? ""}
            onChange={(e) => set("tokenMaxDays", e.target.value ? Number(e.target.value) : null)}
            aria-label="Longest API token life"
          >
            <option value="">Until their owner revokes them</option>
            {[...new Set([...TOKEN_DAYS, ...(d.tokenMaxDays ? [d.tokenMaxDays] : [])])]
              .sort((a, b) => a - b)
              .map((n) => (
                <option key={n} value={n}>
                  {n} days
                </option>
              ))}
          </select>
        </Rule>

        <Rule
          title="Lock after wrong passwords"
          sub={d.lockoutAfter ? `After ${d.lockoutAfter} wrong passwords in a row, sign-in is locked for a while, or until an admin unlocks it.` : "Off: wrong passwords only slow sign-in down, more with each one."}
        >
          <div className="flex flex-wrap items-center gap-2">
            <select
              className="input input-sm w-auto"
              value={d.lockoutAfter ?? ""}
              onChange={(e) => set("lockoutAfter", e.target.value ? Number(e.target.value) : null)}
              aria-label="Wrong passwords before locking"
            >
              <option value="">Never lock</option>
              {[...new Set([5, 10, 20, 50, ...(d.lockoutAfter ? [d.lockoutAfter] : [])])]
                .sort((a, b) => a - b)
                .map((n) => (
                  <option key={n} value={n}>
                    after {n}
                  </option>
                ))}
            </select>
            {d.lockoutAfter && (
              <select className="input input-sm w-auto" value={d.lockoutMinutes} onChange={(e) => set("lockoutMinutes", Number(e.target.value))} aria-label="How long it stays locked">
                {[...new Set([...LOCK_MINUTES, d.lockoutMinutes])]
                  .sort((a, b) => a - b)
                  .map((n) => (
                    <option key={n} value={n}>
                      for {n < 60 ? `${n} min` : n === 1440 ? "1 day" : `${n / 60} h`}
                    </option>
                  ))}
              </select>
            )}
          </div>
        </Rule>
      </div>
      <div className="flex flex-wrap items-center justify-end gap-2 border-t border-edge pt-3">
        {changed && (
          <button type="button" className="btn-ghost btn-sm" onClick={() => setD(fromServer(s))} disabled={save.isPending}>
            Undo changes
          </button>
        )}
        <button type="button" className="btn-primary btn-sm" onClick={() => void submit()} disabled={!changed || save.isPending}>
          {save.isPending ? "Saving…" : "Save rules"}
        </button>
      </div>
    </section>
  );
}

// ---------- Health ----------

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
const LEVEL: Record<Level, { label: string; tone: Tone }> = {
  ok: { label: "Fine", tone: "good" },
  warn: { label: "Needs a look", tone: "warn" },
  bad: { label: "Not working", tone: "bad" },
};

/** The disk checks' figures, read back from their summary ("12.3 GB free of 100 GB (12%)"). */
const diskShare = (c: Check) => {
  const m = /\((\d+)%\)/.exec(c.summary);
  return c.id.startsWith("disk:") && m ? Number(m[1]) : null;
};

export function HealthTab() {
  const { can } = useSession();
  const q = useQuery({ queryKey: ["admin", "health"], queryFn: () => api<Health>("/api/admin/health"), refetchInterval: 30_000, enabled: can("admin.system") });
  if (!can("admin.system")) return <NotYours what="the health page" />;
  if (!q.data) return <Loading q={q} what="the health checks" />;
  const h = q.data;
  const order: Record<Level, number> = { bad: 0, warn: 1, ok: 2 };
  const checks = [...h.checks].sort((a, b) => order[a.level] - order[b.level]);
  const sizes = h.dbSizes;
  const peak = Math.max(1, ...sizes.map((s) => s.bytes));
  return (
    <div className="space-y-4">
      <section className="card flex flex-wrap items-center gap-x-6 gap-y-3 p-4">
        <div className="flex items-center gap-3">
          <span
            className={`grid h-10 w-10 place-items-center rounded-xl ${h.level === "ok" ? "bg-status-good/15 text-status-good" : h.level === "warn" ? "bg-status-warn/15 text-status-warn" : "bg-status-bad/15 text-status-bad"}`}
          >
            <Icon name={h.level === "ok" ? "check" : "alert"} className="h-5 w-5" />
          </span>
          <div>
            <div className="font-semibold">{h.level === "ok" ? "Everything's fine" : h.level === "warn" ? "Something needs a look" : "Something isn't working"}</div>
            <div className="text-xs text-fg-muted">Checked {ago(new Date(q.dataUpdatedAt).toISOString())}; again every 30 seconds.</div>
          </div>
        </div>
        <div className="flex flex-wrap gap-x-6 gap-y-1 text-sm sm:ml-auto">
          <span>
            <span className="text-fg-muted">Version </span>
            <span className="font-mono">{h.version}</span>
          </span>
          <span>
            <span className="text-fg-muted">Running since </span>
            {when(h.upSince)}
          </span>
        </div>
      </section>

      <Panel title="Checks">
        <ul className="divide-y divide-edge">
          {checks.map((c) => {
            const share = diskShare(c);
            return (
              <li key={c.id} className="flex flex-col gap-2 px-5 py-3 sm:flex-row sm:items-start sm:gap-4">
                <div className="w-full shrink-0 sm:w-28">
                  <Pill tone={LEVEL[c.level].tone} dot>
                    {LEVEL[c.level].label}
                  </Pill>
                </div>
                <div className="min-w-0 flex-1 space-y-1">
                  <div className="text-sm font-medium">{c.title}</div>
                  <div className="text-sm text-fg-secondary">{c.summary}</div>
                  {share !== null && (
                    <div className="max-w-sm pt-1">
                      <div className="h-2 w-full overflow-hidden rounded-full bg-surface-sunken" role="img" aria-label={`${100 - share}% used`}>
                        <div
                          className={`h-full rounded-full ${c.level === "bad" ? "bg-status-bad" : c.level === "warn" ? "bg-status-warn" : "bg-accent-teal"}`}
                          style={{ width: `${100 - share}%` }}
                        />
                      </div>
                      <div className="mt-0.5 text-xs text-fg-muted">{100 - share}% used</div>
                    </div>
                  )}
                  {c.todo && <div className="text-xs text-fg-muted">{c.todo}</div>}
                  {c.figures && c.figures.length > 0 && (
                    <dl className="flex flex-wrap gap-x-5 gap-y-1 pt-0.5 text-xs">
                      {c.figures.map((f) => (
                        <div key={f.label} className="flex gap-1.5">
                          <dt className="text-fg-muted">{f.label}</dt>
                          <dd className="tabular">{f.value}</dd>
                        </div>
                      ))}
                    </dl>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      </Panel>

      {sizes.length > 1 && (
        <Panel title="Database size" right={<span className="text-xs text-fg-muted">one reading a day, last {sizes.length} days</span>}>
          <div className="px-5 py-4">
            <div className="flex h-24 items-end gap-[2px]" role="img" aria-label={`Database size from ${bytes(sizes[0].bytes)} to ${bytes(sizes[sizes.length - 1].bytes)}`}>
              {sizes.map((s) => (
                <div key={s.day} className="group relative flex-1">
                  <div className="w-full rounded-t-[4px] bg-accent-teal/70 group-hover:bg-accent-teal" style={{ height: `${Math.max(2, (96 * s.bytes) / peak)}px` }} />
                  <span className="pointer-events-none absolute bottom-full left-1/2 z-10 mb-1 hidden -translate-x-1/2 whitespace-nowrap rounded-md border border-edge bg-surface-raised px-2 py-1 text-xs shadow group-hover:block">
                    {date(s.day)}: {bytes(s.bytes)}
                  </span>
                </div>
              ))}
            </div>
            <div className="mt-1 flex justify-between text-xs text-fg-muted">
              <span>{date(sizes[0].day)}</span>
              <span>{bytes(sizes[sizes.length - 1].bytes)} now</span>
            </div>
          </div>
        </Panel>
      )}
    </div>
  );
}

// ---------- Backups ----------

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
  folders: string[];
  serviceSeenAt: string | null;
  serviceRunning: boolean;
  lastOk: Run | null;
  overdue: boolean;
  warnings: string[];
  runs: Run[];
}
const RUN: Record<Run["status"], { label: string; tone: Tone }> = {
  requested: { label: "Asked for", tone: "muted" },
  running: { label: "Running", tone: "teal" },
  ok: { label: "Done", tone: "good" },
  failed: { label: "Failed", tone: "bad" },
};

export function BackupsTab() {
  const { can } = useSession();
  const act = useAdminAction();
  const q = useQuery({
    queryKey: ["admin", "backups"],
    queryFn: () => api<Backups>("/api/admin/backups"),
    enabled: can("admin.system"),
    // Faster while one is asked for or running, so it's seen to move.
    refetchInterval: (query) => (query.state.data?.runs.some((r) => r.status === "requested" || r.status === "running") ? 5_000 : 60_000),
  });
  const [every, setEvery] = useState<number | null>(null);
  const [keep, setKeep] = useState<number | null>(null);
  if (!can("admin.system")) return <NotYours what="backups" />;
  if (!q.data) return <Loading q={q} what="the backups" />;
  const b = q.data;
  const busy = b.runs.find((r) => r.status === "requested" || r.status === "running");
  const ok = b.lastOk;
  const okAt = ok ? (ok.finishedAt ?? ok.createdAt) : null;
  const e = every ?? b.everyHours;
  const k = keep ?? b.keepDays;
  const scheduleChanged = e !== b.everyHours || k !== b.keepDays;
  return (
    <div className="max-w-3xl space-y-4">
      <section className="card space-y-3 p-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="space-y-1">
            <h2 className="font-semibold">{ok && okAt ? `Last good backup ${ago(okAt)}` : "No good backup yet"}</h2>
            <p className="text-sm text-fg-muted">
              {ok && okAt
                ? `${when(okAt)}${ok.bytes ? `, ${bytes(ok.bytes)}` : ""}${ok.addedBytes ? ` (${bytes(ok.addedBytes)} new)` : ""}.`
                : "Once the backup service has run, the last good one shows here."}{" "}
              {b.encrypted === null ? "" : b.encrypted ? "Encrypted, with the app's files as well as the database." : "The database only, not encrypted."}
            </p>
            <div className="flex flex-wrap gap-1.5 pt-1">
              {b.serviceRunning ? (
                <Pill tone="good" dot>
                  Backup service running
                </Pill>
              ) : (
                <Pill tone="bad" dot>
                  {b.serviceSeenAt ? `Backup service last seen ${ago(b.serviceSeenAt)}` : "Backup service never seen"}
                </Pill>
              )}
              {b.encrypted !== null && <Pill tone={b.encrypted ? "good" : "warn"}>{b.encrypted ? "Encrypted" : "Not encrypted"}</Pill>}
              {b.overdue && ok && <Pill tone="warn">Overdue</Pill>}
            </div>
          </div>
          <button
            type="button"
            className="btn-primary btn-sm"
            disabled={!!busy}
            onClick={() => void act(() => api("/api/admin/backups", { method: "POST" }), "Backup asked for: the backup service starts it within a minute")}
          >
            {busy ? (busy.status === "running" ? "Backing up…" : "Waiting for the service…") : "Back up now"}
          </button>
        </div>
        {b.warnings.length > 0 && (
          <ul className="space-y-1.5">
            {b.warnings.map((w) => (
              <li key={w} className="flex items-start gap-2 rounded-lg bg-status-warn/10 px-3 py-2 text-sm">
                <Icon name="alert" className="mt-0.5 h-4 w-4 shrink-0 text-status-warn" />
                <span>{w}</span>
              </li>
            ))}
          </ul>
        )}
      </section>

      <Panel title="Recent backups">
        {b.runs.length === 0 ? (
          <p className="px-5 py-4 text-sm text-fg-muted">None yet.</p>
        ) : (
          <ul className="divide-y divide-edge">
            {b.runs.map((r) => {
              const took = r.startedAt && r.finishedAt ? new Date(r.finishedAt).getTime() - new Date(r.startedAt).getTime() : null;
              return (
                <li key={r.id} className="flex flex-col gap-1 px-5 py-3 sm:flex-row sm:items-center sm:gap-4">
                  <div className="w-24 shrink-0">
                    <Pill tone={RUN[r.status].tone} dot>
                      {RUN[r.status].label}
                    </Pill>
                  </div>
                  <div className="min-w-0 flex-1 text-sm">
                    <div>
                      {when(r.startedAt ?? r.createdAt)}
                      {r.by && <span className="text-fg-muted"> · asked for by {r.by}</span>}
                    </div>
                    {r.error && <div className="text-xs text-status-bad">{r.error}</div>}
                    {(r.snapshot || r.file) && <div className="truncate font-mono text-xs text-fg-muted">{r.snapshot ?? r.file}</div>}
                  </div>
                  <div className="flex shrink-0 gap-4 text-xs text-fg-muted tabular sm:text-right">
                    {took !== null && <span>{span(took)}</span>}
                    {r.bytes ? <span>{bytes(r.bytes)}</span> : null}
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </Panel>

      <section className="card space-y-3 p-4">
        <h2 className="font-semibold">Schedule</h2>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Back up every" hint="1 to 168 hours">
            <div className="flex items-center gap-2">
              <input type="number" className="input input-sm w-24" min={1} max={168} value={e} onChange={(ev) => setEvery(Math.max(1, Math.min(168, Number(ev.target.value) || 1)))} />
              <span className="text-sm text-fg-muted">hours</span>
            </div>
          </Field>
          <Field label="Keep backups for" hint="Older ones are removed after each new one">
            <div className="flex items-center gap-2">
              <input type="number" className="input input-sm w-24" min={1} max={3650} value={k} onChange={(ev) => setKeep(Math.max(1, Math.min(3650, Number(ev.target.value) || 1)))} />
              <span className="text-sm text-fg-muted">days</span>
            </div>
          </Field>
        </div>
        <div className="flex justify-end">
          <button
            type="button"
            className="btn-ghost btn-sm"
            disabled={!scheduleChanged}
            onClick={() =>
              void act(async () => {
                await api("/api/admin/backups/settings", { method: "PUT", json: { everyHours: e, keepDays: k } });
                setEvery(null);
                setKeep(null);
              }, "Schedule saved")
            }
          >
            Save schedule
          </button>
        </div>
      </section>

      <Note title="Putting a backup back">
        Restoring replaces everything in the database with the backup, so it's done on the server, not from here. Turn on maintenance mode, stop the app, then run{" "}
        <span className="font-mono">backup restore</span> with the tools container. docs/RESTORE.md in the source has each step, and how to practise on a copy first.
      </Note>
    </div>
  );
}

// ---------- Maintenance ----------

interface Maintenance {
  on: boolean;
  message: string;
  since: string | null;
}

export function MaintenanceTab() {
  const { can, session } = useSession();
  const act = useAdminAction();
  const m = session?.maintenance ?? null;
  const [message, setMessage] = useState<string | null>(null);
  if (!can("admin.system")) return <NotYours what="maintenance mode" />;
  const on = !!m;
  const text = message ?? m?.message ?? "";
  const put = (next: boolean, msg: string) =>
    act(async () => {
      await api<Maintenance>("/api/admin/maintenance", { method: "PUT", json: { on: next, message: msg } });
      setMessage(null);
    }, next ? (on ? "Message saved" : "Maintenance mode on") : "Maintenance mode off");
  return (
    <div className="max-w-3xl space-y-4">
      <section className="card space-y-4 p-4">
        <div className="flex items-start justify-between gap-4">
          <div className="space-y-1">
            <h2 className="font-semibold">Maintenance mode</h2>
            <p className="text-sm text-fg-muted">
              {on && m?.since ? `On since ${when(m.since)}.` : "Off."} While it's on, everyone but admins can look around but not change anything, and a banner says why.
              Printers keep printing, and the server keeps watching them and finishing imports and slicing already under way.
            </p>
          </div>
          <Switch on={on} label="Maintenance mode" onChange={(v) => void put(v, text)} />
        </div>
        <Field label="Message for everyone" hint={on ? "Shown in the banner and when a change is held. Up to 300 characters." : "Shown once it's on. Up to 300 characters."}>
          <textarea
            className="input min-h-[80px] py-2"
            maxLength={300}
            value={text}
            placeholder="For example: moving to a new server, back by 6 pm"
            onChange={(e) => setMessage(e.target.value)}
          />
        </Field>
        {on && message !== null && message !== m?.message && (
          <div className="flex justify-end">
            <button type="button" className="btn-ghost btn-sm" onClick={() => void put(true, text)}>
              Save message
            </button>
          </div>
        )}
      </section>
      <Note title="Before a restore or a move">
        Turn this on first, so nobody makes changes that the restore would throw away. Admins can still change things, so be careful what you do while it's on.
      </Note>
    </div>
  );
}
