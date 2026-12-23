import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { api } from "./api.ts";
import { BRAND } from "./brand.ts";
import { timeOf } from "./hours.ts";
import { useToast } from "./toast.tsx";

/* Where messages about your printers go, what each place hears about, and quiet hours (PARSEC-T-17.6, T-46.1). */

export type Kind = "errors" | "failed" | "finished";
export type Channels = Record<Kind, boolean>;
export interface Quiet {
  from: number;
  to: number;
  through: Kind[];
}
export interface MessagesView {
  bark: Channels & { set: boolean; server: string | null };
  devices: { id: number; label: string; channels: Channels; mark: string; createdAt: string; lastOkAt: string | null }[];
  quiet: Quiet | null;
  tz: string;
  vapidPublicKey: string;
}

const KEY = ["me", "alerts"];
export const useMessages = () => useQuery({ queryKey: KEY, queryFn: () => api<MessagesView>("/api/me/alerts") });

export const quietText = (q: Quiet | null) => (q ? `${timeOf(q.from)} to ${timeOf(q.to)}` : "Off");

export function useMessageActions() {
  const qc = useQueryClient();
  const toast = useToast();
  const bad = (e: unknown) => toast({ text: (e as Error).message, tone: "bad" });
  const again = () => qc.invalidateQueries({ queryKey: KEY });
  /** Shows the change at once; the server's answer settles it. */
  const save = useMutation({
    mutationFn: (json: { barkUrl?: string | null; bark?: Channels; quiet?: Quiet | null }) => api("/api/me/alerts", { method: "PUT", json }),
    onMutate: ({ bark, quiet }) => qc.setQueryData<MessagesView>(KEY, (v) => v && { ...v, ...(bark ? { bark: { ...v.bark, ...bark } } : {}), ...(quiet !== undefined ? { quiet } : {}) }),
    onError: bad,
    onSettled: again,
  });
  const change = useMutation({
    mutationFn: ({ id, ...json }: { id: number; channels?: Channels; label?: string }) => api(`/api/me/alerts/devices/${id}`, { method: "PATCH", json }),
    onMutate: ({ id, ...to }) => qc.setQueryData<MessagesView>(KEY, (v) => v && { ...v, devices: v.devices.map((d) => (d.id === id ? { ...d, ...to } : d)) }),
    onError: bad,
    onSettled: again,
  });
  const remove = useMutation({ mutationFn: (id: number) => api(`/api/me/alerts/devices/${id}`, { method: "DELETE" }), onError: bad, onSettled: again });
  const test = useMutation({
    mutationFn: (to: { channel: "bark" } | { channel: "web"; device: number }) => api("/api/me/alerts/test", { method: "POST", json: to }),
    onSuccess: () => toast({ text: "Test sent. It should be there in a few seconds.", tone: "good" }),
    onError: bad,
  });
  return { save, change, remove, test };
}

const bytes = (s: string) => {
  const raw = atob((s + "=".repeat((4 - (s.length % 4)) % 4)).replace(/-/g, "+").replace(/_/g, "/"));
  return Uint8Array.from(raw, (c) => c.charCodeAt(0));
};

/** "Safari on Mac" */
export const deviceLabel = (ua = navigator.userAgent) => {
  const os = /iPhone/.test(ua) ? "iPhone" : /iPad/.test(ua) ? "iPad" : /Android/.test(ua) ? "Android" : /Mac/.test(ua) ? "Mac" : /Windows/.test(ua) ? "Windows" : /Linux/.test(ua) ? "Linux" : "";
  const br = /Edg\//.test(ua) ? "Edge" : /Firefox\//.test(ua) ? "Firefox" : /Chrome\//.test(ua) ? "Chrome" : /Safari\//.test(ua) ? "Safari" : /curl|node|python/i.test(ua) ? "A script" : "A browser";
  return os ? `${br} on ${os}` : br;
};

/** Whether this browser can take messages, whether it does already, and turning it on. */
export function useThisBrowser(view: MessagesView | undefined) {
  const qc = useQueryClient();
  const toast = useToast();
  const [mark, setMark] = useState<string | null>(null);
  const [asking, setAsking] = useState(false);
  const can = "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;
  const ios = /iPhone|iPad/.test(navigator.userAgent) && !window.matchMedia("(display-mode: standalone)").matches;
  const seen = view?.devices.length;
  useEffect(() => {
    if (!can || !globalThis.crypto?.subtle) return;
    void (async () => {
      const sub = await (await navigator.serviceWorker.getRegistration("/sw.js"))?.pushManager.getSubscription();
      if (!sub) return setMark(null);
      const h = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(sub.endpoint)));
      setMark([...h.slice(0, 8)].map((b) => b.toString(16).padStart(2, "0")).join(""));
    })().catch(() => undefined);
  }, [can, seen]);
  const turnOn = async () => {
    if (!view) return;
    setAsking(true);
    try {
      if ((await Notification.requestPermission()) !== "granted") throw new Error(`Notifications are blocked for ${BRAND.name} in this browser's settings.`);
      const reg = await navigator.serviceWorker.register("/sw.js");
      await navigator.serviceWorker.ready;
      const sub = (await reg.pushManager.getSubscription()) ?? (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: bytes(view.vapidPublicKey) }));
      const j = sub.toJSON();
      await api("/api/me/alerts/devices", { method: "POST", json: { endpoint: j.endpoint, keys: j.keys, label: deviceLabel() } });
      toast({ text: "This browser will hear from your printers.", tone: "good" });
    } catch (e) {
      toast({ text: (e as Error).message, tone: "bad" });
    } finally {
      setAsking(false);
      void qc.invalidateQueries({ queryKey: KEY });
    }
  };
  return { state: !can ? ("no" as const) : ios ? ("install" as const) : view?.devices.some((d) => d.mark === mark) ? ("on" as const) : ("off" as const), mark, asking, turnOn };
}
