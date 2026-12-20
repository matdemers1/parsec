import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { api, type RelayView } from "../lib/api.ts";
import { ago } from "../lib/format.ts";
import { useToast } from "../lib/toast.tsx";
import { Pill } from "./ui.tsx";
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

/** Settings → Relays: pair one with a one-time code, see whether each is connected and what it reaches, remove one. */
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
    <section id="relays" className="card scroll-mt-20 space-y-3 p-4">
      <div>
        <h2 className="text-base font-semibold">Relays</h2>
        <p className="text-sm text-fg-muted">
          A relay is a small program on a computer at home (a Raspberry Pi, a NAS, an always-on Mac) that talks to your printers over your own network and keeps one connection out to {BRAND.name}. Your printers' access codes stay on the relay; {BRAND.name} never sees them and never reaches into your network.
        </p>
      </div>
      <div className="flex flex-wrap items-center gap-3">
        <button className="btn-primary" disabled={pair.isPending} onClick={() => pair.mutate()}>
          Pair a relay
        </button>
        {code && left > 0 && (
          <div className="flex flex-wrap items-center gap-3 text-sm">
            <span className="rounded-lg border border-edge bg-surface-sunken px-3 py-1.5 font-mono text-lg tracking-widest" aria-label="Pairing code">
              {code.code}
            </span>
            <span className="text-fg-muted">
              Type it into the relay. Works once, for {Math.floor(left / 60)}:{String(left % 60).padStart(2, "0")} more.
            </span>
          </div>
        )}
        {code && left === 0 && <span className="text-sm text-fg-muted">That code ran out. Pair again for a new one.</span>}
      </div>
      {relays.data && relays.data.length > 0 && (
        <ul className="divide-y divide-edge rounded-xl border border-edge text-sm">
          {relays.data.map((r) => (
            <li key={r.id} className="space-y-2 px-3 py-2.5">
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                <span className={`h-2 w-2 shrink-0 rounded-full ${r.connected ? "bg-status-good" : "bg-status-bad"}`} aria-hidden />
                <span className="font-semibold">{r.name}</span>
                <span className="text-xs text-fg-muted">
                  {r.connected ? "connected" : r.lastSeenAt ? `last seen ${ago(r.lastSeenAt)}` : "never connected"}
                  {r.version && ` · version ${r.version}`}
                </span>
                <button
                  className="btn-ghost btn-sm ml-auto text-status-bad"
                  disabled={remove.isPending}
                  onClick={async () => {
                    if (await confirm({ title: `Remove ${r.name}?`, body: "Its secret stops working at once, and the printers it carries go back to showing the plan.", action: "Remove relay", bad: true })) remove.mutate(r.id);
                  }}
                >
                  Remove
                </button>
              </div>
              {r.printers.length === 0 ? (
                <p className="text-xs text-fg-muted">It hasn't listed any printers yet.</p>
              ) : (
                <ul className="space-y-1 pl-5 text-xs">
                  {r.printers.map((p) => (
                    <li key={p.serial} className="flex flex-wrap items-center gap-x-2">
                      <span className="text-fg-secondary">{p.name ?? modelLabel(p.model) ?? "Printer"}</span>
                      <span className="font-mono text-fg-muted">{p.serial}</span>
                      {p.printerId ? (
                        <Link className="text-accent-teal" to="/printers">
                          is {p.printerName} in {BRAND.name}
                        </Link>
                      ) : (
                        <span className="text-fg-muted">not in {BRAND.name} yet: pick this relay in a printer's connection settings</span>
                      )}
                      {p.connected === false && <span className="text-status-warn">· {p.error ?? "the relay can't reach it"}</span>}
                    </li>
                  ))}
                </ul>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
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
        <Link className="underline" to="/account#relays">
          Settings → Relays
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
