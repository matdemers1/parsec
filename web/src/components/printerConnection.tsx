import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { api } from "../lib/api.ts";
import { ago } from "../lib/format.ts";
import { STALE_MS, type PrinterLive } from "../lib/printers.ts";
import { useToast } from "../lib/toast.tsx";
import { useSession } from "../lib/session.tsx";
import { Icon } from "./Layout.tsx";
import type { SendablePlate } from "./printerJobs.tsx";
import { Pill, type Tone } from "./ui.tsx";
import { RelayLine, RelayPicker, type RelayState } from "./Relays.tsx";
import { BRAND } from "../lib/brand.ts";

/**
 * A printer's connection in the screens (PARSEC-T-21.5): which way Parsec watches it, how that's going, and what each
 * way can and can't do. LAN (LAN Only + Developer Mode) does everything; Bambu's cloud is watch-only; a Parsec relay on
 * your network (PARSEC-T-23.4) does everything but the camera and the printer's storage, for now.
 */

export type ConnectionKind = "none" | "lan" | "cloud" | "relay";

export const CONNECTION_NAME: Record<ConnectionKind, string> = { lan: "LAN", cloud: "Cloud", relay: "Relay", none: "Not watched" };

/** How printers connect on hosted Parsec (PARSEC-T-23.1): not directly, not through Bambu's cloud, but a relay. */
export const HOSTED_PRINTERS =
  `On hosted ${BRAND.name}, printers connect through a ${BRAND.name} relay on your own network, not directly or through Bambu's cloud. Pair one in Settings → Relays, or download a plate and print it from Bambu Studio or Handy, then tick it off here.`;

export function HostedPrintersNote({ className = "" }: { className?: string }) {
  return <p className={`text-sm text-fg-secondary ${className}`}>{HOSTED_PRINTERS}</p>;
}

/** Why a LAN-only feature isn't there, per connection; null when it is. */
export const LAN_ONLY = {
  controls: "Controls need the printer on LAN Only with Developer Mode. Through the cloud, Bambu only lets its own apps control the printer.",
  camera: "The camera needs LAN Only. Through the cloud, watch it in Bambu Handy or Studio.",
  relayCamera: "The camera doesn't come through a relay yet. Watch it in Bambu Handy or Studio for now.",
  storage: "The printer's storage card is only reachable over the LAN.",
};

/** Re-render every few seconds, for "8 s ago". */
function useNow(ms = 5000) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), ms);
    return () => clearInterval(t);
  }, [ms]);
  return now;
}

const since = (iso: string, now: number) => {
  const s = Math.max(0, Math.round((now - new Date(iso).getTime()) / 1000));
  return s < 60 ? `${s} s ago` : s < 3600 ? `${Math.round(s / 60)} min ago` : ago(iso);
};

/** How it's going: connected and recent, gone quiet, or down. */
export function health(live: PrinterLive | undefined, now = Date.now()): { tone: Tone; words: string } {
  if (!live || live.connection === "none") return { tone: "muted", words: `${BRAND.name} shows the plan` };
  if (!live.connected) return { tone: "bad", words: "not connected" };
  if (!live.updatedAt) return { tone: "warn", words: "connected, waiting for a report" };
  const quiet = now - new Date(live.updatedAt).getTime() > STALE_MS;
  return { tone: quiet ? "warn" : "good", words: `last report ${since(live.updatedAt, now)}` };
}

/** "Cloud · last report 8 s ago", with a dot for how it's going. */
export function ConnectionBadge({ live }: { live: PrinterLive | undefined }) {
  const now = useNow();
  const kind = live?.connection ?? "none";
  const h = health(live, now);
  return (
    <span
      className="inline-flex min-w-0 items-center gap-2 text-xs text-fg-muted"
      title={kind === "cloud" ? "Watched through Bambu's cloud" : kind === "lan" ? "Watched over your network" : kind === "relay" ? `Watched through a ${BRAND.name} relay on your network` : `Not watched: ${BRAND.name} shows the plan`}
    >
      <Pill tone={kind === "none" ? "muted" : "teal"}>
        <Icon name={kind === "cloud" ? "cloud" : kind === "lan" ? "wifi" : kind === "relay" ? "swap" : "eye"} className="h-3 w-3" />
        {CONNECTION_NAME[kind]}
      </Pill>
      {kind !== "none" && (
        <span className="flex min-w-0 items-center gap-1.5">
          <span
            className={`h-2 w-2 shrink-0 rounded-full ${h.tone === "good" ? "bg-status-good" : h.tone === "warn" ? "bg-status-warn" : "bg-status-bad"}`}
          />
          <span className="truncate">{h.words}</span>
        </span>
      )}
    </span>
  );
}

/** Stand-in for the camera on a printer Parsec watches through the cloud, or through a relay (PARSEC-T-23.4). */
export function CloudCamera({ relay = false }: { relay?: boolean }) {
  return (
    <div className="grid aspect-video w-full place-items-center bg-surface-sunken p-6 text-center text-sm text-fg-muted">
      <div className="max-w-xs space-y-1">
        <Icon name={relay ? "swap" : "cloud"} className="mx-auto h-6 w-6" />
        <div className="font-medium text-fg-secondary">{relay ? "No camera through a relay yet" : "No camera through the cloud"}</div>
        <div>{relay ? LAN_ONLY.relayCamera : LAN_ONLY.camera}</div>
      </div>
    </div>
  );
}

/** "Print from Bambu" on a queued plate, for a printer watched through the cloud. */
export function CloudPrintButton({ printer, plate, primary }: { printer: { id: number; name: string }; plate: SendablePlate; primary?: boolean }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button
        className={`${primary ? "btn-primary" : "btn-ghost"} min-h-[28px] shrink-0 px-2.5 text-xs`}
        onClick={() => setOpen(true)}
        title={`Print #${plate.seq} on ${printer.name} from Bambu Studio or Handy`}
      >
        <Icon name="download" className="h-3.5 w-3.5" />
        Print
      </button>
      {open && <CloudPrintDialog printer={printer} plate={plate} onClose={() => setOpen(false)} />}
    </>
  );
}

/**
 * Bambu doesn't let other apps start prints through its cloud, so the plate goes from Parsec to Bambu Studio or Handy
 * as a file. Its name is how Parsec spots the job when the printer starts it, so the plate starts itself.
 */
export function CloudPrintDialog({ printer, plate, onClose }: { printer: { id: number; name: string }; plate: SendablePlate; onClose: () => void }) {
  const qc = useQueryClient();
  const toast = useToast();
  const [downloaded, setDownloaded] = useState(false);
  const started = useMutation({
    mutationFn: () => api(`/api/p/${plate.slug}/plates/${plate.id}/start`, { method: "POST" }),
    onSuccess: () => {
      toast({ text: `${plate.project} #${plate.seq} marked as printing on ${printer.name}`, tone: "good" });
      void qc.invalidateQueries();
      onClose();
    },
    onError: (e) => toast({ text: (e as Error).message, tone: "bad" }),
  });
  useEffect(() => {
    const esc = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    document.addEventListener("keydown", esc);
    return () => document.removeEventListener("keydown", esc);
  }, [onClose]);
  const step = (n: number, body: ReactNode) => (
    <li className="flex gap-3">
      <span className="grid h-6 w-6 shrink-0 place-items-center rounded-full bg-surface-sunken font-mono text-xs text-fg-secondary">{n}</span>
      <div className="min-w-0 flex-1 space-y-1 text-sm">{body}</div>
    </li>
  );
  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/60 sm:items-center sm:p-4" onClick={onClose}>
      <div
        role="dialog"
        aria-modal
        aria-label={`Print plate #${plate.seq} on ${printer.name}`}
        className="max-h-[90vh] w-full max-w-lg space-y-4 overflow-y-auto rounded-t-2xl border border-edge-strong bg-surface-raised p-5 shadow-2xl sm:rounded-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="space-y-1">
          <h2 className="text-lg font-semibold">
            Print {plate.project} #{String(plate.seq).padStart(4, "0")} on {printer.name}
          </h2>
          <p className="flex items-center gap-2 text-sm text-fg-secondary">
            <span className="h-2.5 w-2.5 rounded-full border border-black/20" style={{ background: plate.hex }} />
            {plate.filament} · {plate.pieces} pieces
          </p>
        </div>
        <p className="rounded-lg bg-surface-sunken px-3 py-2 text-xs text-fg-secondary">
          {printer.name} is watched through Bambu's cloud, where Bambu only lets its own apps start prints. Print it from Bambu Studio or Handy;
          {BRAND.name} spots the job by its file name and starts the plate itself.
        </p>
        <ol className="space-y-3">
          {step(
            1,
            <>
              <a
                className="btn-primary min-h-[32px] px-3 text-xs"
                href={`/api/p/${plate.slug}/plates/${plate.id}/3mf`}
                download
                onClick={() => setDownloaded(true)}
              >
                <Icon name="download" className="h-3.5 w-3.5" />
                Download the plate
              </a>
              <div className="text-xs text-fg-muted">Keep the file name as it is: it's how {BRAND.name} knows the job is this plate.</div>
            </>,
          )}
          {step(
            2,
            <>
              <div className="font-medium">On a computer: Bambu Studio</div>
              <div className="text-fg-secondary">
                Open the file, then Print plate. Pick {printer.name}, check the AMS slot for {plate.filament}, and Send.
              </div>
            </>,
          )}
          {step(
            3,
            <>
              <div className="font-medium">Or on a phone: Bambu Handy</div>
              <div className="text-fg-secondary">Share the downloaded file to Bambu Handy, pick {printer.name} and the slot, and Print.</div>
            </>,
          )}
        </ol>
        <p className="text-xs text-fg-muted">
          When the printer starts, the plate moves to printing here within a few seconds. If it doesn't (a renamed file, say), mark it yourself.
        </p>
        <div className="flex flex-wrap justify-end gap-2">
          <button className="btn-ghost" disabled={started.isPending} onClick={() => started.mutate()}>
            I started it myself
          </button>
          <button className={downloaded ? "btn-primary" : "btn-ghost"} onClick={onClose}>
            Done
          </button>
        </div>
      </div>
    </div>
  );
}

interface ConnState {
  connection: ConnectionKind;
  lan: { host: string; serial: string; enabled: boolean } | null;
  cloud: {
    serial: string;
    deviceName: string | null;
    productName: string | null;
    online: boolean | null;
    account: string;
    accountStatus: string;
  } | null;
  relay: RelayState | null;
  status: { connected: boolean; error: string | null; updated_at: string } | null;
}

interface History {
  events: { at: string; level: string; kind: string; message: string; transport: string | null }[];
  windows: { hours: number; uptime: number | null; drops: number; errors: number }[];
}

const STEPS: Record<"toCloud" | "toLan", { title: string; steps: string[] }> = {
  toCloud: {
    title: "On the printer, before switching to the cloud",
    steps: [
      "Settings → Network (or WLAN): turn LAN Only off.",
      "Make sure it's bound to your Bambu account (Bambu Handy shows it).",
      "Developer Mode turns off with LAN Only; that's expected.",
    ],
  },
  toLan: {
    title: "On the printer, before switching to the LAN",
    steps: [
      "Settings → Network: turn LAN Only on, then Developer Mode on.",
      "Note the access code and IP shown there; enter them under LAN settings below if they changed.",
      "Bambu Handy stops seeing it until you switch back.",
    ],
  },
};

/**
 * Settings → a printer's connection (PARSEC-T-21.5): which way Parsec watches it, with the printer-side switches spelled
 * out for each direction, and how the connection has been this week. `lanSettings` is the LAN form.
 */
export function ConnectionSettings({ printerId, name, lanSettings }: { printerId: number; name: string; lanSettings: ReactNode }) {
  const qc = useQueryClient();
  const toast = useToast();
  const q = useQuery({
    queryKey: ["printer-lan", printerId],
    queryFn: () => api<ConnState>(`/api/printers/${printerId}/lan`),
    refetchInterval: 5000,
  });
  const hist = useQuery({
    queryKey: ["printer-conn-history", printerId],
    queryFn: () => api<History>(`/api/printers/${printerId}/connection/history`),
    refetchInterval: 30_000,
  });
  const { caps } = useSession();
  const [want, setWant] = useState<ConnectionKind | null>(null);
  const cur = q.data?.connection ?? "none";
  const show = want ?? cur;
  const sw = useMutation({
    mutationFn: (kind: ConnectionKind) => api(`/api/printers/${printerId}/connection`, { method: "PUT", json: { kind } }),
    onSuccess: (_r, kind) => {
      toast({
        text: kind === "none" ? `Stopped watching ${name}` : `${name} is now watched ${kind === "cloud" ? "through Bambu's cloud" : kind === "relay" ? "through its relay" : "over the LAN"}`,
        tone: "good",
      });
      setWant(null);
      void qc.invalidateQueries();
    },
    onError: (e) => toast({ text: (e as Error).message, tone: "bad" }),
  });
  if (!q.data) return null;
  // What this edition offers, plus whatever the printer is set to now so it can be switched off (PARSEC-T-23.1).
  const offered = (k: ConnectionKind) => k === "none" || k === cur || (k === "lan" ? caps.lan : k === "relay" ? caps.relay : caps.bambuCloud);
  if (!offered("lan") && !offered("cloud") && !offered("relay"))
    return (
      <div className="w-full border-t border-edge pt-3">
        <HostedPrintersNote />
      </div>
    );
  const c = q.data.cloud;
  const opt = (k: ConnectionKind, label: string, sub: string) => (
    <button
      key={k}
      role="radio"
      aria-checked={show === k}
      className={`flex-1 rounded-lg border px-3 py-2 text-left text-sm ${show === k ? "border-accent-teal bg-accent-teal/10" : "border-edge hover:border-edge-strong"}`}
      onClick={() => setWant(k === cur ? null : k)}
    >
      <div className="flex items-center gap-2 font-medium">
        {label}
        {k === cur && <span className="text-[11px] font-normal text-fg-muted">now</span>}
      </div>
      <div className="text-xs text-fg-muted">{sub}</div>
    </button>
  );
  const direction = want === "cloud" ? STEPS.toCloud : want === "lan" ? STEPS.toLan : null;
  return (
    <div className="w-full space-y-4 border-t border-edge pt-3">
      <div role="radiogroup" aria-label={`How ${BRAND.name} watches ${name}`} className="flex flex-col gap-2 sm:flex-row">
        {offered("lan") && opt("lan", "LAN", "Everything: watch, controls, send, camera")}
        {offered("cloud") && opt("cloud", "Bambu cloud", "Watch only, from anywhere")}
        {offered("relay") && opt("relay", "Relay", "Watch, controls, send; no camera yet")}
        {opt("none", "Not watched", `${BRAND.name} shows the plan`)}
      </div>

      {want && want !== cur && (
        <div className="space-y-2 rounded-lg border border-edge bg-surface-sunken p-3 text-sm">
          {direction && (
            <>
              <div className="font-medium">{direction.title}</div>
              <ol className="list-decimal space-y-0.5 pl-5 text-fg-secondary">
                {direction.steps.map((s) => (
                  <li key={s}>{s}</li>
                ))}
              </ol>
            </>
          )}
          {want === "cloud" && !c && (
            <p className="text-status-warn">
              First link {name} to its Bambu printer:{" "}
              <Link className="underline" to="/account#bambu">
                Settings → Bambu account
              </Link>
              .
            </p>
          )}
          {want === "lan" && !q.data.lan && <p className="text-status-warn">First enter its LAN settings below (address and access code).</p>}
          {want === "relay" && (
            <div className="space-y-2">
              <div className="font-medium">Through a {BRAND.name} relay</div>
              <p className="text-fg-secondary">The relay talks to {name} over your network, so the printer needs LAN Only and Developer Mode on, with its access code typed into the relay. Bambu Handy stops seeing it while LAN Only is on.</p>
              <RelayPicker printerId={printerId} name={name} current={q.data.relay} onDone={() => setWant(null)} />
            </div>
          )}
          <div className="flex gap-2">
            {(want !== "relay" || q.data.relay) && (
              <button
                className={want === "relay" ? "btn-ghost" : "btn-primary"}
                disabled={sw.isPending || (want === "cloud" && !c) || (want === "lan" && !q.data.lan)}
                onClick={() => sw.mutate(want)}
              >
                {want === "none" ? `Stop watching ${name}` : want === "relay" ? `Switch back to ${q.data.relay!.relayName}` : `Switch to ${want === "cloud" ? "the cloud" : "the LAN"}`}
              </button>
            )}
            <button className="btn-ghost" onClick={() => setWant(null)}>
              Cancel
            </button>
          </div>
        </div>
      )}

      {show === "cloud" && (
        <div className="space-y-1 text-sm">
          <div className="label">Bambu cloud</div>
          {c ? (
            <p className="text-fg-secondary">
              {c.deviceName ?? c.serial} {c.productName && <span className="text-fg-muted">({c.productName})</span>} on {c.account}
              {c.online === false && <span className="text-status-warn"> · Bambu says it's offline</span>}
              {c.accountStatus !== "linked" && (
                <>
                  {" · "}
                  <Link className="text-status-warn underline" to="/account#bambu">
                    sign in to Bambu again
                  </Link>
                </>
              )}
            </p>
          ) : (
            <p className="text-fg-muted">
              Not linked to a Bambu printer yet.{" "}
              <Link className="text-accent-teal" to="/account#bambu">
                Settings → Bambu account
              </Link>{" "}
              lists the printers on your account.
            </p>
          )}
        </div>
      )}
      {show === "relay" && cur === "relay" && q.data.relay && (
        <div className="space-y-1">
          <div className="label">Relay</div>
          <RelayLine relay={q.data.relay} />
          <RelayPicker printerId={printerId} name={name} current={q.data.relay} onDone={() => {}} />
        </div>
      )}
      {show === "lan" && lanSettings}

      <History data={hist.data} />
    </div>
  );
}

const pct = (u: number | null) => (u === null ? "—" : `${(u * 100).toFixed(u > 0.999 ? 0 : 1)}%`);

function History({ data }: { data: History | undefined }) {
  const [all, setAll] = useState(false);
  if (!data) return null;
  const shown = all ? data.events : data.events.slice(0, 6);
  return (
    <div className="space-y-2">
      <div className="label">Connection this week</div>
      <div className="flex flex-wrap gap-x-6 gap-y-1 text-sm">
        {data.windows.map((w) => (
          <span key={w.hours}>
            <span className="text-fg-muted">{w.hours === 24 ? "Last day" : "Last week"}: </span>
            <b className="font-medium">{pct(w.uptime)}</b> up
            <span className="text-fg-muted">
              , {w.drops} drop{w.drops === 1 ? "" : "s"}
              {w.errors ? `, ${w.errors} error${w.errors === 1 ? "" : "s"}` : ""}
            </span>
          </span>
        ))}
      </div>
      {data.events.length === 0 ? (
        <p className="text-xs text-fg-muted">Nothing logged this week.</p>
      ) : (
        <ul className="space-y-1 text-xs">
          {shown.map((e, i) => (
            <li key={i} className="flex gap-2">
              <span
                className={`mt-1 h-1.5 w-1.5 shrink-0 rounded-full ${e.level === "error" ? "bg-status-bad" : e.level === "warn" ? "bg-status-warn" : "bg-fg-muted"}`}
              />
              <span className="shrink-0 whitespace-nowrap text-fg-muted" title={new Date(e.at).toLocaleString()}>
                {new Date(e.at).toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })}
              </span>
              <span className="min-w-0 flex-1 text-fg-secondary">{e.message}</span>
            </li>
          ))}
        </ul>
      )}
      {data.events.length > 6 && (
        <button className="text-xs text-accent-teal" onClick={() => setAll(!all)}>
          {all ? "Fewer" : `All ${data.events.length}`}
        </button>
      )}
    </div>
  );
}
