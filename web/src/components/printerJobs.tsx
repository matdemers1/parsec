import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { api } from "../lib/api.ts";
import { type Telemetry } from "../lib/printers.ts";
import { Icon } from "./Layout.tsx";
import { clock, dayMonth, Panel } from "./ui.tsx";
import { BRAND } from "../lib/brand.ts";

const when = (iso: string) => {
  const d = new Date(iso);
  const today = new Date().toDateString() === d.toDateString();
  return today ? `Today ${clock(iso)}` : `${dayMonth(iso)} ${clock(iso)}`;
};

interface Timelapse {
  name: string;
  bytes: number;
  at: string | null;
  thumbnail: boolean;
}

/** The printer's timelapses, straight from its storage. */
export function Timelapses({ printerId }: { printerId: number }) {
  const [open, setOpen] = useState(false);
  const q = useQuery({ queryKey: ["printers", printerId, "timelapses"], queryFn: () => api<Timelapse[]>(`/api/printers/${printerId}/timelapses`), enabled: open, staleTime: 60_000, retry: false });
  const mb = (b: number) => `${(b / 1_048_576).toFixed(b > 100 * 1_048_576 ? 0 : 1)} MB`;
  return (
    <Panel
      title="Timelapses"
      right={
        !open && (
          <button className="btn-ghost btn-sm" onClick={() => setOpen(true)}>
            Show
          </button>
        )
      }
    >
      {!open ? (
        <p className="px-5 py-4 text-sm text-fg-muted">On the printer's storage. {BRAND.name} reads them when you ask.</p>
      ) : q.isLoading ? (
        <p className="px-5 py-4 text-sm text-fg-muted">Reading the printer's storage…</p>
      ) : q.error ? (
        <p className="px-5 py-4 text-sm text-status-warn">{(q.error as Error).message}</p>
      ) : !q.data?.length ? (
        <p className="px-5 py-4 text-sm text-fg-muted">No timelapses on the printer.</p>
      ) : (
        <ul className="grid grid-cols-2 gap-3 p-4 sm:grid-cols-3">
          {q.data.slice(0, 12).map((v) => (
            <li key={v.name} className="min-w-0 space-y-1.5">
              <a href={`/api/printers/${printerId}/timelapses/${encodeURIComponent(v.name)}`} className="block overflow-hidden rounded-lg bg-black" title={`Download ${v.name}`}>
                {v.thumbnail ? (
                  <img src={`/api/printers/${printerId}/timelapses/${encodeURIComponent(v.name)}/thumbnail`} alt="" loading="lazy" className="aspect-video w-full object-cover" />
                ) : (
                  <span className="grid aspect-video place-items-center text-white/60">
                    <Icon name="play" className="h-6 w-6" />
                  </span>
                )}
              </a>
              <div className="truncate text-xs font-medium" title={v.name}>
                {v.at ? when(v.at) : v.name}
              </div>
              <div className="text-[11px] text-fg-muted">{mb(v.bytes)}</div>
            </li>
          ))}
        </ul>
      )}
    </Panel>
  );
}


/** A print sent over the network is saved on the printer's storage card first: what's wrong with it, or null. */
export function cardProblem(storage: Telemetry["storage"] | undefined, name: string): string | null {
  if (storage === "none") return `${name} has no storage card in it. A print sent over the network is saved there first, so put one in.`;
  if (storage === "abnormal") return `${name} can't use its storage card. Format it on the printer, or try another card.`;
  if (storage === "readonly") return `${name}'s storage card is read-only. Check its lock switch, or format it on the printer.`;
  return null;
}

