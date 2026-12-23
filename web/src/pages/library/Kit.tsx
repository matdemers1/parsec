import { useQuery } from "@tanstack/react-query";
import { useEffect, useMemo, useState } from "react";
import { Link, Navigate, useNavigate, useParams } from "react-router-dom";
import { FAMILIES, fillName, fillsFor, heightsFor, roofsFor, type DrawerRoof } from "../../../../src/domain/vault.ts";
import { Loading, Spinner } from "../../components/bits.tsx";
import { Menu, MenuItem, Switch, useAsk } from "../../components/dialog.tsx";
import { Icon } from "../../components/icons.tsx";
import { FilterSelect, PageHead, SearchField, Segmented, SettingRow, SettingsCard, Stepper } from "../../components/ui.tsx";
import { api } from "../../lib/api.ts";
import { ago } from "../../lib/format.ts";
import { bareItems, count, highOf, mb, modelFinds, sizeMm, useKit, useKitActs, useKits, useLibrary, zipOf, type GridPlan, type Kit, type LibraryData, type Recipe, type RecipeItem, type RecipeOptions } from "../../lib/library.ts";
import { useSession } from "../../lib/session.tsx";
import { Thumb } from "./bits.tsx";
import { KitChecks, KitFacts, PutInProject, RoleColumns, useRoleFilaments } from "./KitParts.tsx";
import { PlanMap } from "./PlanMap.tsx";
import { times } from "./PrintPanel.tsx";

const MADE: Record<string, string> = { "vault-ussa": "Made from the set's recipe", "gridfinity-fill": "Bins to fill a stacking drawer", "gridfinity-plan": "Laid out in Plan a drawer" };
type Draft = Pick<Kit, "name" | "notes" | "checks" | "hardware"> & { items: RecipeItem[] };
const draftOf = (k: Kit): Draft => ({ name: k.name, notes: k.notes, checks: k.checks, hardware: k.hardware, items: k.items.map(({ fileId, title, qty, role }) => ({ fileId, title, qty, role })) });

/** One kit (PARSEC-T-44.3): everything one drawer or box needs. Its maker and the set's owner can change it. */
export function KitPage() {
  const { slug, id } = useParams();
  const lib = useLibrary(slug);
  const kit = useKit(slug, id);
  if (!lib.data || !kit.data) return <Loading q={[lib, kit]} what="this kit" />;
  return <Saved key={kit.data.id} lib={lib.data} kit={kit.data} />;
}

function Saved({ lib, kit }: { lib: LibraryData; kit: Kit }) {
  const { can } = useSession();
  const { confirm, prompt } = useAsk();
  const nav = useNavigate();
  const acts = useKitActs(lib.slug);
  const colours = useRoleFilaments(lib);
  const card = useKits().data?.find((k) => k.id === kit.id);
  const [d, setD] = useState<Draft>(() => draftOf(kit));
  useEffect(() => setD(draftOf(kit)), [kit]);
  const [putting, setPutting] = useState(() => window.location.hash === "#project");
  const [find, setFind] = useState("");
  const files = useMemo(() => new Map(lib.files.map((f) => [f.id, f])), [lib.files]);
  const mayEdit = (kit.mine || lib.mine) && can("kits.edit");
  const dirty = JSON.stringify(d) !== JSON.stringify(draftOf(kit));
  const set = (p: Partial<Draft>) => setD((x) => ({ ...x, ...p }));
  const save = (then?: () => void) => acts.change.mutate({ id: kit.id, ...d, name: d.name.trim(), items: bareItems(d.items) }, { onSuccess: then });
  const plan = kit.recipe === "gridfinity-plan" && kit.options ? (kit.options as GridPlan) : null;
  const matches = find.trim().length > 1 ? lib.files.filter((f) => f.type === "stl" && !d.items.some((i) => i.fileId === f.id) && modelFinds(f, find.trim())).slice(0, 8) : [];
  const bytes = [...new Set(d.items.map((i) => i.fileId))].reduce((a, i) => a + (files.get(i)?.bytes ?? 0), 0);
  const from = [MADE[kit.recipe ?? ""] ?? "Put together by hand", !kit.mine && `by ${kit.owner}`].filter(Boolean).join(" ");
  return (
    <div className="space-y-5">
      <PageHead
        back={{ to: `/library/${lib.slug}?view=kits`, label: lib.name }}
        title={d.name}
        sub={
          <>
            {from}.{" "}
            {card?.printed ? (
              <>
                Printed {times(card.printed)}
                {card.lastProject && (
                  <>
                    , last in{" "}
                    <Link className="font-medium text-fg hover:underline" to={`/p/${card.lastProject.slug}`}>
                      {card.lastProject.name}
                    </Link>{" "}
                    {ago(card.lastProject.at)}
                  </>
                )}
                .
              </>
            ) : (
              "Not printed yet."
            )}
          </>
        }
      >
        {mayEdit && (
          <Menu label="More for this kit" className="btn-ghost !px-3" trigger={<Icon name="more" className="h-4 w-4" />}>
            <MenuItem
              onClick={async () => {
                const name = await prompt({ title: `Rename ${kit.name}`, label: "Name", value: d.name, action: "Rename", check: (v) => !v && "Give it a name" });
                if (name) acts.change.mutate({ id: kit.id, ...draftOf(kit), name, items: bareItems(kit.items) });
              }}
            >
              Rename
            </MenuItem>
            <MenuItem bad onClick={async () => (await confirm({ title: `Delete ${kit.name}?`, body: "Projects it was added to keep their pieces. This can't be undone.", action: "Delete it", bad: true })) && acts.remove.mutate(kit.id, { onSuccess: () => nav(`/library/${lib.slug}?view=kits`) })}>
              Delete
            </MenuItem>
          </Menu>
        )}
        {d.items.length > 0 && (
          <a className="btn-ghost" title={mb(bytes)} href={zipOf(lib.slug, d.items.map((i) => i.fileId), d.name)} download>
            <Icon name="download" className="h-4 w-4" />
            Download the files
          </a>
        )}
        {can("projects.edit") && d.items.length > 0 && (
          <button type="button" className="btn-primary" disabled={acts.change.isPending} onClick={() => (dirty && mayEdit ? save(() => setPutting(true)) : setPutting(true))}>
            <Icon name="projects" className="h-4 w-4" />
            Put it in a project
          </button>
        )}
      </PageHead>
      {d.items.length > 0 ? <KitFacts lib={lib} items={d.items} files={files} hardware={d.hardware} /> : <p className="card px-6 py-5 text-sm text-fg-secondary">Nothing in it yet. {mayEdit ? "Find its parts below." : ""}</p>}
      <KitChecks checks={d.checks} onDone={mayEdit ? (at) => set({ checks: d.checks.filter((_, i) => i !== at) }) : undefined} />
      {plan && (
        <section className="card flex flex-wrap items-center gap-x-8 gap-y-4 px-6 py-5" aria-label="How it's laid out">
          <PlanMap plan={plan} hexes={{ body: colours.body.hex, dark: colours.dark.hex, accent: colours.accent.hex }} titles={new Map(d.items.map((i) => [i.fileId, i.title]))} />
          <div className="space-y-3">
            <p className="text-sm text-fg-secondary">
              {plan.w * 42} × {plan.d * 42} mm, {plan.w} by {plan.d} squares. The front is at the bottom.
            </p>
            {mayEdit && can("library.edit") && (
              <Link className="btn-ghost" to={`/library/${lib.slug}/plan?kit=${kit.id}`}>
                <Icon name="grid" className="h-4 w-4" />
                Change the layout
              </Link>
            )}
          </div>
        </section>
      )}
      <RoleColumns
        lib={lib}
        items={d.items}
        files={files}
        edit={
          mayEdit
            ? {
                qty: (at, qty) => set({ items: d.items.map((i, k) => (k === at ? { ...i, qty } : i)) }),
                role: (at, role) => set({ items: d.items.map((i, k) => (k === at ? { ...i, role } : i)) }),
                remove: (at) => set({ items: d.items.filter((_, k) => k !== at) }),
              }
            : undefined
        }
      />
      <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-2">
        {mayEdit && (
          <section className="card min-w-0 px-6 pb-5 pt-5">
            <h2 className="section mb-3">Add a part</h2>
            <SearchField className="w-full" value={find} onChange={setFind} placeholder={lib.recipes ? "Type part of its name, like front M5" : "Type part of its name"} label="Find a part to add" />
            {find.trim().length > 1 && !matches.length && <p className="mt-3 text-sm text-fg-secondary">Nothing else called that in {lib.name}.</p>}
            <ul className="mt-1">
              {matches.map((f) => (
                <li key={f.id}>
                  <button type="button" className="flex w-full items-center gap-3 rounded-xl px-1 py-1.5 text-left hover:bg-surface-control" onClick={() => (set({ items: [...d.items, { fileId: f.id, title: f.title, qty: 1, role: "body" }] }), setFind(""))}>
                    <Thumb slug={lib.slug} id={f.id} className="h-10 w-10 rounded-[10px]" />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm font-semibold">{f.title}</span>
                      <span className="block truncate text-[13px] text-fg-secondary">{sizeMm(f.size)}</span>
                    </span>
                    <Icon name="plus" className="mr-2 h-4 w-4 text-fg-muted" />
                  </button>
                </li>
              ))}
            </ul>
          </section>
        )}
        <SettingsCard
          title="To buy for each one"
          right={
            mayEdit && (
              <button type="button" className="btn-quiet btn-sm !text-fg" onClick={() => set({ hardware: [...d.hardware, { item: "M4 × 14 mm bolt", qty: 1 }] })}>
                Add
              </button>
            )
          }
        >
          {!d.hardware.length && <p className="py-3 text-sm text-fg-secondary">Nothing. It's all printed.</p>}
          {d.hardware.map((h, at) => (
            <div key={at} className="flex items-center gap-2 py-2.5">
              {mayEdit ? (
                <>
                  <input className="input input-sm min-w-0 flex-1" aria-label="What to buy" maxLength={120} value={h.item} onChange={(e) => set({ hardware: d.hardware.map((x, k) => (k === at ? { ...x, item: e.target.value } : x)) })} />
                  <Stepper value={h.qty} min={1} max={999} label={h.item} onChange={(qty) => set({ hardware: d.hardware.map((x, k) => (k === at ? { ...x, qty } : x)) })} />
                  <button type="button" className="icon-btn" aria-label={`Take ${h.item} off`} onClick={() => set({ hardware: d.hardware.filter((_, k) => k !== at) })}>
                    <Icon name="close" className="h-4 w-4" />
                  </button>
                </>
              ) : (
                <span className="text-sm">
                  {h.qty} × {h.item}
                </span>
              )}
            </div>
          ))}
        </SettingsCard>
        {(mayEdit || d.notes) && (
          <section className="card px-6 pb-5 pt-5">
            <h2 className="section mb-3">Notes</h2>
            {mayEdit ? <textarea className="input min-h-[96px] py-2.5" aria-label="Notes" maxLength={4000} placeholder="Anything to remember next time you print it" value={d.notes} onChange={(e) => set({ notes: e.target.value })} /> : <p className="whitespace-pre-wrap text-sm text-fg-secondary">{d.notes}</p>}
          </section>
        )}
      </div>
      {dirty && mayEdit && (
        <div className="sticky bottom-4 z-20 flex flex-wrap items-center gap-2.5 rounded-[18px] bg-surface-control px-4 py-3 shadow-lg max-sm:bottom-20" role="region" aria-label="Changes to this kit">
          <span className="flex-1 basis-40 font-semibold">You changed this kit</span>
          <button type="button" className="btn-quiet !text-fg" onClick={() => setD(draftOf(kit))}>
            Undo
          </button>
          <button type="button" className="btn-white" disabled={acts.change.isPending || !d.items.length || d.hardware.some((h) => !h.item.trim())} onClick={() => save()}>
            {acts.change.isPending ? "Saving…" : "Save"}
          </button>
        </div>
      )}
      {putting && d.items.length > 0 && <PutInProject lib={lib} kit={{ id: kit.id, name: kit.name, items: d.items, hardware: d.hardware }} files={files} onClose={() => (setPutting(false), window.history.replaceState(window.history.state, "", window.location.pathname + window.location.search))} />}
    </div>
  );
}

const ROOFS: Record<DrawerRoof, string> = { grid: "Grid, with a handle", table: "Flat table", bowl: "Bowl", heavyweight: "Heavyweight", "under-table": "Mounts under a table", none: "None, another goes on top" };
const START: RecipeOptions = { type: "drawer", family: "M", depth: 5, height: "2F", roof: "grid", baseplate: "none", rails: false, interior: "flat", dividers: false, split: "auto" };

/** A kit of any size from the set's own recipe: change an option and its parts follow. */
export function NewKit() {
  const { slug } = useParams();
  const { can } = useSession();
  const lib = useLibrary(slug);
  if (!lib.data) return <Loading q={lib} what="this model set" />;
  if (!lib.data.recipes || !can("kits.edit")) return <Navigate to={`/library/${slug}`} replace />;
  return <Make lib={lib.data} />;
}

function Make({ lib }: { lib: LibraryData }) {
  const { can } = useSession();
  const nav = useNavigate();
  const acts = useKitActs(lib.slug);
  const files = useMemo(() => new Map(lib.files.map((f) => [f.id, f])), [lib.files]);
  const [o, setO] = useState<RecipeOptions>(START);
  const [typed, setTyped] = useState<string | null>(null);
  // Counts changed by hand, and checks ticked off: only for these options.
  const [over, setOver] = useState<Record<number, number>>({});
  const [seen, setSeen] = useState<string[]>([]);
  const set = (p: Partial<RecipeOptions>) => {
    setOver({});
    setSeen([]);
    setO((cur) => {
      const n = { ...cur, ...p };
      // Keep every choice one the size comes in: XL only in one height, lidded boxes without L² and XL², and so on.
      if (!FAMILIES[n.type].includes(n.family)) n.family = "S";
      if (!heightsFor(n.family).includes(n.height)) n.height = "1F";
      if (n.height !== cur.height || n.type !== cur.type || n.family !== cur.family) delete n.drawers;
      if (n.roof && !roofsFor(n.family).includes(n.roof)) n.roof = "grid";
      if (n.type === "sustainer" && n.baseplate?.includes("handle")) n.baseplate = "plain";
      return n;
    });
  };
  const recipe = useQuery({ queryKey: ["recipe", lib.slug, o], queryFn: () => api<Recipe>(`/api/libraries/${lib.slug}/recipe`, { method: "POST", json: o }), placeholderData: (was) => was });
  const r = recipe.data;
  const items = (r?.items ?? []).map((i) => ({ ...i, qty: over[i.fileId] ?? i.qty }));
  const checks = (r?.checks ?? []).filter((c) => !seen.includes(c));
  const name = typed ?? r?.name ?? "";
  const save = (then: "" | "#project") =>
    acts.make.mutate({ name: name.trim() || r!.name, recipe: "vault-ussa", options: o, checks, items: bareItems(items), hardware: r!.hardware }, { onSuccess: (k) => nav(`/library/${lib.slug}/kits/${k.id}${then}`) });
  const drawer = o.type === "drawer", big = o.family === "L" || o.family === "XL";
  const fills = drawer && !o.family.startsWith("XL") ? fillsFor(o.height) : [];
  const boxes = o.drawers?.length ?? 1;
  const busy = acts.make.isPending || recipe.isPlaceholderData || !items.length;
  const pick = (label: string, value: string, options: { id: string; label: string }[], on: (v: string) => void) => <FilterSelect setting label={label} value={value} options={options} onChange={on} />;
  return (
    <div className="space-y-5">
      <PageHead back={{ to: `/library/${lib.slug}`, label: lib.name }} title="New kit" sub={`Everything one ${drawer ? "drawer" : "box"} needs. Change anything and the parts follow.`}>
        {items.length > 0 && (
          <a className="btn-ghost" href={zipOf(lib.slug, items.map((i) => i.fileId), name)} download>
            <Icon name="download" className="h-4 w-4" />
            Download the files
          </a>
        )}
        <button type="button" className="btn-ghost" disabled={busy} onClick={() => save("")}>
          <Icon name="bookmark" className="h-4 w-4" />
          Save the kit
        </button>
        {can("projects.edit") && (
          <button type="button" className="btn-primary" disabled={busy} onClick={() => save("#project")}>
            <Icon name="projects" className="h-4 w-4" />
            Put it in a project
          </button>
        )}
      </PageHead>
      <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-2">
        <SettingsCard title="Size">
          <SettingRow title="What it is">
            <Segmented label="What it is" value={o.type} onChange={(type) => set({ type })} options={[{ id: "drawer", label: "Drawer" }, { id: "sustainer", label: "Lidded box" }]} />
          </SettingRow>
          <SettingRow title="Width">
            <Segmented label="Width" value={o.family} onChange={(family) => set({ family })} options={FAMILIES[o.type].map((f) => ({ id: f, label: f }))} />
          </SettingRow>
          <SettingRow title="Depth">
            <Segmented label="Depth" value={String(o.depth)} onChange={(v) => set({ depth: Number(v) as RecipeOptions["depth"] })} options={["3", "4", "5", "6", "7"].map((v) => ({ id: v, label: v }))} />
          </SettingRow>
          <SettingRow title="Height" note={heightsFor(o.family).length === 1 ? `${o.family} comes in one height` : undefined}>
            <Segmented label="Height" value={o.height} onChange={(height) => set({ height })} options={heightsFor(o.family).map((h) => ({ id: h, label: `${highOf(h)} high` }))} />
          </SettingRow>
          {fills.length > 1 && (
            <SettingRow title="Boxes inside" note={boxes > 1 ? "They run on geared rails" : undefined}>
              {pick("Boxes inside", fillName(o.drawers ?? [o.height]), fills.map((f) => ({ id: fillName(f), label: f.length === 1 ? "One, the full height" : fillName(f).replace(/(\d)F/g, "$1 high") })), (v) => set({ drawers: fills.find((f) => fillName(f) === v) }))}
            </SettingRow>
          )}
        </SettingsCard>
        <SettingsCard title="Extras">
          {drawer && <SettingRow title="Top">{pick("Top", o.roof ?? "grid", roofsFor(o.family).map((v) => ({ id: v, label: ROOFS[v] })), (v) => set({ roof: v as DrawerRoof }))}</SettingRow>}
          <SettingRow title="Grid floor" note="For bins inside it">
            {pick("Grid floor", o.baseplate ?? "none", [{ id: "none", label: "None" }, { id: "plain", label: "Plain" }, ...(drawer ? [{ id: "1 handle", label: "With a handle" }, { id: "2 handles", label: "With 2 handles" }] : [])], (v) => set({ baseplate: v as RecipeOptions["baseplate"] }))}
          </SettingRow>
          {drawer && (
            <SettingRow title="Geared rails" note={boxes > 1 ? "Always, with more than one box" : "Keeps both sides together"}>
              <Switch label="Geared rails" on={!!o.rails || boxes > 1} disabled={boxes > 1} onChange={(rails) => set({ rails })} />
            </SettingRow>
          )}
          {!drawer && big && (
            <SettingRow title="Inside">
              {pick("Inside", o.interior ?? "flat", [{ id: "flat", label: "Flat" }, { id: "dividers", label: "Slots for dividers" }, { id: "sealed", label: "Sealed compartments" }], (v) => set({ interior: v as RecipeOptions["interior"] }))}
            </SettingRow>
          )}
          {!drawer && (
            <SettingRow title="Dividers">
              <Switch label="Dividers" on={!!o.dividers} onChange={(dividers) => set({ dividers })} />
            </SettingRow>
          )}
          <SettingRow title="Big parts">
            {pick("Big parts", o.split ?? "auto", [{ id: "auto", label: "Whole, if a printer fits them" }, { id: "whole", label: "Always whole" }, { id: "parts", label: "Always in halves" }], (v) => set({ split: v as RecipeOptions["split"] }))}
          </SettingRow>
          <SettingRow title="Name">
            <input className="input input-sm w-56 max-w-full" aria-label="Name of the kit" maxLength={120} value={name} onChange={(e) => setTyped(e.target.value)} />
          </SettingRow>
        </SettingsCard>
      </div>
      {recipe.error && <p className="text-sm text-status-bad">{(recipe.error as Error).message}</p>}
      {!r ? (
        !recipe.error && <Spinner inline />
      ) : (
        <div className={`space-y-5 ${recipe.isPlaceholderData ? "opacity-60" : ""}`}>
          {r.missing.length > 0 && (
            <p className="rounded-[18px] bg-status-bad/10 px-5 py-3 text-sm">
              {lib.name} doesn't have {count(r.missing.length, "part")} it needs: {r.missing.join(", ")}.
            </p>
          )}
          <KitFacts lib={lib} items={items} files={files} hardware={r.hardware} />
          <RoleColumns lib={lib} items={items} files={files} edit={{ qty: (at, n) => setOver({ ...over, [items[at].fileId]: n }) }} />
          <KitChecks checks={checks} onDone={(at) => setSeen([...seen, checks[at]])} />
        </div>
      )}
    </div>
  );
}
