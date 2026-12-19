import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState, type FormEvent } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { Logo } from "../components/Layout.tsx";
import { Turnstile } from "../components/Turnstile.tsx";
import { api, ApiError, type InviteInfo } from "../lib/api.ts";
import { date } from "../lib/format.ts";
import { useSession } from "../lib/session.tsx";
import { ProductPanel } from "./SignIn.tsx";
import { BRAND } from "../lib/brand.ts";

/** Accepting an invite (PARSEC-REQ-020): sign up with a password or D3 Auth (GL-001), or accept into your account. */
export default function Invite() {
  const { token = "" } = useParams();
  const nav = useNavigate();
  const qc = useQueryClient();
  const { session, signedIn, loading, hosted } = useSession();
  const q = useQuery({ queryKey: ["invite", token], queryFn: () => api<InviteInfo>(`/api/invites/${token}`), retry: false });
  const [email, setEmail] = useState("");
  const [name, setName] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [human, setHuman] = useState<string | null>(null);
  const [tries, setTries] = useState(0);
  const accept = useMutation({
    mutationFn: () => api<{ slug: string | null }>(`/api/invites/${token}/accept`, { method: "POST" }),
    onSuccess: async (r) => {
      await qc.invalidateQueries();
      nav(r.slug ? `/p/${r.slug}` : "/projects");
    },
    onError: (e) => setError((e as Error).message),
  });

  async function signUp(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      await api("/api/auth/signup", { method: "POST", json: { invite: token, email, password, displayName: name, human } });
      await qc.invalidateQueries();
      // Straight to two-factor: GL-001 wants password + TOTP.
      nav("/account#security");
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Something went wrong");
      setTries((t) => t + 1); // a Turnstile answer works once
    } finally {
      setBusy(false);
    }
  }

  const inv = q.data;
  const what = inv ? (inv.projectName ? `${inv.role === "edit" ? "help run" : "follow"} ${inv.projectName}` : "start your own projects") : "";
  return (
    <div className="grid min-h-screen lg:grid-cols-2">
      <ProductPanel />
      <div className="flex items-center justify-center px-5 py-10">
        <div className="w-full max-w-sm space-y-4">
          <Link to="/" className="mb-6 flex items-center gap-2 lg:hidden">
            <Logo className="h-9 w-9" />
            <span className="text-2xl font-semibold">{BRAND.name}</span>
          </Link>
          {q.isLoading || loading ? (
            <p className="text-sm text-muted">Checking the invite…</p>
          ) : !inv ? (
            <div className="space-y-2">
              <h1 className="text-[28px] font-semibold leading-tight">This link doesn't work</h1>
              <p className="text-sm text-muted">It's been used, it expired, or it was revoked. Ask whoever sent it for a new one.</p>
            </div>
          ) : (
            <>
              <div>
                <h1 className="text-[28px] font-semibold leading-tight">You're invited</h1>
                <p className="mt-1 text-sm text-ink2">
                  {inv.invitedBy} invited you to {what}
                  {inv.projectName && inv.canCreateProjects && ", and to start your own projects"}.
                </p>
                <p className="text-xs text-muted">The link works once, until {date(inv.expiresAt)}.</p>
              </div>
              {signedIn ? (
                <div className="space-y-3">
                  <p className="text-sm">
                    Signed in as <b>{session?.user?.email}</b>.
                  </p>
                  <button className="btn-primary w-full" disabled={accept.isPending} onClick={() => accept.mutate()}>
                    Accept
                  </button>
                </div>
              ) : (
                <form onSubmit={signUp} className="space-y-4">
                  <label className="block space-y-1">
                    <span className="label">Your name</span>
                    <input className="input" autoComplete="name" value={name} maxLength={80} onChange={(e) => setName(e.target.value)} />
                  </label>
                  <label className="block space-y-1">
                    <span className="label">Email</span>
                    <input className="input" type="email" autoComplete="username" required value={email} onChange={(e) => setEmail(e.target.value)} />
                  </label>
                  <label className="block space-y-1">
                    <span className="label">Password (12+ characters)</span>
                    <input className="input" type="password" autoComplete="new-password" minLength={12} required value={password} onChange={(e) => setPassword(e.target.value)} />
                  </label>
                  {session?.turnstileSiteKey && <Turnstile siteKey={session.turnstileSiteKey} action="signup" onToken={setHuman} resetKey={tries} />}
                  <button className="btn-primary w-full" disabled={busy || !human}>
                    {busy ? "Creating…" : "Create account"}
                  </button>
                  <p className="text-xs text-muted">Next you'll set up an authenticator app for two-factor sign-in.</p>
                  {(!hosted || session?.oidcAvailable) && (
                    <div className="flex items-center gap-3 text-xs text-muted">
                      <span className="h-px flex-1 bg-line" /> or <span className="h-px flex-1 bg-line" />
                    </div>
                  )}
                  {session?.oidcAvailable ? (
                    <a className="btn-ghost w-full" href={`/auth/oidc/start?invite=${encodeURIComponent(token)}`}>
                      Sign up with D3 Auth
                    </a>
                  ) : hosted ? null : (
                    <button type="button" className="btn-ghost w-full" disabled title="Not set up yet: the D3 Auth client still has to be registered">
                      Sign up with D3 Auth
                    </button>
                  )}
                  <p className="text-center text-xs text-muted">
                    Already have an account?{" "}
                    <Link className="text-teal" to={`/signin?next=${encodeURIComponent(`/invite/${token}`)}`}>
                      Sign in
                    </Link>{" "}
                    and come back to this link.
                  </p>
                </form>
              )}
              {error && (
                <p role="alert" className="rounded-xl border border-bad/40 bg-bad/10 px-3 py-2 text-sm text-bad">
                  {error}
                </p>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
}
