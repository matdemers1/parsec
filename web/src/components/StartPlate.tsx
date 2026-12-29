import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { api } from "../lib/api.ts";
import { hours } from "../lib/format.ts";
import type { PrinterLive } from "../lib/printers.ts";
import { spoolKind, useTrayName } from "../lib/colourName.ts";
import { atWhen, loadedTrays, matchTrays, soft, useToday, wants, type PlanPlate } from "../lib/today.ts";
import { Bar, PlatePicture } from "./bits.tsx";
import { Dialog, Switch } from "./dialog.tsx";
import { Icon } from "./icons.tsx";
import { cardProblem } from "./printerJobs.tsx";
import { Spool } from "./Spool.tsx";

/**
 * Starting a plate from here (PARSEC-T-17.5, T-39.5): what has to be right first, a line each, then slicing, sending
 * and starting, then when it's done. What's wrong says how to fix it, and clears by itself as the printer reports.
 */

export type StartPlate = Pick<PlanPlate, "id" | "slug" | "seq" | "project" | "filament" | "hex" | "slots" | "hours" | "pieces"> & { grams?: number; material?: string; supports?: string[] };

const BUSY = ["RUNNING", "PAUSE", "PREPARE", "SLICING"];

/** Whether plates can be started from here on this printer at all: watched, yours to control, over the LAN or a relay. */
export const canSend = (live: PrinterLive | undefined) => !!live?.watched && live.connection !== "cloud" && live.connection !== "none" && (live.access === "owner" || live.access === "control") && !live.telemetry?.commandsSigned;

const STEPS = [
  ["slicing", "Slicing the plate"],
  ["uploading", "Sending it to the printer"],
  ["starting", "Starting"],
] as const;

type Row = { ok: boolean | "wait" | "bad"; title: ReactNode; sub?: ReactNode; more?: ReactNode };

function Line({ row }: { row: Row }) {
  const [icon, tone] = row.ok === true ? (["check", "bg-status-good/[0.16] text-status-good"] as const) : row.ok === "bad" ? (["close", "bg-status-bad/20 text-status-bad"] as const) : (["dashed", "text-status-warn"] as const);
  return (
    <li className={`rounded-2xl px-4 py-3 ${row.ok === "bad" ? "bg-status-bad/10" : "bg-surface-sunken"}`}>
      <div className="flex items-center gap-3.5">
        <span className={`grid h-7 w-7 shrink-0 place-items-center rounded-full ${tone}`}>
          <Icon name={icon} className={row.ok === "wait" ? "h-6 w-6" : "h-4 w-4"} />
        </span>
        <div className="min-w-0 flex-1">
          <div className="text-[15px] font-semibold">{row.title}</div>
          {row.sub && <div className="text-[13px] text-fg-secondary">{row.sub}</div>}
        </div>
      </div>
      {row.more}
    </li>
  );
}

export function StartWindow({ printer, plate, bedClear: said, live, onClose }: { printer: { id: number; name: string }; plate: StartPlate; /** They just said the bed is clear. */ bedClear?: boolean; live: PrinterLive | undefined; onClose: () => void }) {
  const qc = useQueryClient();
  const today = useToday();
  const t = live?.watched && live.connected ? live.telemetry : null;
  const loaded = useMemo(() => loadedTrays(live), [live]);
  const name = useTrayName();
  const want = useMemo(() => wants(plate), [plate]);
  const guess = useMemo(() => matchTrays(want, loaded, plate.material), [want, loaded, plate.material]);
  /** Trays picked by hand, over the guess. */
  const [mine, setMine] = useState<number[] | null>(null);
  const [picking, setPicking] = useState(false);
  const [clear, setClear] = useState(!!said);
  const [opts, setOpts] = useState({ bedLeveling: true, flowCali: false, timelapse: null as boolean | null });
  const [showOpts, setShowOpts] = useState(false);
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
    if (status === "sent") void qc.invalidateQueries();
  }, [status, qc]);

  // Only the trays that match are filled in: any other spool is yours to pick.
  const picks = mine ?? guess.map((g) => (g.right ? g.pick : -1));
  const chosen = picks.map((i) => loaded[i]);
  const right = !!t && picks.every((i) => i >= 0) && new Set(picks).size === picks.length;
  const wrong = want.find((_, k) => !guess[k]?.right) ?? want[0];
  const idle = !!t && !BUSY.includes(t.state ?? "");
  const card = t ? cardProblem(t.storage, printer.name) : null;
  const timelapse = opts.timelapse ?? !!t?.camera.timelapse;
  const nozzle = t?.nozzle.diameter ?? null;
  const grams = chosen.length === 1 ? chosen[0]?.grams : null;
  const enough = grams == null || !plate.grams || grams >= plate.grams;

  const trays = (
    <div className="mt-3 space-y-2 border-t border-edge pt-3">
      {want.map((w, k) => (
        <label key={k} className="flex items-center gap-2.5 text-[13px]">
          <span className="h-3.5 w-3.5 shrink-0 rounded-full filament-edge" style={{ background: w.hex }} />
          <span className="w-24 shrink-0 truncate" title={w.name}>
            {w.name}
          </span>
          <select className="input input-sm min-w-0 flex-1 text-sm" aria-label={`Which spool prints ${w.name}`} value={picks[k]} onChange={(e) => setMine(picks.map((x, j) => (j === k ? Number(e.target.value) : x)))}>
            {picks[k] === -1 && <option value={-1}>Pick a spool…</option>}
            {loaded.map((l, i) =>
              want.length > 1 && l.tray === "external" ? null : (
                <option key={i} value={i}>
                  {l.label}: {name(l.t)}, {spoolKind(l.t)}
                  {l.grams !== null ? `, ${l.grams} g left` : ""}
                </option>
              ),
            )}
          </select>
        </label>
      ))}
      {want.length > 1 && new Set(picks).size !== picks.length && <p className="text-xs text-status-bad">Each color needs its own spool.</p>}
    </div>
  );
  const change = loaded.length > 0 && (
    <button type="button" className="btn-quiet btn-sm" onClick={() => setPicking(!picking)}>
      {picking ? "Done" : right ? "Change" : "Use what's loaded"}
    </button>
  );

  const rows: (Row & { key: string; side?: ReactNode })[] = [
    clear
      ? { key: "bed", ok: true, title: "The bed is clear", sub: said ? "You said so just now" : undefined }
      : { key: "bed", ok: "wait", title: "Is the bed clear?", sub: `Nobody can see that from here`, side: <button type="button" className="btn-ghost btn-sm" onClick={() => setClear(true)}>It's clear</button> },
    !live?.connected || !t
      ? { key: "printer", ok: "wait", title: `${printer.name} is offline`, sub: "Turn it on, and it's found by itself" }
      : !idle
        ? { key: "printer", ok: "bad", title: `${printer.name} is busy with a print`, sub: "Start this when it's done" }
        : card
          ? { key: "printer", ok: "bad", title: "The storage card needs a look", sub: card }
          : { key: "printer", ok: true, title: `${printer.name} is free`, sub: nozzle ? `${nozzle} mm nozzle${t.nozzle.material ? `, ${t.nozzle.material.replaceAll("_", " ")}` : ""}` : undefined },
    ...(t
      ? [
          right
            ? { key: "spool", ok: enough ? true : ("wait" as const), title: want.length > 1 ? `All ${want.length} colors are in` : mine && !guess[0].right ? `Printing with ${chosen[0].t.brand ?? chosen[0].t.type ?? "what's loaded"}` : `${plate.filament} is in ${chosen[0].label.replace(/^External/, "the external")}`, sub: grams != null && plate.grams ? `${grams} g left, it needs ${Math.round(plate.grams)} g${enough ? "" : ". It may run out"}` : undefined, side: change, more: picking && trays }
            : { key: "spool", ok: "bad" as const, title: loaded.length === 0 ? `Nothing is loaded in ${printer.name}` : `${wrong.name} isn't loaded`, sub: loaded.length === 0 ? `Load ${soft(wrong.name)}` : `Put it in ${loaded.find((l) => l.t.active)?.label ?? "any slot"}. This turns green by itself`, side: change, more: picking && trays },
        ]
      : []),
    ...(plate.supports ? [{ key: "supports", ok: true as const, title: plate.supports.length ? "Prints with supports" : "No supports", sub: plate.supports.length ? plate.supports.join(", ") : undefined }] : []),
  ];
  const ready = clear && idle && !card && right;
  const problems = rows.filter((r) => r.ok !== true && !(r.key === "spool" && right)).length;

  const go = async () => {
    setBusy(true);
    setError(null);
    try {
      const r = await api<{ sendId: number }>(`/api/p/${plate.slug}/plates/${plate.id}/send`, { method: "POST", json: { bedClear: true, tray: chosen[0].tray, ...(want.length > 1 ? { trays: chosen.map((c) => c.tray) } : {}), bedLeveling: opts.bedLeveling, flowCali: opts.flowCali, timelapse } });
      setSendId(r.sendId);
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  };
  const again = () => {
    setSendId(null);
    setBusy(false);
  };

  const doneAt = new Date(Date.now() + plate.hours * 3600_000);
  const alerts = useQuery({ queryKey: ["me", "alerts"], queryFn: () => api<{ bark: { set: boolean }; devices: unknown[] }>("/api/me/alerts"), enabled: status === "sent", staleTime: 300_000 });
  const told = !!alerts.data && (alerts.data.bark.set || alerts.data.devices.length > 0);
  const step = STEPS.findIndex(([s]) => s === status);
  const loadFirst = !!t && !right;
  const others = today.data?.todo.find((x) => x.printer.id !== printer.id && x.kind === "start" && !x.taken);
  return (
    <Dialog bare width="xl" busy={busy && sendId === null} title={`Start plate ${plate.seq} on ${printer.name}`} onClose={onClose}>
      <div className="grid grid-cols-1 sm:min-h-[500px] sm:grid-cols-[minmax(0,1fr)_minmax(0,1.05fr)]">
        <div className="relative grid min-h-44 place-items-center p-5 max-sm:pt-8" style={{ background: `radial-gradient(circle at 52% 50%, ${want[0].hex}38, transparent 62%)` }}>
          {loadFirst && sendId === null ? <Spool hex={wrong.hex} size={230} className="max-sm:h-36 max-sm:w-40" /> : <PlatePicture plate={plate} bed className="h-auto w-full max-w-[420px] !bg-transparent" />}
        </div>
        <div className="flex flex-col px-5 pb-5 pt-1 sm:px-8 sm:py-8">
          <div className="pr-10 text-sm text-fg-secondary">
            {printer.name}, {plate.project}, plate {plate.seq}
          </div>
          {sendId === null ? (
            <>
              <div className="mt-2 text-[26px] font-semibold leading-tight tracking-tight sm:text-[32px]">{loadFirst ? `Load ${soft(wrong.name)}, then you're done` : problems ? (problems === 1 ? "1 thing left" : `${problems} things left`) : "Everything's ready"}</div>
              <ul className="mt-5 space-y-2">
                {rows.map((r) => (
                  <Line key={r.key} row={{ ...r, title: r.side ? <span className="flex items-center justify-between gap-2">{r.title}{r.side}</span> : r.title }} />
                ))}
              </ul>
              <div className="mt-3">
                <button type="button" className="btn-quiet btn-sm -ml-2" aria-expanded={showOpts} onClick={() => setShowOpts(!showOpts)}>
                  {[opts.bedLeveling ? "Levels the bed" : "No levelling", opts.flowCali && "calibrates flow", timelapse ? "records a timelapse" : "no timelapse"].filter(Boolean).join(", ")}
                  <Icon name={showOpts ? "up" : "down"} className="h-3.5 w-3.5" />
                </button>
                {showOpts && (
                  <div className="mt-2 space-y-3 rounded-2xl bg-surface-sunken p-4">
                    {(
                      [
                        ["Bed levelling", null, opts.bedLeveling, (v: boolean) => setOpts({ ...opts, bedLeveling: v })],
                        ["Flow calibration", "A few extra minutes. Usually off for a filament you've used before", opts.flowCali, (v: boolean) => setOpts({ ...opts, flowCali: v })],
                        ["Timelapse", null, timelapse, (v: boolean) => setOpts({ ...opts, timelapse: v })],
                      ] as const
                    ).map(([label, note, v, set]) => (
                      <div key={label} className="flex items-center gap-3">
                        <div className="flex-1 text-sm">
                          {label}
                          {note && <div className="text-xs text-fg-secondary">{note}</div>}
                        </div>
                        <Switch on={v} onChange={set} label={label} />
                      </div>
                    ))}
                  </div>
                )}
              </div>
              {error && <p className="mt-3 rounded-2xl bg-status-bad/10 px-4 py-3 text-sm text-status-bad">{error}</p>}
              <div className="mt-auto pt-5">
                <button type="button" className="btn-primary btn-lg w-full" disabled={!ready || busy} onClick={() => void go()}>
                  {ready ? (
                    <>
                      <Icon name="play" className="h-5 w-5" />
                      Start, done {atWhen(doneAt)}
                    </>
                  ) : !t ? (
                    `Waiting for ${printer.name}`
                  ) : loadFirst ? (
                    `Waiting for ${soft(wrong.name)}`
                  ) : !clear ? (
                    "Is the bed clear?"
                  ) : (
                    `${printer.name} isn't ready`
                  )}
                </button>
              </div>
            </>
          ) : status === "failed" ? (
            <>
              <div className="mt-2 text-[26px] font-semibold leading-tight tracking-tight sm:text-[32px]">It didn't start</div>
              <p className="mt-3 text-[15px] text-fg-secondary">{send.data?.error}</p>
              <div className="mt-auto flex gap-2.5 pt-6">
                <button type="button" className="btn-primary btn-lg flex-1" onClick={again}>
                  Try again
                </button>
                <button type="button" className="btn-ghost btn-lg" onClick={onClose}>
                  Close
                </button>
              </div>
            </>
          ) : status === "sent" ? (
            <>
              <div className="mt-2 text-[44px] font-semibold leading-none tracking-tight tabular sm:text-[56px]">{doneAt.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" })}</div>
              <p className="mt-3 text-base text-fg-secondary">{`${atWhen(doneAt).includes(" at ") ? atWhen(doneAt).split(" at ")[0].replace(/^./, (c) => c.toUpperCase()) : "Today"}. ${others ? `${others.printer.name} is waiting for you.` : today.data?.next ? `You're free until ${atWhen(today.data.next.at)}.` : "Nothing else needs you."}`}</p>
              <div className="mt-6">
                <Bar value={1} of={100} className="h-2" />
                <div className="mt-2 flex justify-between text-[13px] text-fg-secondary">
                  <span>First layer</span>
                  <span className="tabular">{hours(plate.hours)} left</span>
                </div>
              </div>
              <div className="mt-auto space-y-2.5 pt-8">
                {alerts.data && (
                  <ul>
                    <Line row={told ? { ok: true, title: "You'll get a message", sub: "If it stops, and when it's done" } : { ok: "wait", title: "Messages are off", sub: <Link className="text-accent-teal" to="/account/messages">Turn them on to hear when it's done</Link> }} />
                  </ul>
                )}
                <button type="button" className="btn-white btn-lg w-full" onClick={onClose}>
                  {others ? `Next: ${others.printer.name}` : "Done"}
                </button>
              </div>
            </>
          ) : (
            <>
              <div className="mt-2 text-[26px] font-semibold leading-tight tracking-tight sm:text-[32px]">On its way</div>
              <ul className="mt-5 space-y-2">
                {STEPS.map(([s, label], i) => (
                  <Line key={s} row={{ ok: step > i ? true : "wait", title: <span className={step === i || (step < 0 && i === 0) ? "wait inline-block" : step > i ? "" : "text-fg-muted"}>{label}</span> }} />
                ))}
              </ul>
              <p className="mt-4 text-sm text-fg-secondary">A full plate can take a few minutes to slice. You can close this and it carries on.</p>
              <div className="mt-auto pt-6">
                <button type="button" className="btn-ghost btn-lg w-full" onClick={onClose}>
                  Close, keep going
                </button>
              </div>
            </>
          )}
        </div>
      </div>
    </Dialog>
  );
}
