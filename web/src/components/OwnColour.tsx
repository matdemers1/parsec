import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useId, useState, type FormEvent } from "react";
import { api } from "../lib/api.ts";
import { useFilamentColours, type FilamentColour } from "../lib/filaments.ts";
import { materialLabel, useMaterials } from "../lib/materials.ts";
import { useToast } from "../lib/toast.tsx";
import { Dialog, DialogActions, Field } from "./dialog.tsx";
import { MaterialPicker } from "./MaterialPicker.tsx";
import { Spool } from "./Spool.tsx";

/** A color nobody lists: what it's called, how it looks, what it is, who makes it and what a kilogram costs you. */
export function OwnColour({ colour, material, onClose, onDone }: { /** The one to change… */ colour?: FilamentColour; /** …or what a new one is, when that's settled. */ material?: string; onClose: () => void; onDone?: (c: FilamentColour) => void }) {
  const qc = useQueryClient();
  const toast = useToast();
  const { list } = useMaterials();
  const all = useFilamentColours().data ?? [];
  const [name, setName] = useState(colour?.name ?? "");
  const [hex, setHex] = useState(colour?.hex ?? "#808080");
  const [kind, setKind] = useState(colour?.material ?? material ?? "generic-pla");
  const [maker, setMaker] = useState(colour?.maker ?? "");
  const [cost, setCost] = useState(colour?.costPerKg != null ? String(colour.costPerKg) : "");
  const makers = useId();
  const known = list.some((m) => m.id === kind) ? kind : (material ?? list[0]?.id ?? "pla-basic");
  const save = useMutation({
    mutationFn: async () => {
      const json = { name: name.trim(), hex, costPerKg: cost ? Number(cost) : null, maker: maker.trim() || null };
      if (!colour) return api<FilamentColour>("/api/filament-colours", { method: "POST", json: { ...json, material: known } });
      await api(`/api/filament-colours/${encodeURIComponent(colour.code)}`, { method: "PATCH", json });
      return { ...colour, ...json, maker: json.maker ?? colour.maker };
    },
    onSuccess: async (c) => {
      await qc.invalidateQueries();
      toast({ text: colour ? `${c.name} saved` : `${c.name} added`, tone: "good" }, 3000);
      onDone?.(c);
      onClose();
    },
    onError: (e) => toast({ text: (e as Error).message, tone: "bad" }),
  });
  const ok = !!name.trim() && /^#[0-9a-f]{6}$/i.test(hex) && (!cost || Number.isFinite(Number(cost)));
  return (
    <Dialog title={colour ? `Change ${colour.name}` : "Add a color"} sub={colour ? undefined : "One that isn't in the list. It works like any other after this."} width="sm" busy={save.isPending} onClose={onClose}>
      <form className="space-y-4" onSubmit={(e: FormEvent) => (e.preventDefault(), ok && save.mutate())}>
        <div className="flex items-center gap-4">
          <Spool hex={/^#[0-9a-f]{6}$/i.test(hex) ? hex : "#808080"} size={72} left={1} />
          <Field label="Name" className="min-w-0 flex-1">
            <input className="input" autoFocus value={name} maxLength={60} placeholder="Charcoal" onChange={(e) => setName(e.target.value)} />
          </Field>
        </div>
        <Field label="Color">
          <span className="flex gap-2">
            <input type="color" className="h-10 w-14 shrink-0 cursor-pointer rounded-xl bg-surface-sunken p-1" aria-label="Pick the color" value={/^#[0-9a-f]{6}$/i.test(hex) ? hex : "#808080"} onChange={(e) => setHex(e.target.value.toUpperCase())} />
            <input className="input font-mono" aria-label="Color code" value={hex} maxLength={7} spellCheck={false} onChange={(e) => setHex(e.target.value.startsWith("#") ? e.target.value : `#${e.target.value}`)} />
          </span>
        </Field>
        <Field label="What it is" hint="Sets the temperatures and weight it's sliced with.">
          {colour || material ? <span className="block text-[15px]">{materialLabel(known, list)}</span> : <MaterialPicker value={known} onChange={setKind} label="What it is" />}
        </Field>
        <div className="grid grid-cols-[minmax(0,1fr)_8.5rem] gap-3">
          <Field label="Maker">
            <input className="input" list={makers} value={maker} maxLength={40} placeholder={list.find((m) => m.id === known)?.vendor ?? "Generic"} onChange={(e) => setMaker(e.target.value)} />
            <datalist id={makers}>
              {[...new Set([...all.map((c) => c.maker), ...list.map((m) => m.vendor)])].sort().map((m) => (
                <option key={m} value={m} />
              ))}
            </datalist>
          </Field>
          <Field label="$ a kilogram">
            <input className="input" inputMode="decimal" value={cost} placeholder="Optional" onChange={(e) => setCost(e.target.value.replace(/[^\d.]/g, ""))} />
          </Field>
        </div>
        <DialogActions>
          <button type="button" className="btn-ghost" onClick={onClose}>
            Cancel
          </button>
          <button className="btn-primary" disabled={!ok || save.isPending}>
            {colour ? "Save" : "Add it"}
          </button>
        </DialogActions>
      </form>
    </Dialog>
  );
}
