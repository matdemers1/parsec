import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { api } from "../lib/api.ts";
import { ago, date } from "../lib/format.ts";
import { useToast } from "../lib/toast.tsx";
import { Loading } from "./bits.tsx";
import { useAsk } from "./dialog.tsx";

interface ShareLinkRow {
  id: number;
  name: string;
  url: string;
  createdAt: string;
  lastUsedAt: string | null;
  sends: number;
  bytes: number;
}

/**
 * Drop-off links (PARSEC-REQ-032): someone without an account sends files into this project's queue and follows them.
 * Shown on the Drop-offs page for every project you own (PARSEC-T-16.7); `base` names the project.
 */
export function DropOffLinks({ base, bare = false }: { base: string; bare?: boolean }) {
  const { confirm } = useAsk();
  const toast = useToast();
  const qc = useQueryClient();
  const q = useQuery({ queryKey: [base, "share-links"], queryFn: () => api<ShareLinkRow[]>(`${base}/share-links`) });
  const [name, setName] = useState("");
  const refresh = () => void qc.invalidateQueries({ queryKey: [base, "share-links"] });
  const onError = (e: unknown) => toast({ text: (e as Error).message, tone: "bad" });
  const copy = (url: string) => void navigator.clipboard?.writeText(url).then(() => toast({ text: "Link copied", tone: "good" }, 2000));
  const make = useMutation({
    mutationFn: () => api<{ url: string }>(`${base}/share-links`, { method: "POST", json: { name } }),
    onSuccess: (r) => {
      setName("");
      refresh();
      copy(r.url);
    },
    onError,
  });
  const revoke = useMutation({ mutationFn: (id: number) => api(`${base}/share-links/${id}`, { method: "DELETE" }), onSuccess: refresh, onError });
  if (!q.data) return <Loading inline q={q} what="the drop-off links" />;
  return (
    <section className={bare ? "space-y-4 p-4" : "card space-y-4 p-4"}>
      {!bare && (
        <div>
          <h2 className="text-base font-semibold">Drop-off links</h2>
          <p className="text-sm text-fg-muted">
            A link for someone without an account: they send .stl and .3mf files, pick a colour and how many, and the parts go straight into this project's queue
            under a step with their name. The same link shows them what has printed. You can change or remove their parts like any others.
          </p>
        </div>
      )}
      {q.data.length > 0 && (
        <ul className="divide-y divide-edge text-sm">
          {q.data.map((l) => (
            <li key={l.id} className="space-y-1 py-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-semibold">{l.name}</span>
                <span className="flex gap-1">
                  <a className="btn-quiet btn-sm" href={l.url} target="_blank" rel="noreferrer">
                    Open
                  </a>
                  <button className="btn-quiet btn-sm" onClick={() => copy(l.url)}>
                    Copy link
                  </button>
                  <button className="btn-quiet btn-sm text-status-bad" onClick={async () => (await confirm({ title: `Turn off ${l.name}'s link?`, body: "It stops working at once. What they sent stays in the project.", action: "Turn off link", bad: true })) && revoke.mutate(l.id)}>
                    Turn off
                  </button>
                </span>
              </div>
              <div className="text-xs text-fg-muted">
                {l.sends} {l.sends === 1 ? "send" : "sends"} · {l.bytes >= 2 ** 20 ? `${(l.bytes / 2 ** 20).toFixed(1)} MB` : `${Math.round(l.bytes / 1024)} KB`} · {l.lastUsedAt ? `last used ${ago(l.lastUsedAt)}` : `made ${date(l.createdAt)}, not used yet`}
              </div>
            </li>
          ))}
        </ul>
      )}
      <form
        className="flex gap-2 rounded-xl bg-surface-sunken p-3"
        onSubmit={(e) => {
          e.preventDefault();
          if (name.trim()) make.mutate();
        }}
      >
        <input className="input min-w-0 flex-1" placeholder="Who it's for, e.g. Dad" value={name} maxLength={40} onChange={(e) => setName(e.target.value)} />
        <button className="btn-primary" disabled={make.isPending || !name.trim()}>
          Make link
        </button>
      </form>
      {!bare && <p className="text-xs text-fg-muted">Anyone with the link can send files here, so send it only to them. Turn it off any time.</p>}
    </section>
  );
}
