import { useQuery } from "@tanstack/react-query";
import { useRef, useState } from "react";
import { Link, Navigate, useSearchParams } from "react-router-dom";
import { Empty, Loading, Swatch } from "../components/bits.tsx";
import { PlateSendPanel } from "../components/printerJobs.tsx";
import { PageHead } from "../components/ui.tsx";
import { api, type AmsSpool, type CommonItem, type CommonPlate, type CommonView, type Material } from "../lib/api.ts";
import { usePrintersLive } from "../lib/printers.ts";
import { useCommon, useCommonActions } from "../lib/common.ts";
import { useSession } from "../lib/session.tsx";
import { LibraryTabs } from "../components/Layout.tsx";
import { materialLabel } from "../lib/materials.ts";
import { hours, plateNo } from "../lib/format.ts";
import { Menu, MenuItem, useAsk } from "../components/dialog.tsx";

/**
 * Common prints (PARSEC-T-14.3, 8 Dec 2026): the simple models you print over and over, uploaded once and printed next
 * on any printer in any filament, with a Send button right there. The Run-out tab reads every spool in your AMS units;
 * one at 15 % or less gets the biggest common print it can still finish, so it's used up before it comes out.
 */

type FilamentOption = { code: string; name: string; hex: string; material: Material; materialName: string };

const grams = (g: number) => `~${Math.round(g)} g`;
const SHORT: Record<string, string> = { "pla-basic": "PLA", "petg-hf": "PETG HF" };
const materialShort = (m: Material) => SHORT[m] ?? materialLabel(m);

export default function Common() {
  const { signedIn } = useSession();
  const q = useCommon(signedIn);
  const [params] = useSearchParams();
  // Using up a nearly empty spool is on the Filament page, beside what's loaded (PARSEC-T-43.3).
  if (params.get("tab") === "runout") return <Navigate to="/filament/printers" replace />;
  if (!signedIn) return <Empty>Sign in to see your common prints.</Empty>;
  if (!q.data) return <Loading q={q} what="your common prints" />;
  const d = q.data;
  return (
    <div className="space-y-5">
      <LibraryTabs />
      <PageHead title="Common prints" sub="The simple prints you make over and over. Upload them once; print one next on any printer, in any filament, and send it from here." />
      {d.plates.length > 0 && <OnPrinters plates={d.plates} />}
      <Prints d={d} />
    </div>
  );
}

/** Common-print plates queued or printing, each with its Send button. */
function OnPrinters({ plates }: { plates: CommonPlate[] }) {
  const a = useCommonActions();
  return (
    <section className="card overflow-hidden">
      <div className="border-b border-edge px-5 py-3">
        <h2 className="font-semibold">Up next on the printers</h2>
      </div>
      <ul className="divide-y divide-edge">
        {plates.map((p) => (
          <li key={p.id} className="flex flex-wrap items-center gap-3 px-5 py-3">
            <Swatch hex={p.hex} size="h-6 w-6" />
            <div className="min-w-0 flex-1 basis-56 text-sm">
              <Link className="font-medium hover:underline" to={`/p/${p.slug}/plates/${p.id}`}>
                {p.names.join(", ") || `Plate ${plateNo(p.seq)}`}
              </Link>
              <div className="text-xs text-fg-muted">
                {p.printer} · {p.filament} · {grams(p.grams)}, {hours(p.hours)}
              </div>
            </div>
            {p.status === "printing" ? (
              <span className="text-xs font-medium text-status-good">Printing</span>
            ) : (
              <>
                <PlateSendPanel compact plate={{ id: p.id, slug: p.slug, seq: p.seq, project: p.project, filament: p.filament, hex: p.hex, pieces: p.pieces, hours: p.hours }} printer={{ id: p.printerId, code: p.printerCode, name: p.printer }} />
                <button className="btn-ghost btn-sm" disabled={a.cancel.isPending} onClick={() => a.cancel.mutate(p.id)}>
                  Take off
                </button>
              </>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}

function Prints({ d }: { d: CommonView }) {
  const a = useCommonActions();
  const file = useRef<HTMLInputElement>(null);
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-3">
        <p className="min-w-0 flex-1 text-sm text-fg-muted">A print can be one file or several (a bin and its lid). Each is sliced for PLA and PETG HF so you see grams and hours before you print.</p>
        <input ref={file} type="file" accept=".3mf,.stl,.zip" className="hidden" onChange={(e) => (e.target.files?.[0] && a.add.mutate(e.target.files[0]), (e.target.value = ""))} />
        <button className="btn-primary" disabled={a.add.isPending} onClick={() => file.current?.click()}>
          {a.add.isPending ? "Adding…" : "Add a print"}
        </button>
      </div>
      {d.items.length === 0 ? (
        <Empty title="No common prints yet" action={<button className="btn-primary" disabled={a.add.isPending} onClick={() => file.current?.click()}>Add a print</button>}>A .3mf, .stl or .zip of something you print again and again, like a storage bin.</Empty>
      ) : (
        <ul className="grid gap-4 md:grid-cols-2">
          {d.items.map((i) => (
            <PrintCard key={i.id} item={i} spools={d.spools} />
          ))}
        </ul>
      )}
    </div>
  );
}

function estLine(i: CommonItem, m: Material) {
  const e = i.est[m];
  if (!e) return null;
  return `${materialShort(m)} ${e.sliced ? "" : "≈"}${grams(e.grams)} · ${hours(e.hours)}${e.sliced ? "" : " (slicing)"}`;
}

function PrintCard({ item, spools }: { item: CommonItem; spools: AmsSpool[] }) {
  const { confirm, prompt } = useAsk();
  const a = useCommonActions();
  const more = useRef<HTMLInputElement>(null);
  const [open, setOpen] = useState(false);
  return (
    <li className="card space-y-3 p-4">
      <div className="flex items-start gap-2">
        <div className="min-w-0 flex-1">
          <h3 className="truncate font-semibold">{item.title}</h3>
          <div className="text-xs text-fg-muted">
            {item.pieces} {item.pieces === 1 ? "piece" : "pieces"} · {item.files.join(", ")}
          </div>
        </div>
        <a
          className="btn-ghost btn-sm"
          href={`/api/common/items/${item.id}/download`}
          download
          title={item.files.length > 1 ? `Download all ${item.files.length} files as a zip` : `Download ${item.files[0] ?? "the file"}`}
        >
          Download
        </a>
        <Menu label={`More for ${item.title}`}>
          <MenuItem onClick={() => more.current?.click()}>Add a file</MenuItem>
          <MenuItem
            onClick={async () => {
              const t = await prompt({ title: `Rename ${item.title}`, label: "Name", value: item.title, action: "Rename", check: (v) => !v && "Give it a name" });
              if (t) a.rename.mutate({ id: item.id, title: t });
            }}
          >
            Rename
          </MenuItem>
          <MenuItem
            bad
            onClick={async () =>
              (await confirm({ title: `Take ${item.title} off the list?`, body: "Its files are deleted. Plates already in the queue stay.", action: "Remove", bad: true })) && a.remove.mutate(item.id)
            }
          >
            Remove
          </MenuItem>
        </Menu>
        <input ref={more} type="file" accept=".3mf,.stl,.zip" className="hidden" onChange={(e) => (e.target.files?.[0] && a.addFile.mutate({ id: item.id, f: e.target.files[0] }), (e.target.value = ""))} />
      </div>
      <div className="space-y-0.5 tabular text-xs text-fg-secondary">
        {(["pla-basic", "petg-hf"] as const).map((m) => estLine(item, m) && <div key={m}>{estLine(item, m)}</div>)}
      </div>
      {a.addFile.isPending && <p className="text-xs text-fg-muted">Adding the file…</p>}
      {open ? <PrintForm item={item} spools={spools} onDone={() => setOpen(false)} /> : (
        <button className="btn-primary btn-sm" onClick={() => setOpen(true)}>
          Print
        </button>
      )}
    </li>
  );
}

/** Pick a printer and a filament (what's in its AMS first), how many, and put it next in that printer's queue. */
function PrintForm({ item, spools, onDone }: { item: CommonItem; spools: AmsSpool[]; onDone: () => void }) {
  const a = useCommonActions();
  const live = usePrintersLive();
  const fil = useQuery({ queryKey: ["filaments"], queryFn: () => api<FilamentOption[]>("/api/filaments") });
  const fits = new Set(Object.values(item.est).flatMap((e) => e?.printers ?? []));
  const printers = (live.data ?? []).filter((p) => fits.has(p.id));
  const [printerId, setPrinterId] = useState<number | null>(null);
  const pid = printerId ?? printers[0]?.id ?? null;
  const loaded = spools.filter((s) => s.printerId === pid);
  const [code, setCode] = useState<string | null>(null);
  const filament = code ?? loaded[0]?.filamentCode ?? fil.data?.find((f) => f.material === "pla-basic")?.code ?? "";
  const [count, setCount] = useState(1);
  const material = loaded.find((s) => s.filamentCode === filament)?.material ?? fil.data?.find((f) => f.code === filament)?.material ?? "pla-basic";
  const e = item.est[material];
  if (!live.data || !fil.data) return <Loading inline q={[live, fil]} what="the printers" />;
  if (!printers.length) return <p className="text-sm text-fg-muted">It doesn't fit any of your printers.</p>;
  return (
    <div className="space-y-2 rounded-lg border border-edge bg-surface-sunken p-3">
      <div className="flex flex-wrap gap-2">
        <select className="input input-sm min-w-0 flex-1 basis-28" aria-label="Printer" value={pid ?? ""} onChange={(ev) => (setPrinterId(Number(ev.target.value)), setCode(null))}>
          {printers.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
            </option>
          ))}
        </select>
        <select className="input input-sm min-w-0 flex-[2] basis-44" aria-label="Filament" value={filament} onChange={(ev) => setCode(ev.target.value)}>
          {loaded.length > 0 && (
            <optgroup label="In the AMS">
              {loaded.map((s) => (
                <option key={`${s.where}-${s.filamentCode}`} value={s.filamentCode}>
                  {s.filament} · {s.where}
                  {s.percent !== null ? ` · ${s.percent} %` : ""}
                </option>
              ))}
            </optgroup>
          )}
          {(["pla-basic", "petg-hf"] as const).map((m) => (
            <optgroup key={m} label={materialShort(m)}>
              {fil.data!
                .filter((f) => f.material === m)
                .map((f) => (
                  <option key={f.code} value={f.code}>
                    {f.name}
                  </option>
                ))}
            </optgroup>
          ))}
        </select>
        <select className="input input-sm" aria-label="How many" value={count} onChange={(ev) => setCount(Number(ev.target.value))}>
          {[1, 2, 3, 4, 5, 6].map((k) => (
            <option key={k} value={k}>
              × {k}
            </option>
          ))}
        </select>
      </div>
      {e && <p className="text-xs text-fg-muted">{`${grams(e.grams * count)}, ${hours(e.hours * count)}. Goes next in the printer's queue.`}</p>}
      <div className="flex flex-wrap items-center justify-end gap-2">
        <button className="btn-ghost btn-sm" onClick={onDone}>
          Cancel
        </button>
        <button
          className="btn-primary btn-sm"
          disabled={a.print.isPending || !pid || !filament}
          onClick={() => a.print.mutate({ itemId: item.id, printerId: pid!, filamentCode: filament, count }, { onSuccess: onDone })}
        >
          {a.print.isPending ? "Planning…" : `Print next on ${printers.find((p) => p.id === pid)?.name ?? ""}`}
        </button>
      </div>
    </div>
  );
}

