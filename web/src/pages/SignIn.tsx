import { useQueryClient } from "@tanstack/react-query";
import { useState, type FormEvent } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { Icon } from "../components/icons.tsx";
import { BigField, CodeField, Outside, Problem, Under } from "../components/Outside.tsx";
import { Turnstile } from "../components/Turnstile.tsx";
import { api, ApiError } from "../lib/api.ts";
import { supportLine } from "../lib/brand.ts";
import { useSession } from "../lib/session.tsx";

const said = (e: unknown) => (e instanceof ApiError ? sentence(e.message) : "Something went wrong. Try again.");
/** The server's messages are written to follow other text; here they stand alone. */
export const sentence = (s: string) => s.charAt(0).toUpperCase() + s.slice(1) + (/[.!?]$/.test(s) ? "" : ".");
/** Only a page of ours: "//evil.example" and "/\evil.example" both leave the site. */
const ours = (next: string | null) => (next && /^\/(?![/\\])/.test(next) ? next : "/");

/** Signing in (PARSEC-T-46.2): password, then the code when two-step sign-in is on, or D3 Auth. */
export default function SignIn() {
  const [params] = useSearchParams();
  const next = ours(params.get("next"));
  const nav = useNavigate();
  const qc = useQueryClient();
  const { session } = useSession();
  const [email, setEmail] = useState(params.get("email") ?? "");
  const [password, setPassword] = useState("");
  const [step, setStep] = useState<"password" | "code" | "forgot">("password");
  const [error, setError] = useState(params.get("error") ? sentence(params.get("error")!) : "");
  const [busy, setBusy] = useState(false);

  const done = async () => {
    await qc.invalidateQueries();
    nav(next);
  };
  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      const r = await api<{ status: string }>("/api/auth/login", { method: "POST", json: { email, password } });
      if (r.status === "totp_required") setStep("code");
      else await done();
    } catch (err) {
      setError(said(err));
    } finally {
      setBusy(false);
    }
  }

  if (step === "code")
    return (
      <CodeStep
        email={email}
        password={password}
        onDone={done}
        onAgain={() => {
          setPassword("");
          setStep("password");
        }}
      />
    );
  if (step === "forgot") return <Forgot email={email} onBack={() => setStep("password")} />;
  return (
    <Outside title="Welcome back">
      <form onSubmit={submit} className="space-y-5">
        <BigField label="Email" type="email" autoComplete="username" required autoFocus={!email} value={email} onChange={(e) => setEmail(e.target.value)} />
        <BigField label="Password" type="password" autoComplete="current-password" required autoFocus={!!email} value={password} onChange={(e) => setPassword(e.target.value)} />
        <Problem>{error}</Problem>
        <button className="btn-primary btn-lg w-full" disabled={busy}>
          {busy ? "Checking…" : "Sign in"}
        </button>
      </form>
      {/* Only where it's set up: a button that can't work helps nobody. */}
      {session?.oidcAvailable && (
        <a className="btn-ghost btn-lg w-full" href="/auth/oidc/start">
          <Icon name="key" className="h-[18px] w-[18px]" /> Sign in with D3 Auth
        </a>
      )}
      <Under>
        <button type="button" className="link" onClick={() => setStep("forgot")}>
          Forgot your password?
        </button>
        {session?.signupMode === "closed" ? (
          <span className="font-normal text-fg-muted">New here? You need an invite link.</span>
        ) : (
          <Link className="link" to="/signup">
            Ask for an account
          </Link>
        )}
      </Under>
    </Outside>
  );
}

/** The second step: six digits, sent as soon as they're all in. Also after choosing a new password. */
export function CodeStep({ email, password, onDone, onAgain }: { email: string; password: string; onDone: () => void | Promise<void>; onAgain: () => void }) {
  const [code, setCode] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [lost, setLost] = useState(false);
  async function send(totpCode: string) {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      await api("/api/auth/login", { method: "POST", json: { email, password, totpCode } });
      await onDone();
    } catch (err) {
      // The password was right a moment ago, so it's the code.
      setError(err instanceof ApiError && err.status === 401 ? "That code didn't work. Wait for the next one and type that." : said(err));
      setCode("");
    } finally {
      setBusy(false);
    }
  }
  if (lost) return <Forgot email={email} kind="phone" onBack={() => setLost(false)} />;
  return (
    <Outside title="Now your code" note={`Six digits from your authenticator app, for ${email}.`}>
      <form
        className="space-y-5"
        onSubmit={(e) => {
          e.preventDefault();
          void send(code);
        }}
      >
        <CodeField value={code} onChange={setCode} onFull={(v) => void send(v)} />
        <Problem>{error}</Problem>
        <button className="btn-primary btn-lg w-full" disabled={busy || code.length < 6}>
          {busy ? "Checking…" : "Sign in"}
        </button>
      </form>
      <Under>
        <button type="button" className="link" onClick={onAgain}>
          Start again
        </button>
        <button type="button" className="link" onClick={() => setLost(true)}>
          Lost your phone? Ask an admin
        </button>
      </Under>
    </Outside>
  );
}

/** There's no email to send, so this asks an admin. It says the same whether or not the address has an account. */
function Forgot({ email: known, kind = "password", onBack }: { email: string; kind?: "password" | "phone"; onBack: () => void }) {
  const { session } = useSession();
  const [email, setEmail] = useState(known);
  const [human, setHuman] = useState<string | null>(null);
  const [tries, setTries] = useState(0);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [asked, setAsked] = useState(false);
  const key = session?.turnstileSiteKey;
  async function ask(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      await api("/api/auth/help", { method: "POST", json: { email, kind, human: human ?? undefined } });
      setAsked(true);
    } catch (err) {
      setError(said(err));
      setTries((t) => t + 1); // a Turnstile answer works once
    } finally {
      setBusy(false);
    }
  }
  if (asked)
    return (
      <Outside
        status
        title="Asked. Now an admin helps."
        note={
          kind === "phone"
            ? `If ${email} has an account here, an admin can take the old authenticator off. Then your password is enough to sign in, and you set up a new one.`
            : `If ${email} has an account here, an admin can make you a link for a new password. It isn't sent by email: they give it to you.`
        }
      >
        <p className="text-[15px] text-fg-secondary">To be quicker, {supportLine()}.</p>
        <button type="button" className="btn-ghost btn-lg w-full" onClick={onBack}>
          Back
        </button>
      </Outside>
    );
  return (
    <Outside title={kind === "phone" ? "Lost your phone?" : "Forgot your password?"} note={kind === "phone" ? "An admin can take the old authenticator off your account." : "An admin makes you a link for a new one."}>
      <form onSubmit={ask} className="space-y-5">
        <BigField label="The email you sign in with" type="email" autoComplete="username" required autoFocus value={email} onChange={(e) => setEmail(e.target.value)} />
        {key && <Turnstile siteKey={key} action="help" onToken={setHuman} resetKey={tries} />}
        <Problem>{error}</Problem>
        <button className="btn-primary btn-lg w-full" disabled={busy || (!!key && !human)}>
          {busy ? "Asking…" : "Ask an admin"}
        </button>
      </form>
      <Under>
        <button type="button" className="link" onClick={onBack}>
          Back
        </button>
      </Under>
    </Outside>
  );
}
