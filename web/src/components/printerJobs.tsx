import { useQueries, useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { Link } from "react-router-dom";
import { api } from "../lib/api.ts";
import { hours, plateNo } from "../lib/format.ts";
import { printerRef, usePrintersLive, type Telemetry } from "../lib/printers.ts";
import { Icon } from "./Layout.tsx";
import { CloudPrintDialog } from "./printerConnection.tsx";
import { StartWindow } from "./StartPlate.tsx";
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
    <Panel title="Recent jobs">
      {rows.length === 0 ? (
        <p className="px-5 py-4 text-sm text-fg-muted">{qs.some((q) => q.isLoading) ? "Loading…" : "No jobs seen yet. They show here from the next print on."}</p>
      ) : (
        <ul className="divide-y divide-edge">
          {rows.map((j) => {
            const [label, tone] = j.result ? RESULT[j.result] : ["Printing", "good" as Tone];
            return (
              <li key={`${j.printer}-${j.id}`} className="flex flex-wrap items-center gap-x-3 gap-y-1 px-5 py-2.5 text-sm">
                <span className="tabular text-xs text-fg-secondary sm:w-28 sm:shrink-0">{when(j.startedAt)}</span>
                {printers.length > 1 && (
                  <span className="min-w-0 truncate text-xs text-fg-muted sm:w-28 sm:shrink-0 sm:text-sm" title={j.printer}>
                    {j.printer}
                  </span>
                )}
                {/* On a phone the job takes the line under its time and printer. */}
                <span className="basis-full sm:hidden" />
                <span className="flex min-w-0 flex-1 gap-1.5 font-medium">
                  {j.plateId && j.slug ? (
                    <Link to={`/p/${j.slug}/plates/${j.plateId}`} className="flex min-w-0 gap-1.5 hover:underline">
                      <span className="truncate">{j.project}</span>
                      {j.seq !== null && <span className="tabular">{plateNo(j.seq)}</span>}
                    </Link>
                  ) : (
                    <span className="truncate">{j.name}</span>
                  )}
                  {j.filament && <span className="hidden shrink-0 font-normal text-fg-muted sm:inline">{j.filament}</span>}
                </span>
                <Pill tone={tone} dot>
                  {label}
                </Pill>
                <span className="w-16 text-right tabular text-xs text-fg-muted">{took(j.startedAt, j.endedAt)}</span>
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
          <button className="btn-ghost btn-sm" onClick={() => setOpen(true)}>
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
      <button className={compact ? "btn-primary btn-sm" : "btn-primary px-4 text-base"} onClick={() => setOpen(true)}>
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
        <button className="btn-primary btn-sm" disabled={!!why} title={why ?? undefined} onClick={() => setOpen(true)}>
          <Icon name="play" className="h-3.5 w-3.5" />
          Send to {printer.name}
        </button>
        {why && <span className="order-last basis-full text-right text-xs text-fg-muted">{why}</span>}
        {open && mine && <StartWindow printer={printer} live={mine} plate={{ ...plate, slots: plate.slots?.map((x) => ({ code: "", ...x })) ?? null }} onClose={() => setOpen(false)} />}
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
      {open && mine && <StartWindow printer={printer} live={mine} plate={{ ...plate, slots: plate.slots?.map((x) => ({ code: "", ...x })) ?? null }} onClose={() => setOpen(false)} />}
    </div>
  );
}
