import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { Check, Dialog, DialogActions, Field, Menu, MenuItem, useAsk } from "../../components/dialog.tsx";
import { MaterialPicker } from "../../components/MaterialPicker.tsx";
import { api, type MyPrinter } from "../../lib/api.ts";
import { useDraftActs, type Draft, type ModelSource } from "../../lib/draft.ts";
import { useProject } from "../../lib/project.tsx";
import { useToast } from "../../lib/toast.tsx";

/**
 * What the project is, as a few lines of plain words with the ones you can change marked (PARSEC-T-42.2). Only here:
 * settings elsewhere are rows.
 */

const WORD = "inline-block max-w-full truncate rounded-xl bg-surface-control px-3 py-1 align-middle font-semibold leading-snug text-fg hover:bg-surface-selected disabled:opacity-60";
const Line = ({ children }: { children: ReactNode }) => <div className="text-[17px] leading-[42px] text-fg-secondary sm:text-[22px] sm:leading-[46px]">{children}</div>;

function useSave() {
  const { base } = useProject();
  const qc = useQueryClient();
  const toast = useToast();
  return useMutation({
    mutationFn: ({ path, method, json }: { path: string; method: string; json: unknown }) => api(`${base}${path}`, { method, json }),
    onSettled: () => qc.invalidateQueries({ queryKey: [base] }),
    onError: (e) => toast({ text: (e as Error).message, tone: "bad" }),
  });
}

export function NewSentence({ draft }: { draft: Draft }) {
  const { info } = useProject();
  const { prompt } = useAsk();
  const save = useSave();
  const [open, setOpen] = useState<"filament" | "printers" | "due" | null>(null);
  const p = info!;
  const patch = (json: unknown) => save.mutate({ path: "/project", method: "PATCH", json });
  const word = (label: string, text: string, onClick: () => void) => (
    <button type="button" className={WORD} aria-label={`${label}: ${text}. Change it`} disabled={save.isPending} onClick={onClick}>
      {text}
    </button>
  );
  const rename = async () => {
    const name = await prompt({ title: "What's it called?", label: "Name", value: p.name, action: "Save" });
    if (name?.trim() && name.trim() !== p.name) patch({ name: name.trim() });
  };
  const on = p.printers;
  return (
    <div>
      <Line>
        It's called {word("Name", p.name, rename)} and prints in {word("Filament", p.materialName, () => setOpen("filament"))} on{" "}
        {on.length === 0
          ? word("Printers", "pick a printer", () => setOpen("printers"))
          : on.map((x, i) => (
              <span key={x.id}>
                {i > 0 && (i === on.length - 1 ? " and " : ", ")}
                {word("Printer", x.name, () => setOpen("printers"))}
              </span>
            ))}
        .
      </Line>
      <Line>
        It's due {word("Due", p.dueDate ? new Date(`${p.dueDate}T12:00:00`).toLocaleDateString(undefined, { weekday: "long", month: "long", day: "numeric" }) : "whenever it's done", () => setOpen("due"))}, and{" "}
        <span className="inline-block align-middle">
          <Menu label={`Who can see it: ${p.public ? "anyone" : "only people I add"}. Change it`} className={WORD} trigger={p.public ? "anyone with the link" : "only people I add"}>
            <MenuItem hint="Nobody else can open it" onClick={() => patch({ public: false })}>
              Only people I add
            </MenuItem>
            <MenuItem hint="A page that shows how it's going, without signing in" onClick={() => patch({ public: true })}>
              Anyone with the link
            </MenuItem>
          </Menu>
        </span>{" "}
        can see it.
      </Line>
      <Credit draft={draft} />
      {open === "filament" && <FilamentWindow busy={save.isPending} onClose={() => setOpen(null)} onSave={(material) => save.mutate({ path: "/project", method: "PATCH", json: { material } }, { onSuccess: () => setOpen(null) })} />}
      {open === "printers" && <PrintersWindow busy={save.isPending} onClose={() => setOpen(null)} onSave={(printerIds) => save.mutate({ path: "/project/printers", method: "PUT", json: { printerIds } }, { onSuccess: () => setOpen(null) })} />}
      {open === "due" && <DueWindow busy={save.isPending} onClose={() => setOpen(null)} onSave={(dueDate) => save.mutate({ path: "/project", method: "PATCH", json: { dueDate } }, { onSuccess: () => setOpen(null) })} />}
    </div>
  );
}

export function AddSentence({ draft }: { draft: Draft }) {
  const { info } = useProject();
  return (
    <div>
      <Line>
        {draft.parts.length === 1 && draft.parts[0].qty === 1 ? "It prints" : "They print"} in <span className="font-semibold text-fg">{info!.materialName}</span>, with the rest of the project.
      </Line>
      <Credit draft={draft} />
    </div>
  );
}

function FilamentWindow({ busy, onClose, onSave }: { busy: boolean; onClose: () => void; onSave: (id: string) => void }) {
  const { info } = useProject();
  const [id, setId] = useState(info!.material);
  return (
    <Dialog title="What does it print in?" sub="The file's colours are matched again to what this filament comes in, and every piece is sliced for it." width="sm" busy={busy} onClose={onClose}>
      <MaterialPicker value={id} onChange={setId} label="Filament" />
      <DialogActions>
        <button className="btn-ghost" onClick={onClose}>
          Cancel
        </button>
        <button className="btn-primary" disabled={busy || id === info!.material} onClick={() => onSave(id)}>
          {busy ? "Matching colours" : "Use it"}
        </button>
      </DialogActions>
    </Dialog>
  );
}

function PrintersWindow({ busy, onClose, onSave }: { busy: boolean; onClose: () => void; onSave: (ids: number[]) => void }) {
  const { info } = useProject();
  const q = useQuery({ queryKey: ["printers"], queryFn: () => api<MyPrinter[]>("/api/printers") });
  // Yours, and ones shared with you to print on (PARSEC-P-19).
  const usable = (q.data ?? []).filter((p) => p.access !== "watch");
  const [ids, setIds] = useState(info!.printers.map((p) => p.id));
  return (
    <Dialog title="Which printers can print it?" sub="Its plates are shared out between them." width="sm" busy={busy} onClose={onClose}>
      {q.data && !usable.length ? (
        <p className="text-sm text-fg-secondary">
          You have no printers yet. <Link to="/printers/new">Add one</Link> first, then come back: this project waits for you.
        </p>
      ) : (
        <ul className="space-y-1">
          {usable.map((p) => (
            <li key={p.id}>
              <Check
                checked={ids.includes(p.id)}
                onChange={(v) => setIds(v ? [...ids, p.id] : ids.filter((x) => x !== p.id))}
                label={p.name}
                hint={[p.access !== "owner" && `${p.owner}'s`, `${Math.round(p.bed.x)} × ${Math.round(p.bed.y)} × ${Math.round(p.bed.z)} mm`].filter(Boolean).join(", ")}
              />
            </li>
          ))}
        </ul>
      )}
      <DialogActions>
        <button className="btn-ghost" onClick={onClose}>
          Cancel
        </button>
        <button className="btn-primary" disabled={busy || !ids.length} onClick={() => onSave(ids)}>
          {busy ? "Planning" : "Use these"}
        </button>
      </DialogActions>
    </Dialog>
  );
}

function DueWindow({ busy, onClose, onSave }: { busy: boolean; onClose: () => void; onSave: (d: string | null) => void }) {
  const { info } = useProject();
  const [due, setDue] = useState(info!.dueDate ?? "");
  return (
    <Dialog title="When is it due?" sub="You're told when it looks like finishing later than that." width="sm" busy={busy} onClose={onClose}>
      <form onSubmit={(e) => (e.preventDefault(), onSave(due || null))}>
        <Field label="Date">
          <input type="date" className="input" value={due} onChange={(e) => setDue(e.target.value)} />
        </Field>
        <DialogActions>
          <button type="button" className="btn-ghost" onClick={() => onSave(null)}>
            Whenever it's done
          </button>
          <button className="btn-primary" disabled={busy || !due}>
            Save
          </button>
        </DialogActions>
      </form>
    </Dialog>
  );
}

// ---------- credit ----------

const hostOf = (url: string) => {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return url;
  }
};

/** Whose model it is, kept with the project (PARSEC-T-12.2). */
function Credit({ draft }: { draft: Draft }) {
  const [open, setOpen] = useState(false);
  const s = draft.source;
  return (
    <Line>
      For credit, the model came from{" "}
      <button type="button" className={WORD} onClick={() => setOpen(true)}>
        {s ? s.title || hostOf(s.url) : "add a link"}
      </button>
      {s?.designer && <> by {s.designer}</>}.
      {open && <CreditWindow draft={draft} onClose={() => setOpen(false)} />}
    </Line>
  );
}

function CreditWindow({ draft, onClose }: { draft: Draft; onClose: () => void }) {
  const { patch } = useDraftActs(draft.id);
  const s = draft.source;
  const [v, setV] = useState({ url: s?.url ?? "", title: s?.title ?? "", designer: s?.designer ?? "", license: s?.license ?? "" });
  const ok = /^https?:\/\/\S+\.\S+/.test(v.url.trim());
  const save = (source: ModelSource | null) => patch.mutate({ source }, { onSuccess: onClose });
  const field = (k: keyof typeof v, label: string, placeholder: string) => (
    <Field label={label}>
      <input className="input" maxLength={k === "url" ? 500 : 200} placeholder={placeholder} value={v[k]} onChange={(e) => setV({ ...v, [k]: e.target.value })} />
    </Field>
  );
  return (
    <Dialog title="Where the model came from" sub="Kept with the project and shown on its page, so whoever made it gets the credit." width="sm" busy={patch.isPending} onClose={onClose}>
      <form
        className="space-y-4"
        onSubmit={(e) => {
          e.preventDefault();
          if (ok) save({ url: v.url.trim(), ...Object.fromEntries((["title", "designer", "license"] as const).filter((k) => v[k].trim()).map((k) => [k, v[k].trim()])) });
        }}
      >
        {field("url", "Link", "https://makerworld.com/…")}
        {field("title", "What it's called", "Six-axis robot arm")}
        {field("designer", "Who made it", "Their name on the site")}
        {field("license", "Licence", "CC BY 4.0")}
        <DialogActions>
          {s && (
            <button type="button" className="btn-quiet mr-auto" disabled={patch.isPending} onClick={() => save(null)}>
              Take it off
            </button>
          )}
          <button type="button" className="btn-ghost" onClick={onClose}>
            Cancel
          </button>
          <button className="btn-primary" disabled={!ok || patch.isPending}>
            Save
          </button>
        </DialogActions>
      </form>
    </Dialog>
  );
}
