import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { api, type RelayView } from "../lib/api.ts";
import { ago } from "../lib/format.ts";
import { useToast } from "../lib/toast.tsx";
import { Icon } from "./icons.tsx";
import { Pill, SettingRow, SettingsCard } from "./ui.tsx";
import { BRAND } from "../lib/brand.ts";
import { useAsk } from "./dialog.tsx";

/**
 * Parsec relays (PARSEC-T-23.4): a small program on your own network that holds your printers' access codes and keeps
 * one connection out to Parsec. Settings pairs them and lists them; a printer's connection settings pick one.
 */

/** A model key as people write it: x1c → X1C, a1-mini → A1 mini (relays send Parsec's keys, PARSEC-T-23.5). */
const modelLabel = (m: string | null | undefined) => (m ? m.toUpperCase().replace(/-MINI$/, " mini") : null);

const useRelays = () => useQuery({ queryKey: ["relays"], queryFn: () => api<RelayView[]>("/api/relays"), refetchInterval: 10_000 });

/** Seconds left on a pairing code, counting down. */
function useLeft(until: string | null) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    if (!until) return;
    setNow(Date.now());
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [until]);
  return until ? Math.max(0, Math.round((new Date(until).getTime() - now) / 1000)) : 0;
}

/** Settings → Connections: pair one with a one-time code, see whether each is connected and what it reaches, remove one. */
export function Relays() {
  const { confirm } = useAsk();
  const qc = useQueryClient();
  const toast = useToast();
  const relays = useRelays();
  const [code, setCode] = useState<{ code: string; expiresAt: string } | null>(null);
  const left = useLeft(code?.expiresAt ?? null);
  const pair = useMutation({
    mutationFn: () => api<{ code: string; expiresAt: string }>("/api/relays/pairing", { method: "POST" }),
    onSuccess: setCode,
    onError: (e) => toast({ text: (e as Error).message, tone: "bad" }),
  });
  const remove = useMutation({
    mutationFn: (id: number) => api<{ printers: number[] }>(`/api/relays/${id}`, { method: "DELETE" }),
    onSuccess: (r) => {
      toast({ text: r.printers.length ? `Relay removed; ${r.printers.length} printer${r.printers.length === 1 ? "" : "s"} back to showing the plan` : "Relay removed", tone: "good" });
      void qc.invalidateQueries();
    },
    onError: (e) => toast({ text: (e as Error).message, tone: "bad" }),
  });
  // A relay that paired while the code was showing: the code has done its job.
  const count = relays.data?.length ?? 0;
  const [seen, setSeen] = useState<number | null>(null);
  useEffect(() => {
    if (seen === null && relays.data) setSeen(count);
    else if (code && seen !== null && count > seen) {
      setCode(null);
      setSeen(count);
      toast({ text: "Relay paired", tone: "good" });
    }
  }, [count, code, seen, relays.data, toast]);
  return (
    <SettingsCard
      id="relays"
      title="Relays"
      note={`A small program on a computer at home that reaches printers ${BRAND.name} can't. Their access codes stay on it.`}
      right={
        <button className="btn-ghost" disabled={pair.isPending} onClick={() => pair.mutate()}>
          <Icon name="plus" className="h-4 w-4" />
          Pair a relay
        </button>
      }
    >
      {code &&
        (left > 0 ? (
          <SettingRow title="Type this into the relay" note={`Works once, for ${Math.floor(left / 60)}:${String(left % 60).padStart(2, "0")} more`}>
            <span className="rounded-xl bg-surface-sunken px-4 py-2 font-mono text-lg tracking-widest" aria-label="Pairing code">
              {code.code}
            </span>
          </SettingRow>
        ) : (
          <SettingRow title="That code ran out" note="Pair again for a new one" />
        ))}
      {relays.data?.map((r) => (
        <SettingRow
          key={r.id}
          title={
            <span className="flex flex-wrap items-center gap-2">
              {r.name}
              <Pill tone={r.connected ? "good" : "bad"} dot>
                {r.connected ? "Connected" : r.lastSeenAt ? `Last seen ${ago(r.lastSeenAt)}` : "Never connected"}
              </Pill>
            </span>
          }
          note={
            <span className="block space-y-0.5">
              {r.version && <span className="block">Version {r.version}</span>}
              {r.printers.length === 0 && <span className="block">It hasn't found any printers yet</span>}
              {r.printers.map((p) => (
                <span key={p.serial} className="block">
                  {p.printerId ? (
                    <>
                      Reaches{" "}
                      <Link className="link" to="/printers">
                        {p.printerName}
                      </Link>
                    </>
                  ) : (
                    `Found ${p.name ?? modelLabel(p.model) ?? "a printer"} (${p.serial}). To use it, pick this relay under Connection on the printer's page.`
                  )}
                  {p.connected === false && <span className="text-status-warn">, {p.error ?? "but it can't reach it now"}</span>}
                </span>
              ))}
            </span>
          }
        >
          <button
            className="btn-bad"
            disabled={remove.isPending}
            onClick={async () => {
              if (await confirm({ title: `Remove ${r.name}?`, body: "Its secret stops working at once, and the printers it carries go back to showing the plan.", action: "Remove relay", bad: true })) remove.mutate(r.id);
            }}
          >
            Remove
          </button>
        </SettingRow>
      ))}
    </SettingsCard>
  );
}

export interface RelayState {
  relayId: number;
  relayName: string;
  serial: string;
  relayConnected: boolean;
  printerConnected: boolean | null;
}

/**
 * In a printer's connection settings: which relay, and which of the printers it reaches. Saving switches the printer
 * to the relay (a Farm plan on hosted Parsec).
 */
export function RelayPicker({ printerId, name, current, onDone }: { printerId: number; name: string; current: RelayState | null; onDone: () => void }) {
  const qc = useQueryClient();
  const toast = useToast();
  const relays = useRelays();
  const [pick, setPick] = useState<string>(current ? `${current.relayId}|${current.serial}` : "");
  const save = useMutation({
    mutationFn: () => {
      const [relayId, serial] = pick.split("|");
      return api(`/api/printers/${printerId}/relay`, { method: "PUT", json: { relayId: Number(relayId), serial } });
    },
    onSuccess: () => {
      toast({ text: `${name} is now watched through the relay`, tone: "good" });
      onDone();
      void qc.invalidateQueries();
    },
    onError: (e) => toast({ text: (e as Error).message, tone: "bad" }),
  });
  if (!relays.data) return null;
  const options = relays.data.flatMap((r) => r.printers.filter((p) => !p.printerId || p.printerId === printerId).map((p) => ({ r, p })));
  if (relays.data.length === 0)
    return (
      <p className="text-sm text-status-warn">
        Pair a relay first:{" "}
        <Link className="underline" to="/account/connections#relays">
          Settings, Connections
        </Link>
        .
      </p>
    );
  if (options.length === 0) return <p className="text-sm text-fg-muted">Your relays haven't listed a printer that isn't already in {BRAND.name}. Once the relay finds {name}, it shows here.</p>;
  return (
    <div className="flex flex-wrap items-center gap-2">
      <select className="input input-sm w-auto min-w-0 flex-1" value={pick} onChange={(e) => setPick(e.target.value)} aria-label={`Which printer ${name} is`}>
        <option value="">Pick the printer…</option>
        {options.map(({ r, p }) => (
          <option key={`${r.id}|${p.serial}`} value={`${r.id}|${p.serial}`}>
            {p.name ?? modelLabel(p.model) ?? "Printer"} ({p.serial}) on {r.name}
          </option>
        ))}
      </select>
      <button className="btn-primary btn-sm" disabled={!pick || save.isPending || pick === (current ? `${current.relayId}|${current.serial}` : "")} onClick={() => save.mutate()}>
        Switch to the relay
      </button>
    </div>
  );
}

/** Where a relay printer stands, in a line. */
export function RelayLine({ relay }: { relay: RelayState }) {
  return (
    <p className="flex flex-wrap items-center gap-2 text-sm text-fg-secondary">
      <span className="font-mono text-xs text-fg-muted">{relay.serial}</span> through {relay.relayName}
      {!relay.relayConnected ? <Pill tone="bad">relay offline</Pill> : relay.printerConnected === false ? <Pill tone="warn">relay can't reach it</Pill> : null}
    </p>
  );
}
