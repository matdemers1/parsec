import { useState, type FormEvent } from "react";
import { Link } from "react-router-dom";
import { BigField, Outside, Problem, Under } from "../components/Outside.tsx";
import { Turnstile } from "../components/Turnstile.tsx";
import { api, ApiError } from "../lib/api.ts";
import { BRAND, supportLine } from "../lib/brand.ts";
import { useSession } from "../lib/session.tsx";
import { sentence } from "./SignIn.tsx";

/**
 * Asking for an account without an invite (PARSEC-P-18). The account waits until an admin lets it in, so the page ends
 * on who decides rather than signing anyone in. Turnstile first, so nobody scripts it.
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
      setError(err instanceof ApiError ? sentence(err.message) : "Something went wrong. Try again.");
      setTries((t) => t + 1); // a Turnstile answer works once
    } finally {
      setBusy(false);
    }
  }

  const back = (
    <Link to="/signin" className="btn-ghost btn-lg w-full">
      Back to sign in
    </Link>
  );
  if (loading) return <Outside title="Ask for an account" note="Loading…" />;
  if (session?.authenticated)
    return (
      <Outside title="You're signed in" note="You already have an account.">
        <Link to="/" className="btn-primary btn-lg w-full">
          Go to {BRAND.name}
        </Link>
      </Outside>
    );
  if (sent)
    return (
      <Outside status title="Asked. Now an admin decides." note={`${BRAND.name} doesn't send emails, so ${supportLine()}, or try signing in later with the password you just picked.`}>
        <dl className="space-y-2.5 rounded-2xl bg-surface-raised p-5 text-sm">
          {[
            ["Name", name],
            ["Email", email],
            ["Asked", "Just now"],
          ].map(([k, v]) => (
            <div key={k} className="flex justify-between gap-4">
              <dt className="text-fg-secondary">{k}</dt>
              <dd className="min-w-0 truncate font-medium">{v}</dd>
            </div>
          ))}
        </dl>
        {back}
      </Outside>
    );
  if (session?.signupMode === "closed")
    return (
      <Outside title="You need an invite" note={`${BRAND.name} isn't taking requests right now. Ask someone who uses it for an invite link.`}>
        {back}
      </Outside>
    );
  return (
    <Outside title="Ask for an account" note="An admin has to say yes first. Got an invite link? Open that instead, and you're in right away.">
      <form onSubmit={submit} className="space-y-5">
        <BigField label="Your name" autoComplete="name" required autoFocus maxLength={80} value={name} onChange={(e) => setName(e.target.value)} />
        <BigField label="Email" type="email" autoComplete="username" required value={email} onChange={(e) => setEmail(e.target.value)} />
        <NewPassword min={session?.passwordMin} value={password} onChange={setPassword} />
        <label className="block space-y-1.5">
          <span className="label block">What will you use it for? You can skip this</span>
          <textarea className="input min-h-[76px] py-3" maxLength={500} placeholder="Who you are and what you print, so the admin knows you" value={note} onChange={(e) => setNote(e.target.value)} />
        </label>
        {session?.turnstileSiteKey ? (
          <Turnstile siteKey={session.turnstileSiteKey} action="signup" onToken={setHuman} resetKey={tries} />
        ) : (
          <p className="text-sm text-fg-secondary">Requests open once the human check is set up here.</p>
        )}
        <Problem>{error}</Problem>
        <button className="btn-primary btn-lg w-full" disabled={busy || !human}>
          {busy ? "Asking…" : "Ask for an account"}
        </button>
      </form>
      <Under>
        <Link className="link" to="/signin">
          I already have one
        </Link>
      </Under>
    </Outside>
  );
}

/** A password someone picks: the length this server asks for is in its name, so nobody finds out by failing. */
export const NewPassword = ({ min, label = "Password", value, onChange, autoFocus }: { min?: number; label?: string; value: string; onChange: (v: string) => void; autoFocus?: boolean }) => {
  const least = Math.max(12, min ?? 12);
  return <BigField label={`${label}, ${least} characters or more`} type="password" autoComplete="new-password" minLength={least} required autoFocus={autoFocus} value={value} onChange={(e) => onChange(e.target.value)} />;
};
