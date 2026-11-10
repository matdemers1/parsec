import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { Spinner } from "../components/bits.tsx";
import { api, type Settings as S } from "../lib/api.ts";
import { ago } from "../lib/format.ts";
import { useSession } from "../lib/session.tsx";
import { useToast } from "../lib/toast.tsx";

export default function Settings() {
  const { owner, session } = useSession();
  const qc = useQueryClient();
  const toast = useToast();
  const q = useQuery({ queryKey: ["settings"], queryFn: () => api<{ settings: S; defaults: S }>("/api/settings") });
  const [draft, setDraft] = useState<S | null>(null);
  useEffect(() => {
    if (q.data && !draft) setDraft(q.data.settings);
  }, [q.data, draft]);
  const save = useMutation({
    mutationFn: (s: S) => api<{ plates: number; needsSplit: string[] }>("/api/settings", { method: "PATCH", json: s }),
    onSuccess: (r) => {
      toast({ text: `Saved and re-planned: ${r.plates} plates, ${r.needsSplit.length} parts need splitting`, tone: "good" });
      void qc.invalidateQueries();
    },
    onError: (e) => toast({ text: (e as Error).message, tone: "bad" }),
  });
  const replan = useMutation({
    mutationFn: () => api<{ plates: number }>("/api/plan", { method: "POST" }),
    onSuccess: (r) => {
      toast({ text: `Re-planned into ${r.plates} plates`, tone: "good" });
      void qc.invalidateQueries();
    },
  });
  if (!owner) return <p className="text-sm text-muted">Sign in to change settings.</p>;
  if (!draft) return <Spinner />;
  const num = (k: keyof S, label: string, step = 1, help?: string) => (
    <label className="block space-y-1">
      <span className="label">{label}</span>
      <input className="input" type="number" step={step} value={draft[k] as number} onChange={(e) => setDraft({ ...draft, [k]: Number(e.target.value) })} />
      {help && <span className="block text-xs text-muted">{help}</span>}
    </label>
  );
  const bed = (p: "x1c" | "h2s") => (
    <fieldset className="space-y-2">
      <legend className="label">{draft.beds[p].name} bed (mm)</legend>
      <div className="grid grid-cols-3 gap-2">
        {(["x", "y", "z"] as const).map((a) => (
          <input key={a} aria-label={`${p} ${a}`} className="input" type="number" value={draft.beds[p][a]} onChange={(e) => setDraft({ ...draft, beds: { ...draft.beds, [p]: { ...draft.beds[p], [a]: Number(e.target.value) } } })} />
        ))}
      </div>
    </fieldset>
  );
  return (
    <div className="mx-auto max-w-2xl space-y-6">
      <h1 className="font-display text-3xl font-bold">Settings</h1>
      <section className="card space-y-4 p-4">
        <h2 className="font-display text-lg font-bold">Build</h2>
        <div className="grid gap-4 sm:grid-cols-2">
          {num("scale", "Scale (1 = 100%)", 0.05, "Changes fit, splits, weight and time everywhere.")}
          {num("nozzle", "Nozzle (mm)", 0.1)}
          {bed("x1c")}
          {bed("h2s")}
          {num("lookaheadPages", "Look-ahead (booklet pages)", 1, "How far ahead a plate may pull same-colour pieces.")}
          {num("targetPlateHours", "Target plate length (hours)", 0.5)}
          {num("spacingMm", "Gap between pieces (mm)", 0.5)}
          {num("utilisation", "Printer busy share for the ETA", 0.05, "Used until enough plates are done to learn it.")}
        </div>
        <div className="flex flex-wrap gap-2">
          <button className="btn-primary" disabled={save.isPending} onClick={() => save.mutate(draft)}>
            {save.isPending ? "Re-planning…" : "Save and re-plan"}
          </button>
          <button className="btn-ghost" disabled={replan.isPending} onClick={() => replan.mutate()}>
            Re-plan now
          </button>
        </div>
        <p className="text-xs text-muted">Re-planning only touches plates that haven't started. Printing and done plates stay as they are.</p>
      </section>
      <Security totpEnrolled={!!session?.totpEnrolled} linked={!!session?.d3AuthLinked} oidc={!!session?.oidcAvailable} />
      <Files />
      <Activity />
    </div>
  );
}

function Security({ totpEnrolled, linked, oidc }: { totpEnrolled: boolean; linked: boolean; oidc: boolean }) {
  const qc = useQueryClient();
  const toast = useToast();
  const [enrol, setEnrol] = useState<{ secret: string; qr: string } | null>(null);
  const [code, setCode] = useState("");
  return (
    <section id="security" className="card space-y-3 p-4">
      <h2 className="font-display text-lg font-bold">Sign-in</h2>
      <div className="text-sm">
        Authenticator (TOTP): <b className={totpEnrolled ? "text-good" : "text-warn"}>{totpEnrolled ? "on" : "off"}</b>
      </div>
      {!enrol ? (
        <button className="btn-ghost" onClick={async () => setEnrol(await api("/api/auth/totp/enrol", { method: "POST" }))}>
          {totpEnrolled ? "Replace authenticator" : "Set up an authenticator"}
        </button>
      ) : (
        <form
          className="space-y-3"
          onSubmit={async (e) => {
            e.preventDefault();
            try {
              await api("/api/auth/totp/confirm", { method: "POST", json: { code } });
              toast({ text: "Authenticator on. You'll need a code next time you sign in.", tone: "good" });
              setEnrol(null);
              void qc.invalidateQueries({ queryKey: ["session"] });
            } catch (err) {
              toast({ text: (err as Error).message, tone: "bad" });
            }
          }}
        >
          <img src={enrol.qr} alt="QR code for your authenticator app" className="rounded-xl bg-white p-2" width={220} height={220} />
          <p className="break-all font-mono text-xs text-muted">{enrol.secret}</p>
          <input className="input max-w-[12rem] font-mono" inputMode="numeric" placeholder="6-digit code" value={code} onChange={(e) => setCode(e.target.value)} />
          <button className="btn-primary">Turn on</button>
        </form>
      )}
      <PasswordForm />
      <div className="text-sm">
        Sign in with D3 Auth: {linked ? <b className="text-good">linked</b> : oidc ? <a className="font-semibold text-teal" href="/auth/oidc/start?link=1">Link my D3 Auth account</a> : <span className="text-muted">not set up yet (the client has to be registered in the D3 Auth console)</span>}
      </div>
    </section>
  );
}

function Files() {
  return (
    <section className="card space-y-2 p-4 text-sm">
      <h2 className="font-display text-lg font-bold">Source files</h2>
      <p className="text-muted">Owner only. STLs download from each part's card.</p>
      <div className="flex flex-wrap gap-2">
        <a className="btn-ghost" href="/files/booklet" target="_blank" rel="noreferrer">
          Instruction booklet (PDF)
        </a>
        <a className="btn-ghost" href="/files/print-order" target="_blank" rel="noreferrer">
          Print Order.md
        </a>
      </div>
    </section>
  );
}

function Activity() {
  const q = useQuery({ queryKey: ["events"], queryFn: () => api<{ id: number; at: string; action: string; printer: string | null; seq: number | null; undone_at: string | null }[]>("/api/events") });
  return (
    <section className="card p-4">
      <h2 className="font-display text-lg font-bold">Activity</h2>
      <ul className="mt-2 divide-y divide-line text-sm">
        {(q.data ?? []).slice(0, 20).map((e) => (
          <li key={e.id} className={`flex justify-between gap-2 py-2 ${e.undone_at ? "line-through opacity-50" : ""}`}>
            <span>
              {e.action}
              {e.seq !== null && ` · ${e.printer?.toUpperCase()} #${e.seq}`}
            </span>
            <span className="text-muted">{ago(e.at)}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}

function PasswordForm() {
  const toast = useToast();
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  return (
    <form
      className="grid gap-2 sm:grid-cols-[1fr_1fr_auto]"
      onSubmit={async (e) => {
        e.preventDefault();
        try {
          await api("/api/auth/password", { method: "POST", json: { current, next } });
          toast({ text: "Password changed. Other sessions were signed out.", tone: "good" });
          setCurrent("");
          setNext("");
        } catch (err) {
          toast({ text: (err as Error).message, tone: "bad" });
        }
      }}
    >
      <input className="input" type="password" autoComplete="current-password" placeholder="Current password" value={current} onChange={(e) => setCurrent(e.target.value)} required />
      <input className="input" type="password" autoComplete="new-password" placeholder="New password (12+ characters)" minLength={12} value={next} onChange={(e) => setNext(e.target.value)} required />
      <button className="btn-ghost">Change password</button>
    </form>
  );
}
