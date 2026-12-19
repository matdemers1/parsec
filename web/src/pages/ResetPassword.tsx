import { useQuery } from "@tanstack/react-query";
import { useState, type FormEvent } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { Logo } from "../components/Layout.tsx";
import { api, ApiError, type ResetInfo } from "../lib/api.ts";
import { date } from "../lib/format.ts";
import { ProductPanel } from "./SignIn.tsx";
import { BRAND } from "../lib/brand.ts";

/** Setting a new password from a link an admin made (PARSEC-T-18.6). GL-007 layout, like sign-in. */
export default function ResetPassword() {
  const { token = "" } = useParams();
  const nav = useNavigate();
  const q = useQuery({ queryKey: ["reset", token], queryFn: () => api<ResetInfo>(`/api/auth/reset/${token}`), retry: false });
  const [password, setPassword] = useState("");
  const [again, setAgain] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (password !== again) return setError("The two passwords don't match");
    setBusy(true);
    setError("");
    try {
      const r = await api<{ email: string }>(`/api/auth/reset/${token}`, { method: "POST", json: { password } });
      nav(`/signin?${new URLSearchParams({ email: r.email, reset: "done" })}`);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Something went wrong");
    } finally {
      setBusy(false);
    }
  }

  const link = q.data;
  return (
    <div className="grid min-h-screen lg:grid-cols-2">
      <ProductPanel />
      <div className="flex items-center justify-center bg-surface-canvas px-5 py-10">
        <div className="w-full max-w-sm space-y-4">
          <div className="mb-8 flex items-center gap-2 lg:hidden">
            <Logo className="h-8 w-8" />
            <span className="text-xl font-semibold tracking-tight">{BRAND.name}</span>
          </div>
          {q.isLoading ? (
            <p className="text-sm text-fg-muted">Checking the link…</p>
          ) : !link ? (
            <div className="space-y-2">
              <h1 className="text-[28px] font-semibold leading-tight">This link doesn't work</h1>
              <p className="text-sm text-fg-muted">It's been used, it expired, or a newer one replaced it. Ask an admin for a new one.</p>
              <Link className="btn-ghost w-full" to="/signin">
                Go to sign in
              </Link>
            </div>
          ) : (
            <form onSubmit={submit} className="space-y-4">
              <div>
                <h1 className="text-[28px] font-semibold leading-tight">Choose a new password</h1>
                <p className="mt-1 text-sm text-fg-secondary">
                  For <b>{link.email}</b>. {link.madeBy} made this link for you.
                </p>
                <p className="text-xs text-fg-muted">It works once, until {date(link.expiresAt)}. Signing in anywhere else ends.</p>
              </div>
              {/* Lets a password manager save the new password against the right account. */}
              <input type="email" autoComplete="username" value={link.email} readOnly hidden />
              <label className="block space-y-1">
                <span className="label">New password (12+ characters)</span>
                <input className="input" type="password" autoComplete="new-password" minLength={12} required autoFocus value={password} onChange={(e) => setPassword(e.target.value)} />
              </label>
              <label className="block space-y-1">
                <span className="label">The same again</span>
                <input className="input" type="password" autoComplete="new-password" minLength={12} required value={again} onChange={(e) => setAgain(e.target.value)} />
              </label>
              {error && (
                <p role="alert" className="rounded-lg border border-status-bad/40 bg-status-bad/10 px-3 py-2 text-sm text-status-bad">
                  {error}
                </p>
              )}
              <button className="btn-primary w-full" disabled={busy}>
                {busy ? "Saving…" : "Set password"}
              </button>
            </form>
          )}
        </div>
      </div>
    </div>
  );
}
