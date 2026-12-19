import { useState, type FormEvent } from "react";
import { Link } from "react-router-dom";
import { Icon, Logo } from "../components/Layout.tsx";
import { Turnstile } from "../components/Turnstile.tsx";
import { api, ApiError } from "../lib/api.ts";
import { useSession } from "../lib/session.tsx";
import { ProductPanel } from "./SignIn.tsx";
import { BRAND, supportLine } from "../lib/brand.ts";

/**
 * Asking for an account without an invite (PARSEC-P-18). The account waits until an admin lets it in, so the page ends
 * on "we'll let you know" rather than signing anyone in. Turnstile first, so nobody scripts it.
 */
export default function SignUp() {
  const { session, loading } = useSession();
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [note, setNote] = useState("");
  const [human, setHuman] = useState<string | null>(null);
  const [tries, setTries] = useState(0);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      await api("/api/auth/signup", { method: "POST", json: { email, password, displayName: name, note, human } });
      setSent(true);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Something went wrong");
      setTries((t) => t + 1); // a Turnstile answer works once
    } finally {
      setBusy(false);
    }
  }

  const closed = session?.signupMode === "closed";
  return (
    <div className="grid min-h-screen lg:grid-cols-2">
      <ProductPanel />
      <div className="flex items-center justify-center bg-surface-canvas px-5 py-10">
        <div className="w-full max-w-sm space-y-4">
          <div className="mb-8 flex items-center gap-2 lg:hidden">
            <Logo className="h-8 w-8" />
            <span className="text-xl font-semibold tracking-tight">{BRAND.name}</span>
          </div>
          {loading ? (
            <p className="text-sm text-fg-muted">Loading…</p>
          ) : session?.authenticated ? (
            <div className="space-y-3">
              <h1 className="text-[28px] font-semibold leading-tight">You're signed in</h1>
              <p className="text-sm text-fg-muted">You already have an account.</p>
              <Link to="/" className="btn-primary w-full">
                Go to {BRAND.name}
              </Link>
            </div>
          ) : sent ? (
            <div className="space-y-4" role="status">
              <span className="grid h-12 w-12 place-items-center rounded-xl bg-accent-teal/15 text-accent-teal">
                <Icon name="check" className="h-6 w-6" />
              </span>
              <h1 className="text-[28px] font-semibold leading-tight">Request sent</h1>
              <p className="text-sm text-fg-secondary">
                An admin has been told. Once they let you in, sign in with <b>{email}</b> and the password you just chose.
              </p>
              <p className="text-sm text-fg-muted">{BRAND.name} doesn't send email, so check back, or {supportLine()}.</p>
              <Link to="/signin" className="btn-ghost w-full">
                Back to sign in
              </Link>
            </div>
          ) : closed ? (
            <div className="space-y-3">
              <h1 className="text-[28px] font-semibold leading-tight">Accounts are invite only</h1>
              <p className="text-sm text-fg-muted">{BRAND.name} isn't taking requests right now. Ask someone who uses it for an invite link.</p>
              <Link to="/signin" className="btn-ghost w-full">
                Back to sign in
              </Link>
            </div>
          ) : (
            <form onSubmit={submit} className="space-y-4">
              <div>
                <h1 className="text-[28px] font-semibold leading-tight">Ask for an account</h1>
                <p className="mt-1 text-sm text-fg-muted">An admin reviews every request. Have an invite link? Open that instead and you're in straight away.</p>
              </div>
              <label className="block space-y-1">
                <span className="label">Your name</span>
                <input className="input" autoComplete="name" required maxLength={80} value={name} onChange={(e) => setName(e.target.value)} />
              </label>
              <label className="block space-y-1">
                <span className="label">Email</span>
                <input className="input" type="email" autoComplete="username" required value={email} onChange={(e) => setEmail(e.target.value)} />
              </label>
              <label className="block space-y-1">
                <span className="label">Password (12+ characters)</span>
                <input className="input" type="password" autoComplete="new-password" minLength={12} required value={password} onChange={(e) => setPassword(e.target.value)} />
              </label>
              <label className="block space-y-1">
                <span className="label">What will you use {BRAND.name} for? (optional)</span>
                <textarea
                  className="input min-h-[72px] py-2"
                  maxLength={500}
                  placeholder="Who you are and what you're printing, so the admin knows you"
                  value={note}
                  onChange={(e) => setNote(e.target.value)}
                />
              </label>
              {session?.turnstileSiteKey ? (
                <Turnstile siteKey={session.turnstileSiteKey} action="signup" onToken={setHuman} resetKey={tries} />
              ) : (
                <p className="text-sm text-fg-muted">Requests open once the human check is set up.</p>
              )}
              {error && (
                <p role="alert" className="rounded-lg border border-status-bad/40 bg-status-bad/10 px-3 py-2 text-sm text-status-bad">
                  {error}
                </p>
              )}
              <button className="btn-primary w-full" disabled={busy || !human}>
                {busy ? "Sending…" : "Send request"}
              </button>
              <p className="text-center text-xs text-fg-muted">
                Already have an account?{" "}
                <Link className="text-accent-teal" to="/signin">
                  Sign in
                </Link>
              </p>
            </form>
          )}
        </div>
      </div>
    </div>
  );
}
