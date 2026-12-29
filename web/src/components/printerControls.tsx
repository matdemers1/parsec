import { LAN_ONLY } from "./printerConnection.tsx";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState, type CSSProperties, type ReactNode } from "react";
import { api } from "../lib/api.ts";
import type { PrinterLive, Telemetry } from "../lib/printers.ts";
import { useToast } from "../lib/toast.tsx";
import { Icon } from "./Layout.tsx";
import { clock, dayMonth, Segmented } from "./ui.tsx";
import { BRAND } from "../lib/brand.ts";
import { plateNo } from "../lib/format.ts";
import { Check, Dialog, DialogActions, Switch } from "./dialog.tsx";

/**
 * Printer controls (PARSEC-T-17.4). Everything goes through POST /api/printers/:id/command, which checks the printer's
 * state and logs the command; the printer's next report (a second or so later) shows the result.
 */

export type Cmd =
  | { kind: "pause" | "resume" | "home" | "unload" | "clearError" }
  | { kind: "stop"; confirm: true }
  | { kind: "speed"; level: 1 | 2 | 3 | 4 }
  | { kind: "light" | "recording"; on: boolean }
  | { kind: "temp"; heater: "nozzle" | "bed" | "chamber"; target: number }
  | { kind: "fan"; fan: "part" | "aux" | "chamber"; percent: number }
  | { kind: "move"; axis: "x" | "y" | "z"; mm: number }
  | { kind: "load"; unit: number; slot: number }
  | { kind: "detection"; module: "spaghetti" | "firstLayer" | "buildPlate"; on: boolean; sensitivity?: "low" | "medium" | "high" };

export function usePrinterCommand(printerId: number) {
  const qc = useQueryClient();
  const toast = useToast();
  return useMutation({
    mutationFn: (cmd: Cmd) => api<{ ok: true; label: string }>(`/api/printers/${printerId}/command`, { method: "POST", json: cmd }),
    onSuccess: (r) => toast({ text: `${r.label}. The printer shows it in a moment.`, tone: "good" }),
    onError: (e) => toast({ text: (e as Error).message, tone: "bad" }),
    onSettled: () => void qc.invalidateQueries({ queryKey: ["printers", printerId, "commands"] }),
  });
}

/** Why this printer can't take commands at all right now, or null. */
export function cantControl(live: PrinterLive | undefined): string | null {
  // Shared with you to watch or print on: its owner, or someone with Control, runs it (PARSEC-P-19).
  if (live && (live.access === "watch" || live.access === "use")) return `${live.owner} controls this printer; it's shared with you to ${live.access === "use" ? "print on" : "watch"}.`;
  if (!live?.watched) return "Live status is off for this printer.";
  if (live.connection === "cloud") return LAN_ONLY.controls;
  if (!live.connected) return "The printer isn't connected.";
  if (!live.telemetry) return "Waiting for the printer's first report.";
  if (live.telemetry.commandsSigned) return "Turn on Developer Mode on the printer to control it from here.";
  return null;
}

/** Stopping can't be undone on the printer; this asks, and can mark the plate failed so its pieces print again. */
export function StopDialog({ printer, t, plate, onClose }: { printer: { id: number; name: string }; t: Telemetry; plate: { id: number; slug: string; seq: number; pieces: number } | null; onClose: () => void }) {
  const cmd = usePrinterCommand(printer.id);
  const qc = useQueryClient();
  const toast = useToast();
  const [markFailed, setMarkFailed] = useState(true);
  const stop = async () => {
    await cmd.mutateAsync({ kind: "stop", confirm: true });
    if (plate && markFailed) {
      await api(`/api/p/${plate.slug}/plates/${plate.id}/failed`, { method: "POST" }).catch((e) => toast({ text: (e as Error).message, tone: "bad" }));
      void qc.invalidateQueries();
    }
    onClose();
  };
  return (
    <Dialog title={`Stop the print on ${printer.name}?`} role="alertdialog" width="sm" busy={cmd.isPending} onClose={onClose}>
        <p className="text-sm text-fg-secondary">
          {plate ? `Plate ${plate.seq}` : (t.job.name ?? "The print")} is {t.job.percent ?? 0}% done{t.job.layer && t.job.layers ? ` (layer ${t.job.layer} of ${t.job.layers})` : ""}. Stopping ends the job on the printer; it can't be resumed.
        </p>
        {plate && (
          <Check className="rounded-lg bg-surface-sunken px-3 py-2.5" checked={markFailed} onChange={setMarkFailed} label={`Mark ${plateNo(plate.seq)} failed`} hint={plate.pieces === 1 ? "Its piece goes back in line to print again." : `Its ${plate.pieces} pieces go back in line to print again.`} />
        )}
        <DialogActions>
          <button className="btn-ghost" autoFocus onClick={onClose}>
            Keep printing
          </button>
          <button className="btn-danger" disabled={cmd.isPending} onClick={() => void stop().catch(() => {})}>
            <Icon name="stop" className="h-4 w-4" />
            {cmd.isPending ? "Stopping…" : "Stop print"}
          </button>
        </DialogActions>
    </Dialog>
  );
}

type PlateRef = { id: number; slug: string; seq: number; pieces: number } | null;

/** Pause or resume, stop, and the chamber light: on the cards and the printer's header. */
export function PrintButtons({ printer, live, plate, small }: { printer: { id: number; name: string }; live: PrinterLive | undefined; plate: PlateRef; small?: boolean }) {
  const cmd = usePrinterCommand(printer.id);
  const [stopping, setStopping] = useState(false);
  const t = live?.telemetry;
  const off = cantControl(live);
  // Through Bambu's cloud nothing can be sent, so there are no buttons to grey out.
  if (!t || live.connection === "cloud") return null;
  const btn = small ? "btn-sm" : "";
  const running = t.state === "RUNNING" || t.state === "PREPARE";
  const paused = t.state === "PAUSE";
  return (
    <div className="flex flex-wrap items-center gap-2">
      {paused ? (
        <button className={`btn-primary ${btn}`} disabled={!!off || cmd.isPending} title={off ?? undefined} onClick={() => cmd.mutate({ kind: "resume" })}>
          <Icon name="play" className="h-4 w-4" />
          Resume
        </button>
      ) : (
        running && (
          <button className={`btn-ghost ${btn}`} disabled={!!off || cmd.isPending} title={off ?? undefined} onClick={() => cmd.mutate({ kind: "pause" })}>
            <Icon name="pause" className="h-4 w-4" />
            Pause
          </button>
        )
      )}
      {(running || paused) && (
        <button className={`btn-bad ${btn}`} disabled={!!off} title={off ?? undefined} onClick={() => setStopping(true)}>
          <Icon name="stop" className="h-4 w-4" />
          Stop
        </button>
      )}
      {t.lights.chamber !== null && (
        <button
          className={`btn-ghost ${btn} ${t.lights.chamber ? "text-accent-ginger" : ""}`}
          disabled={!!off || cmd.isPending}
          aria-pressed={t.lights.chamber}
          title={off ?? (t.lights.chamber ? "Turn the chamber light off" : "Turn the chamber light on")}
          onClick={() => cmd.mutate({ kind: "light", on: !t.lights.chamber })}
        >
          <Icon name="light" className="h-4 w-4" />
          {small ? "" : t.lights.chamber ? "Light on" : "Light off"}
        </button>
      )}
      {stopping && <StopDialog printer={printer} t={t} plate={plate} onClose={() => setStopping(false)} />}
    </div>
  );
}

const SPEEDS = [
  { id: "1", label: "Silent" },
  { id: "2", label: "Standard" },
  { id: "3", label: "Sport" },
  { id: "4", label: "Ludicrous" },
];
export function SpeedControl({ printerId, t, disabled }: { printerId: number; t: Telemetry; disabled: boolean }) {
  const cmd = usePrinterCommand(printerId);
  if (disabled) return <span className="text-[15px] font-medium">{t.speed?.name ?? "–"}</span>;
  return <Segmented label="Print speed" options={SPEEDS} value={String(t.speed?.level ?? "")} onChange={(v) => !cmd.isPending && v !== String(t.speed?.level) && cmd.mutate({ kind: "speed", level: Number(v) as 1 | 2 | 3 | 4 })} />;
}

function FanRow({ printerId, name, fan, percent, disabled }: { printerId: number; name: string; fan: "part" | "aux" | "chamber" | null; percent: number; disabled: boolean }) {
  const cmd = usePrinterCommand(printerId);
  const [drag, setDrag] = useState<number | null>(null);
  const shown = drag ?? percent;
  const commit = () => {
    if (drag !== null && fan && drag !== percent) cmd.mutate({ kind: "fan", fan, percent: drag });
    setDrag(null);
  };
  return (
    <div className="grid min-h-[40px] grid-cols-[76px_minmax(0,1fr)_64px] items-center gap-3 text-[15px]">
      <span className="text-fg-secondary">{name}</span>
      {fan ? (
        <input
          type="range"
          min={0}
          max={100}
          step={10}
          value={shown}
          aria-label={`${name} fan`}
          disabled={disabled}
          onChange={(e) => setDrag(Number(e.target.value))}
          onPointerUp={commit}
          onKeyUp={commit}
          onBlur={() => setDrag(null)}
          className="slider"
          style={{ "--at": `${shown}%` } as CSSProperties}
        />
      ) : (
        <span className="text-sm text-fg-muted">Runs by itself</span>
      )}
      <span className="text-right font-semibold tabular">{shown}%</span>
    </div>
  );
}

export function FansPanel({ printerId, t, disabled }: { printerId: number; t: Telemetry; disabled: boolean }) {
  const rows = (
    [
      ["Part", "part", t.fans.part],
      ["Side", "aux", t.fans.aux],
      ["Chamber", "chamber", t.fans.chamber],
      ["Hotend", null, t.fans.heatbreak],
    ] as const
  ).filter(([, , v]) => v !== null);
  return (
    <section className="card p-5">
      <h2 className="mb-2 text-[17px] font-semibold">Fans</h2>
      {rows.map(([name, fan, v]) => (
        <FanRow key={name} printerId={printerId} name={name} fan={fan} percent={v!} disabled={disabled} />
      ))}
      {!rows.length && <p className="text-sm text-fg-secondary">It hasn't reported its fans.</p>}
    </section>
  );
}

export function DetectionPanel({ printerId, t, disabled }: { printerId: number; t: Telemetry; disabled: boolean }) {
  const cmd = usePrinterCommand(printerId);
  const row = (label: string, value: boolean | null, onChange: (v: boolean) => void, sub?: ReactNode) =>
    value === null ? null : (
      <li key={label} className="flex min-h-[46px] items-center gap-4 py-1">
        <div className="min-w-0 flex-1">
          <div className="text-[15px] font-medium">{label}</div>
          {sub && <div className="text-[13px] text-fg-secondary">{sub}</div>}
        </div>
        <Switch on={value} onChange={onChange} label={label} disabled={disabled || cmd.isPending} />
      </li>
    );
  const sens = (t.detection.sensitivity ?? "medium") as "low" | "medium" | "high";
  return (
    <section className="card p-5">
      <h2 className="mb-1 text-[17px] font-semibold">Watching for trouble</h2>
      <ul>
        {row(
          "Stop if it turns to spaghetti",
          t.detection.spaghetti,
          (on) => cmd.mutate({ kind: "detection", module: "spaghetti", on, sensitivity: sens }),
          t.detection.spaghetti ? (
            <label className="flex items-center gap-1">
              Sensitivity
              <select
                aria-label="Spaghetti detection sensitivity"
                value={sens}
                disabled={disabled || cmd.isPending}
                onChange={(e) => cmd.mutate({ kind: "detection", module: "spaghetti", on: true, sensitivity: e.target.value as typeof sens })}
                className="rounded-md bg-transparent py-0.5 font-medium text-fg focus:outline-none focus-visible:ring-2"
              >
                <option value="low">Low</option>
                <option value="medium">Medium</option>
                <option value="high">High</option>
              </select>
            </label>
          ) : undefined,
        )}
        {row("Check the first layer", t.detection.firstLayer, (on) => cmd.mutate({ kind: "detection", module: "firstLayer", on }))}
        {row("Check the build plate is on", t.detection.buildPlate, (on) => cmd.mutate({ kind: "detection", module: "buildPlate", on }))}
        {row("Record the camera", t.camera.recording, (on) => cmd.mutate({ kind: "recording", on }), t.camera.recording ? "It fills the card, and a full card stops prints being sent" : "Timelapses are separate")}
        {row("Chamber light", t.lights.chamber, (on) => cmd.mutate({ kind: "light", on }))}
        {t.doorOpen !== null && (
          <li className="flex min-h-[46px] items-center gap-4 py-1 text-[15px]">
            <span className="flex-1 font-medium">Door</span>
            <span className={t.doorOpen ? "font-medium text-status-warn" : "text-fg-secondary"}>{t.doorOpen ? "Open" : "Closed"}</span>
          </li>
        )}
      </ul>
    </section>
  );
}

export function MotionPanel({ printerId, t, disabled }: { printerId: number; t: Telemetry; disabled: boolean }) {
  const cmd = usePrinterCommand(printerId);
  const [step, setStep] = useState(10);
  const busy = ["RUNNING", "PAUSE", "PREPARE", "SLICING"].includes(t.state ?? "");
  const off = disabled || busy || cmd.isPending;
  const move = (axis: "x" | "y" | "z", dir: 1 | -1) => cmd.mutate({ kind: "move", axis, mm: dir * step });
  const pad = "grid h-10 w-10 place-items-center rounded-[10px] bg-surface-control text-fg hover:bg-surface-selected disabled:opacity-40";
  return (
    <section className="card p-5">
      <div className="mb-3 flex items-center justify-between gap-2">
        <h2 className="text-[17px] font-semibold">Move</h2>
        {busy && (
          <span className="flex items-center gap-1.5 text-sm text-fg-secondary">
            <Icon name="lock" className="h-3.5 w-3.5" />
            Locked while printing
          </span>
        )}
      </div>
      <div className="flex flex-wrap items-center gap-x-6 gap-y-4">
        <div className="grid grid-cols-3 gap-1.5">
          <span />
          <button className={pad} disabled={off} aria-label={`Back ${step} mm`} onClick={() => move("y", 1)}>
            <Icon name="up" className="h-[18px] w-[18px]" />
          </button>
          <span />
          <button className={pad} disabled={off} aria-label={`Left ${step} mm`} onClick={() => move("x", -1)}>
            <Icon name="left" className="h-[18px] w-[18px]" />
          </button>
          <button className={pad} disabled={off} aria-label="Home all axes" title="Home" onClick={() => cmd.mutate({ kind: "home" })}>
            <Icon name="home" className="h-[18px] w-[18px]" />
          </button>
          <button className={pad} disabled={off} aria-label={`Right ${step} mm`} onClick={() => move("x", 1)}>
            <Icon name="right" className="h-[18px] w-[18px]" />
          </button>
          <span />
          <button className={pad} disabled={off} aria-label={`Forward ${step} mm`} onClick={() => move("y", -1)}>
            <Icon name="down" className="h-[18px] w-[18px]" />
          </button>
          <span />
        </div>
        <div className="space-y-3.5">
          <div className="flex gap-1.5">
            <button className="btn-ghost" disabled={off} aria-label={`Bed up ${step} mm`} onClick={() => move("z", -1)}>
              <Icon name="up" className="h-4 w-4" /> Bed
            </button>
            <button className="btn-ghost" disabled={off} aria-label={`Bed down ${step} mm`} onClick={() => move("z", 1)}>
              <Icon name="down" className="h-4 w-4" /> Bed
            </button>
          </div>
          <Segmented label="How far" options={[{ id: "1", label: "1" }, { id: "10", label: "10" }, { id: "50", label: "50 mm" }]} value={String(step)} onChange={(v) => setStep(Number(v))} />
        </div>
      </div>
    </section>
  );
}

interface LogRow {
  id: number;
  at: string;
  kind: string;
  label: string;
  ok: boolean;
  error: string | null;
  who: string | null;
}

const daily = (iso: string) => {
  const d = new Date(iso);
  const days = Math.round((new Date().setHours(0, 0, 0, 0) - new Date(iso).setHours(0, 0, 0, 0)) / 86400_000);
  return days === 0 ? clock(iso) : days === 1 ? "Yesterday" : days < 7 ? d.toLocaleDateString(undefined, { weekday: "long" }) : dayMonth(iso);
};

/** Every command sent to the printer: what, by whom, and whether it went. */
export function CommandLog({ printerId }: { printerId: number }) {
  const q = useQuery({ queryKey: ["printers", printerId, "commands"], queryFn: () => api<LogRow[]>(`/api/printers/${printerId}/commands`), refetchInterval: 30_000 });
  const [all, setAll] = useState(false);
  const rows = q.data ?? [];
  return (
    <section className="card p-5">
      <div className="mb-3 flex items-center justify-between gap-3">
        <h2 className="text-[17px] font-semibold">What's been sent</h2>
        <a className="text-sm font-medium hover:underline" href={`/api/printers/${printerId}/report`} target="_blank" rel="noreferrer" title="The printer's last full report, as it sent it">
          Everything it reports
        </a>
      </div>
      {!rows.length ? (
        <p className="border-t border-edge pt-3 text-sm text-fg-secondary">{q.isLoading ? "Loading…" : `Nothing sent from ${BRAND.name} yet.`}</p>
      ) : (
        <ul className="divide-y divide-edge border-t border-edge text-sm">
          {(all ? rows : rows.slice(0, 7)).map((r) => (
            <li key={r.id} className="grid grid-cols-[80px_minmax(0,1fr)] gap-x-3 gap-y-0.5 py-2 sm:grid-cols-[84px_minmax(0,1.6fr)_minmax(0,1fr)_minmax(0,1.3fr)]">
              <span className="text-fg-secondary tabular" title={new Date(r.at).toLocaleString()}>
                {daily(r.at)}
              </span>
              <span className="truncate font-medium">{r.label}</span>
              <span className="truncate text-fg-secondary max-sm:col-start-2">{r.who ?? "–"}</span>
              <span className={`max-sm:col-start-2 ${r.ok ? "text-status-good" : "text-fg-secondary"}`}>{r.ok ? "Done" : `Not sent${r.error ? `: ${r.error}` : ""}`}</span>
            </li>
          ))}
        </ul>
      )}
      {rows.length > 7 && (
        <button type="button" className="btn-quiet btn-sm -ml-2 mt-1" onClick={() => setAll(!all)}>
          {all ? "Show fewer" : `All ${rows.length}`}
        </button>
      )}
    </section>
  );
}
