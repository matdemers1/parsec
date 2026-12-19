import { LAN_ONLY } from "./printerConnection.tsx";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { api } from "../lib/api.ts";
import { clock } from "./ui.tsx";
import type { PrinterLive, Telemetry, Temp } from "../lib/printers.ts";
import { useToast } from "../lib/toast.tsx";
import { Icon } from "./Layout.tsx";
import { Panel } from "./ui.tsx";
import { BRAND } from "../lib/brand.ts";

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

export function Switch({ on, onChange, label, disabled }: { on: boolean; onChange: (v: boolean) => void; label: string; disabled?: boolean }) {
  return (
    <button
      role="switch"
      aria-checked={on}
      aria-label={label}
      disabled={disabled}
      onClick={() => onChange(!on)}
      className={`relative h-5 w-9 shrink-0 rounded-full transition-colors disabled:opacity-50 ${on ? "bg-accent-teal" : "bg-edge-strong"}`}
    >
      <span className={`absolute top-0.5 h-4 w-4 rounded-full bg-white shadow transition-[left] ${on ? "left-[18px]" : "left-0.5"}`} />
    </button>
  );
}

/** Stopping can't be undone on the printer; this asks, and can mark the plate failed so its pieces print again. */
export function StopDialog({ printer, t, plate, onClose }: { printer: { id: number; name: string }; t: Telemetry; plate: { id: number; slug: string; seq: number; pieces: number } | null; onClose: () => void }) {
  const cmd = usePrinterCommand(printer.id);
  const qc = useQueryClient();
  const toast = useToast();
  const [markFailed, setMarkFailed] = useState(true);
  useEffect(() => {
    const esc = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    document.addEventListener("keydown", esc);
    return () => document.removeEventListener("keydown", esc);
  }, [onClose]);
  const stop = async () => {
    await cmd.mutateAsync({ kind: "stop", confirm: true });
    if (plate && markFailed) {
      await api(`/api/p/${plate.slug}/plates/${plate.id}/failed`, { method: "POST" }).catch((e) => toast({ text: (e as Error).message, tone: "bad" }));
      void qc.invalidateQueries();
    }
    onClose();
  };
  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/60 p-0 sm:items-center sm:p-4" onClick={onClose}>
      <div role="dialog" aria-modal aria-label={`Stop the print on ${printer.name}`} className="w-full max-w-md space-y-4 rounded-t-2xl border border-edge-strong bg-surface-raised p-5 shadow-2xl sm:rounded-2xl" onClick={(e) => e.stopPropagation()}>
        <h2 className="text-lg font-semibold">Stop the print on {printer.name}?</h2>
        <p className="text-sm text-fg-secondary">
          {plate ? `Plate #${String(plate.seq).padStart(4, "0")}` : (t.job.name ?? "The print")} is {t.job.percent ?? 0}% done{t.job.layer && t.job.layers ? ` (layer ${t.job.layer} of ${t.job.layers})` : ""}. Stopping ends the job on the printer; it can't be resumed.
        </p>
        {plate && (
          <label className="flex items-start gap-3 rounded-lg bg-surface-sunken px-3 py-2.5 text-sm">
            <input type="checkbox" className="mt-0.5 h-4 w-4 accent-[rgb(var(--accent-teal))]" checked={markFailed} onChange={(e) => setMarkFailed(e.target.checked)} />
            <span>
              <span className="font-medium">Mark plate #{String(plate.seq).padStart(4, "0")} failed</span>
              <span className="block text-xs text-fg-muted">Its {plate.pieces} pieces go back on the queue to print again.</span>
            </span>
          </label>
        )}
        <div className="flex justify-end gap-2">
          <button className="btn-ghost" onClick={onClose}>
            Keep printing
          </button>
          <button className="inline-flex items-center gap-2 rounded-lg bg-status-bad px-4 py-2 text-sm font-medium text-fg-on-accent disabled:opacity-60" disabled={cmd.isPending} onClick={() => void stop().catch(() => {})}>
            <Icon name="stop" className="h-4 w-4" />
            {cmd.isPending ? "Stopping…" : "Stop print"}
          </button>
        </div>
      </div>
    </div>
  );
}

type PlateRef = { id: number; slug: string; seq: number; pieces: number } | null;

/** Pause or resume, stop, and the chamber light: on the cards and the printer's header. */
export function PrintButtons({ printer, live, plate, small }: { printer: { id: number; name: string }; live: PrinterLive | undefined; plate: PlateRef; small?: boolean }) {
  const cmd = usePrinterCommand(printer.id);
  const [stopping, setStopping] = useState(false);
  const t = live?.telemetry;
  const off = cantControl(live);
  if (!t) return null;
  const btn = small ? "min-h-[32px] px-3 text-xs" : "";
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
        <button className={`inline-flex items-center gap-2 rounded-lg border border-status-bad/40 bg-status-bad/10 px-3.5 py-2 text-sm font-medium text-status-bad disabled:opacity-50 ${btn}`} disabled={!!off} title={off ?? undefined} onClick={() => setStopping(true)}>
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

export function SpeedControl({ printerId, t, disabled }: { printerId: number; t: Telemetry; disabled: boolean }) {
  const cmd = usePrinterCommand(printerId);
  const levels = [
    [1, "Silent"],
    [2, "Standard"],
    [3, "Sport"],
    [4, "Ludicrous"],
  ] as const;
  return (
    <div className="flex flex-wrap items-center gap-2">
      <span className="text-xs text-fg-muted">Speed</span>
      <div role="radiogroup" aria-label="Print speed" className="flex rounded-lg border border-edge bg-surface-sunken p-0.5">
        {levels.map(([lvl, name]) => {
          const on = t.speed?.level === lvl;
          return (
            <button
              key={lvl}
              role="radio"
              aria-checked={on}
              disabled={disabled || cmd.isPending}
              onClick={() => !on && cmd.mutate({ kind: "speed", level: lvl })}
              className={`whitespace-nowrap rounded-md px-2.5 py-1 text-xs disabled:opacity-60 ${on ? "bg-surface-control font-medium text-fg shadow-sm" : "text-fg-muted hover:text-fg"}`}
            >
              {name}
            </button>
          );
        })}
      </div>
    </div>
  );
}

const PRESETS: { name: string; nozzle: number; bed: number }[] = [
  { name: "PLA", nozzle: 220, bed: 55 },
  { name: "PETG", nozzle: 250, bed: 70 },
  { name: "Cool down", nozzle: 0, bed: 0 },
];

function TempRow({ printerId, name, heater, temp, settable, disabled }: { printerId: number; name: string; heater: "nozzle" | "bed" | "chamber"; temp: Temp | null; settable: boolean; disabled: boolean }) {
  const cmd = usePrinterCommand(printerId);
  const [value, setValue] = useState<string>("");
  const target = value === "" ? (temp?.target ?? 0) : Number(value);
  return (
    <div className="flex items-center gap-3">
      <Icon name="thermo" className="h-4 w-4 text-fg-muted" />
      <div className="min-w-0 flex-1">
        <div className="text-sm text-fg-secondary">{name}</div>
        <div className="font-mono text-xl">{temp ? `${temp.current}°` : "—"}</div>
      </div>
      {settable ? (
        <form
          className="flex items-center gap-1.5"
          onSubmit={(e) => {
            e.preventDefault();
            cmd.mutate({ kind: "temp", heater, target: Math.round(target) }, { onSuccess: () => setValue("") });
          }}
        >
          <label className="flex items-center rounded-lg border border-edge bg-surface-sunken pr-2 focus-within:border-accent-teal">
            <input
              type="number"
              inputMode="numeric"
              min={0}
              max={350}
              aria-label={`${name} target`}
              disabled={disabled}
              value={value === "" ? String(temp?.target ?? 0) : value}
              onChange={(e) => setValue(e.target.value)}
              className="w-14 bg-transparent px-2 py-1.5 text-right font-mono text-sm focus:outline-none"
            />
            <span className="text-xs text-fg-muted">°</span>
          </label>
          <button className="btn-ghost min-h-[32px] px-3 text-xs" disabled={disabled || cmd.isPending || value === "" || Number.isNaN(target)}>
            Set
          </button>
        </form>
      ) : (
        <span className="text-xs text-fg-muted">{temp ? "reads only" : ""}</span>
      )}
    </div>
  );
}

export function TemperaturesPanel({ printerId, t, chamberHeater, disabled }: { printerId: number; t: Telemetry; chamberHeater: boolean; disabled: boolean }) {
  const cmd = usePrinterCommand(printerId);
  const preset = async (p: (typeof PRESETS)[number]) => {
    await cmd.mutateAsync({ kind: "temp", heater: "nozzle", target: p.nozzle });
    await cmd.mutateAsync({ kind: "temp", heater: "bed", target: p.bed });
  };
  return (
    <Panel title="Temperatures">
      <div className="space-y-3 px-5 py-4">
        <TempRow printerId={printerId} name="Nozzle" heater="nozzle" temp={t.temps.nozzle} settable disabled={disabled} />
        <TempRow printerId={printerId} name="Bed" heater="bed" temp={t.temps.bed} settable disabled={disabled} />
        <TempRow printerId={printerId} name="Chamber" heater="chamber" temp={t.temps.chamber} settable={chamberHeater} disabled={disabled} />
        <div className="flex flex-wrap gap-2 pt-1">
          {PRESETS.map((p) => (
            <button key={p.name} className="btn-ghost min-h-[30px] px-3 text-xs" disabled={disabled || cmd.isPending} onClick={() => void preset(p).catch(() => {})} title={p.nozzle ? `Nozzle ${p.nozzle}°, bed ${p.bed}°` : "Nozzle and bed off"}>
              {p.name}
            </button>
          ))}
        </div>
      </div>
    </Panel>
  );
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
    <div className="space-y-1.5">
      <div className="flex items-center gap-2 text-sm">
        <Icon name="fan" className="h-3.5 w-3.5 text-fg-muted" />
        <span className="flex-1 text-fg-secondary">{name}</span>
        <span className="font-mono text-xs">{fan ? `${shown}%` : "automatic"}</span>
      </div>
      {fan && (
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
          className="w-full accent-[rgb(var(--accent-teal))]"
        />
      )}
    </div>
  );
}

export function FansPanel({ printerId, t, disabled }: { printerId: number; t: Telemetry; disabled: boolean }) {
  const rows = (
    [
      ["Part cooling", "part", t.fans.part],
      ["Aux (side)", "aux", t.fans.aux],
      ["Chamber", "chamber", t.fans.chamber],
      ["Hotend (heatbreak)", null, t.fans.heatbreak],
    ] as const
  ).filter(([, , v]) => v !== null);
  return (
    <Panel title="Fans">
      <div className="space-y-3 px-5 py-4">
        {rows.map(([name, fan, v]) => (
          <FanRow key={name} printerId={printerId} name={name} fan={fan} percent={v!} disabled={disabled} />
        ))}
      </div>
    </Panel>
  );
}

export function DetectionPanel({ printerId, t, disabled }: { printerId: number; t: Telemetry; disabled: boolean }) {
  const cmd = usePrinterCommand(printerId);
  const row = (label: string, value: boolean | null, onChange: (v: boolean) => void, sub?: string) =>
    value === null ? null : (
      <li key={label} className="flex items-center gap-3">
        <div className="min-w-0 flex-1">
          <div className="text-sm">{label}</div>
          {sub && <div className="text-xs text-fg-muted">{sub}</div>}
        </div>
        <Switch on={value} onChange={onChange} label={label} disabled={disabled || cmd.isPending} />
      </li>
    );
  const sens = (t.detection.sensitivity ?? "medium") as "low" | "medium" | "high";
  return (
    <Panel title="Lights, camera and AI detection">
      <ul className="space-y-3 px-5 py-4">
        {row("Chamber light", t.lights.chamber, (on) => cmd.mutate({ kind: "light", on }))}
        {row("Spaghetti detection", t.detection.spaghetti, (on) => cmd.mutate({ kind: "detection", module: "spaghetti", on, sensitivity: sens }), t.detection.pausesPrint ? "Pauses the print when it sees a mess" : undefined)}
        {t.detection.spaghetti && (
          <li className="flex items-center gap-3 pl-0">
            <span className="flex-1 text-sm text-fg-secondary">Sensitivity</span>
            <select
              aria-label="Spaghetti detection sensitivity"
              value={sens}
              disabled={disabled || cmd.isPending}
              onChange={(e) => cmd.mutate({ kind: "detection", module: "spaghetti", on: true, sensitivity: e.target.value as typeof sens })}
              className="rounded-md border border-edge bg-surface-sunken px-2 py-1 text-xs focus:border-accent-teal focus:outline-none"
            >
              <option value="low">Low</option>
              <option value="medium">Medium</option>
              <option value="high">High</option>
            </select>
          </li>
        )}
        {row(
          "Camera recording",
          t.camera.recording,
          (on) => cmd.mutate({ kind: "recording", on }),
          t.camera.recording ? "Saves the camera feed to the SD card all the time. It fills the card and can stall sends" : "The camera feed isn't saved. Timelapses are separate",
        )}
        {row("First layer inspection", t.detection.firstLayer, (on) => cmd.mutate({ kind: "detection", module: "firstLayer", on }))}
        {row("Build plate check", t.detection.buildPlate, (on) => cmd.mutate({ kind: "detection", module: "buildPlate", on }))}
        {t.doorOpen !== null && (
          <li className="flex items-center gap-3">
            <span className="flex-1 text-sm text-fg-secondary">Door</span>
            <span className={`text-sm ${t.doorOpen ? "font-medium text-status-warn" : ""}`}>{t.doorOpen ? "Open" : "Closed"}</span>
          </li>
        )}
        {t.camera.timelapse !== null && (
          <li className="flex items-center gap-3">
            <span className="flex-1 text-sm text-fg-secondary">Timelapse</span>
            <span className="text-sm">{t.camera.timelapse ? "On" : "Off"}</span>
          </li>
        )}
      </ul>
    </Panel>
  );
}

export function MotionPanel({ printerId, t, disabled }: { printerId: number; t: Telemetry; disabled: boolean }) {
  const cmd = usePrinterCommand(printerId);
  const [step, setStep] = useState(10);
  const busy = ["RUNNING", "PAUSE", "PREPARE", "SLICING"].includes(t.state ?? "");
  const off = disabled || busy || cmd.isPending;
  const move = (axis: "x" | "y" | "z", dir: 1 | -1) => cmd.mutate({ kind: "move", axis, mm: dir * step });
  const pad = "grid h-9 w-9 place-items-center rounded-lg text-fg-secondary hover:bg-surface-control disabled:opacity-40";
  return (
    <Panel
      title="Motion"
      right={
        busy ? (
          <span className="flex items-center gap-1 text-xs text-fg-muted">
            <Icon name="lock" className="h-3.5 w-3.5" />
            Locked while printing
          </span>
        ) : undefined
      }
    >
      <div className="flex flex-wrap items-center gap-6 px-5 py-4">
        <div className="grid grid-cols-3 grid-rows-3 place-items-center rounded-full border border-edge bg-surface-sunken p-1.5">
          <span />
          <button className={pad} disabled={off} aria-label={`Y +${step} mm`} onClick={() => move("y", 1)}>
            <Icon name="up" className="h-5 w-5" />
          </button>
          <span />
          <button className={pad} disabled={off} aria-label={`X -${step} mm`} onClick={() => move("x", -1)}>
            <Icon name="left" className="h-5 w-5" />
          </button>
          <button className={pad} disabled={off} aria-label="Home all axes" title="Home" onClick={() => cmd.mutate({ kind: "home" })}>
            <Icon name="home" className="h-4 w-4" />
          </button>
          <button className={pad} disabled={off} aria-label={`X +${step} mm`} onClick={() => move("x", 1)}>
            <Icon name="right" className="h-5 w-5" />
          </button>
          <span />
          <button className={pad} disabled={off} aria-label={`Y -${step} mm`} onClick={() => move("y", -1)}>
            <Icon name="down" className="h-5 w-5" />
          </button>
          <span />
        </div>
        <div className="space-y-3">
          <div className="space-y-1.5">
            <div className="text-xs text-fg-muted">Bed (Z)</div>
            <div className="flex gap-1.5">
              <button className="btn-ghost min-h-[30px] px-3 text-xs" disabled={off} onClick={() => move("z", -1)}>
                <Icon name="up" className="h-3.5 w-3.5" /> Up
              </button>
              <button className="btn-ghost min-h-[30px] px-3 text-xs" disabled={off} onClick={() => move("z", 1)}>
                <Icon name="down" className="h-3.5 w-3.5" /> Down
              </button>
            </div>
          </div>
          <div className="space-y-1.5">
            <div className="text-xs text-fg-muted">Step</div>
            <div className="flex gap-1.5">
              {[1, 10, 50].map((s) => (
                <button key={s} className={`rounded-md border px-2.5 py-1 text-xs ${step === s ? "border-accent-teal text-fg" : "border-edge text-fg-muted"}`} disabled={busy} onClick={() => setStep(s)}>
                  {s} mm
                </button>
              ))}
            </div>
          </div>
        </div>
      </div>
    </Panel>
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

export function CommandLog({ printerId }: { printerId: number }) {
  const q = useQuery({ queryKey: ["printers", printerId, "commands"], queryFn: () => api<LogRow[]>(`/api/printers/${printerId}/commands`), refetchInterval: 30_000 });
  return (
    <Panel title="Command log" right={<span className="text-xs text-fg-muted">sent from {BRAND.name}</span>}>
      {!q.data?.length ? (
        <p className="px-5 py-4 text-sm text-fg-muted">Nothing sent yet.</p>
      ) : (
        <ul className="divide-y divide-edge">
          {q.data.slice(0, 12).map((r) => (
            <li key={r.id} className="flex items-start gap-3 px-5 py-2 text-sm">
              <span className="w-12 shrink-0 font-mono text-xs leading-5 text-fg-muted">{clock(r.at)}</span>
              <div className="min-w-0 flex-1">
                <div className={r.ok ? "" : "text-fg-muted line-through"}>{r.label}</div>
                {!r.ok && r.error && <div className="text-xs text-status-warn">Not sent: {r.error}</div>}
              </div>
              <span className="max-w-[6rem] shrink-0 truncate text-xs text-fg-muted">{r.who?.split(/[\s@]/)[0] ?? "—"}</span>
            </li>
          ))}
        </ul>
      )}
    </Panel>
  );
}
