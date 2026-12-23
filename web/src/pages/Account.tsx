import { BambuAccount } from "../components/BambuAccount.tsx";
import { AlertsSettings } from "../components/AlertsSettings.tsx";
import { HandsOnSettings } from "../components/HandsOnSettings.tsx";
import { HowYouPrint } from "../components/HowYouPrint.tsx";
import { PowerSettings } from "../components/PowerSettings.tsx";
import { Relays } from "../components/Relays.tsx";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Link } from "react-router-dom";
import { Bar, Loading, Spinner } from "../components/bits.tsx";
import { api, PLAN_BLURBS, type AccountPlan } from "../lib/api.ts";
import { seesAdmin, useSession } from "../lib/session.tsx";
import { useTheme, type Theme } from "../lib/theme.ts";
import { PageHead, Pill, SettingsCard } from "../components/ui.tsx";
import { useToast } from "../lib/toast.tsx";
import { BRAND, supportLine } from "../lib/brand.ts";
import { ago } from "../lib/format.ts";
import { useAsk } from "../components/dialog.tsx";

/**
 * Settings: you, across projects (PARSEC-REQ-020, PARSEC-REQ-021): how you sign in, how Parsec looks, your storage,
 * API tokens and invites, with a section list (PARSEC-T-16.7). Printers have their own page now.
 */
export default function Account() {
  const { session, signedIn, loading, can, caps } = useSession();
  if (loading) return <Spinner />;
  if (!signedIn || !session) return <p className="text-sm text-fg-muted">Sign in to see your settings.</p>;
  const sections: [string, string][] = [
    ["security", "Sign-in & security"],
    ["appearance", "Appearance"],
    ...(session.plan ? ([["plan", "Plan"]] as [string, string][]) : []),
    ["printers", "Printers"],
    ...(can("printers.manage") && caps.bambuCloud ? ([["bambu", "Bambu account"]] as [string, string][]) : []),
    ...(can("printers.manage") && caps.relay ? ([["relays", "Relays"]] as [string, string][]) : []),
    ["alerts", "Alerts"],
    ["hands-on", "Hands-on hours"],
    ["electricity", "Electricity"],
    ["storage", "Storage"],
    ["api", "API & Claude"],
    ["data", "Your data"],
    ...(seesAdmin(can) ? ([["admin", "Admin"]] as [string, string][]) : []),
  ];
  return (
    <div className="space-y-6">
      <PageHead title="Settings" sub={`Signed in as ${session.user?.email}. How you sign in, how ${BRAND.name} looks, and how it connects to printers and Claude.`} />
      <div className="grid items-start gap-6 lg:grid-cols-[200px_minmax(0,1fr)]">
        <nav className="sticky top-20 hidden space-y-0.5 lg:block" aria-label="Settings sections">
          {sections.map(([id, label]) => (
            <a key={id} href={`#${id}`} className="block rounded-md px-3 py-1.5 text-sm text-fg-secondary hover:bg-surface-sunken hover:text-fg">
              {label}
            </a>
          ))}
        </nav>
        <div className="max-w-3xl space-y-5">
          <Security />
          <Appearance />
          {session.plan && <PlanCard plan={session.plan} />}
          <section id="printers" className="card scroll-mt-20 flex flex-wrap items-center gap-3 p-4">
            <div className="min-w-0 flex-1">
              <h2 className="text-base font-semibold">Printers</h2>
              <p className="text-sm text-fg-muted">Add, rename and remove printers{caps.lan || caps.bambuCloud || caps.relay ? ", and set up live status," : ""} on the Printers page.</p>
            </div>
            <Link className="btn-ghost" to="/printers">
              Open Printers
            </Link>
          </section>
          {can("printers.manage") && caps.bambuCloud && <BambuAccount />}
          {can("printers.manage") && caps.relay && <Relays />}
          <AlertsSettings />
          <SettingsCard id="print" title="How you print" note="Just for you. The other way stays in every plate's menu">
            <HowYouPrint />
          </SettingsCard>
          <HandsOnSettings />
          <PowerSettings />
          <Storage />
          <ApiAccess />
          <YourData />
          {seesAdmin(can) && (
            <section id="admin" className="card scroll-mt-20 flex flex-wrap items-center gap-3 p-4">
              <div className="min-w-0 flex-1">
                <h2 className="text-base font-semibold">Admin</h2>
                <p className="text-sm text-fg-muted">People, roles and groups, the audit log, security rules, health and backups are in the admin panel.</p>
              </div>
              <Link className="btn-ghost" to="/admin">
                Open Admin
              </Link>
            </section>
          )}
        </div>
      </div>
    </div>
  );
}

/** Dark (the default), Light, or Auto to follow the system (PARSEC-T-16.1). */
function Appearance() {
  const [theme, setTheme] = useTheme();
  const opts: { id: Theme; label: string; sub: string; a: string; b: string }[] = [
    { id: "dark", label: "Dark", sub: "The default", a: "#121212", b: "#1B1B1B" },
    { id: "light", label: "Light", sub: "", a: "#F5F5F5", b: "#FFFFFF" },
    { id: "auto", label: "Auto", sub: "Follows your system", a: "split", b: "" },
  ];
  return (
    <section id="appearance" className="card scroll-mt-20 space-y-3 p-4">
      <h2 className="text-base font-semibold">Appearance</h2>
      <div className="grid gap-3 sm:grid-cols-3" role="radiogroup" aria-label="Theme">
        {opts.map((o) => (
          <button
            key={o.id}
            role="radio"
            aria-checked={theme === o.id}
            onClick={() => setTheme(o.id)}
            className={`space-y-2 rounded-xl border p-2.5 text-left ${theme === o.id ? "border-accent-teal bg-accent-teal/10 ring-1 ring-accent-teal" : "border-edge hover:border-edge-strong"}`}
          >
            <span className="relative block h-16 overflow-hidden rounded-md border border-black/20" style={{ background: o.a === "split" ? "linear-gradient(90deg, #121212 50%, #F5F5F5 50%)" : o.a }}>
              {o.b && (
                <>
                  <span className="absolute inset-y-0 left-0 w-1/5" style={{ background: o.b }} />
                  <span className="absolute left-1/3 right-3 top-4 h-6 rounded" style={{ background: o.b }} />
                </>
              )}
            </span>
            <span className="block text-sm font-medium">{o.label}</span>
            {o.sub && <span className="block text-xs text-fg-muted">{o.sub}</span>}
          </button>
        ))}
      </div>
      <p className="text-xs text-fg-muted">Saved in this browser.</p>
    </section>
  );
}

function Security() {
  const { session, hosted } = useSession();
  const s = session!;
  return (
    <section id="security" className="card scroll-mt-20 space-y-4 p-4">
      <h2 className="text-base font-semibold">Sign-in &amp; security</h2>
      <YourName />
      {s.role && (
        <p className="text-sm">
          Your role: <b>{s.roleName ?? s.role}</b>{" "}
          <span className="text-fg-muted">
            · {s.permissions?.length ?? 0} permissions{seesAdmin((p) => s.permissions?.includes(p) ?? false) ? ", admin included" : ""}
          </span>
        </p>
      )}
      {s.hasPassword && (
        <>
          <TwoStep />
          <PasswordForm />
        </>
      )}
      {/* D3 Auth is this install's own sign-in: hosted shows it only once it's set up (PARSEC-T-24.2). */}
      {(!hosted || s.oidcAvailable || s.d3AuthLinked) && (
        <div className="text-sm">
          Sign in with D3 Auth:{" "}
          {s.d3AuthLinked ? (
            <b className="text-status-good">linked</b>
          ) : s.oidcAvailable ? (
            <a className="font-semibold text-accent-teal" href="/auth/oidc/start?link=1">
              Link my D3 Auth account
            </a>
          ) : (
            <span className="text-fg-muted">not set up yet (the client has to be registered in the D3 Auth console)</span>
          )}
        </div>
      )}
      <MySessions />
    </section>
  );
}

/** The name people see instead of your email (PARSEC-T-34.6). */
function YourName() {
  const { session } = useSession();
  const qc = useQueryClient();
  const toast = useToast();
  const [name, setName] = useState(session?.user?.displayName ?? "");
  const changed = name.trim() !== (session?.user?.displayName ?? "");
  return (
    <form
      className="flex flex-wrap items-end gap-2"
      onSubmit={async (e) => {
        e.preventDefault();
        try {
          await api("/api/me", { method: "PATCH", json: { displayName: name.trim() } });
          toast({ text: "Name saved", tone: "good" });
          void qc.invalidateQueries({ queryKey: ["session"] });
        } catch (err) {
          toast({ text: (err as Error).message, tone: "bad" });
        }
      }}
    >
      <label className="min-w-0 flex-1 basis-56 space-y-1 text-sm">
        <span className="text-fg-muted">Your name</span>
        <input className="input w-full" value={name} maxLength={80} placeholder={session?.user?.email} onChange={(e) => setName(e.target.value)} />
      </label>
      <button className="btn-ghost" disabled={!changed}>
        Save name
      </button>
    </form>
  );
}

/** Two-step sign-in with an authenticator app (TOTP): set up, or replaced with a new one. */
export function TwoStep({ onDone }: { onDone?: () => void }) {
  const { session } = useSession();
  const qc = useQueryClient();
  const toast = useToast();
  const [enrol, setEnrol] = useState<{ secret: string; qr: string } | null>(null);
  const [code, setCode] = useState("");
  const on = session?.totpEnrolled;
  return (
    <div className="space-y-3">
      <div className="text-sm">
        Two-step sign-in (authenticator app): <b className={on ? "text-status-good" : "text-status-warn"}>{on ? "on" : "off"}</b>
      </div>
      {!enrol ? (
        <button
          className={on ? "btn-ghost" : "btn-primary"}
          onClick={async () => {
            try {
              setEnrol(await api("/api/auth/totp/enrol", { method: "POST" }));
            } catch (err) {
              toast({ text: (err as Error).message, tone: "bad" });
            }
          }}
        >
          {on ? "Replace authenticator" : "Set up an authenticator"}
        </button>
      ) : (
        <form
          className="space-y-3"
          onSubmit={async (e) => {
            e.preventDefault();
            try {
              await api("/api/auth/totp/confirm", { method: "POST", json: { code } });
              toast({ text: "Two-step sign-in is on. You'll need a code next time you sign in.", tone: "good" });
              setEnrol(null);
              await qc.invalidateQueries();
              onDone?.();
            } catch (err) {
              toast({ text: (err as Error).message, tone: "bad" });
            }
          }}
        >
          <p className="text-sm text-fg-secondary">Scan this with an authenticator app (1Password, Google Authenticator, Authy…), then type the 6-digit code it shows.</p>
          <img src={enrol.qr} alt="QR code for your authenticator app" className="rounded-xl bg-white p-2" width={220} height={220} />
          <p className="break-all font-mono text-xs text-fg-muted">{enrol.secret}</p>
          <div className="flex flex-wrap gap-2">
            <input className="input max-w-[12rem] font-mono" inputMode="numeric" autoComplete="one-time-code" placeholder="6-digit code" aria-label="The 6-digit code" value={code} onChange={(e) => setCode(e.target.value)} />
            <button className="btn-primary">Turn on</button>
            <button type="button" className="btn-quiet" onClick={() => setEnrol(null)}>
              Not now
            </button>
          </div>
          {on && <p className="text-xs text-fg-muted">Your old authenticator keeps working until you confirm the new one.</p>}
        </form>
      )}
    </div>
  );
}

interface MySession {
  id: string;
  method: "password" | "oidc";
  ip: string | null;
  userAgent: string | null;
  createdAt: string;
  lastSeenAt: string;
  expiresAt: string;
  current: boolean;
}

/** Where you're signed in, and ending any of it (PARSEC-T-34.3). */
function MySessions() {
  const q = useQuery({ queryKey: ["me", "sessions"], queryFn: () => api<{ sessions: MySession[] }>("/api/me/sessions") });
  const qc = useQueryClient();
  const toast = useToast();
  const { confirm } = useAsk();
  const run = (fn: () => Promise<unknown>, done: string) =>
    fn().then(
      () => {
        toast({ text: done, tone: "good" });
        void qc.invalidateQueries();
      },
      (e: Error) => toast({ text: e.message, tone: "bad" }),
    );
  const others = (q.data?.sessions ?? []).filter((x) => !x.current);
  const [all, setAll] = useState(false);
  const sorted = [...(q.data?.sessions ?? [])].sort((a, b) => Number(b.current) - Number(a.current));
  const shown = all ? sorted : sorted.slice(0, 5);
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-2">
        <h3 className="flex-1 text-sm font-semibold">Where you're signed in</h3>
        {others.length > 0 && (
          <button
            className="btn-ghost btn-sm"
            onClick={async () => {
              if (await confirm({ title: `Sign out ${others.length} other ${others.length === 1 ? "session" : "sessions"}?`, body: "Every other browser and device signs in again. This one stays.", action: "Sign them out" }))
                void run(() => api("/api/me/sessions/end-others", { method: "POST" }), "Other sessions signed out");
            }}
          >
            Sign out everywhere else
          </button>
        )}
      </div>
      {!q.data ? (
        <Loading inline q={q} what="your sessions" />
      ) : (
        <ul className="divide-y divide-edge rounded-xl border border-edge">
          {shown.map((x) => (
            <li key={x.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2 text-sm">
              <span className="min-w-0 flex-1">
                <span className="font-medium">{deviceOf(x.userAgent)}</span> {x.current && <Pill tone="teal">This one</Pill>}
                <span className="block text-xs text-fg-muted">
                  {x.method === "oidc" ? "D3 Auth" : "Password"}
                  {x.ip ? ` · ${x.ip}` : ""} · signed in {ago(x.createdAt)} · seen {ago(x.lastSeenAt)}
                </span>
              </span>
              {!x.current && (
                <button className="btn-quiet btn-sm" onClick={() => void run(() => api(`/api/me/sessions/${x.id}`, { method: "DELETE" }), "Signed out there")}>
                  Sign out
                </button>
              )}
            </li>
          ))}
          {sorted.length > shown.length && (
            <li>
              <button className="w-full px-3 py-2 text-left text-sm text-accent-teal hover:underline" onClick={() => setAll(true)}>
                Show all {sorted.length}
              </button>
            </li>
          )}
        </ul>
      )}
    </div>
  );
}

/** "Firefox on macOS" from a user agent. */
const deviceOf = (ua: string | null) => {
  if (!ua) return "Unknown device";
  const browser = /Edg\//.test(ua) ? "Edge" : /Firefox\//.test(ua) ? "Firefox" : /Chrome\//.test(ua) ? "Chrome" : /Safari\//.test(ua) ? "Safari" : /curl|node|python/i.test(ua) ? "A script" : "A browser";
  const os = /iPhone|iPad/.test(ua) ? "iOS" : /Android/.test(ua) ? "Android" : /Mac OS X/.test(ua) ? "macOS" : /Windows/.test(ua) ? "Windows" : /Linux/.test(ua) ? "Linux" : "";
  return os ? `${browser} on ${os}` : browser;
};

/** Everything of yours, as a file to keep or take to another install (PARSEC-T-36.5). */
function YourData() {
  return (
    <section id="data" className="card scroll-mt-20 flex flex-wrap items-center gap-3 p-4">
      <div className="min-w-0 flex-1">
        <h2 className="text-base font-semibold">Your data</h2>
        <p className="text-sm text-fg-muted">A zip of your account, printers, shelf and every project you own. Each project inside can be imported on its own, here or on another {BRAND.name}.</p>
      </div>
      <a className="btn-ghost" href="/api/me/export" download>
        Download my data
      </a>
    </section>
  );
}

function PasswordForm() {
  const toast = useToast();
  const min = useSession().session?.passwordMin ?? 12;
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  return (
    <form
      className="grid gap-2 sm:grid-cols-[1fr_1fr_auto]"
      onSubmit={async (e) => {
        e.preventDefault();
        try {
          await api("/api/auth/password", { method: "POST", json: { current, next } });
          toast({ text: "Password changed. Other sessions were signed out.", tone: "good" });
          setCurrent("");
          setNext("");
        } catch (err) {
          toast({ text: (err as Error).message, tone: "bad" });
        }
      }}
    >
      <input className="input" type="password" autoComplete="current-password" placeholder="Current password" value={current} onChange={(e) => setCurrent(e.target.value)} required />
      <input className="input" type="password" autoComplete="new-password" placeholder={`New password (${min}+ characters)`} minLength={min} value={next} onChange={(e) => setNext(e.target.value)} required />
      <button className="btn-ghost">Change password</button>
    </form>
  );
}

/** Two ways to add a printer (PARSEC-T-21.5). */
/** Your plan on hosted Parsec (PARSEC-T-23.2). Changed by whoever runs the server, until billing. */
function PlanCard({ plan }: { plan: AccountPlan }) {
  return (
    <section id="plan" className="card scroll-mt-20 space-y-1.5 p-4">
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="text-base font-semibold">Plan</h2>
        <Pill tone={plan.plan === "farm" ? "teal" : "muted"}>{plan.name}</Pill>
        {plan.plan === "farm" && (
          <span className="text-sm text-fg-muted tabular">
            {plan.live} of {plan.printers} printers live
          </span>
        )}
      </div>
      <p className="text-sm text-fg-secondary">{PLAN_BLURBS[plan.plan]}</p>
      {plan.plan === "basic" && <p className="text-sm text-fg-muted">Farm adds live printers through a {BRAND.name} relay: status, sending plates, controls and history.</p>}
      <p className="text-xs text-fg-muted">To change your plan, {supportLine()}.</p>
    </section>
  );
}


const gb = (b: number) => (b >= 1 << 30 ? `${(b / (1 << 30)).toFixed(1)} GB` : `${(b / (1 << 20)).toFixed(0)} MB`);

function Storage() {
  const q = useQuery({ queryKey: ["storage"], queryFn: () => api<{ quota: number; used: number; projects: { id: number; name: string; bytes: number }[] }>("/api/me/storage") });
  if (!q.data) return null;
  return (
    <section id="storage" className="card scroll-mt-20 space-y-2 p-4 text-sm">
      <h2 className="text-base font-semibold">Storage</h2>
      <div className="flex justify-between tabular">
        <span>Uploaded files in projects you own</span>
        <span>
          {gb(q.data.used)} of {gb(q.data.quota)}
        </span>
      </div>
      <Bar value={q.data.used} of={q.data.quota} />
      <p className="text-xs text-fg-muted">STL uploads count against this; renders and 3MFs {BRAND.name} makes don't.</p>
    </section>
  );
}

interface ApiToken {
  id: number;
  name: string;
  prefix: string;
  scope: "read" | "write";
  createdAt: string;
  lastUsedAt: string | null;
  expiresAt: string | null;
}

const day = (s: string) => new Date(s).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" });

/** Copy text to the clipboard, saying so; selects nothing on failure, the field stays there to copy by hand. */
function CopyField({ value, label }: { value: string; label: string }) {
  const [done, setDone] = useState(false);
  return (
    <div className="flex gap-2">
      <input className="input input-sm min-w-0 flex-1 font-mono text-xs" readOnly value={value} aria-label={label} onFocus={(e) => e.target.select()} />
      <button
        className="btn-ghost btn-sm shrink-0"
        onClick={() =>
          navigator.clipboard.writeText(value).then(
            () => (setDone(true), setTimeout(() => setDone(false), 1500)),
            () => setDone(false),
          )
        }
      >
        {done ? "Copied" : "Copy"}
      </button>
    </div>
  );
}

/**
 * API tokens and the MCP endpoint (PARSEC-P-12): for scripts, and for Claude to add models to projects. Tokens act as
 * you, through your project roles, but never reach sign-in, tokens, invites, members or printer access codes.
 */
function ApiAccess() {
  const qc = useQueryClient();
  const toast = useToast();
  const tokens = useQuery({ queryKey: ["tokens"], queryFn: () => api<ApiToken[]>("/api/me/tokens") });
  const [name, setName] = useState("Claude");
  const [scope, setScope] = useState<"write" | "read">("write");
  const [days, setDays] = useState<number | null>(null);
  const [fresh, setFresh] = useState<{ name: string; token: string } | null>(null);
  const make = useMutation({
    mutationFn: () => api<ApiToken & { token: string }>("/api/me/tokens", { method: "POST", json: { name: name.trim(), scope, days } }),
    onSuccess: (t) => {
      setFresh({ name: t.name, token: t.token });
      void qc.invalidateQueries({ queryKey: ["tokens"] });
    },
    onError: (e) => toast({ text: (e as Error).message, tone: "bad" }),
  });
  const revoke = useMutation({
    mutationFn: (id: number) => api(`/api/me/tokens/${id}`, { method: "DELETE" }),
    onSuccess: () => (toast({ text: "Token revoked", tone: "good" }), qc.invalidateQueries({ queryKey: ["tokens"] })),
    onError: (e) => toast({ text: (e as Error).message, tone: "bad" }),
  });
  const { can } = useSession();
  const allowed = can("tokens.create");
  const origin = window.location.origin;
  const mcp = `claude mcp add --transport http parsec ${origin}/mcp --header "Authorization: Bearer ${fresh?.token ?? "$PARSEC_TOKEN"}"`;
  return (
    <section id="api" className="card scroll-mt-20 space-y-3 p-4">
      <div>
        <h2 className="text-base font-semibold">API and Claude</h2>
        <p className="text-sm text-fg-muted">
          A token lets a script, or Claude through {BRAND.name}'s MCP endpoint, work in your projects as you: upload and import models, review and commit them, and read queues, time and filament. It can't change your password, make tokens, invite people or see printer access codes.
        </p>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <input className="input input-sm min-w-0 flex-1" value={name} onChange={(e) => setName(e.target.value)} maxLength={60} aria-label="Token name" placeholder="What it's for" />
        <select className="input input-sm w-auto" value={scope} onChange={(e) => setScope(e.target.value as "write" | "read")} aria-label="What it can do">
          <option value="write">Read and change</option>
          <option value="read">Read only</option>
        </select>
        <select className="input input-sm w-auto" value={days ?? ""} onChange={(e) => setDays(e.target.value ? Number(e.target.value) : null)} aria-label="Expires">
          <option value="">Never expires</option>
          <option value="30">30 days</option>
          <option value="90">90 days</option>
          <option value="365">A year</option>
        </select>
        <button className="btn-primary btn-sm" disabled={!allowed || !name.trim() || make.isPending} onClick={() => make.mutate()}>
          Make token
        </button>
      </div>
      {!allowed && <p className="text-xs text-fg-muted">Your role can't make tokens. Ask an admin if you need one.</p>}
      {fresh && (
        <div className="space-y-2 rounded-xl border border-status-warn/50 bg-status-warn/5 p-3 text-sm">
          <p>
            <b>{fresh.name}</b>: copy it now. {BRAND.name} keeps only a fingerprint, so it can't show it again.
          </p>
          <CopyField value={fresh.token} label="New token" />
        </div>
      )}
      <div className="space-y-1 text-sm">
        <p className="font-semibold">Connect Claude Code</p>
        <p className="text-xs text-fg-muted">Run this once in a terminal{fresh ? "" : " (with your token in $PARSEC_TOKEN)"}. Then ask Claude to add a model to a project; it uploads the file you downloaded and shows you the plan before anything is queued.</p>
        <CopyField value={mcp} label="Claude Code setup command" />
        <p className="text-xs text-fg-muted">
          Scripts: send <code className="font-mono">Authorization: Bearer …</code> to any <code className="font-mono">/api</code> route. The reference is in the repo at docs/API.md.
        </p>
      </div>
      {tokens.data && tokens.data.length > 0 && (
        <ul className="divide-y divide-edge rounded-xl border border-edge text-sm">
          {tokens.data.map((t) => (
            <li key={t.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2">
              <span className="font-semibold">{t.name}</span>
              <span className="font-mono text-xs text-fg-muted">{t.prefix}…</span>
              <span className="chip">{t.scope === "write" ? "Read and change" : "Read only"}</span>
              <span className="text-xs text-fg-muted">
                {t.lastUsedAt ? `used ${day(t.lastUsedAt)}` : "never used"}
                {t.expiresAt && ` · expires ${day(t.expiresAt)}`}
              </span>
              <button className="btn-ghost btn-sm ml-auto text-status-bad" disabled={revoke.isPending} onClick={() => revoke.mutate(t.id)}>
                Revoke
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

/** An invite to start projects of one's own: a Maker, in at once (PARSEC-REQ-020). Lives in the admin panel. */
