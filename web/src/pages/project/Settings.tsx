import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState, type ReactNode } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import { Loading, Spinner } from "../../components/bits.tsx";
import { Dialog, DialogActions, Switch, Check, useAsk } from "../../components/dialog.tsx";
import { Icon, type IconName } from "../../components/icons.tsx";
import { MaterialPicker } from "../../components/MaterialPicker.tsx";
import { ReplanDialog } from "../../components/plates.tsx";
import { FilterSelect, PageHead, SettingRow, SettingsCard } from "../../components/ui.tsx";
import { api, type MyPrinter, type Settings as S } from "../../lib/api.ts";
import { date, int, kg } from "../../lib/format.ts";
import { useProject } from "../../lib/project.tsx";
import { useToast } from "../../lib/toast.tsx";
import { SourceLine } from "../../components/SourceLine.tsx";
import type { ModelSource } from "../../lib/draft.ts";
import { PeopleCard } from "./people.tsx";
import { useStock } from "./stock.ts";

/** A project's settings, for its owners (PARSEC-T-41.5): one row each, with what you'd change on the right. */
export default function Settings() {
  const { isOwner, info, to } = useProject();
  const { hash } = useLocation();
  // The cards above it load their own data: go to the one the address names once they're there.
  useEffect(() => {
    if (!info || !hash) return;
    const t = setTimeout(() => document.getElementById(hash.slice(1))?.scrollIntoView({ block: "start" }), 350);
    return () => clearTimeout(t);
  }, [info, hash]);
  if (!info) return <Spinner />;
  return (
    <div className="space-y-6">
      <Link to={to("/")} className="-mb-4 inline-flex items-center gap-1.5 text-sm text-fg-secondary hover:text-fg">
        <Icon name="left" className="h-4 w-4" />
        {info.name}
      </Link>
      <PageHead title="Project settings" sub={isOwner ? `For everyone on ${info.name}.` : undefined} />
      {!isOwner ? (
        <p className="text-sm text-fg-secondary">Only the project's owners change its settings.</p>
      ) : (
        <>
          <div className="grid grid-cols-1 items-start gap-3.5 xl:grid-cols-2">
            <div className="min-w-0 space-y-3.5">
              <ProjectCard />
              <PrintersCard />
              <AfterPrint />
            </div>
            <div className="min-w-0 space-y-3.5">
              <Planning />
            </div>
          </div>
          <div className="!mt-3.5 grid grid-cols-1 items-start gap-3.5 xl:grid-cols-2">
            <div className="min-w-0"><PeopleCard /></div>
            <div className="min-w-0"><FilesCard /></div>
          </div>
          <Finished />
        </>
      )}
    </div>
  );
}

function useSave() {
  const { base } = useProject();
  const qc = useQueryClient();
  const toast = useToast();
  return useMutation({
    mutationFn: (v: { path: string; method: string; json: unknown; say?: string }) => api<{ plates?: number; needsSplit?: string[] }>(`${base}${v.path}`, { method: v.method, json: v.json }),
    onSuccess: (r, v) => {
      const big = r?.needsSplit?.length;
      toast({ text: `${v.say ?? "Saved."}${r?.plates !== undefined ? ` ${r.plates} plates planned.` : ""}${big ? ` ${big} ${big === 1 ? "kind of piece is" : "kinds of piece are"} too big for these printers.` : ""}`, tone: "good" }, 3000);
    },
    onError: (e) => toast({ text: (e as Error).message, tone: "bad" }),
    onSettled: () => qc.invalidateQueries(),
  });
}

const useSettings = () => {
  const { base } = useProject();
  return useQuery({ queryKey: [base, "settings"], queryFn: () => api<{ settings: S; defaults: S }>(`${base}/settings`) });
};

const Note = ({ children }: { children: ReactNode }) => <p className="py-3 text-[13px] text-fg-secondary">{children}</p>;

function ProjectCard() {
  const { confirm } = useAsk();
  const { info } = useProject();
  const toast = useToast();
  const save = useSave();
  const [name, setName] = useState(info!.name);
  const rename = () => {
    if (!name.trim()) setName(info!.name);
    else if (name.trim() !== info!.name) save.mutate({ path: "/project", method: "PATCH", json: { name: name.trim() }, say: "Renamed." });
  };
  const url = `${location.origin}/p/${info!.slug}`;
  return (
    <SettingsCard title="Project">
      <SettingRow title="Name">
        <input className="input w-60 max-w-full" aria-label="Project name" value={name} maxLength={80} onChange={(e) => setName(e.target.value)} onBlur={rename} onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()} />
      </SettingRow>
      <SettingRow title="Filament type" note={info!.kind === "falcon" ? "This one follows its booklet's colors" : undefined}>
        <MaterialPicker
          label="Filament type"
          value={info!.material}
          disabled={info!.kind === "falcon" || save.isPending}
          onChange={async (id, m) => {
            const to = m?.name ?? id;
            const colours = m?.seeded || m?.bambuColours ? `Every piece takes the same color in ${to}` : `${to} has no color list, so each color carries across as one of yours`;
            if (await confirm({ title: `Print this project in ${to}?`, body: `${colours}, is sliced again, and the waiting plates are planned again. Printed plates stay as they are.`, action: `Print in ${to}` })) save.mutate({ path: "/project", method: "PATCH", json: { material: id }, say: `Printing in ${to} now.` });
          }}
        />
      </SettingRow>
      <SettingRow title="Finish by" note="Shown on the project and in your list">
        <input type="date" className="input w-44" aria-label="Finish by" value={info!.dueDate ?? ""} onChange={(e) => save.mutate({ path: "/project", method: "PATCH", json: { dueDate: e.target.value || null } })} />
      </SettingRow>
      <SettingRow title="Progress page" note="Who can open it">
        {info!.public && (
          <button className="icon-btn" aria-label="Copy the link" title="Copy the link" onClick={() => void navigator.clipboard?.writeText(url).then(() => toast({ text: "Link copied.", tone: "good" }, 2000))}>
            <Icon name="copy" className="h-[18px] w-[18px]" />
          </button>
        )}
        <FilterSelect setting
          label="Who can open the progress page"
          value={info!.public ? "public" : "members"}
          onChange={(v) => save.mutate({ path: "/project", method: "PATCH", json: { public: v === "public" }, say: v === "public" ? "Anyone with the link can open it." : "Only people on the project can open it." })}
          options={[
            { id: "members", label: "People on the project" },
            { id: "public", label: "Anyone with the link" },
          ]}
        />
      </SettingRow>
    </SettingsCard>
  );
}

/** Which printers this project prints on (PARSEC-REQ-021). Changing them plans its waiting plates again. */
function PrintersCard() {
  const { confirm } = useAsk();
  const { info } = useProject();
  const save = useSave();
  const mine = useQuery({ queryKey: ["printers"], queryFn: () => api<MyPrinter[]>("/api/printers") });
  const on = info!.printers.map((p) => p.id);
  // Your printers and ones shared with you to print on (PARSEC-P-19), plus any already on the project that belong to someone else.
  const usable = (mine.data ?? []).filter((p) => p.access !== "watch");
  const all = [...usable, ...info!.printers.filter((p) => !usable.some((m) => m.id === p.id))];
  const owner = (id: number) => usable.find((m) => m.id === id && m.access !== "owner")?.owner;
  const set = async (id: number, name: string, v: boolean) => {
    if (!v && !(await confirm({ title: `Stop printing this project on ${name}?`, body: on.length > 1 ? "Its waiting plates move to the other printers. What it has printed stays." : "It's the only printer here: nothing more prints until you add another.", action: "Stop using it" }))) return;
    const ids = v ? [...on, id] : on.filter((x) => x !== id);
    // Paused printers stay paused while others are turned on or off (PARSEC-T-13.2), and keep their colour.
    save.mutate({ path: "/project/printers", method: "PUT", json: { printerIds: ids, paused: info!.printers.filter((p) => p.paused && ids.includes(p.id)).map((p) => p.id) }, say: v ? `${name} prints this project now.` : `${name} is off this project.` });
  };
  const printers = info!.printers;
  // What's left to print in each filament, the most first; a printer can stick to one of them (src/domain/focus.ts).
  const stock = useStock().data ?? [];
  const colours = stock.filter((c) => c.needAll > 0).sort((a, b) => b.needAll - a.needAll);
  const change = (json: { paused?: number[]; focus?: { id: number; code: string | null }[] }, say: string) =>
    save.mutate({ path: "/project/printers", method: "PUT", json: { printerIds: on, paused: printers.filter((p) => p.paused).map((p) => p.id), ...json }, say });
  const pause = (id: number, name: string, v: boolean) =>
    change({ paused: printers.filter((p) => (p.id === id ? v : p.paused)).map((p) => p.id) }, v ? `${name} is paused for this project.` : `${name} is back on this project.`);
  const stick = (id: number, name: string, code: string) =>
    change({ focus: [{ id, code: code || null }] }, code ? `${name} prints ${stock.find((c) => c.code === code)?.name ?? "that color"} until it's finished.` : `${name} prints any color.`);
  return (
    <SettingsCard title="Printers" id="printers" note="Give a printer a color and it prints all of it before this project's other colors. Your project order still decides which project goes first. The other printers here leave that color to it.">
      {all.map((p) => {
        const here = printers.find((x) => x.id === p.id);
        const paused = here?.paused;
        const focus = here?.focus ?? "";
        const gone = focus && !colours.some((c) => c.code === focus) ? stock.find((c) => c.code === focus) : undefined;
        const who = owner(p.id);
        const note = [`${p.bed.x} × ${p.bed.y} × ${p.bed.z} mm`, paused && "paused for this project", who && `${who}'s, so these plates go after theirs`].filter(Boolean).join(", ");
        return (
          <SettingRow key={p.id} title={p.name} note={note}>
            {here && (
              <>
                <FilterSelect setting
                  label={`Color ${p.name} prints until it's finished`}
                  value={focus}
                  disabled={save.isPending}
                  onChange={(v) => stick(p.id, p.name, v)}
                  options={[
                    { id: "", label: "Any color" },
                    ...(focus && !colours.some((c) => c.code === focus) ? [{ id: focus, label: gone ? `${gone.name}, none left` : "A color no longer used" }] : []),
                    ...colours.map((c) => ({ id: c.code, label: c.code === focus ? `${c.name} until it's finished` : `${c.name}, ${kg(c.needAll)} left` })),
                  ]}
                />
                <button type="button" className="btn-ghost" disabled={save.isPending} onClick={() => pause(p.id, p.name, !paused)}>
                  {paused ? "Resume" : "Pause"}
                </button>
              </>
            )}
            <Switch on={on.includes(p.id)} disabled={save.isPending} label={`Print this project on ${p.name}`} onChange={(v) => void set(p.id, p.name, v)} />
          </SettingRow>
        );
      })}
      <Note>
        {save.isPending ? "Planning the waiting plates again…" : all.length ? "A paused printer's waiting plates go to the others." : "You have no printers yet."} <Link className="link" to="/printers">{all.length ? "Your printers" : "Add one"}</Link>
      </Note>
    </SettingsCard>
  );
}

/** The print check-in: ask how each plate went when it comes off the bed. Saved at once; nothing is planned again. */
function AfterPrint() {
  const q = useSettings();
  const save = useSave();
  if (!q.data) return null;
  const on = save.isPending ? (save.variables.json as { checkIn: boolean }).checkIn : (q.data.settings.checkIn ?? true);
  return (
    <SettingsCard title="When a plate finishes">
      <SettingRow title="Ask how it came out" note="Keeps asking until someone answers">
        <Switch on={on} disabled={save.isPending} label="Ask how each plate came out" onChange={(v) => save.mutate({ path: "/settings", method: "PATCH", json: { checkIn: v }, say: v ? "Finished plates ask how they came out." : "Finished plates won't ask any more." })} />
      </SettingRow>
      <Note>If it's off, you can still mark failed pieces from Activity.</Note>
    </SettingsCard>
  );
}

type Num = { [K in keyof S]: S[K] extends number ? K : never }[keyof S];

/** A number with its unit inside the box; it only counts once it's a number the server takes. */
function NumberBox({ value, onChange, label, unit, step = 1, min, max }: { value: number; onChange: (v: number) => void; label: string; unit: string; step?: number; min: number; max: number }) {
  const [text, setText] = useState(String(value));
  useEffect(() => setText((t) => (Number(t) === value ? t : String(value))), [value]);
  const v = Number(text);
  const bad = !text.trim() || !Number.isFinite(v) || v < min || v > max;
  return (
    <span className="flex flex-col items-end gap-1">
      <span className="relative">
        <input
          className={`input w-32 text-right tabular ${unit.length > 2 ? "!pr-14" : "!pr-10"}`}
          type="number"
          inputMode="decimal"
          aria-label={label}
          aria-invalid={bad}
          step={step}
          min={min}
          max={max}
          value={text}
          onChange={(e) => {
            setText(e.target.value);
            const n = Number(e.target.value);
            if (e.target.value.trim() && n >= min && n <= max) onChange(n);
          }}
          onBlur={() => bad && setText(String(value))}
        />
        <span className="pointer-events-none absolute inset-y-0 right-3 flex items-center text-[13px] text-fg-secondary">{unit}</span>
      </span>
      {bad && <span className="text-xs text-status-bad">{`${min} to ${max}`}</span>}
    </span>
  );
}

const round = (v: number, places = 2) => Math.round(v * 10 ** places) / 10 ** places;

/** How plates are planned. Nothing is saved until you've seen what it does to the waiting plates. */
function Planning() {
  const { falcon, info } = useProject();
  const q = useSettings();
  const [edits, setEdits] = useState<Partial<S>>({});
  const [look, setLook] = useState(false);
  const mine = useQuery({ queryKey: ["printers"], queryFn: () => api<MyPrinter[]>("/api/printers") }).data;
  if (!q.data) return <SettingsCard title="How plates are planned"><Loading inline q={q} what="the settings" /></SettingsCard>;
  const saved = q.data.settings;
  const s = { ...saved, ...edits };
  const changed = Object.fromEntries(Object.entries(edits).filter(([k, v]) => v !== saved[k as keyof S])) as Partial<S>;
  const n = Object.keys(changed).length;
  const set = (patch: Partial<S>) => setEdits({ ...edits, ...patch });
  const num = (k: Num, label: string, unit: string, o: { min: number; max: number; step?: number; by?: number }) => (
    <NumberBox label={label} unit={unit} min={o.min} max={o.max} step={o.step} value={round(s[k] * (o.by ?? 1))} onChange={(v) => set({ [k]: round(v / (o.by ?? 1), 4) })} />
  );
  const together = !s.likeParts ? "next" : s.soloMin === 1 ? "single" : s.soloMin > 1 ? "big" : "like";
  const nozzles = [...new Set([0.2, 0.4, 0.6, 0.8, saved.nozzle])].sort();
  const steps = falcon ? "pages" : "steps";
  // Someone else's printer: how much of its time to count on for the finish date.
  const others = !!mine && info!.printers.some((p) => mine.find((m) => m.id === p.id)?.access !== "owner");
  return (
    <SettingsCard title="How plates are planned">
      <SettingRow title="Scale" note="Of the size it was drawn">{num("scale", "Scale", "%", { min: 10, max: 1000, step: 5, by: 100 })}</SettingRow>
      <SettingRow title="Nozzle">
        <FilterSelect setting label="Nozzle" value={String(s.nozzle)} onChange={(v) => set({ nozzle: Number(v) })} options={nozzles.map((v) => ({ id: String(v), label: `${v} mm` }))} />
      </SettingRow>
      <SettingRow title="Time per plate" note="About this long each">{num("targetPlateHours", "Time per plate", "hours", { min: 1, max: 72, step: 0.5 })}</SettingRow>
      <SettingRow title="Print together" note={{ next: `What the next ${steps} need`, like: "Every copy of a piece in one go, small ones fill the gaps", big: "Pieces with many copies don't share a plate", single: "Even when that leaves small plates" }[together]}>
        <FilterSelect setting
          label="Print together"
          value={together}
          onChange={(v) => set({ likeParts: v !== "next", soloMin: v === "single" ? 1 : v === "big" ? (saved.soloMin > 1 ? saved.soloMin : 10) : 0 })}
          options={[
            { id: "next", label: "Whatever comes next" },
            { id: "like", label: "All of a piece at once" },
            { id: "big", label: "Big runs on their own" },
            { id: "single", label: "One kind per plate" },
          ]}
        />
      </SettingRow>
      {together === "big" && <SettingRow title="A big run is" note="From this many copies, a piece gets its own plates">{num("soloMin", "A big run is", "copies", { min: 2, max: 100000 })}</SettingRow>}
      <SettingRow title="Look ahead" note={s.likeParts ? "Not used while copies print together" : "For more in the same filament"}>{num("lookaheadPages", "Look ahead", steps, { min: 0, max: 500 })}</SettingRow>
      <SettingRow title="Order" note={s.colourRuns ? "Stays on one filament for about a spool" : `Follows the ${steps}, with more filament changes`}>
        <FilterSelect setting
          label="Order"
          value={s.colourRuns ? "runs" : "build"}
          onChange={(v) => set({ colourRuns: v === "runs" })}
          options={[
            { id: "runs", label: "Fewer filament changes" },
            { id: "build", label: "Build order" },
          ]}
        />
      </SettingRow>
      {s.colourRuns && <SettingRow title="Filament on a spool" note="How long it stays on one color">{num("spoolGrams", "Filament on a spool", "g", { min: 100, max: 10000, step: 50 })}</SettingRow>}
      <SettingRow title="Gap between pieces">{num("spacingMm", "Gap between pieces", "mm", { min: 1, max: 30, step: 0.5 })}</SettingRow>
      <SettingRow title="Packing" note={s.nesting === "outline" ? "Follows each piece's outline. Slower to plan" : "Fits pieces by their boxes"}>
        <FilterSelect setting
          label="Packing"
          value={s.nesting ?? "box"}
          onChange={(v) => set({ nesting: v as S["nesting"] })}
          options={[
            { id: "box", label: "Quick" },
            { id: "outline", label: "Tighter" },
          ]}
        />
      </SettingRow>
      {others && <SettingRow title="Time on borrowed printers" note="How much of the day to count on, for the finish date">{num("utilisation", "Time on borrowed printers", "%", { min: 5, max: 100, step: 5, by: 100 })}</SettingRow>}
      {n > 0 ? (
        <div className="flex flex-wrap items-center gap-2.5 pb-2 pt-4">
          <span className="min-w-0 flex-1 text-sm text-fg-secondary">
            {n} {n === 1 ? "change" : "changes"} not kept yet
          </span>
          <button className="btn-ghost" onClick={() => setEdits({})}>
            Undo
          </button>
          <button className="btn-primary" onClick={() => setLook(true)}>
            See the new plates
          </button>
        </div>
      ) : (
        <Note>You see the new plates before you keep them. Plates that are printing or done don't change.</Note>
      )}
      {look && <ReplanDialog settings={changed} onSaved={() => setEdits({})} onClose={() => setLook(false)} />}
    </SettingsCard>
  );
}

function FileRow({ icon, title, note, children }: { icon: IconName; title: string; note: ReactNode; children: ReactNode }) {
  return (
    <div className="flex items-center gap-3 py-2.5">
      <span className="grid h-9 w-9 shrink-0 place-items-center rounded-[10px] bg-surface-control text-fg-secondary">
        <Icon name={icon} className="h-[18px] w-[18px]" />
      </span>
      <div className="min-w-0 flex-1">
        <div className="text-[15px] font-medium">{title}</div>
        <div className="text-[13px] text-fg-secondary">{note}</div>
      </div>
      {children}
    </div>
  );
}

function FilesCard() {
  const { base, info, files, falcon } = useProject();
  const [open, setOpen] = useState<"sources" | "libraries" | null>(null);
  const links = useQuery({ queryKey: [base, "share-links"], queryFn: () => api<unknown[]>(`${base}/share-links`), enabled: !falcon }).data;
  const sources = useQuery({ queryKey: [base, "sources"], queryFn: () => api<{ id: number; source: ModelSource; committedAt: string; parts: number }[]>(`${base}/sources`) }).data ?? [];
  const libs = info!.libraries;
  return (
    <SettingsCard title="Files" id="dropoffs">
      {!falcon && (
        <FileRow icon="link" title="Drop-off links" note={links?.length ? `${links.length} ${links.length === 1 ? "link" : "links"}, for people without an account` : "People without an account can send files here"}>
          <Link className="btn-ghost" to={`/dropoffs?project=${info!.slug}`}>
            Open
          </Link>
        </FileRow>
      )}
      {falcon && (
        <>
          <FileRow icon="list" title="Instruction booklet" note="A PDF, only for people who can edit">
            <a className="btn-ghost" href={`${files}/booklet`} target="_blank" rel="noreferrer">
              Open
            </a>
          </FileRow>
          <FileRow icon="list" title="Print order" note="The notes this project was planned from">
            <a className="btn-ghost" href={`${files}/print-order`} target="_blank" rel="noreferrer">
              Open
            </a>
          </FileRow>
        </>
      )}
      {sources.length > 0 && (
        <FileRow icon="external" title="Where the files came from" note={`${sources.length} model ${sources.length === 1 ? "page" : "pages"}, with ${sources.length === 1 ? "its license" : "their licenses"}`}>
          <button className="btn-ghost" onClick={() => setOpen("sources")}>
            Open
          </button>
        </FileRow>
      )}
      <FileRow icon="box" title="Model libraries" note={libs.length ? libs.map((l) => l.name).join(", ") : "None shared with this project"}>
        <button className="btn-ghost" onClick={() => setOpen("libraries")}>
          Choose
        </button>
      </FileRow>
      {open === "libraries" && <Libraries onClose={() => setOpen(null)} />}
      {open === "sources" && (
        <Dialog title="Where the files came from" onClose={() => setOpen(null)}>
          <ul className="divide-y divide-edge">
            {sources.map((x) => (
              <li key={x.id} className="py-3">
                <SourceLine source={x.source} />
                <p className="text-[13px] text-fg-secondary">
                  {x.parts} {x.parts === 1 ? "kind" : "kinds"} of piece, added {date(x.committedAt)}
                </p>
              </li>
            ))}
          </ul>
        </Dialog>
      )}
    </SettingsCard>
  );
}

/** Which of your model libraries people on this project can browse and download (PARSEC-REQ-030). */
function Libraries({ onClose }: { onClose: () => void }) {
  const { info } = useProject();
  const save = useSave();
  const q = useQuery({ queryKey: ["libraries"], queryFn: () => api<{ slug: string; name: string; mine: boolean; files: number }[]>("/api/libraries") });
  const mine = (q.data ?? []).filter((l) => l.mine);
  const [on, setOn] = useState(info!.libraries.map((l) => l.slug));
  return (
    <Dialog title="Model libraries for this project" sub="Everyone on the project can look through and download what you pick. Check each library's license allows it." width="sm" busy={save.isPending} onClose={onClose}>
      {!q.data ? (
        <Loading inline q={q} what="your libraries" />
      ) : mine.length ? (
        <div className="space-y-1">
          {mine.map((l) => (
            <Check key={l.slug} label={l.name} hint={l.files === 1 ? "1 file" : `${int(l.files)} files`} checked={on.includes(l.slug)} onChange={(v) => setOn(v ? [...on, l.slug] : on.filter((s) => s !== l.slug))} />
          ))}
        </div>
      ) : (
        <p className="text-sm text-fg-secondary">
          You have no model sets of your own yet. <Link className="link" to="/library">Open Library</Link>
        </p>
      )}
      <DialogActions>
        <button className="btn-ghost" onClick={onClose}>
          Cancel
        </button>
        <button className="btn-primary" disabled={!mine.length || save.isPending} onClick={() => save.mutate({ path: "/project/libraries", method: "PUT", json: { slugs: on.filter((s) => mine.some((l) => l.slug === s)) } }, { onSuccess: onClose })}>
          Save
        </button>
      </DialogActions>
    </Dialog>
  );
}

/** Put it away, take a copy, or delete it for good (PARSEC-T-36.5). */
function Finished() {
  const { base, info, falcon } = useProject();
  const { prompt } = useAsk();
  const toast = useToast();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const save = useSave();
  const away = !!info!.archivedAt;
  const del = async () => {
    const typed = await prompt({ title: `Delete ${info!.name}?`, label: `Type ${info!.name} to be sure`, action: "Delete it", bad: true, check: (v) => v.trim() !== info!.name.trim() && "That isn't its name" });
    if (typed === null) return;
    try {
      await api(`${base}/project`, { method: "DELETE", json: { confirm: typed } });
      toast({ text: `${info!.name} is deleted.`, tone: "good" });
      navigate("/projects");
      await qc.invalidateQueries();
    } catch (e) {
      toast({ text: (e as Error).message, tone: "bad" });
    }
  };
  return (
    <section id="export" className="card !mt-3.5 flex scroll-mt-20 flex-wrap items-center gap-x-5 gap-y-4 px-7 py-5">
      <div className="min-w-0 flex-1 basis-72">
        <h2 className="text-[15px] font-semibold">Finished with it?</h2>
        <p className="text-sm text-fg-secondary">Putting it away keeps everything.{!falcon && " Deleting takes every piece, plate and file with it, for everyone, so download a copy first."}</p>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <button className="btn-ghost" disabled={save.isPending} onClick={() => save.mutate({ path: "/project", method: "PATCH", json: { archived: !away }, say: away ? "Back in your projects." : "Put away. Find it under Finished." })}>
          {away ? "Bring it back" : "Put it away"}
        </button>
        {!falcon && (
          <>
            <a className="btn-ghost" href={`${base}/project/export`} download>
              <Icon name="download" className="h-4 w-4" />
              Download a copy
            </a>
            <button className="btn-quiet text-status-bad" onClick={() => void del()}>
              Delete project
            </button>
          </>
        )}
      </div>
    </section>
  );
}
