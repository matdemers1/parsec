import { useQuery } from "@tanstack/react-query";
import { useEffect, useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { Dialog, DialogActions, useAsk } from "../../components/dialog.tsx";
import { Icon } from "../../components/icons.tsx";
import { SettingRow, Stepper } from "../../components/ui.tsx";
import { api, type AmsSpool, type CommonItem, type CommonView, type Filament, type Material, type ProjectListItem } from "../../lib/api.ts";
import { useCommonActions } from "../../lib/common.ts";
import { ago, hours, kg, plateNo } from "../../lib/format.ts";
import type { WhenOnPrinter } from "../../lib/library.ts";
import { materialLabel } from "../../lib/materials.ts";
import { usePrintersLive } from "../../lib/printers.ts";
import { inShort, shortWhen } from "../../lib/road.ts";
import { useSession } from "../../lib/session.tsx";
import { soft } from "../../lib/today.ts";
import { useToast } from "../../lib/toast.tsx";
import { PickWord } from "../filament/pick.tsx";
import { Line, PrintPicture } from "./bits.tsx";

type FilamentOption = Filament & { material: Material };
/** What a common print can be printed in: each is sliced for both. */
const MATERIALS: Material[] = ["pla-basic", "petg-hf"];
export const shortMaterial = (m: Material) => (m === "pla-basic" ? "PLA" : materialLabel(m).replace(/^Bambu /, ""));
export const estimateOf = (i: CommonItem) => i.est[i.lastFilament?.material ?? "pla-basic"] ?? i.est["pla-basic"] ?? Object.values(i.est)[0];
export const costLine = (i: CommonItem) => {
  const e = estimateOf(i);
  return e ? `${hours(e.hours)}, ${kg(e.grams)}` : "";
};
export const times = (n: number) => (n === 1 ? "once" : n === 2 ? "twice" : `${n} times`);
export const printedLine = (n: number, at?: string | null) => (n ? `Printed ${times(n)}${at ? `, last ${ago(at)}` : ""}` : "Not printed yet");

/** One of the prints you make again (PARSEC-T-44.1): what it takes, when it would start, and the button that puts it next in line. */
export function PrintPanel({ item, d, onClose }: { item: CommonItem; d: CommonView; onClose: () => void }) {
  const { can } = useSession();
  const { confirm, prompt } = useAsk();
  const a = useCommonActions();
  const live = usePrintersLive();
  const more = useRef<HTMLInputElement>(null);
  const [putting, setPutting] = useState(false);
  const fil = useQuery({ queryKey: ["filaments"], queryFn: () => api<FilamentOption[]>("/api/filaments") });
  const mayPrint = can("common.print");
  const fits = new Set(Object.values(item.est).flatMap((e) => e?.printers ?? []));
  const printers = (live.data ?? []).filter((p) => p.access === "owner" && fits.has(p.id));

  const [n, setN] = useState(1);
  const [printer, setPrinter] = useState<number | null>(null);
  const [code, setCode] = useState<string | null>(null);
  const loaded = useMemo(() => d.spools.filter((s) => fits.has(s.printerId) && MATERIALS.includes(s.material)), [d.spools, item.id]);
  // What it was printed in last, if that's loaded or it's been asked for; else whatever is loaded.
  const pick = code ?? (item.lastFilament && MATERIALS.includes(item.lastFilament.material) ? item.lastFilament.code : null) ?? loaded.find((s) => !printer || s.printerId === printer)?.filamentCode ?? fil.data?.find((f) => f.material === "pla-basic" && f.name === "Black")?.code ?? "";
  const filament = fil.data?.find((f) => f.code === pick) ?? loaded.map((s) => ({ code: s.filamentCode, name: s.filament, hex: s.hex, material: s.material })).find((f) => f.code === pick);
  const material = filament?.material ?? "pla-basic";
  const when = useQuery({
    queryKey: ["common-when", item.id, n, material],
    queryFn: () => api<WhenOnPrinter[]>(`/api/common/items/${item.id}/when?count=${n}&material=${material}`),
    enabled: mayPrint && printers.length > 0,
    placeholderData: (was) => was,
  });
  // The soonest printer with it loaded, else the soonest.
  const holds = (id: number) => loaded.some((s) => s.printerId === id && s.filamentCode === pick);
  const best = [...(when.data ?? [])].filter((w) => fits.has(w.printerId)).sort((x, y) => Number(holds(y.printerId)) - Number(holds(x.printerId)) || Date.parse(x.start) - Date.parse(y.start))[0];
  const pid = printer ?? best?.printerId ?? printers[0]?.id ?? null;
  const at = when.data?.find((w) => w.printerId === pid);
  const name = printers.find((p) => p.id === pid)?.name ?? "";
  const est = item.est[material];
  const spool = loaded.filter((s) => s.printerId === pid && s.filamentCode === pick).reduce<AmsSpool | null>((x, s) => (!x || (s.grams ?? 0) > (x.grams ?? 0) ? s : x), null);
  const need = (est?.grams ?? 0) * n;

  const seen = new Set<string>();
  const choices = [
    ...loaded.filter((s) => (!printer || s.printerId === printer) && !seen.has(s.filamentCode) && seen.add(s.filamentCode)).map((s) => ({ id: s.filamentCode, label: `${s.filament} ${shortMaterial(s.material)}`, hex: s.hex, hint: `in ${s.printer}` })),
    ...MATERIALS.flatMap((m) => (fil.data ?? []).filter((f) => f.material === m && !seen.has(f.code)).map((f) => ({ id: f.code, label: `${f.name} ${shortMaterial(m)}`, hex: f.hex }))),
  ];

  return (
    <div className="space-y-4">
      <div className="pr-9">
        <h2 className="text-lg font-semibold leading-snug">{item.title}</h2>
        <p className="text-[13px] text-fg-secondary">{printedLine(item.printed, item.lastAt)}</p>
      </div>
      <PrintPicture item={item} hex={filament?.hex} className="aspect-[5/3] w-full rounded-2xl" />
      {!mayPrint ? (
        <p className="text-sm text-fg-secondary">{costLine(item)}. Your account can look at common prints, not print them.</p>
      ) : live.data && !printers.length ? (
        <p className="text-sm text-fg-secondary">{live.data.length ? "It doesn't fit any of your printers." : "Add a printer to print it."}</p>
      ) : (
        <>
          <div className="divide-y divide-edge border-y border-edge">
            <SettingRow title="How many">
              <Stepper value={n} min={1} max={10} label={`of ${item.title}`} onChange={setN} />
            </SettingRow>
            <SettingRow title="Filament">
              <span className="max-w-[12rem] text-sm">{filament ? <PickWord label="Filament" value={pick} choices={choices} onPick={setCode} /> : "…"}</span>
            </SettingRow>
            <SettingRow title="Printer">
              <span className="max-w-[12rem] text-sm">
                <PickWord label="Printer" value={String(pid)} choices={printers.map((p) => ({ id: String(p.id), label: p.name, hint: ((w) => w && inShort(w.start))(when.data?.find((w) => w.printerId === p.id)) }))} onPick={(v) => setPrinter(Number(v))} />
              </span>
            </SettingRow>
          </div>
          <div className={when.isFetching ? "opacity-60" : ""}>
            <Line label="Starts">{at ? shortWhen(at.start) : when.data ? "No room in the next month" : "…"}</Line>
            <Line label="Done">{at ? shortWhen(at.end) : est ? hours(est.hours * n) : "…"}</Line>
            {spool?.grams != null ? (
              <Line label={`${spool.filament} in the printer`} tone={spool.grams >= need ? "text-status-good" : "text-status-warn"}>
                {kg(spool.grams)}, needs {kg(need)}
              </Line>
            ) : (
              <Line label="Filament it takes">{est ? kg(need) : "…"}</Line>
            )}
          </div>
          {filament && pid && !holds(pid) && <p className="text-[13px] text-fg-secondary">Load {soft(filament.name)} {shortMaterial(material)} into {name} first.</p>}
          <button type="button" className="btn-primary btn-lg w-full !px-4" disabled={a.print.isPending || !pid || !pick || !at} onClick={() => a.print.mutate({ itemId: item.id, printerId: pid!, filamentCode: pick, count: n }, { onSuccess: onClose })}>
            <Icon name="next" className="h-5 w-5" />
            {a.print.isPending ? "Planning it…" : "Put it next in line"}
          </button>
          {at?.before && (
            <p className="text-[13px] text-fg-secondary">
              {at.before.project}'s plate {plateNo(at.before.seq)} moves back to {inShort(at.before.start)}.
            </p>
          )}
        </>
      )}
      <a className="btn-ghost w-full" href={`/api/common/items/${item.id}/download`} download>
        <Icon name="download" className="h-4 w-4" />
        {item.files.length > 1 ? "Just get the files" : `Just get the ${item.files[0]?.split(".").pop()?.toUpperCase() ?? "file"}`}
      </a>
      <div className="border-t border-edge pt-3 text-sm">
        <div className="flex items-center justify-between">
          <h3 className="font-semibold">{item.files.length === 1 ? "1 file" : `${item.files.length} files`}</h3>
          {mayPrint && (
            <button type="button" className="btn-quiet btn-sm -mr-2 !text-fg" disabled={a.addFile.isPending} onClick={() => more.current?.click()}>
              {a.addFile.isPending ? "Adding…" : "Add a file"}
            </button>
          )}
        </div>
        <ul className="space-y-0.5 text-[13px] text-fg-secondary">
          {item.files.map((f, i) => (
            <li key={i} className="break-words">
              {f}
            </li>
          ))}
        </ul>
        {MATERIALS.map((m) => item.est[m] && (
          <div key={m} className="mt-1 text-[13px] text-fg-muted">
            {shortMaterial(m)}: {hours(item.est[m]!.hours)}, {kg(item.est[m]!.grams)}{item.est[m]!.sliced ? "" : ", measuring it now"}
          </div>
        ))}
        <input ref={more} type="file" accept=".3mf,.stl,.zip" className="hidden" aria-label="File to add" onChange={(e) => (e.target.files?.[0] && a.addFile.mutate({ id: item.id, f: e.target.files[0] }), (e.target.value = ""))} />
      </div>
      <div className="-mx-2 flex flex-wrap">
        {can("projects.edit") && (
          <button type="button" className="btn-quiet btn-sm !text-fg" onClick={() => setPutting(true)}>
            Put it in a project
          </button>
        )}
        {mayPrint && (
          <>
            <button
              type="button"
              className="btn-quiet btn-sm !text-fg"
              onClick={async () => {
                const t = await prompt({ title: `Rename ${item.title}`, label: "Name", value: item.title, action: "Rename", check: (v) => !v && "Give it a name" });
                if (t) a.rename.mutate({ id: item.id, title: t });
              }}
            >
              Rename
            </button>
            <button type="button" className="btn-quiet btn-sm !text-fg" onClick={async () => (await confirm({ title: `Take ${item.title} off the list?`, body: "Its files are deleted. Plates already in the queue stay.", action: "Remove", bad: true })) && a.remove.mutate(item.id, { onSuccess: onClose })}>
              Remove
            </button>
          </>
        )}
      </div>
      {putting && <IntoProject item={item} onClose={() => setPutting(false)} />}
    </div>
  );
}

/** Its files go into a project, to look over like any others before they're added. */
function IntoProject({ item, onClose }: { item: CommonItem; onClose: () => void }) {
  const { can } = useSession();
  const nav = useNavigate();
  const toast = useToast();
  const projects = useQuery({ queryKey: ["projects", true], queryFn: () => api<ProjectListItem[]>("/api/projects") });
  const mine = (projects.data ?? []).filter((p) => (p.role === "owner" || p.role === "edit") && p.kind !== "falcon" && !p.archivedAt);
  const [to, setTo] = useState("");
  const [name, setName] = useState(item.title);
  const [busy, setBusy] = useState(false);
  const fresh = can("projects.create");
  useEffect(() => setTo((t) => t || (mine[0]?.slug ?? "+")), [projects.data]);
  const go = async () => {
    setBusy(true);
    try {
      const r = await api<{ slug: string; setup: boolean; importId: number }>(`/api/common/items/${item.id}/project`, { method: "POST", json: to === "+" ? { name } : { slug: to } });
      nav(r.setup ? `/p/${r.slug}/setup` : `/p/${r.slug}/import/${r.importId}`);
    } catch (e) {
      toast({ text: (e as Error).message, tone: "bad" });
      setBusy(false);
    }
  };
  return (
    <Dialog title={`Put ${item.title} in a project`} width="sm" busy={busy} onClose={onClose}>
      <div className="space-y-3">
        <select className="input" aria-label="Project" value={to} onChange={(e) => setTo(e.target.value)}>
          {mine.map((p) => (
            <option key={p.slug} value={p.slug}>
              {p.name}
            </option>
          ))}
          {fresh && <option value="+">A new project</option>}
        </select>
        {to === "+" && <input className="input" value={name} aria-label="New project's name" maxLength={80} onChange={(e) => setName(e.target.value)} />}
        <p className="text-sm text-fg-secondary">You'll look it over and say how many before it's added. It stays in your Library too.</p>
      </div>
      <DialogActions>
        <button type="button" className="btn-ghost" onClick={onClose}>
          Cancel
        </button>
        <button type="button" className="btn-primary" disabled={busy || !to || (to === "+" && !name.trim())} onClick={() => void go()}>
          {busy ? "Getting it ready…" : "Look it over"}
        </button>
      </DialogActions>
    </Dialog>
  );
}
