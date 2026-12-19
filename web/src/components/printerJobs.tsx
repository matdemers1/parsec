import { useQueries, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { api } from "../lib/api.ts";
import { hours } from "../lib/format.ts";
import { gramsLeft, gramsText, printerRef, usePrintersLive, type AmsTray, type PrinterLive, type Telemetry } from "../lib/printers.ts";
import { useToast } from "../lib/toast.tsx";
import { Icon } from "./Layout.tsx";
import { Switch } from "./printerControls.tsx";
import { CloudPrintDialog } from "./printerConnection.tsx";
import { clock, dayMonth, Panel, Pill, type Tone } from "./ui.tsx";
import { BRAND } from "../lib/brand.ts";

/**
 * Sending a plate to its printer, the printer's job history and its timelapses (PARSEC-T-17.5).
 */

export interface SendablePlate {
  id: number;
  slug: string;
  seq: number;
  project: string;
  filament: string;
  hex: string;
  pieces: number;
  hours: number;
  /** Parts on it printed with supports, when known. */
  supports?: string[];
  /** A multi-colour plate's filaments in slot order (PARSEC-T-22.5); each needs its own tray. */
  slots?: { name: string; hex: string }[] | null;
}

type Tray = { unit: number; slot: number } | "external";
const SEND_STEPS = [
  ["slicing", "Slicing"],
  ["uploading", "Uploading to the printer"],
  ["starting", "Starting the print"],
  ["sent", "Printing"],
] as const;

/** Colour distance, to guess which loaded spool is the plate's filament. */
const dist = (a: string, b: string) => {
  const p = (h: string) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
  const [x, y] = [p(a), p(b)];
  return Math.hypot(x[0] - y[0], x[1] - y[1], x[2] - y[2]);
};

export function SendPlateDialog({ printer, live, plate, onClose }: { printer: { id: number; name: string }; live: PrinterLive; plate: SendablePlate; onClose: () => void }) {
  const t = live.telemetry!;
  const qc = useQueryClient();
  const toast = useToast();
  const loaded: { tray: Tray; label: string; t: AmsTray }[] = [
    ...t.ams.units.flatMap((u) => u.trays.filter((x) => !x.empty).map((x) => ({ tray: { unit: u.id, slot: x.slot } as Tray, label: `${u.name}${u.nozzle ? ` (${u.nozzle} nozzle)` : ""} · slot ${x.slot + 1}`, t: x }))),
    ...(t.ams.external && !t.ams.external.empty ? [{ tray: "external" as Tray, label: "External spool", t: t.ams.external }] : []),
  ];
  // A tray for each of the plate's filaments, guessed by colour, no tray twice (PARSEC-T-22.5).
  const want = plate.slots?.length ? plate.slots : [{ name: plate.filament, hex: plate.hex }];
  const [picks, setPicks] = useState<number[]>(() => {
    const taken = new Set<number>();
    return want.map((w) => {
      const free = loaded.map((l, i) => ({ l, i })).filter(({ l, i }) => !taken.has(i) && (want.length === 1 || l.tray !== "external"));
      const best = free.sort((a, b) => (a.l.t.colour ? dist(a.l.t.colour, w.hex) : 999) - (b.l.t.colour ? dist(b.l.t.colour, w.hex) : 999))[0];
      if (best) taken.add(best.i);
      return best ? best.i : -1;
    });
  });
  const [bedClear, setBedClear] = useState(false);
  const [bedLeveling, setBedLeveling] = useState(true);
  const [flowCali, setFlowCali] = useState(false);
  const [timelapse, setTimelapse] = useState(!!t.camera.timelapse);
  const [sendId, setSendId] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const send = useQuery({
    queryKey: ["printers", printer.id, "send", sendId],
    queryFn: () => api<{ status: string; error: string | null }>(`/api/printers/${printer.id}/sends/${sendId}`),
    enabled: sendId !== null,
    refetchInterval: (q) => (q.state.data && ["sent", "failed"].includes(q.state.data.status) ? false : 1500),
  });
  const status = send.data?.status;
  useEffect(() => {
    if (status === "sent") {
      toast({ text: `${plate.project} #${plate.seq} is on ${printer.name}.`, tone: "good" });
      void qc.invalidateQueries();
    }
  }, [status, plate, printer.name, qc, toast]);
  useEffect(() => {
    const esc = (e: KeyboardEvent) => e.key === "Escape" && !busy && onClose();
    document.addEventListener("keydown", esc);
    return () => document.removeEventListener("keydown", esc);
  }, [onClose, busy]);
  const idle = !["RUNNING", "PAUSE", "PREPARE", "SLICING"].includes(t.state ?? "");
  const card = cardProblem(t.storage, printer.name);
  const chosen = picks.map((i) => loaded[i]);
  const ready = chosen.every(Boolean) && new Set(picks).size === picks.length;
  const go = async () => {
    setBusy(true);
    setError(null);
    try {
      const r = await api<{ sendId: number }>(`/api/p/${plate.slug}/plates/${plate.id}/send`, { method: "POST", json: { bedClear: true, tray: chosen[0].tray, ...(want.length > 1 ? { trays: chosen.map((c) => c.tray) } : {}), bedLeveling, flowCali, timelapse } });
      setSendId(r.sendId);
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  };
  const step = SEND_STEPS.findIndex(([s]) => s === status);
  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/60 sm:items-center sm:p-4" onClick={() => !busy && onClose()}>
      <div role="dialog" aria-modal aria-label={`Send plate #${plate.seq} to ${printer.name}`} className="max-h-[90vh] w-full max-w-lg space-y-4 overflow-y-auto rounded-t-2xl border border-edge-strong bg-surface-raised p-5 shadow-2xl sm:rounded-2xl" onClick={(e) => e.stopPropagation()}>
        <h2 className="text-lg font-semibold">
          Send #{String(plate.seq).padStart(4, "0")} to {printer.name}
        </h2>
        <div className="flex items-center gap-3 rounded-lg bg-surface-sunken px-3 py-2.5 text-sm">
          <span className="h-4 w-4 shrink-0 rounded-full border border-fg/25" style={{ background: plate.hex }} />
          <div className="min-w-0">
            <div className="truncate font-medium">{plate.project}</div>
            <div className="text-xs text-fg-muted">
              {plate.filament} · {plate.pieces} {plate.pieces === 1 ? "piece" : "pieces"} · {hours(plate.hours)}
            </div>
          </div>
        </div>
        {sendId === null ? (
          <>
            <div className="space-y-2">
              <div className="text-xs font-medium uppercase tracking-wide text-fg-muted">Before it starts</div>
              <label className="flex items-start gap-3 text-sm">
                <input type="checkbox" className="mt-0.5 h-4 w-4 accent-[rgb(var(--accent-teal))]" checked={bedClear} onChange={(e) => setBedClear(e.target.checked)} />
                <span>The bed is clear and the plate is in place</span>
              </label>
              {plate.supports && (
                <div className="flex items-center gap-2 text-sm text-fg-secondary">
                  <Icon name="check" className="h-4 w-4" />
                  {plate.supports.length ? `Supports on for ${plate.supports.join(", ")}` : "No supports"}
                </div>
              )}
              {card && (
                <div className="flex items-start gap-2 text-sm text-status-bad">
                  <Icon name="alert" className="mt-0.5 h-4 w-4 shrink-0" />
                  {card}
                </div>
              )}
              <div className={`flex items-center gap-2 text-sm ${idle ? "text-fg-secondary" : "text-status-bad"}`}>
                <Icon name={idle ? "check" : "alert"} className="h-4 w-4" />
                {idle ? `${printer.name} is free` : `${printer.name} is busy with a print`}
              </div>
            </div>
            <div className="space-y-2">
              <div className="text-xs font-medium uppercase tracking-wide text-fg-muted">{want.length > 1 ? `Filaments (${want.length})` : "Filament"}</div>
              {loaded.length === 0 ? (
                <p className="text-sm text-status-bad">Nothing is loaded on {printer.name}.</p>
              ) : (
                want.map((w, k) => (
                  <div key={k} className="space-y-1">
                    {want.length > 1 && (
                      <div className="flex items-center gap-2 text-xs text-fg-secondary">
                        <span className="h-3 w-3 rounded-full border border-fg/25" style={{ background: w.hex }} /> {k + 1}. {w.name}
                      </div>
                    )}
                    <select
                      value={picks[k]}
                      onChange={(e) => setPicks(picks.map((x, j) => (j === k ? Number(e.target.value) : x)))}
                      aria-label={want.length > 1 ? `Which spool prints ${w.name}` : "Which spool prints it"}
                      className="w-full rounded-lg border border-edge bg-surface-sunken px-3 py-2 text-sm focus:border-accent-teal focus:outline-none"
                    >
                      {picks[k] === -1 && <option value={-1}>Pick a spool…</option>}
                      {loaded.map((l, i) =>
                        want.length > 1 && l.tray === "external" ? null : (
                          <option key={i} value={i}>
                            {l.label}: {l.t.brand ?? l.t.type ?? "untagged spool"}
                            {l.t.remain !== null ? ` · ${l.t.remain}% left (${gramsText(gramsLeft(l.t)!)})` : ""}
                          </option>
                        ),
                      )}
                    </select>
                    {chosen[k]?.t.colour && (
                      <div className="flex items-center gap-2 text-xs text-fg-muted">
                        <span className="h-3 w-3 rounded-full border border-fg/25" style={{ background: chosen[k].t.colour! }} /> loaded · plate wants
                        <span className="h-3 w-3 rounded-full border border-fg/25" style={{ background: w.hex }} /> {w.name}
                      </div>
                    )}
                  </div>
                ))
              )}
              {want.length > 1 && new Set(picks).size !== picks.length && <p className="text-xs text-status-bad">Each filament needs its own spool.</p>}
            </div>
            <div className="space-y-2.5">
              <div className="text-xs font-medium uppercase tracking-wide text-fg-muted">Options</div>
              {(
                [
                  ["Bed levelling", bedLeveling, setBedLeveling, null],
                  ["Flow calibration", flowCali, setFlowCali, "A few extra minutes; usually off for a filament you've used before"],
                  ["Timelapse", timelapse, setTimelapse, null],
                ] as const
              ).map(([label, v, set, sub]) => (
                <div key={label} className="flex items-center gap-3">
                  <div className="flex-1">
                    <div className="text-sm">{label}</div>
                    {sub && <div className="text-xs text-fg-muted">{sub}</div>}
                  </div>
                  <Switch on={v} onChange={set} label={label} />
                </div>
              ))}
            </div>
            {error && <p className="rounded-lg border border-status-bad/40 bg-status-bad/10 px-3 py-2 text-sm text-status-bad">{error}</p>}
            <div className="flex flex-wrap items-center justify-end gap-2">
              <span className="mr-auto text-xs text-fg-muted">{BRAND.name} slices it, puts it on the printer over the LAN, then starts it.</span>
              <button className="btn-ghost" onClick={onClose}>
                Cancel
              </button>
              <button className="btn-primary" disabled={!bedClear || !idle || !!card || !ready || busy} onClick={() => void go()}>
                <Icon name="play" className="h-4 w-4" />
                Send and start
              </button>
            </div>
          </>
        ) : (
          <>
            <ol className="space-y-2">
              {SEND_STEPS.map(([s, label], i) => {
                const done = status === "sent" || (step > i && status !== "failed");
                const now = step === i && status !== "sent";
                return (
                  <li key={s} className={`flex items-center gap-3 text-sm ${done ? "text-fg" : now ? "font-medium text-fg" : "text-fg-muted"}`}>
                    <span className={`grid h-5 w-5 place-items-center rounded-full ${done ? "bg-status-good/20 text-status-good" : now ? "bg-accent-teal text-fg-on-accent" : "bg-surface-sunken"}`}>
                      {done ? <Icon name="check" className="h-3 w-3" /> : now ? <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-current" /> : null}
                    </span>
                    {label}
                  </li>
                );
              })}
            </ol>
            {status === "failed" && <p className="rounded-lg border border-status-bad/40 bg-status-bad/10 px-3 py-2 text-sm text-status-bad">Not sent: {send.data?.error}</p>}
            {status === "slicing" && <p className="text-xs text-fg-muted">Slicing can take a few minutes for a full plate. You can close this; it carries on.</p>}
            <div className="flex justify-end">
              <button className="btn-ghost" onClick={onClose}>
                {status === "sent" || status === "failed" ? "Close" : "Close, keep going"}
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}

interface Job {
  id: number;
  name: string;
  startedAt: string;
  endedAt: string | null;
  result: "finished" | "failed" | "stopped" | "unknown" | null;
  plateId: number | null;
  seq: number | null;
  slug: string | null;
  project: string | null;
  filament: string | null;
  hex: string | null;
}
const RESULT: Record<string, [string, Tone]> = { finished: ["Finished", "good"], failed: ["Failed", "bad"], stopped: ["Stopped", "muted"], unknown: ["Ended", "muted"] };
const when = (iso: string) => {
  const d = new Date(iso);
  const today = new Date().toDateString() === d.toDateString();
  return today ? `Today ${clock(iso)}` : `${dayMonth(iso)} ${clock(iso)}`;
};
const took = (a: string, b: string | null) => hours(((b ? new Date(b).getTime() : Date.now()) - new Date(a).getTime()) / 3_600_000);

/** Jobs across the given printers, newest first: what printed, how it ended, how long it took. */
export function RecentJobs({ printers, limit = 8 }: { printers: { id: number; name: string }[]; limit?: number }) {
  const qs = useQueries({ queries: printers.map((p) => ({ queryKey: ["printers", p.id, "jobs"], queryFn: () => api<Job[]>(`/api/printers/${p.id}/jobs`), refetchInterval: 60_000 })) });
  const rows = qs
    .flatMap((q, i) => (q.data ?? []).map((j) => ({ ...j, printer: printers[i].name })))
    .sort((a, b) => b.startedAt.localeCompare(a.startedAt))
    .slice(0, limit);
  return (
    <Panel title="Recent jobs" right={<span className="hidden text-xs text-fg-muted sm:block">Kept by {BRAND.name}, plus Bambu's own history for cloud printers</span>}>
      {rows.length === 0 ? (
        <p className="px-5 py-4 text-sm text-fg-muted">{qs.some((q) => q.isLoading) ? "Loading…" : "No jobs seen yet. They show here from the next print on."}</p>
      ) : (
        <ul className="divide-y divide-edge">
          {rows.map((j) => {
            const [label, tone] = j.result ? RESULT[j.result] : ["Printing", "good" as Tone];
            return (
              <li key={`${j.printer}-${j.id}`} className="flex flex-wrap items-center gap-x-3 gap-y-1 px-5 py-2.5 text-sm">
                <span className="w-28 shrink-0 font-mono text-xs text-fg-secondary">{when(j.startedAt)}</span>
                {printers.length > 1 && <span className="w-16 shrink-0 truncate font-medium">{j.printer}</span>}
                <span className="min-w-0 flex-1 truncate">
                  {j.plateId && j.slug ? (
                    <Link to={`/p/${j.slug}/plates/${j.plateId}`} className="hover:underline">
                      {j.project} #{j.seq}
                      {j.filament ? ` · ${j.filament}` : ""}
                    </Link>
                  ) : (
                    j.name
                  )}
                </span>
                <Pill tone={tone} dot>
                  {label}
                </Pill>
                <span className="w-16 text-right font-mono text-xs text-fg-muted">{took(j.startedAt, j.endedAt)}</span>
              </li>
            );
          })}
        </ul>
      )}
    </Panel>
  );
}

interface Timelapse {
  name: string;
  bytes: number;
  at: string | null;
  thumbnail: boolean;
}

/** The printer's timelapses, straight from its storage. */
export function Timelapses({ printerId }: { printerId: number }) {
  const [open, setOpen] = useState(false);
  const q = useQuery({ queryKey: ["printers", printerId, "timelapses"], queryFn: () => api<Timelapse[]>(`/api/printers/${printerId}/timelapses`), enabled: open, staleTime: 60_000, retry: false });
  const mb = (b: number) => `${(b / 1_048_576).toFixed(b > 100 * 1_048_576 ? 0 : 1)} MB`;
  return (
    <Panel
      title="Timelapses"
      right={
        !open && (
          <button className="btn-ghost min-h-[28px] px-2.5 text-xs" onClick={() => setOpen(true)}>
            Show
          </button>
        )
      }
    >
      {!open ? (
        <p className="px-5 py-4 text-sm text-fg-muted">On the printer's storage. {BRAND.name} reads them when you ask.</p>
      ) : q.isLoading ? (
        <p className="px-5 py-4 text-sm text-fg-muted">Reading the printer's storage…</p>
      ) : q.error ? (
        <p className="px-5 py-4 text-sm text-status-warn">{(q.error as Error).message}</p>
      ) : !q.data?.length ? (
        <p className="px-5 py-4 text-sm text-fg-muted">No timelapses on the printer.</p>
      ) : (
        <ul className="grid grid-cols-2 gap-3 p-4 sm:grid-cols-3">
          {q.data.slice(0, 12).map((v) => (
            <li key={v.name} className="min-w-0 space-y-1.5">
              <a href={`/api/printers/${printerId}/timelapses/${encodeURIComponent(v.name)}`} className="block overflow-hidden rounded-lg bg-black" title={`Download ${v.name}`}>
                {v.thumbnail ? (
                  <img src={`/api/printers/${printerId}/timelapses/${encodeURIComponent(v.name)}/thumbnail`} alt="" loading="lazy" className="aspect-video w-full object-cover" />
                ) : (
                  <span className="grid aspect-video place-items-center text-white/60">
                    <Icon name="play" className="h-6 w-6" />
                  </span>
                )}
              </a>
              <div className="truncate text-xs font-medium" title={v.name}>
                {v.at ? when(v.at) : v.name}
              </div>
              <div className="text-[11px] text-fg-muted">{mb(v.bytes)}</div>
            </li>
          ))}
        </ul>
      )}
    </Panel>
  );
}

const BUSY = ["RUNNING", "PAUSE", "PREPARE", "SLICING"];

/** A print sent over the network is saved on the printer's storage card first: what's wrong with it, or null. */
export function cardProblem(storage: Telemetry["storage"] | undefined, name: string): string | null {
  if (storage === "none") return `${name} has no storage card in it. A print sent over the network is saved there first, so put one in.`;
  if (storage === "abnormal") return `${name} can't use its storage card. Format it on the printer, or try another card.`;
  if (storage === "readonly") return `${name}'s storage card is read-only. Check its lock switch, or format it on the printer.`;
  return null;
}

/**
 * The plate page's way to print it: Parsec slices the plate, uploads it to its printer over the network and starts
 * it. Says plainly why not when it can't (live status off, not connected, busy, someone else's printer).
 */
export function PlateSendPanel({ plate, printer, compact = false }: { plate: SendablePlate; printer: { id: number; code: string; name: string }; compact?: boolean }) {
  const live = usePrintersLive();
  const [open, setOpen] = useState(false);
  if (!live.data) return null;
  const mine = live.data.find((l) => l.id === printer.id);
  // Through Bambu's cloud (PARSEC-T-21.5): Parsec can't start it, so the plate goes to Bambu Studio or Handy as a file.
  if (mine?.connection === "cloud" && mine.access !== "watch") {
    const busy = BUSY.includes(mine.telemetry?.state ?? "");
    const button = (
      <button className={compact ? "btn-primary min-h-[32px] px-3 text-xs" : "btn-primary px-4 text-base"} onClick={() => setOpen(true)}>
        <Icon name="download" className={compact ? "h-3.5 w-3.5" : "h-4 w-4"} />
        Print on {printer.name}
      </button>
    );
    const dialog = open && <CloudPrintDialog printer={printer} plate={plate} onClose={() => setOpen(false)} />;
    if (compact)
      return (
        <>
          {button}
          {dialog}
        </>
      );
    return (
      <div className="flex flex-wrap items-center gap-3 rounded-xl border border-accent-teal/50 bg-accent-teal/10 p-3">
        <Icon name="cloud" className="h-5 w-5 shrink-0 text-accent-teal" />
        <div className="min-w-0 flex-1 basis-56">
          <div className="text-sm font-semibold">Print it on {printer.name} from Bambu</div>
          <div className="text-xs text-fg-muted">
            {busy ? `${printer.name} is busy with a print right now. ` : ""}
            {printer.name} is watched through Bambu's cloud: download the plate and print it from Bambu Studio or Handy. {BRAND.name} spots the job and starts the plate itself.
          </div>
        </div>
        {button}
        {dialog}
      </div>
    );
  }
  const why = !mine
    ? `Only ${printer.name}'s owner can send plates to it.`
    : mine.access === "watch" || mine.access === "use"
      ? `${mine.owner} starts plates on ${printer.name}; it's shared with you to ${mine.access === "use" ? "print on" : "watch"}.`
      : !mine.watched
      ? `Live status is off for ${printer.name}: set it up on the LAN under Printers to send from here.`
      : !mine.connected
        ? `${printer.name} isn't connected right now.`
        : !mine.telemetry
          ? `Waiting for ${printer.name}'s first report.`
          : mine.telemetry.commandsSigned
            ? `Turn on Developer Mode on ${printer.name} to send from here.`
            : cardProblem(mine.telemetry.storage, printer.name)
              ? cardProblem(mine.telemetry.storage, printer.name)
              : BUSY.includes(mine.telemetry.state ?? "")
              ? `${printer.name} is busy with a print. Send this when it's done.`
              : null;
  // In a list row: the button, with why it can't send as its tooltip.
  if (compact)
    return (
      <>
        <button className="btn-primary min-h-[32px] px-3 text-xs" disabled={!!why} title={why ?? undefined} onClick={() => setOpen(true)}>
          <Icon name="play" className="h-3.5 w-3.5" />
          Send to {printer.name}
        </button>
        {why && <span className="order-last basis-full text-right text-xs text-fg-muted">{why}</span>}
        {open && mine && <SendPlateDialog printer={printer} live={mine} plate={plate} onClose={() => setOpen(false)} />}
      </>
    );
  return (
    <div className={`flex flex-wrap items-center gap-3 rounded-xl border p-3 ${why ? "border-edge bg-surface-sunken" : "border-accent-teal/50 bg-accent-teal/10"}`}>
      <Icon name="play" className={`h-5 w-5 shrink-0 ${why ? "text-fg-muted" : "text-accent-teal"}`} />
      <div className="min-w-0 flex-1 basis-56">
        <div className="text-sm font-semibold">Print it on {printer.name}</div>
        <div className="text-xs text-fg-muted">
          {why ?? `${BRAND.name} slices this plate, uploads it over your network and starts it. You pick the spool and check the bed first.`}
          {why && !mine?.watched && mine && (
            <>
              {" "}
              <Link to={`/printers/${printerRef({ ...printer, access: mine.access })}`} className="text-accent-teal">
                Open {printer.name}
              </Link>
            </>
          )}
        </div>
      </div>
      <button className="btn-primary px-4 text-base" disabled={!!why} onClick={() => setOpen(true)}>
        <Icon name="play" className="h-4 w-4" />
        Send to {printer.name}
      </button>
      {open && mine && <SendPlateDialog printer={printer} live={mine} plate={plate} onClose={() => setOpen(false)} />}
    </div>
  );
}
