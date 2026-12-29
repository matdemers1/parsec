import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { api } from "../lib/api.ts";
import { ago } from "../lib/format.ts";
import { STALE_MS, type PrinterLive } from "../lib/printers.ts";
import { useToast } from "../lib/toast.tsx";
import { useSession } from "../lib/session.tsx";
import { Icon } from "./Layout.tsx";
import { type Tone } from "./ui.tsx";
import { RelayLine, RelayPicker, type RelayState } from "./Relays.tsx";
import { BRAND } from "../lib/brand.ts";

/**
 * A printer's connection in the screens (PARSEC-T-21.5): which way Parsec watches it, how that's going, and what each
 * way can and can't do. LAN (LAN Only + Developer Mode) does everything; Bambu's cloud is watch-only; a Parsec relay on
 * your network (PARSEC-T-23.4) does everything but the camera and the printer's storage, for now.
 */

export type ConnectionKind = "none" | "lan" | "cloud" | "relay";

/** How printers connect on hosted Parsec (PARSEC-T-23.1): not directly, not through Bambu's cloud, but a relay. */
export const HOSTED_PRINTERS =
  `On hosted ${BRAND.name}, printers connect through a ${BRAND.name} relay on your own network, not directly or through Bambu's cloud. Pair one in Settings → Connections, or download a plate and print it from Bambu Studio or Handy, then tick it off here.`;

export function HostedPrintersNote({ className = "" }: { className?: string }) {
  return <p className={`text-sm text-fg-secondary ${className}`}>{HOSTED_PRINTERS}</p>;
}

/** Why a LAN-only feature isn't there, per connection; null when it is. */
export const LAN_ONLY = {
  controls: "Controls need the printer on LAN Only with Developer Mode. Through the cloud, Bambu only lets its own apps control the printer.",
  viewOnly: "It's watched through Bambu's cloud. Put it on LAN Only with Developer Mode to control it and see its camera here.",
  relayCamera: "The camera doesn't come through a relay yet. Watch it in Bambu Handy or Studio for now.",
  storage: "The printer's storage card is only reachable over the LAN.",
};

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
  return { tone: quiet ? "warn" : "good", words: `heard from it ${since(live.updatedAt, now)}` };
}

/** On top of a printer watched through Bambu's cloud: the page is for looking, and what switching would add. */
export function ViewOnlyNote({ mine }: { mine: boolean }) {
  return (
    <section className="flex flex-wrap items-center gap-x-4 gap-y-2 rounded-2xl bg-surface-raised px-4 py-3 text-[15px]" aria-label="View only">
      <Icon name="eye" className="h-[18px] w-[18px] shrink-0 text-fg-secondary" />
      <p className="min-w-0 flex-1 basis-64 text-fg-secondary">
        <span className="font-medium text-fg">View only.</span> {LAN_ONLY.viewOnly}
      </p>
      {mine && (
        <Link to="?tab=setup#connection" className="text-sm font-medium hover:underline">
          How to switch
        </Link>
      )}
    </section>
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
      <HostedPrintersNote />
    );
  const c = q.data.cloud;
  const opt = (k: ConnectionKind, label: string, sub: string) => (
    <button
      key={k}
      role="radio"
      aria-checked={show === k}
      className={`flex-1 rounded-[14px] px-3.5 py-2.5 text-left text-sm ${show === k ? "bg-surface-control ring-2 ring-fg" : "bg-surface-sunken hover:bg-surface-control"}`}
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
    <div className="w-full space-y-4">
      <div role="radiogroup" aria-label={`How ${BRAND.name} reaches ${name}`} className="grid grid-cols-1 gap-2 sm:grid-cols-2">
        {offered("lan") && opt("lan", "Your network", "Everything: watch, control, send, camera")}
        {offered("cloud") && opt("cloud", "Bambu's cloud", "Watch only, from anywhere")}
        {offered("relay") && opt("relay", "Relay", "Watch, controls, send; no camera yet")}
        {opt("none", "Not at all", `${BRAND.name} shows the plan`)}
      </div>

      {want && want !== cur && (
        <div className="space-y-2 rounded-2xl bg-surface-sunken p-4 text-sm">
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
              <Link className="underline" to="/account/connections#bambu">
                Settings, Connections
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
                  <Link className="text-status-warn underline" to="/account/connections#bambu">
                    sign in to Bambu again
                  </Link>
                </>
              )}
            </p>
          ) : (
            <p className="text-fg-muted">
              Not linked to a Bambu printer yet.{" "}
              <Link className="text-accent-teal" to="/account/connections#bambu">
                Settings, Connections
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
    </div>
  );
}

const pct = (u: number | null) => (u === null ? "—" : `${(u * 100).toFixed(u > 0.999 ? 0 : 1)}%`);

export const useConnectionHistory = (printerId: number, enabled: boolean) =>
  useQuery({ queryKey: ["printer-conn-history", printerId], queryFn: () => api<History>(`/api/printers/${printerId}/connection/history`), refetchInterval: 30_000, enabled });

/** How steady the connection has been, and what happened to it, minute by minute. */
export function ConnectionThisWeek({ data }: { data: History | undefined }) {
  const [all, setAll] = useState(false);
  if (!data) return null;
  const shown = all ? data.events : data.events.slice(0, 6);
  return (
    <div className="space-y-2">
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
        <button className="btn-quiet btn-sm" onClick={() => setAll(!all)}>
          {all ? "Fewer" : `All ${data.events.length}`}
        </button>
      )}
    </div>
  );
}
