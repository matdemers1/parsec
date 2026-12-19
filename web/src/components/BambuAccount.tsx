import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState, type FormEvent } from "react";
import { api, ApiError } from "../lib/api.ts";
import { solveCaptcha, type CaptchaChallenge, type CaptchaSolution } from "../lib/geetest.ts";
import { ago, date } from "../lib/format.ts";
import { useToast } from "../lib/toast.tsx";
import { Pill, Segmented } from "./ui.tsx";
import { BRAND } from "../lib/brand.ts";

/**
 * Settings → Bambu account (PARSEC-T-21.3): sign in to Bambu inside Parsec so it can watch printers through Bambu's
 * cloud. The password goes to Bambu once and isn't kept; Parsec keeps the sign-in Bambu hands back (about 90 days).
 */

type Region = "global" | "cn";
interface Account {
  linked: true;
  id: number;
  email: string;
  region: Region;
  mqttUser: string | null;
  status: "linked" | "needs_signin" | "error";
  lastError: string | null;
  linkedAt: string;
  expiresAt: string | null;
  lastCheckedAt: string | null;
}
interface State {
  account: Account | null;
  pending: { step: "code" | "tfa"; email: string; region: Region } | null;
}
interface Device {
  serial: string;
  name: string;
  online: boolean;
  printStatus: string | null;
  modelCode: string | null;
  productName: string | null;
  nozzle: number | null;
  /** Parsec's model for it, when known. */
  libraryKey: string | null;
  attached: { id: number; name: string; using: boolean } | null;
  /** One of your printers with the same serial (on the LAN today). */
  sameSerial: { id: number; name: string } | null;
}

const KEY = ["bambu", "account"];

/** `embedded`: inside Printers → Add a printer, without its own card. */
export function BambuAccount({ embedded = false }: { embedded?: boolean }) {
  const q = useQuery({ queryKey: KEY, queryFn: () => api<State>("/api/bambu") });
  const [relink, setRelink] = useState(false);
  const s = q.data;
  const showForm = s && !s.pending && (!s.account || relink || s.account.status === "needs_signin");
  return (
    <section id={embedded ? undefined : "bambu"} className={embedded ? "space-y-3" : "card scroll-mt-20 space-y-3 p-4"}>
      <div className="flex flex-wrap items-center gap-2">
        {embedded ? <h3 className="flex-1 text-sm font-semibold">Your Bambu account</h3> : <h2 className="flex-1 text-base font-semibold">Bambu account</h2>}
        {s?.account && <StatusPill a={s.account} />}
      </div>
      <p className="text-sm text-fg-muted">
        Link your Bambu account and {BRAND.name} can watch your printers through Bambu's cloud, wherever they are. No LAN Only or Developer Mode needed. Bambu doesn't let other apps control
        printers over the cloud, so they're watch-only: you start prints from Bambu Studio or Handy.
      </p>
      {q.isLoading && <p className="text-sm text-fg-muted">Loading…</p>}
      {s?.account && !relink && <Linked a={s.account} onRelink={() => setRelink(true)} />}
      {s?.pending && <CodeStep pending={s.pending} />}
      {showForm && <SignInArea key={`${s.account?.email ?? "new"}-${s.account?.status ?? ""}`} email={s.account?.email} region={s.account?.region} onCancel={relink ? () => setRelink(false) : undefined} onDone={() => setRelink(false)} />}
    </section>
  );
}

/**
 * Bambu's robot check (PARSEC-T-21.8): the person clicks, GeeTest draws it, they solve it, and we hand `onSolved` the
 * result to send on to Bambu. It opens on a click, never on its own — so a rejected pass can't spin into a loop.
 */
function RobotCheck({ challenge, onSolved, onError }: { challenge: CaptchaChallenge; onSolved: (s: CaptchaSolution) => void; onError: (message: string) => void }) {
  const [busy, setBusy] = useState(false);
  const run = async () => {
    setBusy(true);
    try {
      onSolved(await solveCaptcha(challenge));
    } catch (e) {
      if ((e as Error).message !== "closed") onError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="rounded-lg border border-accent-teal/40 bg-accent-teal/10 px-3 py-2.5 text-sm">
      <p className="mb-2">Bambu wants a quick robot check to confirm it's really you. It opens in a small window — solve it and {BRAND.name} finishes signing you in.</p>
      <button type="button" className="btn-primary min-h-[32px] px-3 text-sm" disabled={busy} onClick={() => void run()}>
        {busy ? "Opening the check…" : "Do the robot check"}
      </button>
    </div>
  );
}

function StatusPill({ a }: { a: Account }) {
  if (a.status === "needs_signin") return <Pill tone="warn" dot>Sign in again</Pill>;
  if (a.status === "error") return <Pill tone="bad" dot>Problem</Pill>;
  const soon = a.expiresAt && Date.parse(a.expiresAt) - Date.now() < 7 * 86_400_000;
  return soon ? <Pill tone="warn" dot>Expires soon</Pill> : <Pill tone="good" dot>Linked</Pill>;
}

/** The two ways to link: sign in here, or paste a token. The token way is the reliable one when Bambu's robot check keeps blocking. */
function SignInArea({ email, region, onCancel, onDone }: { email?: string; region?: Region; onCancel?: () => void; onDone: () => void }) {
  const [method, setMethod] = useState<"here" | "token">("here");
  return (
    <div className="space-y-3">
      <Segmented
        label="How to link your Bambu account"
        value={method}
        onChange={setMethod}
        options={[
          { id: "here", label: "Sign in here" },
          { id: "token", label: "Paste a token" },
        ]}
      />
      {method === "here" ? (
        <SignInForm email={email} region={region} onToken={() => setMethod("token")} onCancel={onCancel} onDone={onDone} />
      ) : (
        <TokenForm email={email} region={region} onCancel={onCancel} onDone={onDone} />
      )}
    </div>
  );
}

function SignInForm({ email: initial, region: initialRegion, onToken, onCancel, onDone }: { email?: string; region?: Region; onToken?: () => void; onCancel?: () => void; onDone: () => void }) {
  const qc = useQueryClient();
  const [email, setEmail] = useState(initial ?? "");
  const [password, setPassword] = useState("");
  const [region, setRegion] = useState<Region>(initialRegion ?? "global");
  const [error, setError] = useState<string | null>(null);
  const [captcha, setCaptcha] = useState<CaptchaChallenge | null>(null);
  const go = useMutation({
    mutationFn: (solution?: CaptchaSolution) =>
      api<{ next: string; captcha?: CaptchaChallenge }>("/api/bambu/signin", { method: "POST", json: { email, password: password || undefined, region, captcha: solution } }),
    onSuccess: (r, solution) => {
      if (r.next === "captcha" && r.captcha) {
        setCaptcha(r.captcha);
        setError(solution ? "That didn't satisfy Bambu's robot check. Do the check again." : null);
        return;
      }
      setCaptcha(null);
      setPassword("");
      setError(null);
      if (r.next === "linked") onDone();
      void qc.invalidateQueries({ queryKey: ["bambu"] });
    },
    onError: (e) => setError((e as Error).message),
  });
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (go.isPending) return;
    setError(null);
    setCaptcha(null);
    go.mutate(undefined);
  };
  return (
    <form className="space-y-3" onSubmit={submit}>
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="block space-y-1">
          <span className="text-sm font-medium">Bambu email</span>
          <input className="input" type="email" autoComplete="off" required value={email} onChange={(e) => setEmail(e.target.value)} />
        </label>
        <label className="block space-y-1">
          <span className="text-sm font-medium">Bambu password</span>
          {/* Not autocomplete="current-password": the browser would offer Parsec's own password. */}
          <input className="input" type="password" autoComplete="new-password" value={password} placeholder="Blank: email me a code" onChange={(e) => setPassword(e.target.value)} />
          <span className="block text-xs text-fg-muted">Sign in to Bambu with Google or Apple? Leave this blank.</span>
        </label>
      </div>
      <label className="flex flex-wrap items-center gap-2 text-sm">
        <span className="whitespace-nowrap text-fg-secondary">Account region</span>
        <select className="input w-auto" value={region} onChange={(e) => setRegion(e.target.value as Region)}>
          <option value="global">Global (bambulab.com)</option>
          <option value="cn">China (bambulab.cn)</option>
        </select>
      </label>
      <p className="text-xs text-fg-muted">Your password goes from {BRAND.name}'s server to Bambu over HTTPS for this one sign-in and is never stored or logged. Bambu may email you a code or ask for your authenticator app next.</p>
      <p className="text-xs text-fg-muted">
        {BRAND.name}'s admins can see your printers' status, errors and project names when they help with a problem, but never your Bambu password or sign-in. They can unlink it.
      </p>
      {error !== null && (
        <p role="alert" className="rounded-lg border border-status-bad/40 bg-status-bad/10 px-3 py-2 text-sm text-status-bad">
          {error || "Bambu didn't link: try again in a minute"}
        </p>
      )}
      {captcha && <RobotCheck challenge={captcha} onSolved={(s) => { setCaptcha(null); go.mutate(s); }} onError={setError} />}
      {captcha && onToken && (
        <p className="text-xs text-fg-muted">
          Robot check keep blocking?{" "}
          <button type="button" className="text-accent-teal underline" onClick={onToken}>
            Paste an access token instead
          </button>{" "}
          — it never hits the robot check.
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        <button className="btn-primary" disabled={go.isPending || !email}>
          {go.isPending ? "Signing in…" : password ? "Sign in to Bambu" : "Email me a code"}
        </button>
        {onCancel && (
          <button type="button" className="btn-ghost" onClick={onCancel}>
            Cancel
          </button>
        )}
      </div>
    </form>
  );
}

/**
 * Paste-a-token sign-in (PARSEC-T-21.9). The reliable path: the person gets a token from a real Bambu client, where
 * Bambu's robot check works natively, and Parsec just checks it. No password, no captcha, no server bot-detection.
 */
function TokenForm({ email: initial, region: initialRegion, onCancel, onDone }: { email?: string; region?: Region; onCancel?: () => void; onDone: () => void }) {
  const qc = useQueryClient();
  const [email, setEmail] = useState(initial ?? "");
  const [token, setToken] = useState("");
  const [region, setRegion] = useState<Region>(initialRegion ?? "global");
  const [error, setError] = useState<string | null>(null);
  const link = useMutation({
    mutationFn: () => api<{ next: string; account: Account }>("/api/bambu/signin/token", { method: "POST", json: { token: token.trim(), email, region } }),
    onSuccess: (r) => {
      setToken("");
      setError(null);
      if (r.next === "linked") onDone();
      void qc.invalidateQueries({ queryKey: ["bambu"] });
    },
    onError: (e) => setError((e as Error).message),
  });
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (link.isPending) return;
    setError(null);
    link.mutate();
  };
  return (
    <form className="space-y-3" onSubmit={submit}>
      <div className="space-y-1.5 rounded-lg border border-border bg-surface-sunken px-3 py-2.5 text-sm">
        <p className="font-medium">Get an access token from Bambu</p>
        <ol className="list-decimal space-y-1 pl-4 text-fg-secondary">
          <li>
            Sign in at{" "}
            <a className="text-accent-teal underline" href="https://bambulab.com" target="_blank" rel="noreferrer">
              bambulab.com
            </a>{" "}
            in a browser — the robot check works there.
          </li>
          <li>Open developer tools (F12, or right-click → Inspect).</li>
          <li>
            Go to <strong>Application</strong> (Chrome/Edge) or <strong>Storage</strong> (Firefox) → <strong>Cookies</strong> → <code>https://bambulab.com</code>.
          </li>
          <li>
            Copy the whole value of the <strong>token</strong> cookie and paste it below.
          </li>
        </ol>
        <p className="text-xs text-fg-muted">
          No cookie? In the <strong>Network</strong> tab, click any request to <code>api.bambulab.com</code> and copy the long value after “Bearer ” in its Authorization header.
        </p>
      </div>
      <label className="block space-y-1">
        <span className="text-sm font-medium">Bambu email</span>
        <input className="input" type="email" autoComplete="off" required value={email} onChange={(e) => setEmail(e.target.value)} />
        <span className="block text-xs text-fg-muted">Just a label, so you know which account this is.</span>
      </label>
      <label className="block space-y-1">
        <span className="text-sm font-medium">Access token</span>
        <textarea className="input min-h-[72px] py-2 font-mono text-xs" required value={token} placeholder="eyJ…" onChange={(e) => setToken(e.target.value)} />
      </label>
      <label className="flex flex-wrap items-center gap-2 text-sm">
        <span className="whitespace-nowrap text-fg-secondary">Account region</span>
        <select className="input w-auto" value={region} onChange={(e) => setRegion(e.target.value as Region)}>
          <option value="global">Global (bambulab.com)</option>
          <option value="cn">China (bambulab.cn)</option>
        </select>
      </label>
      <p className="text-xs text-fg-muted">{BRAND.name} checks the token with Bambu, then stores it sealed (about 90 days, like a normal sign-in). It's never shown again or logged. Treat it like a password.</p>
      {error !== null && (
        <p role="alert" className="rounded-lg border border-status-bad/40 bg-status-bad/10 px-3 py-2 text-sm text-status-bad">
          {error || `${BRAND.name} couldn't link that token`}
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        <button className="btn-primary" disabled={link.isPending || !token.trim() || !email}>
          {link.isPending ? "Linking…" : "Link with token"}
        </button>
        {onCancel && (
          <button type="button" className="btn-ghost" onClick={onCancel}>
            Cancel
          </button>
        )}
      </div>
    </form>
  );
}

function CodeStep({ pending }: { pending: NonNullable<State["pending"]> }) {
  const qc = useQueryClient();
  const toast = useToast();
  const [code, setCode] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [captcha, setCaptcha] = useState<CaptchaChallenge | null>(null);
  const refresh = () => void qc.invalidateQueries({ queryKey: ["bambu"] });
  const resend = useMutation({
    mutationFn: () => api<{ email: string }>("/api/bambu/signin/resend", { method: "POST" }),
    onSuccess: (r) => {
      toast({ text: `Bambu is emailing a new code to ${r.email}`, tone: "good" });
      setError(null);
      refresh();
    },
    onError: (e) => setError((e as Error).message),
  });
  const verify = useMutation({
    mutationFn: (solution?: CaptchaSolution) => api<{ next?: string; captcha?: CaptchaChallenge }>("/api/bambu/signin/code", { method: "POST", json: { code, captcha: solution } }),
    onSuccess: (r, solution) => {
      if (r?.next === "captcha" && r.captcha) {
        setCaptcha(r.captcha);
        setError(solution ? "That didn't satisfy Bambu's robot check. Do the check again." : null);
        return;
      }
      setCaptcha(null);
      toast({ text: "Bambu account linked", tone: "good" });
      refresh();
    },
    onError: (e) => {
      // Bambu's authenticator step can need a browser cookie Parsec can't get: switch to an emailed code.
      if (e instanceof ApiError && e.status === 409 && pending.step === "tfa") {
        setError(`Bambu's authenticator step didn't work from ${BRAND.name}, so we've asked Bambu to email you a code instead.`);
        resend.mutate();
        return;
      }
      if (e instanceof ApiError && e.status === 409) refresh();
      setError((e as Error).message);
    },
  });
  const cancel = useMutation({ mutationFn: () => api("/api/bambu/signin/cancel", { method: "POST" }), onSuccess: refresh });
  return (
    <form
      className="space-y-3"
      onSubmit={(e) => {
        e.preventDefault();
        setCaptcha(null);
        verify.mutate(undefined);
      }}
    >
      <p className="text-sm">
        {pending.step === "code" ? (
          <>
            Bambu emailed a code to <b>{pending.email}</b>. It's usually there within a minute; check spam too.
          </>
        ) : (
          <>Enter the six-digit code from your authenticator app for {pending.email}.</>
        )}
      </p>
      <input
        className="input w-40 text-center font-mono text-lg tracking-widest"
        inputMode="numeric"
        autoComplete="one-time-code"
        autoFocus
        maxLength={10}
        value={code}
        onChange={(e) => setCode(e.target.value.replace(/[^\d ]/g, ""))}
        aria-label={pending.step === "code" ? "Code from Bambu's email" : "Authenticator code"}
      />
      {error && <p className="text-sm text-status-bad">{error}</p>}
      {captcha && <RobotCheck challenge={captcha} onSolved={(s) => { setCaptcha(null); verify.mutate(s); }} onError={setError} />}
      <div className="flex flex-wrap gap-2">
        <button className="btn-primary" disabled={verify.isPending || code.replace(/\s/g, "").length < 4}>
          {verify.isPending ? "Checking…" : "Link account"}
        </button>
        <button type="button" className="btn-ghost" disabled={resend.isPending} onClick={() => resend.mutate()}>
          {pending.step === "code" ? "Send a new code" : "Email me a code instead"}
        </button>
        <button type="button" className="btn-ghost" onClick={() => cancel.mutate()}>
          Cancel
        </button>
      </div>
    </form>
  );
}

function Linked({ a, onRelink }: { a: Account; onRelink: () => void }) {
  const qc = useQueryClient();
  const toast = useToast();
  const [confirm, setConfirm] = useState(false);
  const devices = useQuery({
    queryKey: ["bambu", "devices"],
    queryFn: () => api<{ devices: Device[] }>("/api/bambu/devices"),
    enabled: a.status === "linked",
    retry: false,
    staleTime: 60_000,
  });
  const check = useMutation({
    mutationFn: () => api<{ ok: boolean; error?: string }>("/api/bambu/check", { method: "POST" }),
    onSuccess: (r) => {
      toast(r.ok ? { text: `Bambu still accepts ${BRAND.name}'s sign-in`, tone: "good" } : { text: r.error ?? "Bambu didn't answer", tone: "bad" });
      void qc.invalidateQueries({ queryKey: ["bambu"] });
    },
    onError: (e) => toast({ text: (e as Error).message, tone: "bad" }),
  });
  const unlink = useMutation({
    mutationFn: () => api("/api/bambu", { method: "DELETE" }),
    onSuccess: () => {
      toast({ text: `Bambu account unlinked; ${BRAND.name}'s copy of the sign-in is deleted`, tone: "good" });
      setConfirm(false);
      void qc.invalidateQueries({ queryKey: ["bambu"] });
    },
    onError: (e) => toast({ text: (e as Error).message, tone: "bad" }),
  });
  return (
    <div className="space-y-3">
      <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-sm">
        <dt className="text-fg-muted">Account</dt>
        <dd>
          {a.email} <span className="text-fg-muted">· {a.region === "cn" ? "China" : "Global"}</span>
        </dd>
        <dt className="text-fg-muted">Linked</dt>
        <dd>{date(a.linkedAt)}</dd>
        {a.expiresAt && (
          <>
            <dt className="text-fg-muted">Sign-in lasts until</dt>
            <dd>{date(a.expiresAt)}</dd>
          </>
        )}
        <dt className="text-fg-muted">Last checked</dt>
        <dd>{a.lastCheckedAt ? ago(a.lastCheckedAt) : "not yet"}</dd>
      </dl>
      {a.status === "needs_signin" && <p className="rounded-lg bg-status-warn/10 px-3 py-2 text-sm text-status-warn">Bambu stopped accepting {BRAND.name}'s sign-in. Sign in again below to keep your cloud printers watched.</p>}
      {a.lastError && a.status === "linked" && <p className="text-xs text-fg-muted">Last problem: {a.lastError}</p>}
      {a.status === "linked" && (
        <div className="space-y-1.5">
          <div className="label">Printers on this account</div>
          {devices.isLoading && <p className="text-sm text-fg-muted">Asking Bambu…</p>}
          {devices.error && <p className="text-sm text-status-bad">{(devices.error as Error).message}</p>}
          {devices.data && !devices.data.devices.length && <p className="text-sm text-fg-muted">No printers are bound to this Bambu account.</p>}
          {devices.data?.devices.map((d) => <DeviceRow key={d.serial} d={d} />)}
          {!!devices.data?.devices.length && (
            <p className="text-xs text-fg-muted">
              Through the cloud {BRAND.name} watches: status, progress, the AMS, errors and print history. Controls, sending prints, the camera and the printer's storage need LAN Only with Developer Mode.
            </p>
          )}
        </div>
      )}
      <div className="flex flex-wrap gap-2">
        {a.status === "linked" && (
          <button className="btn-ghost" disabled={check.isPending} onClick={() => check.mutate()}>
            {check.isPending ? "Checking…" : "Check now"}
          </button>
        )}
        {a.status !== "needs_signin" && (
          <button className="btn-ghost" onClick={onRelink}>
            Sign in again
          </button>
        )}
        {confirm ? (
          <>
            <button className="btn-bad" disabled={unlink.isPending} onClick={() => unlink.mutate()}>
              Yes, unlink
            </button>
            <button className="btn-ghost" onClick={() => setConfirm(false)}>
              Keep it
            </button>
          </>
        ) : (
          <button className="btn-bad" onClick={() => setConfirm(true)}>
            Unlink
          </button>
        )}
      </div>
    </div>
  );
}

/** One printer on the Bambu account, and what it is in Parsec (PARSEC-T-21.4). */
function DeviceRow({ d }: { d: Device }) {
  const qc = useQueryClient();
  const toast = useToast();
  const [model, setModel] = useState(d.libraryKey ?? "");
  const lib = useQuery({ queryKey: ["printer-library"], queryFn: () => api<{ key: string; name: string }[]>("/api/printer-library"), staleTime: Infinity, enabled: !d.libraryKey && !d.attached && !d.sameSerial });
  const done = (text: string) => {
    toast({ text, tone: "good" });
    void qc.invalidateQueries({ queryKey: ["bambu"] });
    void qc.invalidateQueries({ queryKey: ["printers"] });
  };
  const fail = (e: unknown) => toast({ text: (e as Error).message, tone: "bad" });
  const attach = useMutation({
    mutationFn: (printerId: number) => api(`/api/bambu/devices/${encodeURIComponent(d.serial)}/attach`, { method: "POST", json: { printerId } }),
    onSuccess: () => done(`${d.sameSerial?.name ?? d.name} is now watched through Bambu's cloud`),
    onError: fail,
  });
  const add = useMutation({
    mutationFn: () => api<{ printer: { name: string } }>(`/api/bambu/devices/${encodeURIComponent(d.serial)}/add`, { method: "POST", json: { model: model || undefined } }),
    onSuccess: (r) => done(`Added ${r.printer.name}, watched through Bambu's cloud`),
    onError: fail,
  });
  const use = useMutation({
    mutationFn: (kind: "cloud" | "none") => api(`/api/printers/${d.attached!.id}/connection`, { method: "PUT", json: { kind } }),
    onSuccess: (_r, kind) => done(kind === "cloud" ? `${d.attached!.name} is watched through the cloud again` : `Stopped watching ${d.attached!.name}`),
    onError: fail,
  });
  const detach = useMutation({
    mutationFn: () => api(`/api/bambu/printers/${d.attached!.id}`, { method: "DELETE" }),
    onSuccess: () => done(`${d.attached!.name} is no longer linked to Bambu`),
    onError: fail,
  });
  const busy = attach.isPending || add.isPending || use.isPending || detach.isPending;
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 rounded-lg border border-border px-3 py-2 text-sm">
      <span className={`h-2 w-2 shrink-0 rounded-full ${d.online ? "bg-status-good" : "bg-fg-muted"}`} aria-label={d.online ? "online" : "offline"} title={d.online ? "Online" : "Offline"} />
      <div className="min-w-0 flex-1">
        <div className="font-medium">
          {d.name} <span className="font-normal text-fg-muted">{d.productName ?? d.modelCode}</span>
        </div>
        <div className="text-xs text-fg-muted">
          {d.attached ? (d.attached.using ? `Watched as ${d.attached.name}` : `Linked to ${d.attached.name}, not in use`) : d.sameSerial ? `Same printer as ${d.sameSerial.name} (on the LAN now)` : <span className="font-mono">{d.serial}</span>}
        </div>
      </div>
      <div className="flex flex-wrap gap-2">
        {d.attached && !d.attached.using && (
          <button className="btn-ghost" disabled={busy} onClick={() => use.mutate("cloud")}>
            Watch through the cloud
          </button>
        )}
        {d.attached && (
          <button className="btn-ghost" disabled={busy} onClick={() => detach.mutate()}>
            Unlink
          </button>
        )}
        {!d.attached && d.sameSerial && (
          <button className="btn-primary" disabled={busy} onClick={() => attach.mutate(d.sameSerial!.id)}>
            Switch {d.sameSerial.name} to the cloud
          </button>
        )}
        {!d.attached && !d.sameSerial && (
          <>
            {!d.libraryKey && (
              <select className="input w-auto" value={model} onChange={(e) => setModel(e.target.value)} aria-label="Printer model">
                <option value="">Which model?</option>
                {lib.data?.map((p) => (
                  <option key={p.key} value={p.key}>
                    {p.name}
                  </option>
                ))}
              </select>
            )}
            <button className="btn-primary" disabled={busy || !model} onClick={() => add.mutate()}>
              Add to {BRAND.name}
            </button>
          </>
        )}
      </div>
    </div>
  );
}
