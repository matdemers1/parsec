import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState, type FormEvent } from "react";
import { api, ApiError } from "../lib/api.ts";
import { ago, date } from "../lib/format.ts";
import { useToast } from "../lib/toast.tsx";
import { Pill } from "./ui.tsx";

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
}

const KEY = ["bambu", "account"];

export function BambuAccount() {
  const q = useQuery({ queryKey: KEY, queryFn: () => api<State>("/api/bambu") });
  const [relink, setRelink] = useState(false);
  const s = q.data;
  const showForm = s && !s.pending && (!s.account || relink || s.account.status === "needs_signin");
  return (
    <section id="bambu" className="card scroll-mt-20 space-y-3 p-4">
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="flex-1 text-base font-semibold">Bambu account</h2>
        {s?.account && <StatusPill a={s.account} />}
      </div>
      <p className="text-sm text-fg-muted">
        Sign in to Bambu here and Parsec can watch your printers through Bambu's cloud, wherever they are. No LAN Only or Developer Mode needed. Bambu doesn't let other apps control
        printers over the cloud, so they're watch-only: you start prints from Bambu Studio or Handy.
      </p>
      {q.isLoading && <p className="text-sm text-fg-muted">Loading…</p>}
      {s?.account && !relink && <Linked a={s.account} onRelink={() => setRelink(true)} />}
      {s?.pending && <CodeStep pending={s.pending} />}
      {showForm && <SignInForm key={`${s.account?.email ?? "new"}-${s.account?.status ?? ""}`} email={s.account?.email} region={s.account?.region} onCancel={relink ? () => setRelink(false) : undefined} onDone={() => setRelink(false)} />}
    </section>
  );
}

function StatusPill({ a }: { a: Account }) {
  if (a.status === "needs_signin") return <Pill tone="warn" dot>Sign in again</Pill>;
  if (a.status === "error") return <Pill tone="bad" dot>Problem</Pill>;
  const soon = a.expiresAt && Date.parse(a.expiresAt) - Date.now() < 7 * 86_400_000;
  return soon ? <Pill tone="warn" dot>Expires soon</Pill> : <Pill tone="good" dot>Linked</Pill>;
}

function SignInForm({ email: initial, region: initialRegion, onCancel, onDone }: { email?: string; region?: Region; onCancel?: () => void; onDone: () => void }) {
  const qc = useQueryClient();
  const [email, setEmail] = useState(initial ?? "");
  const [password, setPassword] = useState("");
  const [region, setRegion] = useState<Region>(initialRegion ?? "global");
  const [error, setError] = useState<string | null>(null);
  const go = useMutation({
    mutationFn: (withPassword: boolean) => api<{ next: string }>("/api/bambu/signin", { method: "POST", json: { email, password: withPassword ? password : undefined, region } }),
    onSuccess: (r) => {
      setPassword("");
      setError(null);
      if (r.next === "linked") onDone();
      void qc.invalidateQueries({ queryKey: ["bambu"] });
    },
    onError: (e) => setError((e as Error).message),
  });
  const submit = (e: FormEvent) => {
    e.preventDefault();
    go.mutate(!!password);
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
        </label>
      </div>
      <label className="flex flex-wrap items-center gap-2 text-sm">
        <span className="whitespace-nowrap text-fg-secondary">Account region</span>
        <select className="input w-auto" value={region} onChange={(e) => setRegion(e.target.value as Region)}>
          <option value="global">Global (bambulab.com)</option>
          <option value="cn">China (bambulab.cn)</option>
        </select>
      </label>
      <p className="text-xs text-fg-muted">Your password goes from Parsec's server to Bambu over HTTPS for this one sign-in and is never stored or logged. Bambu may email you a code or ask for your authenticator app next.</p>
      {error && <p className="text-sm text-status-bad">{error}</p>}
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

function CodeStep({ pending }: { pending: NonNullable<State["pending"]> }) {
  const qc = useQueryClient();
  const toast = useToast();
  const [code, setCode] = useState("");
  const [error, setError] = useState<string | null>(null);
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
    mutationFn: () => api("/api/bambu/signin/code", { method: "POST", json: { code } }),
    onSuccess: () => {
      toast({ text: "Bambu account linked", tone: "good" });
      refresh();
    },
    onError: (e) => {
      // Bambu's authenticator step can need a browser cookie Parsec can't get: switch to an emailed code.
      if (e instanceof ApiError && e.status === 409 && pending.step === "tfa") {
        setError("Bambu's authenticator step didn't work from Parsec, so we've asked Bambu to email you a code instead.");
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
        verify.mutate();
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
      toast(r.ok ? { text: "Bambu still accepts Parsec's sign-in", tone: "good" } : { text: r.error ?? "Bambu didn't answer", tone: "bad" });
      void qc.invalidateQueries({ queryKey: ["bambu"] });
    },
    onError: (e) => toast({ text: (e as Error).message, tone: "bad" }),
  });
  const unlink = useMutation({
    mutationFn: () => api("/api/bambu", { method: "DELETE" }),
    onSuccess: () => {
      toast({ text: "Bambu account unlinked; Parsec's copy of the sign-in is deleted", tone: "good" });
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
      {a.status === "needs_signin" && <p className="rounded-lg bg-status-warn/10 px-3 py-2 text-sm text-status-warn">Bambu stopped accepting Parsec's sign-in. Sign in again below to keep your cloud printers watched.</p>}
      {a.lastError && a.status === "linked" && <p className="text-xs text-fg-muted">Last problem: {a.lastError}</p>}
      {a.status === "linked" && (
        <div className="space-y-1.5">
          <div className="label">Printers on this account</div>
          {devices.isLoading && <p className="text-sm text-fg-muted">Asking Bambu…</p>}
          {devices.error && <p className="text-sm text-status-bad">{(devices.error as Error).message}</p>}
          {devices.data && !devices.data.devices.length && <p className="text-sm text-fg-muted">No printers are bound to this Bambu account.</p>}
          {devices.data?.devices.map((d) => (
            <div key={d.serial} className="flex flex-wrap items-center gap-2 text-sm">
              <span className={`h-2 w-2 rounded-full ${d.online ? "bg-status-good" : "bg-fg-muted"}`} aria-label={d.online ? "online" : "offline"} />
              <span className="font-medium">{d.name}</span>
              <span className="text-fg-muted">{d.productName ?? d.modelCode}</span>
              <span className="font-mono text-xs text-fg-muted">{d.serial}</span>
            </div>
          ))}
          {!!devices.data?.devices.length && <p className="text-xs text-fg-muted">Adding these as Parsec printers comes with the next update.</p>}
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
