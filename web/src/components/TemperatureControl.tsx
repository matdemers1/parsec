import { useState } from "react";
import type { Telemetry, Temp } from "../lib/printers.ts";
import { Icon } from "./icons.tsx";
import { usePrinterCommand } from "./printerControls.tsx";

const PRESETS = [
  { name: "PLA", nozzle: 220, bed: 55 },
  { name: "PETG", nozzle: 250, bed: 70 },
  { name: "Cool down", nozzle: 0, bed: 0 },
];

/** A target with a step either way; it's sent when you press Set, so passing 210 on the way to 220 doesn't heat to it. */
function Row({ printerId, name, heater, temp, settable, disabled }: { printerId: number; name: string; heater: "nozzle" | "bed" | "chamber"; temp: Temp | null; settable: boolean; disabled: boolean }) {
  const cmd = usePrinterCommand(printerId);
  const [want, setWant] = useState<number | null>(null);
  const target = want ?? temp?.target ?? 0;
  const changed = want !== null && want !== (temp?.target ?? 0);
  const set = (n: number) => setWant(Math.max(0, Math.min(350, Math.round(n))));
  const step = "grid h-9 w-9 place-items-center rounded-[10px] text-fg-secondary hover:bg-surface-selected hover:text-fg disabled:opacity-40";
  return (
    <form
      className="grid min-h-[44px] grid-cols-[76px_minmax(0,1fr)_auto] items-center gap-2"
      onSubmit={(e) => {
        e.preventDefault();
        if (changed) cmd.mutate({ kind: "temp", heater, target }, { onSuccess: () => setWant(null) });
      }}
    >
      <span className="text-[15px] text-fg-secondary">{name}</span>
      <span className="text-xl font-semibold tabular">{temp ? `${temp.current}°` : "–"}</span>
      {settable ? (
        <span className="flex items-center gap-1.5">
          {changed && (
            <button className="btn-white btn-sm" disabled={disabled || cmd.isPending}>
              Set
            </button>
          )}
          <span className="flex items-center rounded-[10px] bg-surface-control">
            <button type="button" className={step} disabled={disabled} aria-label={`${name}: 5 degrees less`} onClick={() => set(target - 5)}>
              <Icon name="minus" className="h-4 w-4" />
            </button>
            <input inputMode="numeric" className="w-10 bg-transparent text-center text-[15px] font-semibold tabular focus:outline-none disabled:opacity-50" aria-label={`${name} target`} disabled={disabled} value={target} onChange={(e) => set(Number(e.target.value.replace(/\D/g, "")))} onFocus={(e) => e.target.select()} />
            <button type="button" className={step} disabled={disabled} aria-label={`${name}: 5 degrees more`} onClick={() => set(target + 5)}>
              <Icon name="plus" className="h-4 w-4" />
            </button>
          </span>
        </span>
      ) : (
        <span className="text-sm text-fg-muted">{temp ? "No heater" : ""}</span>
      )}
    </form>
  );
}

export function TemperatureControl({ printerId, t, chamberHeater, disabled }: { printerId: number; t: Telemetry; chamberHeater: boolean; disabled: boolean }) {
  const cmd = usePrinterCommand(printerId);
  const preset = async (p: (typeof PRESETS)[number]) => {
    await cmd.mutateAsync({ kind: "temp", heater: "nozzle", target: p.nozzle });
    await cmd.mutateAsync({ kind: "temp", heater: "bed", target: p.bed });
  };
  return (
    <section className="card p-5">
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-[17px] font-semibold">Temperatures</h2>
        <div className="-mr-2 flex">
          {PRESETS.map((p) => (
            <button key={p.name} type="button" className="btn-quiet btn-sm !px-2 text-fg" disabled={disabled || cmd.isPending} onClick={() => void preset(p).catch(() => {})} title={p.nozzle ? `Nozzle ${p.nozzle}°, bed ${p.bed}°` : "Nozzle and bed off"}>
              {p.name}
            </button>
          ))}
        </div>
      </div>
      <Row printerId={printerId} name="Nozzle" heater="nozzle" temp={t.temps.nozzle} settable disabled={disabled} />
      <Row printerId={printerId} name="Bed" heater="bed" temp={t.temps.bed} settable disabled={disabled} />
      <Row printerId={printerId} name="Chamber" heater="chamber" temp={t.temps.chamber} settable={chamberHeater} disabled={disabled} />
    </section>
  );
}
