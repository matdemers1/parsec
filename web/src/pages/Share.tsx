import { useQuery } from "@tanstack/react-query";
import { useEffect, useRef, useState, type DragEvent, type ReactNode } from "react";
import { Link, useParams } from "react-router-dom";
import { Bar, Swatch } from "../components/bits.tsx";
import { Popover } from "../components/dialog.tsx";
import { Icon } from "../components/icons.tsx";
import { Logo } from "../components/Layout.tsx";
import { Turnstile } from "../components/Turnstile.tsx";
import { SettingRow, Stepper } from "../components/ui.tsx";
import { api, ApiError } from "../lib/api.ts";
import { BRAND } from "../lib/brand.ts";
import { ago } from "../lib/format.ts";
import { fits, lookAt, type ModelLook } from "../lib/modelPicture.ts";
import { filesFromDrop, filesFromInput, uploadFile, type PickedFile } from "../lib/upload.ts";

/**
 * A drop-off link (PARSEC-REQ-032, PARSEC-T-45.3): someone without an account (whose own printer is too small) sends
 * STL/3MF files into one of the owner's projects, picks a color and how many, and comes back to see how they're doing.
 */

type PieceState = "printed" | "printing" | "queued" | "waiting";
interface SharePart {
  id: string;
  name: string;
  qty: number;
  printed: number;
  state: PieceState;
  filament: { name: string; hex: string } | null;
}
interface ShareSend {
  id: number;
  sentAt: string;
  note: string;
  files: string[];
  warnings: string[];
  removed: boolean;
  parts: SharePart[];
}
interface Bed {
  x: number;
  y: number;
  z: number;
}
interface ShareView {
  project: string;
  sender: string;
  owner: string | null;
  endsAt: string | null;
  /** It takes no more files, but still shows how what was sent is doing. */
  ended: boolean;
  material: string;
  printers: { name: string; bed: Bed }[];
  filaments: { code: string; name: string; hex: string }[];
  defaultFilament: string;
  maxCopies: number;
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
const mm = (s: [number, number, number]) => `${s.map((v) => Math.round(v)).join(" × ")} mm`;
type Row = PickedFile & { sent: number; state: "waiting" | "sending" | "done" | "failed"; error?: string; stored?: string; copies: number; look?: ModelLook };

export default function Share() {
  const { token = "" } = useParams();
  const base = `/api/share/${token}`;
  const q = useQuery({ queryKey: ["share", token], queryFn: () => api<ShareView>(base), retry: (n, e) => n < 2 && !(e instanceof ApiError && e.status >= 400 && e.status < 500), refetchInterval: 60_000 });
  // What was just sent, and whether they're sending more: until then, coming back shows how it's going.
  const [sent, setSent] = useState(false);
  const [more, setMore] = useState(false);
  const v = q.data;
  const status = q.error instanceof ApiError ? q.error.status : null;
  // Turned off while the page was open: say so instead of showing what it last was.
  const gone = status === 410 || status === 404;
  return (
    <div className="min-h-screen">
      <header className="mx-auto flex max-w-6xl items-center gap-2.5 px-4 pt-5 lg:px-8">
        <Logo className="h-7 w-7" />
        <span className="flex-1 text-lg font-semibold tracking-tight">{BRAND.name}</span>
        <Link className="rounded-lg px-2 py-1.5 text-sm font-semibold hover:underline" to="/signin">
          Sign in
        </Link>
      </header>
      <main className="mx-auto max-w-[720px] px-4 pb-16 pt-10 sm:pt-14">
        {q.isLoading ? (
          <p className="text-sm text-fg-secondary">Opening the link…</p>
        ) : gone || !v ? (
          status === 410 ? (
            <Head title="This link has been turned off">Ask whoever sent it for a new one if you have more to print.</Head>
          ) : status === 404 ? (
            <Head title="This link doesn't work">Check that you have all of it, or ask whoever sent it for a new one.</Head>
          ) : (
            <Head title="Couldn't open the link">
              {(q.error as Error)?.message}{" "}
              <button className="font-semibold text-fg underline" onClick={() => void q.refetch()}>
                Try again
              </button>
            </Head>
          )
        ) : v.ended ? (
          <>
            <Head title="This link has ended">
              It doesn't take new files any more. {v.sends.length ? "Here's how the ones you sent are doing." : ""} {v.owner ? `Ask ${v.owner}` : "Ask whoever sent it"} for a new one if you have more to print.
            </Head>
            <Sent token={token} sends={v.sends} />
          </>
        ) : v.sends.length && !more ? (
          <>
            <Head title={sent ? `Sent. They're in ${v.owner ? `${v.owner}'s` : "the"} queue.` : `Hi ${v.sender}, here's how it's going`}>{sent ? "Keep this link. It shows how your pieces are getting on." : `Everything you've sent for ${v.project}.`}</Head>
            <Sent token={token} sends={v.sends} />
            <button className="btn-ghost mt-4" onClick={() => setMore(true)}>
              <Icon name="send" className="h-4 w-4" />
              Send more
            </button>
          </>
        ) : (
          <>
            <Head title={`Hi ${v.sender}, send ${v.owner ?? "us"} your files`}>They go into {v.project} and get printed when there's room.</Head>
            <SendFiles
              base={base}
              v={v}
              onSent={async () => {
                await q.refetch();
                setSent(true);
                setMore(false);
                window.scrollTo({ top: 0 });
              }}
            />
            {v.sends.length > 0 && (
              <button className="btn-quiet mt-4" onClick={() => setMore(false)}>
                Back to what you've sent
              </button>
            )}
          </>
        )}
      </main>
    </div>
  );
}

function Head({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="mb-6">
      <h1 className="text-[30px] font-semibold leading-tight tracking-tight sm:text-4xl">{title}</h1>
      <p className="mt-2 text-[15px] text-fg-secondary sm:text-base">{children}</p>
    </div>
  );
}

function SendFiles({ base, v, onSent }: { base: string; v: ShareView; onSent: () => Promise<void> }) {
  const [rows, setRows] = useState<Row[]>([]);
  const [filament, setFilament] = useState(v.defaultFilament);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [over, setOver] = useState(false);
  const [wrong, setWrong] = useState<string | null>(null);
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
      setWrong((e as Error).message);
      setTries((t) => t + 1);
    } finally {
      setChecking(false);
    }
  }
  const passHeader = pass ? { "X-Parsec-Human": pass } : undefined;
  const patch = (path: string, p: Partial<Row>) => setRows((rs) => rs.map((r) => (r.path === path ? { ...r, ...p } : r)));

  const add = (picked: PickedFile[]) => {
    const models = picked.filter((p) => MODEL.test(p.path)).map((p) => ({ ...p, path: p.path.split("/").pop()! }));
    if (!models.length) return setWrong("Send .stl, .3mf or .zip files.");
    setWrong(null);
    const fresh = models.filter((p, i) => !rows.some((x) => x.path === p.path) && models.findIndex((x) => x.path === p.path) === i);
    setRows((r) => [...r, ...fresh.map((p) => ({ ...p, sent: 0, state: "waiting" as const, copies: 1 }))]);
    if (fresh.length < models.length) setWrong("You already have a file with that name in the list. Rename one to send both.");
    // One after another: a big model takes a moment to draw.
    void fresh.reduce((wait, p) => wait.then(async () => patch(p.path, { look: await lookAt(p.file) })), Promise.resolve());
  };

  async function send() {
    setBusy(true);
    setWrong(null);
    const stored = new Map(rows.filter((r) => r.stored).map((r) => [r.path, r.stored!]));
    const queue = rows.filter((r) => !r.stored);
    let again = false;
    await Promise.all(
      Array.from({ length: 2 }, async () => {
        for (let r = queue.shift(); r; r = queue.shift()) {
          patch(r.path, { state: "sending", error: undefined });
          try {
            const res = await uploadFile(base, r, (sent) => patch(r!.path, { sent }), undefined, passHeader);
            patch(r.path, { state: "done", stored: res.path, sent: r.file.size });
            stored.set(r.path, res.path);
          } catch (e) {
            again ||= (e as Error).message.includes("human check");
            patch(r.path, { state: "failed", error: (e as Error).message });
          }
        }
      }),
    );
    if (stored.size < rows.length) {
      setBusy(false);
      // The pass ran out mid-visit: ask again.
      if (again) setPass(null);
      return setWrong("Some files didn't upload. Send again to retry them.");
    }
    try {
      await api(`${base}/sends`, {
        method: "POST",
        headers: passHeader,
        json: { paths: [...new Set(stored.values())], filament, perFile: Object.fromEntries(rows.map((r) => [stored.get(r.path)!, r.copies])), ...(note.trim() ? { note: note.trim() } : {}) },
      });
      await onSent();
    } catch (e) {
      if ((e as Error).message.includes("human check")) setPass(null);
      setWrong((e as Error).message);
      setBusy(false);
    }
  }

  const biggest = v.printers.reduce<Bed | null>((a, p) => (!a || p.bed.x * p.bed.y > a.x * a.y ? p.bed : a), null);
  const onDrop = async (e: DragEvent) => {
    e.preventDefault();
    setOver(false);
    if (!busy) add(await filesFromDrop(e.dataTransfer));
  };
  return (
    <div className="space-y-4" onDragOver={(e) => (e.preventDefault(), setOver(true))} onDragLeave={(e) => !e.currentTarget.contains(e.relatedTarget as Node | null) && setOver(false)} onDrop={onDrop}>
      <button
        type="button"
        disabled={busy}
        onClick={() => files.current?.click()}
        className={`flex w-full flex-col items-center rounded-[28px] border-2 border-dashed px-5 text-center ${rows.length ? "py-6" : "py-12"} ${over ? "border-accent-teal bg-accent-teal/5" : "border-edge-strong bg-surface-raised hover:border-fg-muted"}`}
      >
        <Icon name="import" className="h-7 w-7" />
        <span className="mt-3 text-[17px] font-semibold">
          <span className="coarse:hidden">Drop STL, 3MF or zip files here</span>
          <span className="hidden coarse:inline">Choose STL, 3MF or zip files</span>
        </span>
        <span className="mt-1 text-sm text-fg-secondary">
          {biggest && `Up to ${biggest.x} × ${biggest.y} × ${biggest.z} mm. `}
          <span className="coarse:hidden">
            Or <b className="font-semibold text-fg">choose files</b>
          </span>
        </span>
      </button>
      <input ref={files} type="file" className="hidden" aria-label="Files to send" multiple accept=".stl,.3mf,.zip" onChange={(e) => (e.target.files && add(filesFromInput(e.target.files)), (e.target.value = ""))} />
      {rows.length > 0 && (
        <>
          <section className="card rounded-[28px] px-5 py-2" aria-label="Files to send">
            <ul className="divide-y divide-edge">
              {rows.map((r) => (
                <FileRow key={r.path} r={r} busy={busy} max={v.maxCopies} beds={v.printers.map((p) => p.bed)} onCopies={(copies) => patch(r.path, { copies })} onRemove={() => setRows((rs) => rs.filter((x) => x.path !== r.path))} />
              ))}
            </ul>
            <div className="divide-y divide-edge border-t border-edge">
              <SettingRow title="Color" note={v.material}>
                <ColorPick filaments={v.filaments} value={filament} disabled={busy} onChange={setFilament} />
              </SettingRow>
              <label className="flex flex-wrap items-center gap-x-5 gap-y-2 py-3">
                <span className="text-[15px] font-medium sm:flex-1">Note</span>
                <input className="input w-full sm:w-96" placeholder="What it's for, when you need it" maxLength={500} disabled={busy} value={note} onChange={(e) => setNote(e.target.value)} />
              </label>
            </div>
          </section>
          <div className="flex flex-wrap items-center justify-between gap-3">
            {pass ? (
              <span className="flex items-center gap-2 text-sm text-fg-secondary">
                <Icon name="checked" className="h-4 w-4 text-status-good" />
                You're human, checked by Turnstile
              </span>
            ) : v.turnstileSiteKey ? (
              <div className="w-full sm:w-[300px]">
                <Turnstile siteKey={v.turnstileSiteKey} action="dropoff" onToken={(t) => void human(t)} resetKey={tries} />
              </div>
            ) : (
              <p className="text-sm text-fg-secondary">This link can't take files until its owner finishes setting up the human check.</p>
            )}
            <button className="btn-primary btn-lg max-sm:w-full" disabled={busy || !pass || checking} onClick={() => void send()}>
              <Icon name="send" className="h-5 w-5" />
              {busy ? "Sending…" : rows.some((r) => r.state === "failed") ? "Send again" : `Send ${rows.length} ${rows.length === 1 ? "file" : "files"}`}
            </button>
          </div>
        </>
      )}
      {wrong && (
        <p role="alert" className="rounded-2xl bg-status-bad/10 px-4 py-3 text-sm text-status-bad">
          {wrong}
        </p>
      )}
    </div>
  );
}

function FileRow({ r, busy, max, beds, onCopies, onRemove }: { r: Row; busy: boolean; max: number; beds: Bed[]; onCopies: (n: number) => void; onRemove: () => void }) {
  const dims = r.look?.size;
  const big = dims && beds.length > 0 && !beds.some((b) => fits(dims, b));
  return (
    <li className="flex flex-wrap items-center gap-x-4 gap-y-2 py-3">
      <span className="picture grid h-14 w-14 shrink-0 place-items-center rounded-[14px]">{r.look?.picture ? <img src={r.look.picture} alt="" className="h-12 w-12 object-contain" /> : <Icon name="box" className="h-6 w-6 text-fg-muted" />}</span>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-[15px] font-semibold">{r.path}</span>
        <span className={`block text-[13px] ${r.state === "failed" ? "text-status-bad" : big ? "text-status-warn" : "text-fg-secondary"}`}>
          {r.state === "failed" ? r.error : r.state === "sending" ? `${Math.round((100 * r.sent) / Math.max(1, r.file.size))}% sent` : r.state === "done" ? "Uploaded" : big ? `${mm(dims)}, too big for the printers here` : dims ? mm(dims) : size(r.file.size)}
        </span>
        {r.state === "sending" && <Bar className="mt-1.5" value={r.sent} of={r.file.size} />}
      </span>
      <span className="flex items-center gap-2 max-sm:ml-[72px]">
        <span className="text-sm text-fg-secondary">Copies</span>
        <Stepper label={`copies of ${r.path}`} value={r.copies} min={1} max={max} disabled={busy} onChange={onCopies} />
        <button type="button" className="icon-btn" disabled={busy} aria-label={`Remove ${r.path}`} onClick={onRemove}>
          <Icon name="close" className="h-4 w-4" />
        </button>
      </span>
    </li>
  );
}

function ColorPick({ filaments, value, disabled, onChange }: { filaments: ShareView["filaments"]; value: string; disabled: boolean; onChange: (code: string) => void }) {
  const [at, setAt] = useState<HTMLElement | null>(null);
  const now = filaments.find((f) => f.code === value);
  return (
    <>
      <button type="button" className="btn-ghost" disabled={disabled} aria-haspopup="dialog" aria-expanded={!!at} aria-label={`Color: ${now?.name ?? "none"}`} onClick={(e) => setAt(at ? null : e.currentTarget)}>
        {now && <Swatch hex={now.hex} size="h-4 w-4" />}
        {now?.name ?? "Pick one"}
        <Icon name="down" className="h-4 w-4 text-fg-muted" />
      </button>
      {at && (
        <Popover at={at} label="Color" onClose={() => setAt(null)} width="w-64">
          <ul className="max-h-80 overflow-y-auto">
            {filaments.map((f) => (
              <li key={f.code}>
                <button
                  type="button"
                  aria-pressed={f.code === value}
                  className={`flex w-full items-center gap-3 rounded-lg px-2.5 py-2 text-left text-sm font-medium hover:bg-surface-control ${f.code === value ? "bg-surface-control" : ""}`}
                  onClick={() => {
                    onChange(f.code);
                    setAt(null);
                    at.focus();
                  }}
                >
                  <Swatch hex={f.hex} size="h-5 w-5" />
                  <span className="flex-1">{f.name}</span>
                  {f.code === value && <Icon name="check" className="h-4 w-4" />}
                </button>
              </li>
            ))}
          </ul>
        </Popover>
      )}
    </>
  );
}

const when = (at: string) => (Date.now() - Date.parse(at) < 90_000 ? "just now" : ago(at));

function Sent({ token, sends }: { token: string; sends: ShareSend[] }) {
  if (!sends.length) return null;
  return (
    <section className="card rounded-[28px] px-5 py-2" aria-label="What you've sent">
      <h2 className="border-b border-edge py-3 text-sm font-semibold text-fg-secondary">What you've sent</h2>
      <ul className="divide-y divide-edge">
        {sends.map((s) =>
          s.removed ? (
            <li key={s.id} className="flex items-center gap-4 py-3">
              <span className="picture grid h-14 w-14 shrink-0 place-items-center rounded-[14px]">
                <Icon name="box" className="h-6 w-6 text-fg-muted" />
              </span>
              <span className="min-w-0 flex-1">
                <span className="block truncate text-[15px] font-semibold">{s.files.join(", ")}</span>
                <span className="block text-[13px] text-fg-secondary">Sent {when(s.sentAt)}</span>
              </span>
              <span className="text-sm text-fg-secondary">Not being printed</span>
            </li>
          ) : (
            s.parts.map((p, i) => (
              <li key={p.id} className="flex items-center gap-4 py-3">
                <Picture src={`/api/share/${token}/pieces/${encodeURIComponent(p.id)}.png`} />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[15px] font-semibold">
                    {p.name}
                    {p.qty > 1 && `, ${p.qty}`}
                  </span>
                  <span className="block text-[13px] text-fg-secondary">
                    {p.filament ? `${p.filament.name}, sent` : "Sent"} {when(s.sentAt)}
                  </span>
                  {i === 0 && s.note && <span className="mt-0.5 block text-[13px] text-fg-secondary">“{s.note}”</span>}
                  {i === 0 && s.warnings.length > 0 && <span className="mt-0.5 block text-[13px] text-status-warn">{s.warnings.join("; ")}</span>}
                </span>
                <State p={p} />
              </li>
            ))
          ),
        )}
      </ul>
    </section>
  );
}

function Picture({ src }: { src: string }) {
  const [failed, setFailed] = useState(false);
  useEffect(() => setFailed(false), [src]);
  return <span className="picture grid h-14 w-14 shrink-0 place-items-center rounded-[14px]">{failed ? <Icon name="box" className="h-6 w-6 text-fg-muted" /> : <img src={src} alt="" loading="lazy" className="h-12 w-12 object-contain" onError={() => setFailed(true)} />}</span>;
}

function State({ p }: { p: SharePart }) {
  const look = "shrink-0 text-right text-sm font-semibold";
  if (p.state === "printed") return <span className={`${look} text-status-good`}>Printed</span>;
  if (p.printed > 0) return <span className={`${look} tabular`}>{`${p.printed} of ${p.qty} printed`}</span>;
  if (p.state === "printing") return <span className={look}>Printing now</span>;
  return <span className={`${look} text-fg-secondary`}>{p.state === "queued" ? "In the queue" : "Waiting"}</span>;
}
