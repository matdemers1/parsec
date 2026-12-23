import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState, type FormEvent } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { BigField, Outside, Problem, Under } from "../components/Outside.tsx";
import { Turnstile } from "../components/Turnstile.tsx";
import { api, ApiError, type InviteInfo } from "../lib/api.ts";
import { BRAND } from "../lib/brand.ts";
import { date } from "../lib/format.ts";
import { useSession } from "../lib/session.tsx";
import { sentence } from "./SignIn.tsx";
import { NewPassword } from "./SignUp.tsx";

/** What accepting gives, in a sentence. */
function gives(inv: InviteInfo): string {
  const own = inv.roleName ? `You'll be ${/^[aeiou]/i.test(inv.roleName) ? "an" : "a"} ${inv.roleName}` : "";
  if (!inv.projectName) return inv.canCreateProjects && inv.roleName === "Maker" ? "You'll be a Maker: your own printers and projects." : own ? `${own}.` : "You'll have your own account.";
  const project = inv.role === "edit" ? `You'll help run ${inv.projectName}` : `You'll follow ${inv.projectName}`;
  return inv.canCreateProjects ? `${project}, and can start projects of your own.` : `${project}.`;
}

/** Accepting an invite (PARSEC-REQ-020): sign up with a password or D3 Auth (GL-001), or accept into your account. */
export default function Invite() {
  const { token = "" } = useParams();
  const nav = useNavigate();
  const qc = useQueryClient();
  const { session, signedIn, loading } = useSession();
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
    onError: (e) => setError(sentence((e as Error).message)),
  });

  async function signUp(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      await api("/api/auth/signup", { method: "POST", json: { invite: token, email, password, displayName: name, human } });
      // Straight to two-step sign-in: GL-001 wants a password and an authenticator.
      await qc.invalidateQueries({ queryKey: ["session"] });
      nav("/two-step");
    } catch (err) {
      setError(err instanceof ApiError ? sentence(err.message) : "Something went wrong. Try again.");
      setTries((t) => t + 1); // a Turnstile answer works once
    } finally {
      setBusy(false);
    }
  }

  const inv = q.data;
  if (q.isLoading || loading) return <Outside title="An invite" note="Checking the link…" />;
  if (!inv)
    return (
      <Outside title="This link doesn't work" note="It was used, it ended, or it was taken back. Ask whoever sent it for a new one.">
        <Link className="btn-ghost btn-lg w-full" to="/">
          Go to {BRAND.name}
        </Link>
      </Outside>
    );
  const once = <p className="text-[13px] text-fg-muted">This link works once, until {date(inv.expiresAt)}.</p>;
  if (signedIn)
    return (
      <Outside title={`${inv.invitedBy} invited you`} note={gives(inv)}>
        <p className="text-sm text-fg-secondary">
          Signed in as <b className="font-semibold text-fg">{session?.user?.email}</b>.
        </p>
        <Problem>{error}</Problem>
        <button className="btn-primary btn-lg w-full" disabled={accept.isPending} onClick={() => accept.mutate()}>
          Accept
        </button>
        {once}
      </Outside>
    );
  return (
    <Outside title={`${inv.invitedBy} invited you`} note={gives(inv)}>
      <form onSubmit={signUp} className="space-y-5">
        <BigField label="Your name" autoComplete="name" autoFocus maxLength={80} value={name} onChange={(e) => setName(e.target.value)} />
        <BigField label="Email" type="email" autoComplete="username" required value={email} onChange={(e) => setEmail(e.target.value)} />
        <NewPassword min={session?.passwordMin} value={password} onChange={setPassword} />
        {session?.turnstileSiteKey ? (
          <Turnstile siteKey={session.turnstileSiteKey} action="signup" onToken={setHuman} resetKey={tries} />
        ) : (
          <p className="text-sm text-fg-secondary">Accounts open once the human check is set up here.</p>
        )}
        <Problem>{error}</Problem>
        <button className="btn-primary btn-lg w-full" disabled={busy || !human}>
          {busy ? "Making it…" : "Make my account"}
        </button>
      </form>
      <Under>
        {/* Signing in comes back to this link, to accept it. */}
        <Link className="link" to={`/signin?next=${encodeURIComponent(`/invite/${token}`)}`}>
          I already have one
        </Link>
        {session?.oidcAvailable && (
          <a className="link" href={`/auth/oidc/start?invite=${encodeURIComponent(token)}`}>
            Use D3 Auth
          </a>
        )}
      </Under>
      {once}
    </Outside>
  );
}
