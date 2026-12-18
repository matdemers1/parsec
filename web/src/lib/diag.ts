/**
 * The browser's side of diagnostics (PARSEC-T-21.2): the last few failed API calls (with the server's request ids) and
 * the last few errors, kept in memory for Report a problem, and errors sent to /api/diag/client as they happen so the
 * owner sees them even when nobody reports anything.
 */

declare const __PARSEC_BUILD__: string;
export const BUILD = typeof __PARSEC_BUILD__ === "string" ? __PARSEC_BUILD__ : "dev";
declare const __PARSEC_VERSION__: string;
/** package.json's version, as the newest entry in CHANGELOG.md. */
export const VERSION = typeof __PARSEC_VERSION__ === "string" ? __PARSEC_VERSION__ : "dev";

export interface FailedRequest {
  at: string;
  method: string;
  path: string;
  status: number;
  requestId?: string;
  error?: string;
}
export interface SeenError {
  at: string;
  message: string;
  stack?: string;
  page?: string;
}

const requests: FailedRequest[] = [];
const errors: SeenError[] = [];
const keep = <T>(list: T[], x: T, max: number) => {
  list.push(x);
  if (list.length > max) list.splice(0, list.length - max);
};

export const recentRequests = () => [...requests];
export const recentErrors = () => [...errors];
const page = () => location.pathname + location.search;

/** A failed API call. 5xx and network failures are also sent to the server; 4xx are the app working as intended. */
export function noteFailedRequest(r: Omit<FailedRequest, "at">) {
  keep(requests, { ...r, at: new Date().toISOString() }, 30);
  if (r.status >= 500 || r.status === 0) send({ kind: "api", message: `${r.method} ${r.path} → ${r.status || "no answer"}: ${r.error ?? ""}`.trim(), requestId: r.requestId, status: r.status });
}

// The same message twice in 30 s is one error (a re-render loop would otherwise send hundreds).
const lastSent = new Map<string, number>();
function send(e: { kind: "error" | "unhandledrejection" | "render" | "api"; message: string; stack?: string; requestId?: string; status?: number }) {
  if (e.kind !== "api") keep(errors, { at: new Date().toISOString(), message: e.message, stack: e.stack?.slice(0, 4000), page: page() }, 20);
  const now = Date.now();
  if (now - (lastSent.get(e.message) ?? 0) < 30_000) return;
  lastSent.set(e.message, now);
  if (lastSent.size > 200) lastSent.clear();
  // Not through api(): a failure here must not report itself.
  void fetch("/api/diag/client", {
    method: "POST",
    credentials: "same-origin",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ ...e, message: e.message.slice(0, 2000), stack: e.stack?.slice(0, 8000), page: page().slice(0, 500), build: BUILD }),
    keepalive: true,
  }).catch(() => {});
}

export function reportRenderError(error: Error, componentStack?: string | null) {
  send({ kind: "render", message: error.message || String(error), stack: `${error.stack ?? ""}${componentStack ? `\n--- components ---${componentStack}` : ""}` });
}

let installed = false;
export function installDiagnostics() {
  if (installed) return;
  installed = true;
  window.addEventListener("error", (ev) => {
    // Resource load failures (an <img> 404) have no message and aren't bugs.
    if (!ev.message) return;
    send({ kind: "error", message: ev.message, stack: (ev.error as Error | undefined)?.stack ?? `${ev.filename}:${ev.lineno}:${ev.colno}` });
  });
  window.addEventListener("unhandledrejection", (ev) => {
    const r = ev.reason as { message?: string; stack?: string; status?: number } | undefined;
    // API errors were already noted by api() with their request id.
    if (r && typeof r.status === "number") return;
    send({ kind: "unhandledrejection", message: r?.message ?? String(ev.reason), stack: r?.stack });
  });
}
