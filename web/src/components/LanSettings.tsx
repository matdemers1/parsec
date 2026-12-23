import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { api } from "../lib/api.ts";
import { BRAND } from "../lib/brand.ts";
import { useToast } from "../lib/toast.tsx";
import { Loading } from "./bits.tsx";
import { Check, useAsk } from "./dialog.tsx";

interface Lan {
  lan: { host: string; serial: string; enabled: boolean; pinned: boolean; hasCode: boolean } | null;
  status: { connected: boolean; error: string | null; state: string | null; percent: number | null; updated_at: string } | null;
}

/**
 * Watching a printer (PARSEC-T-9.2): Parsec listens to the printer's own status over your network, so plates start and
 * finish themselves and a failed print asks you. The access code is sealed on the server and never shown again.
 */
export function LanSettings({ printerId, name }: { printerId: number; name: string }) {
  const { confirm } = useAsk();
  const qc = useQueryClient();
  const toast = useToast();
  const q = useQuery({ queryKey: ["printer-lan", printerId], queryFn: () => api<Lan>(`/api/printers/${printerId}/lan`), refetchInterval: 5000 });
  const [form, setForm] = useState<{ host: string; serial: string; accessCode: string; enabled: boolean } | null>(null);
  useEffect(() => {
    if (q.data && !form) setForm({ host: q.data.lan?.host ?? "", serial: q.data.lan?.serial ?? "", accessCode: "", enabled: q.data.lan?.enabled ?? true });
  }, [q.data, form]);
  const onError = (e: unknown) => toast({ text: (e as Error).message, tone: "bad" });
  const save = useMutation({
    mutationFn: () => api<Lan>(`/api/printers/${printerId}/lan`, { method: "PUT", json: { ...form, accessCode: form!.accessCode.trim() || undefined } }),
    onSuccess: (r) => {
      // A blank serial was read from the printer: show it.
      setForm((f) => f && { ...f, accessCode: "", serial: r.lan?.serial ?? f.serial });
      toast({ text: `Saved. ${BRAND.name} is connecting to ${name}…`, tone: "good" });
      void qc.invalidateQueries({ queryKey: ["printer-lan", printerId] });
    },
    onError,
  });
  const forget = useMutation({
    mutationFn: () => api(`/api/printers/${printerId}/lan`, { method: "DELETE" }),
    onSuccess: () => {
      setForm(null);
      void qc.invalidateQueries({ queryKey: ["printer-lan", printerId] });
    },
    onError,
  });
  if (!q.data || !form) return <Loading inline q={q} what="the LAN settings" />;
  const st = q.data.status;
  return (
    <div className="space-y-3">
      <p className="text-xs text-fg-muted">
        On the printer, turn on <b>LAN Only mode</b> and then <b>Developer Mode</b> (Settings → WLAN/Network on the X1C; under the access code on newer
        models). That's what lets {BRAND.name} read its status; it also disconnects the printer from Bambu Cloud and the Handy app, so you send prints from
        Bambu Studio or {BRAND.name} on your network. {BRAND.name} sends commands only when you, or someone you shared it with at Control, press a button.
      </p>
      {q.data.lan && (
        <p className="text-xs">
          {st?.connected ? (
            <span className="text-status-good">● Connected{st.state ? `: ${st.state.toLowerCase()}${st.percent !== null && st.state === "RUNNING" ? ` ${st.percent}%` : ""}` : ""}</span>
          ) : (
            <span className={st?.error ? "text-status-bad" : "text-fg-muted"}>○ Not connected{st?.error ? `: ${st.error}` : q.data.lan.enabled ? " yet" : " (turned off)"}</span>
          )}
          {q.data.lan.pinned && <span className="text-fg-muted"> · certificate pinned</span>}
        </p>
      )}
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
        <label className="space-y-1">
          <span className="label">IP address</span>
          <input className="input input-sm" placeholder="192.168.1.40" value={form.host} onChange={(e) => setForm({ ...form, host: e.target.value })} autoComplete="off" />
        </label>
        <label className="space-y-1">
          <span className="label">Serial number</span>
          <input className="input input-sm font-mono" placeholder="blank: read from printer" title={`Leave it blank and ${BRAND.name} reads it from the printer when you save`} value={form.serial} onChange={(e) => setForm({ ...form, serial: e.target.value })} autoComplete="off" spellCheck={false} />
        </label>
        <label className="space-y-1">
          <span className="label">Access code</span>
          <input
            className="input input-sm font-mono"
            type="password"
            placeholder={q.data.lan ? "saved (type to replace)" : "8 characters"}
            value={form.accessCode}
            onChange={(e) => setForm({ ...form, accessCode: e.target.value })}
            autoComplete="new-password"
            spellCheck={false}
          />
        </label>
      </div>
      <div className="flex flex-wrap items-center gap-3">
        <Check checked={form.enabled} onChange={(enabled) => setForm({ ...form, enabled })} label="Watch it over the LAN" />
        <span className="flex-1" />
        {q.data.lan && (
          <button className="btn-quiet btn-sm text-status-bad" onClick={async () => (await confirm({ title: `Forget ${name}'s LAN settings?`, body: "Its address and access code are deleted, and it goes back to showing the plan. You'd type the code in again to reconnect.", action: "Forget", bad: true })) && forget.mutate()}>
            Forget
          </button>
        )}
        <button className="btn-primary btn-sm" disabled={save.isPending || !form.host.trim() || (!q.data.lan && !form.accessCode.trim())} onClick={() => save.mutate()}>
          {save.isPending && !form.serial.trim() ? "Reading serial…" : "Save"}
        </button>
      </div>
    </div>
  );
}
