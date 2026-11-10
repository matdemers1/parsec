import { useQueryClient } from "@tanstack/react-query";
import { useState, type FormEvent } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { Logo } from "../components/Layout.tsx";
import { api, ApiError } from "../lib/api.ts";
import { useSession } from "../lib/session.tsx";

/** GL-007: form in one column, a product panel in the other. */
export default function SignIn() {
  const [params] = useSearchParams();
  const next = params.get("next") || "/";
  const nav = useNavigate();
  const qc = useQueryClient();
  const { session } = useSession();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [code, setCode] = useState("");
  const [needCode, setNeedCode] = useState(false);
  const [error, setError] = useState(params.get("error") ?? "");
  const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      const r = await api<{ status: string }>("/api/auth/login", { method: "POST", json: { email, password, ...(needCode ? { totpCode: code } : {}) } });
      if (r.status === "totp_required") setNeedCode(true);
      else {
        await qc.invalidateQueries();
        nav(next.startsWith("/") ? next : "/");
      }
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Something went wrong");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="grid min-h-screen lg:grid-cols-2">
      <ProductPanel />
      <div className="flex items-center justify-center px-5 py-10">
        <form onSubmit={submit} className="w-full max-w-sm space-y-4">
          <Link to="/" className="mb-6 flex items-center gap-2 lg:hidden">
            <Logo className="h-9 w-9" />
            <span className="font-display text-2xl font-bold">Parsec</span>
          </Link>
          <div>
            <h1 className="font-display text-3xl font-bold">Sign in</h1>
            <p className="mt-1 text-sm text-muted">Anyone can follow a public build. Signing in lets you check off plates, download 3MFs and run the projects you're part of.</p>
          </div>
          {!needCode ? (
            <>
              <label className="block space-y-1">
                <span className="label">Email</span>
                <input className="input" type="email" autoComplete="username" required value={email} onChange={(e) => setEmail(e.target.value)} />
              </label>
              <label className="block space-y-1">
                <span className="label">Password</span>
                <input className="input" type="password" autoComplete="current-password" required value={password} onChange={(e) => setPassword(e.target.value)} />
              </label>
            </>
          ) : (
            <label className="block space-y-1">
              <span className="label">Code from your authenticator</span>
              <input className="input text-center font-mono text-2xl tracking-[0.4em]" inputMode="numeric" autoComplete="one-time-code" pattern="[0-9 ]*" maxLength={8} autoFocus required value={code} onChange={(e) => setCode(e.target.value)} />
            </label>
          )}
          {error && (
            <p role="alert" className="rounded-xl border border-bad/40 bg-bad/10 px-3 py-2 text-sm text-bad">
              {error}
            </p>
          )}
          <button className="btn-primary w-full" disabled={busy}>
            {busy ? "Checking…" : needCode ? "Verify" : "Sign in"}
          </button>
          <div className="flex items-center gap-3 text-xs text-muted">
            <span className="h-px flex-1 bg-line" /> or <span className="h-px flex-1 bg-line" />
          </div>
          {session?.oidcAvailable ? (
            <a className="btn-ghost w-full" href="/auth/oidc/start">
              Sign in with D3 Auth
            </a>
          ) : (
            <button type="button" className="btn-ghost w-full" disabled title="Not set up yet: the D3 Auth client still has to be registered">
              Sign in with D3 Auth
            </button>
          )}
          <p className="text-center text-xs text-muted">New here? Accounts come from an invite link.</p>
        </form>
      </div>
    </div>
  );
}

export function ProductPanel() {
  const bricks = Array.from({ length: 14 }, (_, i) => ({ left: (i * 41) % 100, delay: (i * 0.73) % 6, hue: ["--ginger", "--teal", "--pink", "--ink2"][i % 4], w: 14 + (i % 3) * 8 }));
  return (
    <div className="relative hidden overflow-hidden border-r border-line bg-gradient-to-b from-bg2 to-bg lg:flex lg:flex-col lg:justify-between lg:p-12">
      <div className="absolute inset-0" aria-hidden>
        {bricks.map((b, i) => (
          <span key={i} className="absolute top-24 rounded-[3px]" style={{ left: `${b.left}%`, width: b.w, height: 9, background: `rgb(var(${b.hue}))`, opacity: 0.7, animation: `fall 6s ${b.delay}s linear infinite` }} />
        ))}
        <div className="absolute left-1/2 top-1/2 h-[420px] w-[420px] -translate-x-1/2 -translate-y-1/2 rounded-full border border-line" style={{ animation: "orbit 60s linear infinite" }}>
          <span className="absolute -top-2 left-1/2 h-4 w-4 rounded-full bg-ginger" />
        </div>
        <div className="absolute left-1/2 top-1/2 h-[280px] w-[280px] -translate-x-1/2 -translate-y-1/2 rounded-full border border-line/70" style={{ animation: "orbit 34s linear infinite reverse" }}>
          <span className="absolute -bottom-1.5 left-1/2 h-3 w-3 rounded-full bg-teal" />
        </div>
      </div>
      <Link to="/" className="relative flex items-center gap-3">
        <Logo className="h-10 w-10" />
        <span className="font-display text-2xl font-bold">Parsec</span>
      </Link>
      <div className="relative max-w-md space-y-4">
        <h2 className="font-display text-4xl font-bold leading-tight">Big prints, one plate at a time.</h2>
        <p className="text-ink2">
          Parsec plans every piece of a many-part print onto single-colour plates for your Bambu printers, hands over a ready-to-print 3MF for each, and keeps count as they come off the bed.
        </p>
        <p className="text-sm text-muted">You're here to check off a plate, grab the next file, or see how far a build has come.</p>
      </div>
      <div className="relative text-xs text-muted">A dormice.ai resident.</div>
    </div>
  );
}
