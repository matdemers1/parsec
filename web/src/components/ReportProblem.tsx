import { Component, useState, type ErrorInfo, type ReactNode } from "react";
import { api } from "../lib/api.ts";
import { BUILD, recentErrors, recentRequests, reportRenderError } from "../lib/diag.ts";
import { BRAND } from "../lib/brand.ts";

/**
 * Report a problem (PARSEC-T-21.2): what went wrong in the person's words, plus what the browser saw (the last failed
 * calls with their Problem IDs, the last errors, the page and screen size). The owner gets a notification and reads
 * it beside the server's events in Admin → Diagnostics.
 */
export function ReportProblemDialog({ onClose, prefill = "" }: { onClose: () => void; prefill?: string }) {
  const [note, setNote] = useState(prefill);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sent, setSent] = useState<number | null>(null);
  const failed = recentRequests();
  const errs = recentErrors();
  const submit = async () => {
    setBusy(true);
    setError(null);
    try {
      const r = await api<{ id: number }>("/api/diag/report", {
        method: "POST",
        json: {
          note,
          page: (location.pathname + location.search).slice(0, 500),
          build: BUILD,
          requests: failed.map((x) => ({ ...x, error: x.error?.slice(0, 500) })),
          errors: errs.map((x) => ({ ...x, message: x.message.slice(0, 2000), stack: x.stack?.slice(0, 4000) })),
          screen: `${window.innerWidth}×${window.innerHeight}`,
          theme: document.documentElement.dataset.theme ?? document.documentElement.className.match(/\b(dark|light)\b/)?.[1],
        },
      });
      setSent(r.id);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/60 sm:items-center sm:p-4" onClick={() => !busy && onClose()}>
      <div
        role="dialog"
        aria-modal
        aria-label="Report a problem"
        className="max-h-[90vh] w-full max-w-lg space-y-4 overflow-y-auto rounded-t-2xl border border-edge-strong bg-surface-raised p-5 shadow-2xl sm:rounded-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <h2 className="text-lg font-semibold">Report a problem</h2>
        {sent !== null ? (
          <>
            <p className="text-sm text-fg-secondary">Thanks, it's sent (report #{sent}). The admin gets a notification, along with what {BRAND.name} saw on its side.</p>
            <div className="flex justify-end">
              <button className="btn-primary" onClick={onClose}>
                Done
              </button>
            </div>
          </>
        ) : (
          <>
            <label className="block space-y-1.5">
              <span className="text-sm font-medium">What happened?</span>
              <textarea
                className="input min-h-[120px] py-2"
                value={note}
                autoFocus
                maxLength={4000}
                placeholder="What you were doing, what you expected, what happened instead."
                onChange={(e) => setNote(e.target.value)}
              />
            </label>
            <div className="space-y-1 rounded-lg bg-surface-sunken px-3 py-2.5 text-xs text-fg-muted">
              <p>Sent with it: this page, your screen size, and the build.</p>
              <p>
                {failed.length ? `${failed.length} recent failed request${failed.length === 1 ? "" : "s"}` : "No failed requests"} and{" "}
                {errs.length ? `${errs.length} error${errs.length === 1 ? "" : "s"}` : "no errors"} from this tab. No passwords or tokens.
              </p>
              {failed.slice(-3).map((f, i) => (
                <p key={i} className="truncate font-mono">
                  {f.status || "—"} {f.method} {f.path}
                  {f.requestId ? ` · ${f.requestId}` : ""}
                </p>
              ))}
            </div>
            {error && <p className="text-sm text-status-bad">{error}</p>}
            <div className="flex justify-end gap-2">
              <button className="btn-ghost" onClick={onClose} disabled={busy}>
                Cancel
              </button>
              <button className="btn-primary" onClick={submit} disabled={busy || !note.trim()}>
                {busy ? "Sending…" : "Send report"}
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}

/** A page that throws while drawing shows this instead of a blank screen, and the error goes to the server. */
export class ErrorBoundary extends Component<{ children: ReactNode; resetKey?: string }, { error: Error | null; reporting: boolean; key?: string }> {
  state = { error: null as Error | null, reporting: false, key: this.props.resetKey };
  static getDerivedStateFromError(error: Error) {
    return { error };
  }
  static getDerivedStateFromProps(props: { resetKey?: string }, state: { key?: string; error: Error | null }) {
    // Moving to another page clears the error.
    return props.resetKey !== state.key ? { error: null, reporting: false, key: props.resetKey } : null;
  }
  componentDidCatch(error: Error, info: ErrorInfo) {
    reportRenderError(error, info.componentStack);
  }
  render() {
    if (!this.state.error) return this.props.children;
    return (
      <div className="card max-w-xl space-y-3 p-5">
        <h1 className="text-lg font-semibold">This page hit a problem</h1>
        <p className="text-sm text-fg-secondary">{BRAND.name} has noted the error. Reloading usually gets past it; if it keeps happening, {BRAND.supportEmail ? `write to ${BRAND.supportEmail}` : "tell the admin"} with what you were doing.</p>
        <p className="truncate font-mono text-xs text-fg-muted">{this.state.error.message}</p>
        <div className="flex flex-wrap gap-2">
          <button className="btn-primary" onClick={() => location.reload()}>
            Reload
          </button>
          <button className="btn-ghost" onClick={() => this.setState({ reporting: true })}>
            Report a problem
          </button>
        </div>
        {this.state.reporting && <ReportProblemDialog onClose={() => this.setState({ reporting: false })} />}
      </div>
    );
  }
}
