import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { api } from "../lib/api.ts";
import { useToast } from "../lib/toast.tsx";
import { Icon } from "./Layout.tsx";
import { Switch } from "./printerControls.tsx";
import { BRAND } from "../lib/brand.ts";

/**
 * Where printer alerts go (PARSEC-T-17.6): Bark, with the owner's own Bark push URL, and browser notifications on each
 * device they turn them on for. Each channel picks errors, failed or stopped prints, and finished ones.
 */

interface Channels {
  errors: boolean;
  failed: boolean;
  finished: boolean;
}
interface AlertsView {
  bark: Channels & { set: boolean; server: string | null };
  web: Channels;
  devices: { id: number; label: string; createdAt: string; lastOkAt: string | null }[];
  vapidPublicKey: string;
}
const KINDS: [keyof Channels, string, string][] = [
  ["errors", "Printer errors", "A new HMS error, or a pause that needs you (filament ran out, a clog)"],
  ["failed", "Failed or stopped", "A print failed, or ended before it finished"],
  ["finished", "Finished", "A plate came off: clear the bed for the next one"],
];

const b64ToBytes = (s: string) => {
  const pad = "=".repeat((4 - (s.length % 4)) % 4);
  const raw = atob((s + pad).replace(/-/g, "+").replace(/_/g, "/"));
  return Uint8Array.from(raw, (c) => c.charCodeAt(0));
};
const deviceLabel = () => {
  const ua = navigator.userAgent;
  const os = /iPhone|iPad/.test(ua) ? "iPhone/iPad" : /Android/.test(ua) ? "Android" : /Mac/.test(ua) ? "Mac" : /Windows/.test(ua) ? "Windows" : "This device";
  const br = /Edg\//.test(ua) ? "Edge" : /Firefox\//.test(ua) ? "Firefox" : /Chrome\//.test(ua) ? "Chrome" : /Safari\//.test(ua) ? "Safari" : "browser";
  return `${br} on ${os}`;
};

export function AlertsSettings() {
  const qc = useQueryClient();
  const toast = useToast();
  const q = useQuery({ queryKey: ["me", "alerts"], queryFn: () => api<AlertsView>("/api/me/alerts") });
  const [barkUrl, setBarkUrl] = useState("");
  const [editing, setEditing] = useState(false);
  const save = useMutation({
    mutationFn: (body: Record<string, unknown>) => api("/api/me/alerts", { method: "PUT", json: body }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ["me", "alerts"] });
      setEditing(false);
      setBarkUrl("");
    },
    onError: (e) => toast({ text: (e as Error).message, tone: "bad" }),
  });
  const test = useMutation({
    mutationFn: (channel: "bark" | "web") => api<{ ok: true; devices?: number }>("/api/me/alerts/test", { method: "POST", json: { channel } }),
    onSuccess: (r, channel) => toast({ text: channel === "bark" ? "Test sent to Bark." : `Test sent to ${r.devices} ${r.devices === 1 ? "browser" : "browsers"}.`, tone: "good" }),
    onError: (e) => toast({ text: (e as Error).message, tone: "bad" }),
  });
  const [subscribing, setSubscribing] = useState(false);
  const pushable = typeof window !== "undefined" && "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;
  const iosNotInstalled = /iPhone|iPad/.test(navigator.userAgent) && !window.matchMedia("(display-mode: standalone)").matches;

  const subscribe = async () => {
    if (!q.data) return;
    setSubscribing(true);
    try {
      const perm = await Notification.requestPermission();
      if (perm !== "granted") throw new Error(`notifications are blocked for ${BRAND.name} in this browser's settings`);
      const reg = await navigator.serviceWorker.register("/sw.js");
      await navigator.serviceWorker.ready;
      const sub = (await reg.pushManager.getSubscription()) ?? (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64ToBytes(q.data.vapidPublicKey) }));
      const j = sub.toJSON();
      await api("/api/me/alerts/devices", { method: "POST", json: { endpoint: j.endpoint, keys: j.keys, label: deviceLabel() } });
      void qc.invalidateQueries({ queryKey: ["me", "alerts"] });
      toast({ text: "Notifications are on for this browser.", tone: "good" });
    } catch (e) {
      toast({ text: (e as Error).message, tone: "bad" });
    } finally {
      setSubscribing(false);
    }
  };
  const remove = async (id: number) => {
    await api(`/api/me/alerts/devices/${id}`, { method: "DELETE" }).catch((e) => toast({ text: (e as Error).message, tone: "bad" }));
    void qc.invalidateQueries({ queryKey: ["me", "alerts"] });
  };

  if (!q.data) return <section id="alerts" className="card scroll-mt-20 p-4 text-sm text-fg-muted">Loading alerts…</section>;
  const a = q.data;
  const toggles = (channel: "bark" | "web", cur: Channels) =>
    KINDS.map(([k, label, sub]) => (
      <div key={k} className="flex items-center gap-3">
        <div className="min-w-0 flex-1">
          <div className="text-sm">{label}</div>
          <div className="text-xs text-fg-muted">{sub}</div>
        </div>
        <Switch on={cur[k]} label={`${channel === "bark" ? "Bark" : "Browser"}: ${label}`} disabled={save.isPending} onChange={(v) => save.mutate({ [channel]: { errors: cur.errors, failed: cur.failed, finished: cur.finished, [k]: v } })} />
      </div>
    ));
  return (
    <section id="alerts" className="card scroll-mt-20 space-y-5 p-4">
      <div>
        <h2 className="text-base font-semibold">Alerts</h2>
        <p className="text-sm text-fg-muted">Without the Bambu app, {BRAND.name} tells you when a printer needs you. Only about printers you own.</p>
      </div>

      <div className="space-y-3">
        <div className="flex flex-wrap items-center gap-2">
          <Icon name="bell" className="h-4 w-4 text-fg-secondary" />
          <h3 className="flex-1 text-sm font-semibold">Bark</h3>
          {a.bark.set && !editing && (
            <button className="btn-ghost min-h-[30px] px-3 text-xs" disabled={test.isPending} onClick={() => test.mutate("bark")}>
              Send a test
            </button>
          )}
        </div>
        {a.bark.set && !editing ? (
          <div className="flex flex-wrap items-center gap-2 rounded-lg bg-surface-sunken px-3 py-2 text-sm">
            <span className="min-w-0 flex-1 truncate">
              Sending to <span className="font-mono text-xs">{a.bark.server}</span> <span className="text-fg-muted">(device key saved, not shown)</span>
            </span>
            <button className="text-xs text-accent-teal" onClick={() => setEditing(true)}>
              Replace
            </button>
            <button className="text-xs text-status-bad" onClick={() => save.mutate({ barkUrl: null })}>
              Remove
            </button>
          </div>
        ) : (
          <form
            className="flex flex-wrap gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              save.mutate({ barkUrl });
            }}
          >
            <input
              className="input min-w-[16rem] flex-1 font-mono text-xs"
              type="url"
              required
              autoComplete="off"
              spellCheck={false}
              placeholder="https://bark.example.com/your-device-key"
              aria-label="Bark push URL"
              value={barkUrl}
              onChange={(e) => setBarkUrl(e.target.value)}
            />
            <button className="btn-primary" disabled={save.isPending || !barkUrl}>
              Save
            </button>
            {editing && (
              <button type="button" className="btn-ghost" onClick={() => setEditing(false)}>
                Cancel
              </button>
            )}
            <p className="w-full text-xs text-fg-muted">In the Bark app, copy your server's push URL (it ends in your device key). {BRAND.name} stores it sealed and never shows it again.</p>
          </form>
        )}
        <div className="space-y-3 pl-6">{toggles("bark", a.bark)}</div>
      </div>

      <div className="space-y-3 border-t border-edge pt-4">
        <div className="flex flex-wrap items-center gap-2">
          <Icon name="monitor" className="h-4 w-4 text-fg-secondary" />
          <h3 className="flex-1 text-sm font-semibold">Browser notifications</h3>
          {a.devices.length > 0 && (
            <button className="btn-ghost min-h-[30px] px-3 text-xs" disabled={test.isPending} onClick={() => test.mutate("web")}>
              Send a test
            </button>
          )}
        </div>
        {a.devices.length > 0 && (
          <ul className="space-y-1.5 pl-6">
            {a.devices.map((d) => (
              <li key={d.id} className="flex items-center gap-2 text-sm">
                <span className="min-w-0 flex-1 truncate">{d.label || "A browser"}</span>
                <span className="text-xs text-fg-muted">{d.lastOkAt ? "working" : "added"}</span>
                <button className="text-xs text-status-bad" onClick={() => void remove(d.id)}>
                  Remove
                </button>
              </li>
            ))}
          </ul>
        )}
        <div className="pl-6">
          {!pushable ? (
            <p className="text-xs text-fg-muted">This browser can't receive notifications from websites.</p>
          ) : iosNotInstalled ? (
            <p className="text-xs text-fg-muted">On iPhone and iPad, add {BRAND.name} to your Home Screen (Share → Add to Home Screen), open it from there, then turn notifications on here.</p>
          ) : (
            <button className="btn-ghost min-h-[32px] px-3 text-xs" disabled={subscribing} onClick={() => void subscribe()}>
              <Icon name="bell" className="h-3.5 w-3.5" />
              {subscribing ? "Asking…" : "Turn on for this browser"}
            </button>
          )}
        </div>
        <div className="space-y-3 pl-6">{toggles("web", a.web)}</div>
      </div>
    </section>
  );
}
