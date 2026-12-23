import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import { api } from "../lib/api.ts";
import { useSession } from "../lib/session.tsx";
import { useToast } from "../lib/toast.tsx";
import { DialogActions } from "./dialog.tsx";

/** Two-step sign-in with an authenticator app (TOTP): scan the code, type what it shows. `onCancel` when it can wait. */
export function TwoStep({ onDone, onCancel }: { onDone?: () => void; onCancel?: () => void }) {
  const { session } = useSession();
  const qc = useQueryClient();
  const toast = useToast();
  const [enrol, setEnrol] = useState<{ secret: string; qr: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [code, setCode] = useState("");
  const on = session?.totpEnrolled;
  const asked = useRef(false);
  useEffect(() => {
    if (asked.current) return;
    asked.current = true;
    api<{ secret: string; qr: string }>("/api/auth/totp/enrol", { method: "POST" }).then(setEnrol, (e: Error) => setError(e.message));
  }, []);
  if (!enrol) return <p className={`text-sm ${error ? "text-status-bad" : "text-fg-muted"}`}>{error ?? "Making your code…"}</p>;
  return (
    <form
      className="space-y-4"
      onSubmit={async (e) => {
        e.preventDefault();
        setError(null);
        try {
          await api("/api/auth/totp/confirm", { method: "POST", json: { code } });
          toast({ text: "Two-step sign-in is on. You'll need a code next time you sign in.", tone: "good" });
          await qc.invalidateQueries();
          onDone?.();
        } catch (err) {
          setError((err as Error).message);
        }
      }}
    >
      <p className="text-sm text-fg-secondary">
        Scan this with an authenticator app (1Password, Google Authenticator, Authy), then type the 6 digits it shows.
        {on && " The one you use now keeps working until then."}
      </p>
      <div className="flex flex-wrap items-center gap-4">
        <img src={enrol.qr} alt="QR code for your authenticator app" className="rounded-xl bg-white p-2" width={180} height={180} />
        <div className="min-w-0 flex-1 basis-40 space-y-1">
          <p className="text-xs text-fg-muted">Can't scan it? Type this in instead:</p>
          <p className="break-all font-mono text-xs">{enrol.secret}</p>
        </div>
      </div>
      <label className="block space-y-1.5">
        <span className="label block">6-digit code</span>
        <input className="input tabular" inputMode="numeric" autoComplete="one-time-code" autoFocus value={code} onChange={(e) => setCode(e.target.value)} aria-invalid={!!error} />
        {error && (
          <span className="block text-xs text-status-bad" role="alert">
            {error}
          </span>
        )}
      </label>
      <DialogActions>
        {onCancel && (
          <button type="button" className="btn-ghost" onClick={onCancel}>
            Not now
          </button>
        )}
        <button className="btn-primary" disabled={code.replace(/\s/g, "").length < 6}>
          Turn on
        </button>
      </DialogActions>
    </form>
  );
}
