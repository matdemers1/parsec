import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Link } from "react-router-dom";
import { Bar, Spinner } from "../components/bits.tsx";
import { api, type LibraryPrinter, type MyPrinter } from "../lib/api.ts";
import { useSession } from "../lib/session.tsx";
import { useToast } from "../lib/toast.tsx";

/** You, across projects: how you sign in, your printers, your storage (PARSEC-REQ-020, PARSEC-REQ-021). */
export default function Account() {
  const { session, signedIn, loading } = useSession();
  if (loading) return <Spinner />;
  if (!signedIn || !session) return <p className="text-sm text-muted">Sign in to see your account.</p>;
  return (
    <div className="mx-auto max-w-2xl space-y-6">
      <div>
        <h1 className="font-display text-3xl font-bold">Account</h1>
        <p className="text-sm text-muted">{session.user?.email}</p>
      </div>
      <Security />
      <Printers />
      <Storage />
      {session.isAdmin && <AdminInvite />}
    </div>
  );
}

function Security() {
  const { session } = useSession();
  const qc = useQueryClient();
  const toast = useToast();
  const [enrol, setEnrol] = useState<{ secret: string; qr: string } | null>(null);
  const [code, setCode] = useState("");
  const s = session!;
  return (
    <section id="security" className="card space-y-3 p-4">
      <h2 className="font-display text-lg font-bold">Sign-in</h2>
      {s.hasPassword && (
        <>
          <div className="text-sm">
            Authenticator (TOTP): <b className={s.totpEnrolled ? "text-good" : "text-warn"}>{s.totpEnrolled ? "on" : "off"}</b>
          </div>
          {!enrol ? (
            <button className="btn-ghost" onClick={async () => setEnrol(await api("/api/auth/totp/enrol", { method: "POST" }))}>
              {s.totpEnrolled ? "Replace authenticator" : "Set up an authenticator"}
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
        </>
      )}
      <div className="text-sm">
        Sign in with D3 Auth:{" "}
        {s.d3AuthLinked ? (
          <b className="text-good">linked</b>
        ) : s.oidcAvailable ? (
          <a className="font-semibold text-teal" href="/auth/oidc/start?link=1">
            Link my D3 Auth account
          </a>
        ) : (
          <span className="text-muted">not set up yet (the client has to be registered in the D3 Auth console)</span>
        )}
      </div>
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

/** Your printers, added from Bambu Studio's printer list. A project prints on some of its owner's printers. */
function Printers() {
  const qc = useQueryClient();
  const toast = useToast();
  const mine = useQuery({ queryKey: ["printers"], queryFn: () => api<MyPrinter[]>("/api/printers") });
  const lib = useQuery({ queryKey: ["printer-library"], queryFn: () => api<LibraryPrinter[]>("/api/printer-library"), staleTime: Infinity });
  const [model, setModel] = useState("");
  const refresh = () => void qc.invalidateQueries();
  const onError = (e: unknown) => toast({ text: (e as Error).message, tone: "bad" });
  const add = useMutation({
    mutationFn: () => api<MyPrinter>("/api/printers", { method: "POST", json: { model } }),
    onSuccess: (p) => {
      toast({ text: `${p.name} added. Turn it on for a project in that project's Settings.`, tone: "good" });
      setModel("");
      refresh();
    },
    onError,
  });
  const rename = useMutation({ mutationFn: ({ id, name }: { id: number; name: string }) => api(`/api/printers/${id}`, { method: "PATCH", json: { name } }), onSuccess: refresh, onError });
  const remove = useMutation({ mutationFn: (id: number) => api(`/api/printers/${id}`, { method: "DELETE" }), onSuccess: refresh, onError });
  const chosen = lib.data?.find((p) => p.key === model);
  return (
    <section id="printers" className="card space-y-3 p-4">
      <h2 className="font-display text-lg font-bold">Your printers</h2>
      {!mine.data ? (
        <Spinner />
      ) : mine.data.length === 0 ? (
        <p className="text-sm text-muted">None yet.</p>
      ) : (
        <ul className="space-y-2">
          {mine.data.map((p) => (
            <li key={p.id} className="flex flex-wrap items-center gap-2 rounded-xl bg-bg2 px-3 py-2 text-sm">
              <span className="min-w-0 flex-1">
                <b>{p.name}</b> <span className="font-mono text-xs text-muted">{p.code.toUpperCase()}</span>
                <span className="block text-xs text-muted tabular">
                  {p.bed.x}×{p.bed.y}×{p.bed.z} mm{p.projects.length > 0 && ` · ${p.projects.join(", ")}`}
                </span>
              </span>
              <button
                className="text-xs text-teal"
                onClick={() => {
                  const name = prompt("Name this printer", p.name);
                  if (name?.trim()) rename.mutate({ id: p.id, name });
                }}
              >
                Rename
              </button>
              {p.projects.length === 0 && (
                <button className="text-xs text-bad" onClick={() => confirm(`Remove ${p.name}?`) && remove.mutate(p.id)}>
                  Remove
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
      <div className="flex flex-col gap-2 sm:flex-row">
        <select className="input min-w-0 flex-1" aria-label="Printer model" value={model} onChange={(e) => setModel(e.target.value)}>
          <option value="">Add a Bambu printer…</option>
          {(lib.data ?? []).map((p) => (
            <option key={p.key} value={p.key}>
              {p.name} ({p.bed.x}×{p.bed.y}×{p.bed.z} mm)
            </option>
          ))}
        </select>
        <button className="btn-primary" disabled={!model || add.isPending} onClick={() => add.mutate()}>
          Add
        </button>
      </div>
      {chosen && (
        <p className="text-xs text-muted">
          Presets: {chosen.presets.strength} / {chosen.presets.standard}, {chosen.presets.filament}
          {chosen.extruders > 1 && ". Two nozzles: Parsec plans one filament per plate, and Bambu Studio may ask how many nozzles are fitted when you open a plate's 3MF."}
        </p>
      )}
    </section>
  );
}

const gb = (b: number) => (b >= 1 << 30 ? `${(b / (1 << 30)).toFixed(1)} GB` : `${(b / (1 << 20)).toFixed(0)} MB`);

function Storage() {
  const q = useQuery({ queryKey: ["storage"], queryFn: () => api<{ quota: number; used: number; projects: { id: number; name: string; bytes: number }[] }>("/api/me/storage") });
  if (!q.data) return null;
  return (
    <section className="card space-y-2 p-4 text-sm">
      <h2 className="font-display text-lg font-bold">Storage</h2>
      <div className="flex justify-between tabular">
        <span>Uploaded files in projects you own</span>
        <span>
          {gb(q.data.used)} of {gb(q.data.quota)}
        </span>
      </div>
      <Bar value={q.data.used} of={q.data.quota} />
      <p className="text-xs text-muted">STL uploads count against this; renders and 3MFs Parsec makes don't.</p>
    </section>
  );
}

function AdminInvite() {
  const toast = useToast();
  const [note, setNote] = useState("");
  const [link, setLink] = useState<string | null>(null);
  const make = useMutation({
    mutationFn: () => api<{ url: string }>("/api/invites", { method: "POST", json: { note } }),
    onSuccess: (r) => setLink(r.url),
    onError: (e) => toast({ text: (e as Error).message, tone: "bad" }),
  });
  return (
    <section className="card space-y-3 p-4">
      <h2 className="font-display text-lg font-bold">Invite someone to make their own projects</h2>
      <p className="text-sm text-muted">
        To share one project, make the link from that project's{" "}
        <Link className="text-teal" to="/projects">
          Settings
        </Link>{" "}
        instead.
      </p>
      <div className="flex gap-2">
        <input className="input min-w-0 flex-1" placeholder="Who it's for" value={note} maxLength={200} onChange={(e) => setNote(e.target.value)} />
        <button className="btn-primary" disabled={make.isPending} onClick={() => make.mutate()}>
          Make link
        </button>
      </div>
      {link && (
        <>
          <input className="input w-full font-mono text-xs" readOnly value={link} onFocus={(e) => e.target.select()} />
          <p className="text-xs text-warn">Shown once, works once, for 14 days.</p>
        </>
      )}
    </section>
  );
}
