import type { ReactNode } from "react";
import { AUDIT_ACTIONS } from "../../../../src/shared/auditActions.ts";
import type { AuditEntry } from "../../lib/api.ts";
import { BRAND } from "../../lib/brand.ts";

/** Entries of the activity log, in words. */

/** One entry as a sentence: the action's words with its names filled in. */
export function sentence(e: AuditEntry): ReactNode {
  const words = AUDIT_ACTIONS[e.action]?.text ?? e.action.replace(/[._]/g, " ");
  const d = e.detail ?? {};
  const fill = (name: string): ReactNode => {
    if (name === "target") return e.target ?? (typeof d.email === "string" ? d.email : "someone");
    if (name === "object") return e.object ?? e.project ?? e.printer ?? "something";
    if (name === "project") return e.project ?? (typeof d.project === "string" ? d.project : "a project");
    if (name === "printer") return e.printer ?? (typeof d.printer === "string" ? d.printer : "a printer");
    const v = d[name];
    if (v === undefined || v === null || v === "") return "…";
    return typeof v === "object" ? JSON.stringify(v) : String(v);
  };
  const parts = words.split(/(\{[a-zA-Z_]+\})/);
  return parts.map((p, i) => {
    const m = /^\{([a-zA-Z_]+)\}$/.exec(p);
    return m ? (
      <b key={i} className="font-medium text-fg">
        {fill(m[1]!)}
      </b>
    ) : (
      <span key={i}>{p}</span>
    );
  });
}

export const actorName = (e: AuditEntry) => e.actor ?? (e.actorId ? "Someone since removed" : e.action.startsWith("auth.") || e.action.startsWith("signup.") ? "Someone signed out" : BRAND.name);

/** "Firefox on macOS" from a user agent: enough to tell sessions apart. */
export function shortAgent(ua: string | null): string {
  if (!ua) return "Unknown browser";
  if (/parsec|curl|python|node|undici|go-http|okhttp/i.test(ua) && !/mozilla/i.test(ua)) return ua.split(/[\s/]/)[0] ?? ua;
  const browser = /Edg\//.test(ua) ? "Edge" : /OPR\//.test(ua) ? "Opera" : /Firefox\//.test(ua) ? "Firefox" : /Chrome\//.test(ua) ? "Chrome" : /Safari\//.test(ua) ? "Safari" : "A browser";
  const os = /iPhone|iPad|iPod/.test(ua) ? "iOS" : /Android/.test(ua) ? "Android" : /Mac OS X|Macintosh/.test(ua) ? "macOS" : /Windows/.test(ua) ? "Windows" : /CrOS/.test(ua) ? "ChromeOS" : /Linux/.test(ua) ? "Linux" : "";
  return os ? `${browser} on ${os}` : browser;
}

/** The same as plain words, starting with a capital: for a line in a list. */
export function plain(e: AuditEntry): string {
  const words = AUDIT_ACTIONS[e.action]?.text ?? e.action.replace(/[._]/g, " ");
  const d = e.detail ?? {};
  const said = words.replace(/\{([a-zA-Z_]+)\}/g, (_, n: string) => String((n === "target" ? e.target : n === "object" ? (e.object ?? e.project ?? e.printer) : n === "project" ? (e.project ?? d.project) : n === "printer" ? (e.printer ?? d.printer) : d[n]) ?? "…"));
  return said[0].toUpperCase() + said.slice(1);
}
