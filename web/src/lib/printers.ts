import { useQuery, useQueryClient, type QueryClient } from "@tanstack/react-query";
import { useEffect } from "react";
import type { AmsTray, PrinterLive } from "../../../src/shared/telemetry.ts";
import { api } from "./api.ts";

export type { AmsTray, AmsUnit, PrinterIssue, PrinterLive, Telemetry, Temp } from "../../../src/shared/telemetry.ts";

const KEY = ["printers", "live"];

/**
 * Your printers as they report (PARSEC-T-17.2): a snapshot, then each printer replaced as its updates stream in.
 * The browser reopens the stream on its own if it drops; the snapshot also refreshes every minute as a fallback.
 */
export function usePrintersLive(enabled = true) {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: KEY, queryFn: () => api<PrinterLive[]>("/api/printers/live"), refetchInterval: 60_000, enabled });
  useEffect(() => (enabled ? follow(qc) : undefined), [qc, enabled]);
  return q;
}

/** One stream for the whole page however many components follow it: a browser opens only six connections to a server. */
let stream: { es: EventSource; users: number } | null = null;
function follow(qc: QueryClient) {
  if (typeof EventSource === "undefined") return;
  if (!stream) {
    const es = new EventSource("/api/printers/live/stream");
    es.addEventListener("printer", (e) => {
      const p = JSON.parse((e as MessageEvent<string>).data) as PrinterLive;
      qc.setQueryData<PrinterLive[]>(KEY, (old) => (old ? (old.some((x) => x.id === p.id) ? old.map((x) => (x.id === p.id ? p : x)) : [...old, p]) : [p]));
    });
    stream = { es, users: 0 };
  }
  const mine = stream;
  mine.users++;
  return () => {
    if (--mine.users) return;
    mine.es.close();
    if (stream === mine) stream = null;
  };
}

/**
 * Roughly what's left on a spool, in grams: the printer's percent of the spool's full weight, both from its tag, to the
 * nearest 10 g. A spool without a tag says neither; one whose tag gives no weight is taken as Bambu's 1 kg.
 */
export function gramsLeft(tray: Pick<AmsTray, "empty" | "remain" | "weight">): number | null {
  if (tray.empty || tray.remain === null) return null;
  return Math.round(((tray.remain / 100) * (tray.weight ?? 1000)) / 10) * 10;
}
export const gramsText = (g: number) => (g >= 1000 ? `~${(g / 1000).toFixed(1)} kg` : `~${g} g`);

/** A report older than this, on a printer that's meant to be connected, is suspicious. */
export const STALE_MS = 3 * 60_000;

/** Printer library keys as Bambu names them. */
export const MODEL_NAMES: Record<string, string> = { a1: "A1", "a1-mini": "A1 mini", a2l: "A2L", h2c: "H2C", h2d: "H2D", "h2d-pro": "H2D Pro", h2s: "H2S", h3c: "H3C", p1p: "P1P", p1s: "P1S", p2s: "P2S", x1: "X1", x1c: "X1 Carbon", x1e: "X1E", x2d: "X2D" };

/** A printer's place in /printers/<ref>: its code, and for one shared with you its id too, as codes are only unique per owner (PARSEC-P-19). */
export const printerRef = (p: { id: number; code: string; access: string }) => (p.access === "owner" ? p.code : `${p.code}-${p.id}`);
