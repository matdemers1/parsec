import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, type ColourReport, type Filament, type Part, type Shelf } from "../lib/api.ts";
import { int, kg } from "../lib/format.ts";
import { partName, useParts } from "../lib/plates.ts";
import { useProject } from "../lib/project.tsx";
import { useToast } from "../lib/toast.tsx";
import { useStock } from "../pages/project/stock.ts";
import { Swatch } from "./bits.tsx";
import { Dialog } from "./dialog.tsx";
import { Icon } from "./icons.tsx";
import { OwnColour } from "./OwnColour.tsx";
import { SearchField } from "./ui.tsx";

/**
 * Prints something in another colour (PARSEC-T-41.3): one piece, one colour of a piece with several, everything in a
 * part of the project, or everything in a colour. What you have on the shelf comes first. The booklet build maps its
 * LEGO colours, so there it changes every piece of that colour.
 */
export function ChangeColour({ part, code, onClose }: { /** The piece it's about… */ part?: Part; /** …or the filament. */ code?: string; onClose: () => void }) {
  const { base, falcon, info } = useProject();
  const report = useColours();
  const parts = useParts().data?.parts.filter((p) => p.qty > 0) ?? [];
  const qc = useQueryClient();
  const toast = useToast();
  const colour = part ? part.filament : (code ?? null);
  const inColour = parts.filter((p) => p.filament === colour || p.palette?.some((f) => f.code === colour));
  const lego = part ? [part.colour] : (report.data?.used.find((u) => u.code === code)?.colours ?? []);
  const mapping = report.data?.mapping ?? [];
  const inSection = part ? parts.filter((p) => p.steps === part.steps) : [];

  type Scope = { id: string; label: string; n: number };
  const scopes: Scope[] = falcon
    ? lego.map((l) => ({ id: l, label: `${l} pieces`, n: mapping.find((m) => m.lego === l)?.pieces ?? 0 }))
    : part
      ? part.palette
        ? part.palette.map((f, i) => ({ id: `slot:${i + 1}`, label: f.name, n: 0 }))
        : [
            { id: "piece", label: `Only ${partName(part)}`, n: part.qty },
            ...(inColour.length > 1 ? [{ id: "colour", label: `Everything in ${part.colour}`, n: total(inColour) }] : []),
            ...(inSection.length > 1 && inSection.length < parts.length ? [{ id: "section", label: `All of ${part.steps}`, n: total(inSection) }] : []),
          ]
      : [{ id: "colour", label: "Every piece in it", n: total(inColour) }];
  const [picked, setPicked] = useState<string | null>(null);
  const [own, setOwn] = useState(false);
  const scope = scopes.find((s) => s.id === picked) ?? scopes[0];
  const now = falcon ? mapping.find((m) => m.lego === scope?.id)?.code : scope?.id.startsWith("slot:") ? part!.palette![Number(scope.id.slice(5)) - 1].code : colour;
  const suggested = falcon ? mapping.find((m) => m.lego === scope?.id)?.autoCode : undefined;

  const put = useMutation({
    mutationFn: async (to: Filament) => {
      type R = { plates: number; recoloured?: number; unpinned?: number; printed?: string[] };
      const slot = (elem: string, n: number) => api<R>(`${base}/parts/${encodeURIComponent(elem)}/palette`, { method: "PUT", json: { slot: n, code: to.code } });
      if (falcon) return api<R>(`${base}/colours/${encodeURIComponent(scope.id)}`, { method: "PUT", json: { code: to.code } });
      if (scope.id.startsWith("slot:")) return slot(part!.elem, Number(scope.id.slice(5)));
      const which = scope.id === "piece" ? [part!] : scope.id === "section" ? inSection : inColour;
      const main = scope.id === "colour" ? which.filter((p) => p.filament === colour) : which;
      let r: R = { plates: 0 };
      if (main.length) r = await api<R>(`${base}/materials`, { method: "PUT", json: { code: to.code, elems: main.map((p) => p.elem) } });
      // Its other places in pieces with several colours.
      if (scope.id === "colour")
        for (const p of which) for (const [i, f] of (p.palette ?? []).entries()) if (i > 0 && f.code === colour) r = await slot(p.elem, i + 1);
      return r;
    },
    onSuccess: (r, to) => {
      const bits = [`Now in ${to.name}. ${int(r.plates)} plates left.`];
      if (r.recoloured) bits.push(`${r.recoloured} plate${r.recoloured === 1 ? "" : "s"} you kept changed too.`);
      if (r.unpinned) bits.push(`${r.unpinned} plate${r.unpinned === 1 ? "" : "s"} you kept would have mixed colors, so ${r.unpinned === 1 ? "it was" : "they were"} planned again.`);
      if (r.printed?.length) bits.push(`Printed already in the old color: ${r.printed.join(", ")}. Reprint them from their plate if you want them to match.`);
      toast({ text: bits.join(" "), tone: "good" }, r.printed?.length ? 15_000 : undefined);
      void qc.invalidateQueries();
      onClose();
    },
    onError: (e) => toast({ text: (e as Error).message, tone: "bad" }),
  });

  const name = part ? partName(part) : (report.data?.filaments.find((f) => f.code === code)?.name ?? "this color");
  return (
    <Dialog title={part ? `Change the color of ${name}` : `Use another color instead of ${name}`} sub="The plates are planned again. What's printed stays as it is." width="md" busy={put.isPending} onClose={onClose}>
      <div className="space-y-4">
        {scopes.length > 1 && (
          <div className="space-y-1.5">
            <span className="label block">What changes</span>
            <div className="flex flex-wrap gap-2" role="group" aria-label="What changes">
              {scopes.map((s) => (
                <button key={s.id} type="button" className="chip" aria-pressed={s.id === scope.id} onClick={() => setPicked(s.id)}>
                  {part?.palette && !falcon && <Swatch hex={part.palette[Number(s.id.slice(5)) - 1].hex} size="h-3 w-3" />}
                  {s.label}
                  {s.n > 1 && <span className="opacity-60">{int(s.n)}</span>}
                </button>
              ))}
            </div>
          </div>
        )}
        {falcon && scopes.length === 1 && <p className="text-sm text-fg-secondary">This changes all {int(scope.n)} pieces the booklet calls {scope.id}.</p>}
        <PickFilament value={now ?? null} suggested={suggested} busy={put.isPending} onPick={(f) => put.mutate(f)} />
        {!falcon && info && (
          <button type="button" className="flex items-center gap-2 text-sm text-fg-secondary hover:text-fg" onClick={() => setOwn(true)}>
            <Icon name="plus" className="h-4 w-4" />
            Add a color of {info.materialName} that isn't here
          </button>
        )}
        {own && info && <OwnColour material={info.material} onClose={() => setOwn(false)} />}
      </div>
    </Dialog>
  );
}

const total = (list: Part[]) => list.reduce((a, p) => a + p.qty, 0);

/** The colours this project can print in, and (for the booklet build) what each LEGO colour prints as. */
export function useColours() {
  const { base, info } = useProject();
  return useQuery({ queryKey: [base, "filaments", info?.material], queryFn: () => api<ColourReport>(`${base}/colours`) });
}

/** Every colour of the project's filament, what's on the shelf first. */
function PickFilament({ value, suggested, busy, onPick }: { value: string | null; suggested?: string; busy: boolean; onPick: (f: Filament) => void }) {
  const { isOwner, canEdit } = useProject();
  const list = useColours().data?.filaments ?? [];
  const stock = useStock(canEdit).data;
  const shelf = useQuery({ queryKey: ["shelf"], queryFn: () => api<Shelf>("/api/shelf"), enabled: isOwner }).data;
  const [find, setFind] = useState("");
  const have = new Map<string, number>([...(stock ?? []).filter((s) => s.tracked).map((s) => [s.code, s.onHand] as const), ...(shelf?.filaments ?? []).map((f) => [f.code, f.onHand] as const)]);
  const shown = list.filter((f) => !find.trim() || `${f.name} ${f.code}`.toLowerCase().includes(find.trim().toLowerCase()));
  const on = shown.filter((f) => (have.get(f.code) ?? 0) > 0).sort((a, b) => have.get(b.code)! - have.get(a.code)!);
  const off = shown.filter((f) => !((have.get(f.code) ?? 0) > 0));
  const row = (f: Filament) => (
    <button key={f.code} type="button" disabled={busy || f.code === value} onClick={() => onPick(f)} className={`flex items-center gap-3 rounded-xl px-3 py-2 text-left ${f.code === value ? "bg-surface-selected" : "bg-surface-sunken hover:bg-surface-control disabled:opacity-60"}`}>
      <Swatch hex={f.hex} size="h-7 w-7 !rounded-lg" />
      <span className="min-w-0 flex-1">
        <span className="block truncate text-sm font-medium">{f.name}</span>
        <span className="block truncate text-xs text-fg-secondary">{f.code === value ? "In use now" : f.code === suggested ? "The closest match" : (have.get(f.code) ?? 0) > 0 ? `${kg(have.get(f.code)!)} on the shelf` : f.code}</span>
      </span>
      {f.code === value && <Icon name="check" className="h-4 w-4 shrink-0" />}
    </button>
  );
  return (
    <div className="space-y-3">
      {list.length > 8 && <SearchField className="w-full" value={find} onChange={setFind} placeholder="Find a color" />}
      <div className="max-h-[45vh] space-y-3 overflow-y-auto">
        {on.length > 0 && (
          <section>
            <h3 className="mb-1.5 text-[13px] text-fg-secondary">On the shelf</h3>
            <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">{on.map(row)}</div>
          </section>
        )}
        {off.length > 0 && (
          <section>
            {on.length > 0 && <h3 className="mb-1.5 text-[13px] text-fg-secondary">Not on the shelf</h3>}
            <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">{off.map(row)}</div>
          </section>
        )}
        {!shown.length && <p className="py-3 text-sm text-fg-muted">{list.length ? "No color of that name." : "No colors yet. Add yours below."}</p>}
      </div>
    </div>
  );
}
