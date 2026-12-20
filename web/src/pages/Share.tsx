import { Turnstile } from "../components/Turnstile.tsx";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useRef, useState, type DragEvent } from "react";
import { useParams } from "react-router-dom";
import { Bar, FilamentTag, Swatch } from "../components/bits.tsx";
import { Logo } from "../components/Layout.tsx";
import { api } from "../lib/api.ts";
import { ago } from "../lib/format.ts";
import { filesFromDrop, filesFromInput, uploadFile, type PickedFile } from "../lib/upload.ts";
import { BRAND } from "../lib/brand.ts";

/**
 * A drop-off link (PARSEC-REQ-032): someone without an account (whose own printer is too small) sends STL/3MF files
 * into one of the owner's projects, picks a colour and how many, and follows them through the queue.
 */

type PieceState = "printed" | "printing" | "queued" | "waiting";
interface SharePart {
  name: string;
  qty: number;
  printed: number;
  printing: number;
  queued: number;
  waiting: number;
  state: PieceState;
  filament: { name: string; hex: string } | null;
}
interface ShareSend {
  id: number;
  sentAt: string;
  note: string;
  files: string[];
  warnings: string[];
  pieces: number;
  printed: number;
  removed: boolean;
  parts: SharePart[];
}
interface ShareView {
  project: string;
  sender: string;
  owner: string | null;
  material: string;
  printers: { name: string; bed: { x: number; y: number; z: number } }[];
  filaments: { code: string; name: string; hex: string }[];
  defaultFilament: string;
  room: number;
  maxCopies: number;
  chunk: number;
  sends: ShareSend[];
  /** Draw the human check with this key (PARSEC-P-18); null if Turnstile isn't set up, and sending will say so. */
  turnstileSiteKey: string | null;
}

/** The link's human pass, kept for the tab so a reload doesn't ask again. */
function usePass(base: string): [string | null, (p: string | null, expiresAt?: string) => void] {
  const key = `parsec.human:${base}`;
  const read = () => {
    try {
      const v = JSON.parse(sessionStorage.getItem(key) ?? "null") as { pass: string; expiresAt: string } | null;
      return v && new Date(v.expiresAt).getTime() > Date.now() + 60_000 ? v.pass : null;
    } catch {
      return null;
    }
  };
  const [pass, setPassState] = useState<string | null>(read);
  const set = (p: string | null, expiresAt?: string) => {
    setPassState(p);
    try {
      if (p) sessionStorage.setItem(key, JSON.stringify({ pass: p, expiresAt }));
      else sessionStorage.removeItem(key);
    } catch {
      // private mode: kept for this page only
    }
  };
  return [pass, set];
}

const MODEL = /\.(stl|3mf|zip)$/i;
const size = (b: number) => (b >= 2 ** 20 ? `${(b / 2 ** 20).toFixed(1)} MB` : `${Math.max(1, Math.round(b / 1024))} KB`);
type Row = PickedFile & { sent: number; state: "waiting" | "sending" | "done" | "failed"; error?: string; stored?: string; copies: number };

/** The quick choices for how many of a file; any number up to the link's limit still goes. */
const COPY_CHOICES = [1, 2, 3, 4, 5, 6, 8, 10, 12, 15, 20];

const STATE: Record<PieceState, { label: string; tone: string }> = {
  printed: { label: "Printed", tone: "bg-status-good/15 text-status-good" },
  printing: { label: "Printing", tone: "bg-accent-teal/15 text-accent-teal" },
  queued: { label: "In the queue", tone: "bg-accent-teal/15 text-accent-teal" },
  waiting: { label: "Waiting", tone: "bg-surface-sunken text-fg-muted" },
};

export default function Share() {
  const { token = "" } = useParams();
  const base = `/api/share/${token}`;
  const q = useQuery({ queryKey: ["share", token], queryFn: () => api<ShareView>(base), retry: false, refetchInterval: 60_000 });
  const v = q.data;
  return (
    <div className="min-h-screen px-4 py-8 sm:py-12">
      <div className="mx-auto max-w-2xl space-y-6">
        <header className="flex items-center gap-3">
          <Logo className="h-9 w-9" />
          <span className="text-2xl font-semibold">{BRAND.name}</span>
        </header>
        {q.isLoading ? (
          <p className="text-sm text-fg-muted">Opening the link…</p>
        ) : !v ? (
          <div className="space-y-2">
            <h1 className="title">This link doesn't work</h1>
            <p className="text-sm text-fg-muted">It may have been turned off. Ask whoever sent it for a new one.</p>
          </div>
        ) : (
          <>
            <div>
              <h1 className="title">Hi {v.sender}</h1>
              <p className="mt-1 text-fg-secondary">
                Send {v.owner ? `${v.owner} ` : ""}files to print for <b>{v.project}</b>, and see here how they're getting on.
              </p>
            </div>
            <SendCard base={base} v={v} onSent={() => void q.refetch()} />
            <Sends sends={v.sends} />
          </>
        )}
      </div>
    </div>
  );
}

function SendCard({ base, v, onSent }: { base: string; v: ShareView; onSent: () => void }) {
  const qc = useQueryClient();
  const [rows, setRows] = useState<Row[]>([]);
  const [filament, setFilament] = useState(v.defaultFilament);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [over, setOver] = useState(false);
  const [message, setMessage] = useState<{ text: string; bad?: boolean } | null>(null);
  const files = useRef<HTMLInputElement>(null);
  const [pass, setPass] = usePass(base);
  const [checking, setChecking] = useState(false);
  const [tries, setTries] = useState(0);

  /** Turnstile solved: trade the answer for this link's pass. */
  async function human(token: string | null) {
    if (!token) return;
    setChecking(true);
    try {
      const r = await api<{ pass: string; expiresAt: string }>(`${base}/human`, { method: "POST", json: { human: token } });
      setPass(r.pass, r.expiresAt);
    } catch (e) {
      setMessage({ text: (e as Error).message, bad: true });
      setTries((t) => t + 1);
    } finally {
      setChecking(false);
    }
  }
  const passHeader = pass ? { "X-Parsec-Human": pass } : undefined;

  const add = (picked: PickedFile[]) => {
    const models = picked.filter((p) => MODEL.test(p.path)).map((p) => ({ ...p, path: p.path.split("/").pop()! }));
    if (!models.length) return setMessage({ text: `${BRAND.name} takes .stl, .3mf and .zip files.`, bad: true });
    setMessage(null);
    setRows((r) => [...r, ...models.filter((p) => !r.some((x) => x.path === p.path && x.file.size === p.file.size)).map((p) => ({ ...p, sent: 0, state: "waiting" as const, copies: 1 }))]);
  };
  const patch = (path: string, p: Partial<Row>) => setRows((rs) => rs.map((r) => (r.path === path ? { ...r, ...p } : r)));

  async function send() {
    setBusy(true);
    setMessage(null);
    const stored = new Map(rows.filter((r) => r.stored).map((r) => [r.path, r.stored!]));
    const queue = rows.filter((r) => !r.stored);
    await Promise.all(
      Array.from({ length: 2 }, async () => {
        for (let r = queue.shift(); r; r = queue.shift()) {
          patch(r.path, { state: "sending", error: undefined });
          try {
            const res = await uploadFile(base, r, (sent) => patch(r!.path, { sent }), undefined, passHeader);
            patch(r.path, { state: "done", stored: res.path, sent: r.file.size });
            stored.set(r.path, res.path);
          } catch (e) {
            patch(r.path, { state: "failed", error: (e as Error).message });
          }
        }
      }),
    );
    if (stored.size < rows.length) {
      setBusy(false);
      // The pass ran out mid-visit: ask again.
      if (rows.some((r) => r.error?.includes("human check"))) setPass(null);
      return setMessage({ text: "Some files didn't upload. Press Send again to retry them.", bad: true });
    }
    try {
      const r = await api<{ parts: number; warnings: string[] }>(`${base}/sends`, {
        method: "POST",
        headers: passHeader,
        json: { paths: [...new Set(stored.values())], filament, perFile: Object.fromEntries(rows.map((r) => [stored.get(r.path)!, r.copies])), ...(note.trim() ? { note: note.trim() } : {}) },
      });
      setRows([]);
      setNote("");
      setMessage({ text: `Sent: ${r.parts} ${r.parts === 1 ? "part" : "parts"} added to the queue.` });
      void qc.invalidateQueries({ queryKey: ["share"] });
      onSent();
    } catch (e) {
      if ((e as Error).message.includes("human check")) setPass(null);
      setMessage({ text: (e as Error).message, bad: true });
    } finally {
      setBusy(false);
    }
  }

  const total = rows.reduce((a, r) => a + r.file.size, 0);
  const sent = rows.reduce((a, r) => a + r.sent, 0);
  const chosen = v.filaments.find((f) => f.code === filament);
  const biggest = v.printers.reduce<ShareView["printers"][number] | null>((a, p) => (!a || p.bed.x * p.bed.y > a.bed.x * a.bed.y ? p : a), null);
  const onDrop = async (e: DragEvent) => {
    e.preventDefault();
    setOver(false);
    add(await filesFromDrop(e.dataTransfer));
  };
  return (
    <section className="card space-y-4 p-4 sm:p-5">
      <h2 className="text-base font-semibold">Send files</h2>
      <div
        onDragOver={(e) => {
          e.preventDefault();
          setOver(true);
        }}
        onDragLeave={() => setOver(false)}
        onDrop={onDrop}
        className={`flex flex-col items-center gap-3 rounded-2xl border-2 border-dashed border-edge p-6 text-center ${over ? "border-accent-teal bg-accent-teal/5" : ""}`}
      >
        <div className="font-bold">Drop .stl or .3mf files here</div>
        <button className="btn-ghost" onClick={() => files.current?.click()}>
          Choose files
        </button>
        <input ref={files} type="file" className="hidden" multiple accept=".stl,.3mf,.zip" onChange={(e) => e.target.files && add(filesFromInput(e.target.files))} />
        {biggest && (
          <p className="text-xs text-fg-muted">
            The biggest bed here is the {biggest.name}: {biggest.bed.x} × {biggest.bed.y} × {biggest.bed.z} mm. Parts are printed at the size they're modelled.
          </p>
        )}
      </div>
      {rows.length > 0 && (
        <>
          <ul className="divide-y divide-edge text-sm">
            {rows.map((r) => (
              <li key={r.path} className="flex items-center justify-between gap-2 py-1.5">
                <span className="min-w-0 flex-1 truncate">{r.path}</span>
                <label className="flex shrink-0 items-center gap-1 text-xs text-fg-muted" title="How many of everything in this file">
                  <span className="sr-only">How many of {r.path}</span>
                  <select
                    className="input input-sm w-[4.5rem]"
                    value={r.copies}
                    disabled={busy}
                    onChange={(e) => patch(r.path, { copies: Number(e.target.value) })}
                  >
                    {[...new Set([...COPY_CHOICES.filter((n) => n <= v.maxCopies), r.copies])].sort((a, b) => a - b).map((n) => (
                      <option key={n} value={n}>
                        ×{n}
                      </option>
                    ))}
                  </select>
                </label>
                <span className="flex shrink-0 items-center gap-2 text-xs">
                  <span className={r.state === "failed" ? "text-status-bad" : "text-fg-muted"} title={r.error}>
                    {r.state === "sending" ? `${Math.round((100 * r.sent) / Math.max(1, r.file.size))}%` : r.state === "failed" ? `failed: ${r.error}` : r.state === "done" ? "uploaded" : size(r.file.size)}
                  </span>
                  {!busy && (
                    <button className="text-fg-muted hover:text-status-bad" aria-label={`Remove ${r.path}`} onClick={() => setRows((rs) => rs.filter((x) => x.path !== r.path))}>
                      ×
                    </button>
                  )}
                </span>
              </li>
            ))}
          </ul>
          {busy && <Bar value={sent} of={total} />}
          <div>
            <label className="block space-y-1">
              <span className="label">Colour ({v.material})</span>
              <span className="flex items-center gap-2">
                {chosen && <Swatch hex={chosen.hex} size="h-6 w-6" />}
                <select className="input" value={filament} onChange={(e) => setFilament(e.target.value)}>
                  {v.filaments.map((f) => (
                    <option key={f.code} value={f.code}>
                      {f.name}
                    </option>
                  ))}
                </select>
              </span>
            </label>
          </div>
          <label className="block space-y-1">
            <span className="label">Note (optional)</span>
            <input className="input" placeholder="Anything to know: what it's for, when you need it…" maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} />
          </label>
          <p className="text-xs text-fg-muted">
            Set how many of each file with its ×1 box: ×3 prints everything in that file three times. All in {chosen?.name ?? "the colour above"}. A 3MF with several copies of a part already in it keeps them.
          </p>
          {!pass &&
            (v.turnstileSiteKey ? (
              <div className="space-y-1">
                <span className="label">One quick check that you're a person</span>
                <Turnstile siteKey={v.turnstileSiteKey} action="dropoff" onToken={(t) => void human(t)} resetKey={tries} />
              </div>
            ) : (
              <p className="text-sm text-fg-muted">This link can't take files until its owner finishes setting up the human check.</p>
            ))}
          <button className="btn-primary w-full" disabled={busy || !pass || checking} onClick={() => void send()}>
            {busy ? "Sending…" : rows.some((r) => r.state === "failed") ? "Send again" : `Send ${rows.length} ${rows.length === 1 ? "file" : "files"}`}
          </button>
        </>
      )}
      {message && (
        <p role={message.bad ? "alert" : "status"} className={`rounded-xl border px-3 py-2 text-sm ${message.bad ? "border-status-bad/40 bg-status-bad/10 text-status-bad" : "border-status-good/40 bg-status-good/10 text-status-good"}`}>
          {message.text}
        </p>
      )}
    </section>
  );
}

function Sends({ sends }: { sends: ShareSend[] }) {
  if (!sends.length) return <p className="text-center text-sm text-fg-muted">Nothing sent yet. Files you send show up here with how far they've got.</p>;
  return (
    <section className="space-y-3">
      <h2 className="text-base font-semibold">What you've sent</h2>
      {sends.map((s) => (
        <article key={s.id} className="card space-y-3 p-4">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <div className="min-w-0">
              <div className="truncate font-semibold">{s.files.join(", ")}</div>
              <div className="text-xs text-fg-muted">
                Sent {ago(s.sentAt)}
                {s.note && <> · “{s.note}”</>}
              </div>
            </div>
            <div className="shrink-0 text-sm tabular">
              {s.removed ? <span className="text-fg-muted">taken out of the queue</span> : s.printed === s.pieces ? <span className="font-semibold text-status-good">All printed</span> : `${s.printed} of ${s.pieces} printed`}
            </div>
          </div>
          {!s.removed && <Bar value={s.printed} of={s.pieces} colour="rgb(var(--status-good))" />}
          {s.parts.length > 0 && (
            <ul className="divide-y divide-edge text-sm">
              {s.parts.map((p, i) => (
                <li key={i} className="flex flex-wrap items-center justify-between gap-2 py-1.5">
                  <span className="flex min-w-0 items-center gap-2">
                    <span className="truncate">{p.name}</span>
                    {p.qty > 1 && <span className="text-xs text-fg-muted">× {p.qty}</span>}
                    {p.filament && <FilamentTag name={p.filament.name} hex={p.filament.hex} />}
                  </span>
                  <span className="flex shrink-0 items-center gap-2 text-xs">
                    {p.qty > 1 && p.printed > 0 && p.printed < p.qty && <span className="text-fg-muted tabular">{p.printed}/{p.qty}</span>}
                    <span className={`rounded-full px-2 py-0.5 font-semibold ${STATE[p.state].tone}`}>{STATE[p.state].label}</span>
                  </span>
                </li>
              ))}
            </ul>
          )}
          {s.warnings.length > 0 && <p className="text-xs text-status-warn">{s.warnings.join("; ")}</p>}
        </article>
      ))}
    </section>
  );
}
