import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState, type FormEvent } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { BigField, Outside, Problem } from "../components/Outside.tsx";
import { api, ApiError, type ResetInfo } from "../lib/api.ts";
import { date } from "../lib/format.ts";
import { useSession } from "../lib/session.tsx";
import { CodeStep, sentence } from "./SignIn.tsx";
import { NewPassword } from "./SignUp.tsx";

/** Setting a new password from a link an admin made (PARSEC-T-18.6), then straight in with it (PARSEC-T-46.2). */
export default function ResetPassword() {
  const { token = "" } = useParams();
  const nav = useNavigate();
  const qc = useQueryClient();
  const { session } = useSession();
  const q = useQuery({ queryKey: ["reset", token], queryFn: () => api<ResetInfo>(`/api/auth/reset/${token}`), retry: false, staleTime: Infinity });
  const [password, setPassword] = useState("");
  const [again, setAgain] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [code, setCode] = useState(false);

  const enter = async () => {
    await qc.invalidateQueries({ queryKey: ["session"] });
    nav("/");
  };
  async function submit(e: FormEvent) {
    e.preventDefault();
    if (password !== again) return setError("The two passwords don't match.");
    setBusy(true);
    setError("");
    try {
      const { email } = await api<{ email: string }>(`/api/auth/reset/${token}`, { method: "POST", json: { password } });
      try {
        const r = await api<{ status: string }>("/api/auth/login", { method: "POST", json: { email, password } });
        if (r.status === "totp_required") setCode(true);
        else await enter();
      } catch {
        // The password is changed either way: signing in by hand still works.
        nav(`/signin?${new URLSearchParams({ email })}`);
      }
    } catch (err) {
      setError(err instanceof ApiError ? sentence(err.message) : "Something went wrong. Try again.");
    } finally {
      setBusy(false);
    }
  }

  const link = q.data;
  if (code && link) return <CodeStep email={link.email} password={password} onDone={enter} onAgain={() => nav(`/signin?${new URLSearchParams({ email: link.email })}`)} />;
  if (q.isLoading) return <Outside title="Pick a new password" note="Checking the link…" />;
  if (!link)
    return (
      <Outside title="This link doesn't work" note="It was used, it ended, or a newer one replaced it. Ask an admin for a new one.">
        <Link className="btn-ghost btn-lg w-full" to="/signin">
          Go to sign in
        </Link>
      </Outside>
    );
  return (
    <Outside title="Pick a new password" note={`For ${link.displayName || link.email}. ${link.madeBy} made this link. It works once, until ${date(link.expiresAt)}.`}>
      <form onSubmit={submit} className="space-y-5">
        {/* Lets a password manager save the new password against the right account. */}
        <input type="email" autoComplete="username" value={link.email} readOnly hidden />
        <NewPassword label="New password" min={session?.passwordMin} autoFocus value={password} onChange={setPassword} />
        <BigField label="The same again" type="password" autoComplete="new-password" required value={again} onChange={(e) => setAgain(e.target.value)} />
        <Problem>{error}</Problem>
        <button className="btn-primary btn-lg w-full" disabled={busy}>
          {busy ? "Saving…" : "Save and sign in"}
        </button>
        <p className="text-sm text-fg-muted">This signs you out everywhere else.</p>
      </form>
    </Outside>
  );
}
