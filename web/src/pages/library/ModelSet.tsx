import { useEffect, useMemo, useState } from "react";
import { Link, Navigate, useNavigate, useParams, useSearchParams } from "react-router-dom";
import { Empty, Loading } from "../../components/bits.tsx";
import { Check, Menu, MenuItem, useAsk } from "../../components/dialog.tsx";
import { FilterMenu, type FilterOption } from "../../components/FilterMenu.tsx";
import { Icon } from "../../components/icons.tsx";
import { PageHead, SearchField, Segmented } from "../../components/ui.tsx";
import { int, kg } from "../../lib/format.ts";
import { bareItems, count, FAMILY_ORDER, groupModels, highOf, isInsert, mb, modelFinds, partWords, printersFor, rawOf, sizeMm, useKitActs, useKits, useLibrary, whereFits, zipOf, type LibFile, type LibraryData, type PartGroup } from "../../lib/library.ts";
import { useSession } from "../../lib/session.tsx";
import { useAfterTyping } from "../../lib/typing.ts";
import { Fold, Thumb, useFolds } from "./bits.tsx";
import { Kits } from "./Home.tsx";
import { KitColours } from "./KitParts.tsx";
import { ModelWindow } from "./ModelWindow.tsx";

const SOME = 60;
const uniq = <T,>(l: T[]) => [...new Set(l)];
const list = (v: string | null) => (v ? v.split("|") : []);

/** A set of models (PARSEC-T-44.2): what's in it by part and size, its manuals, and the kits made from it. */
export function ModelSet() {
  const { slug } = useParams();
  const q = useLibrary(slug);
  const [params] = useSearchParams();
  // Links from when planning a drawer and kits were tabs of this page.
  const tab = params.get("tab");
  if (tab === "plan") return <Navigate to={`/library/${slug}/plan${params.get("kit") ? `?kit=${params.get("kit")}` : ""}`} replace />;
  if (tab === "kits") return <Navigate to={`/library/${slug}?view=kits`} replace />;
  if (!q.data) return <Loading q={q} what="this model set" />;
  return <Page key={slug} lib={q.data} />;
}

function Page({ lib }: { lib: LibraryData }) {
  const { can } = useSession();
  const nav = useNavigate();
  const { prompt } = useAsk();
  const kits = useKits();
  const acts = useKitActs(lib.slug);
  const [params, setParams] = useSearchParams();
  const [find, setFind] = useState(params.get("q") ?? "");
  const [picked, setPicked] = useState<number[]>([]);
  const [viewing, setViewing] = useState<LibFile | null>(null);
  const [row, setRow] = useState<string | null>(null);
  const [shown, setShown] = useState(SOME);
  const set = (patch: Record<string, string | null>) =>
    setParams(
      (p) => {
        for (const [k, v] of Object.entries(patch)) if (v) p.set(k, v);
        else p.delete(k);
        return p;
      },
      { replace: true },
    );
  useEffect(() => setShown(SOME), [find]);
  useAfterTyping(find, () => (params.get("q") ?? "") !== find && set({ q: find || null }));

  const models = useMemo(() => lib.files.filter((f) => f.type === "stl"), [lib.files]);
  const manuals = lib.files.filter((f) => f.type === "doc");
  const mine = (kits.data ?? []).filter((k) => k.library.slug === lib.slug);
  const view = params.get("view") === "kits" ? "kits" : "models";
  const f = { sizes: list(params.get("size")), depths: list(params.get("depth")), heights: list(params.get("height")), printer: Number(params.get("printer")) || null };
  const passes = (x: LibFile, but?: "sizes" | "depths" | "heights") =>
    (but === "sizes" || !f.sizes.length || f.sizes.includes(x.family ?? "")) &&
    (but === "depths" || !f.depths.length || f.depths.includes(String(x.depth))) &&
    // A part made for "2-4F" is for any stack over one high.
    (but === "heights" || !f.heights.length || f.heights.includes(x.height ?? "") || (x.height === "2-4F" && f.heights.some((h) => h !== "1F"))) &&
    (!f.printer || (!!x.size && printersFor(x, lib.printers).some((p) => p.id === f.printer)));
  const filtered = f.sizes.length + f.depths.length + f.heights.length > 0 || !!f.printer;
  const hits = useMemo(() => models.filter((x) => passes(x) && (!find.trim() || modelFinds(x, find.trim()))), [models, find, params]);
  const groups = useMemo(() => groupModels(hits), [hits]);
  const folds = useFolds(`parsec.library.${lib.slug}`, groups.slice(1).map((g) => g.key));
  const opts = (of: (x: LibFile) => string | null, but: "sizes" | "depths" | "heights", label: (v: string) => string, order?: string[]): FilterOption[] => {
    const all = uniq(models.map(of).filter((v): v is string => !!v));
    all.sort((a, b) => (order ? order.indexOf(a) - order.indexOf(b) : 0) || a.localeCompare(b, undefined, { numeric: true }));
    return all.map((v) => ({ id: v, label: label(v), n: models.filter((x) => passes(x, but) && of(x) === v).length }));
  };
  const sizes = opts((x) => x.family, "sizes", (v) => (lib.generated ? v.replace("x", " × ") : `Size ${v}`), lib.generated ? undefined : FAMILY_ORDER);
  const depths = opts((x) => (x.depth === null ? null : String(x.depth)), "depths", (v) => `${v} deep`);
  const heights = opts((x) => x.height, "heights", (v) => (/F$/.test(v) ? `${highOf(v.replace("F", "")).replace("-", " to ")} high` : v));

  const flip = (ids: number[], on = !ids.every((i) => picked.includes(i))) => setPicked((p) => (on ? uniq([...p, ...ids]) : p.filter((i) => !ids.includes(i))));
  const mayKit = can("kits.edit");
  const newKit = async () => {
    if (lib.recipes) return nav(`/library/${lib.slug}/new-kit`);
    const name = await prompt({ title: "New kit", body: "Then add the parts it takes.", label: "Name", action: "Make it", check: (v) => !v && "Give it a name" });
    if (name) acts.make.mutate({ name, items: [] }, { onSuccess: (k) => nav(`/library/${lib.slug}/kits/${k.id}`) });
  };
  const total = lib.files.reduce((a, x) => a + x.bytes, 0);
  const searching = !!find.trim();
  const act = { lib, picked, flip, view: setViewing };
  return (
    <div className="space-y-5 pb-24">
      <PageHead
        back={{ to: "/library", label: "Library" }}
        title={lib.name}
        sub={
          lib.generated
            ? `${count(models.length, "file")} made so far, any size to order.${lib.mine ? "" : " Shared with you."}`
            : `${count(models.length, "model")}, ${mb(total)}. ${lib.mine ? "Only people on a project that uses them can see them." : "Shared with you by a project you're on."}`
        }
      >
        {manuals.length > 0 && (
          <Menu
            label="Manuals"
            className="btn-ghost"
            width="w-80 max-w-[calc(100vw-2rem)]"
            trigger={
              <>
                <Icon name="book" className="h-4 w-4" />
                {count(manuals.length, "manual")}
              </>
            }
          >
            {manuals.map((m) => (
              <MenuItem key={m.id} hint={mb(m.bytes)} onClick={() => window.open(rawOf(lib.slug, m.id), "_blank", "noopener")}>
                {m.title}
              </MenuItem>
            ))}
          </Menu>
        )}
        {lib.generated && can("library.edit") && (
          <>
            <Link className="btn-ghost" to={`/library/${lib.slug}/bin`}>
              <Icon name="box" className="h-4 w-4" />
              Make a bin
            </Link>
            <Link className="btn-ghost" to={`/library/${lib.slug}/plan`}>
              <Icon name="grid" className="h-4 w-4" />
              Plan a drawer
            </Link>
            {lib.mine && (
              <Link className="btn-ghost" to={`/library/${lib.slug}/inserts`}>
                <Icon name="import" className="h-4 w-4" />
                Inserts
              </Link>
            )}
          </>
        )}
        {mayKit && !lib.generated && (
          <button type="button" className="btn-ghost" disabled={acts.make.isPending} onClick={() => void newKit()}>
            <Icon name="box" className="h-4 w-4" />
            New kit
          </button>
        )}
      </PageHead>
      <div className="flex flex-wrap items-center gap-2.5">
        {view === "models" && (
          <>
            <SearchField className="w-full lg:w-72" value={find} onChange={setFind} placeholder="Part, size or file name" />
            {sizes.length > 1 && <FilterMenu any="Any size" many="sizes" options={sizes} value={f.sizes} onChange={(v) => set({ size: v.join("|") })} />}
            {depths.length > 1 && <FilterMenu any="Any depth" many="depths" options={depths} value={f.depths} onChange={(v) => set({ depth: v.join("|") })} />}
            {heights.length > 1 && <FilterMenu any="Any height" many="heights" options={heights} value={f.heights} onChange={(v) => set({ height: v.join("|") })} />}
            {lib.printers.length > 1 && <FilterMenu one any="Any printer" many="" options={lib.printers.map((p) => ({ id: String(p.id), label: `Fits ${p.name}` }))} value={f.printer ? [String(f.printer)] : []} onChange={([v]) => set({ printer: v ?? null })} />}
          </>
        )}
        <span className="ml-auto">
          <Segmented label="What to show" value={view} onChange={(v) => set({ view: v === "kits" ? "kits" : null })} options={[{ id: "models", label: `Models ${int(models.length)}` }, { id: "kits", label: `Kits ${mine.length}` }]} />
        </span>
      </div>
      {view === "kits" ? (
        <div className="space-y-5 border-t border-edge pt-5">
          {mine.length ? <Kits kits={mine} /> : <Empty title="No kits yet">{lib.generated ? "Plan a drawer and save it as a kit." : "A kit is everything one drawer or box needs, with how many of each."}</Empty>}
          {lib.mine && <KitColours lib={lib} />}
        </div>
      ) : !hits.length ? (
        <Empty title="Nothing like that in here" action={<button type="button" className="btn-ghost" onClick={() => (setFind(""), setParams({}, { replace: true }))}>Clear the filters</button>}>
          {searching ? "Search takes a part, a size or a file's name." : "Take a filter off to see more."}
        </Empty>
      ) : searching ? (
        <div className="border-t border-edge pt-4">
          <div className="flex items-baseline gap-3 px-2 pb-2">
            <h2 className="text-lg font-semibold">{count(hits.length, "model")}</h2>
            <button type="button" className="btn-quiet btn-sm" onClick={() => flip(hits.map((x) => x.id))}>
              {hits.every((x) => picked.includes(x.id)) ? "Unpick them" : "Pick them all"}
            </button>
          </div>
          <ul>
            {hits.slice(0, shown).map((x) => (
              <ModelRow key={x.id} f={x} {...act} />
            ))}
          </ul>
          {hits.length > shown && (
            <button type="button" className="btn-ghost ml-2 mt-2" onClick={() => setShown(shown + SOME)}>
              Show {Math.min(SOME, hits.length - shown)} more
            </button>
          )}
        </div>
      ) : (
        <div>
          {groups.map((g) => (
            <Fold
              key={g.key}
              name={g.name}
              note={`${count(g.files.length, "model")}${g.parts.length > 1 && g.parts.length < g.files.length ? `, ${g.parts.length} kinds of part` : ""}`}
              open={folds.isOpen(g.key) || filtered}
              onOpen={() => folds.flip(g.key)}
              right={
                <span className="hidden gap-1.5 sm:flex">
                  {g.parts.slice(0, 5).map((p) => (
                    <Thumb key={p.key} slug={lib.slug} id={p.files[0].id} className="h-9 w-9 rounded-[10px]" />
                  ))}
                </span>
              }
            >
              <ul>
                {g.parts.map((p) => (p.files.length === 1 ? <ModelRow key={p.key} f={p.files[0]} words={p} {...act} /> : <PartRow key={p.key} g={p} open={row === `${g.key}/${p.key}`} onOpen={() => setRow(row === `${g.key}/${p.key}` ? null : `${g.key}/${p.key}`)} {...act} />))}
              </ul>
            </Fold>
          ))}
        </div>
      )}
      {picked.length > 0 && <Picked lib={lib} ids={picked} clear={() => setPicked([])} mayKit={mayKit} />}
      {viewing && <ModelWindow slug={lib.slug} f={viewing} printers={lib.printers} kits={lib.uses[viewing.id]} sub={viewing.part ? partWords(viewing.part).name : undefined} picked={picked.includes(viewing.id)} onPick={() => (flip([viewing.id]), setViewing(null))} onClose={() => setViewing(null)} />}
    </div>
  );
}

interface Acts {
  lib: LibraryData;
  picked: number[];
  flip: (ids: number[], on?: boolean) => void;
  view: (f: LibFile) => void;
}
const notesOf = (fs: LibFile[]) =>
  [
    fs.every((x) => x.supports) ? "needs supports" : fs.some((x) => x.supports) ? "some need supports" : "",
    fs.every((x) => x.tpu) ? "print it in TPU" : fs.some((x) => x.tpu) ? "some in TPU" : "",
    fs.length === 1 && (fs[0].bodies ?? 1) > 1 ? `${fs[0].bodies} pieces in the file` : "",
  ].filter(Boolean);

/** One model as a row: press it to see it in 3D, tick it to pick it. */
function ModelRow({ f, words, lib, picked, flip, view }: { f: LibFile; words?: PartGroup } & Acts) {
  const where = whereFits([f], lib.printers), notes = notesOf([f]);
  return (
    <li className="flex items-center gap-3 rounded-[14px] px-2 py-1.5 hover:bg-surface-raised">
      <Check hideLabel label={`Pick ${f.title}`} checked={picked.includes(f.id)} onChange={(on) => flip([f.id], on)} />
      <button type="button" className="flex min-w-0 flex-1 items-center gap-3.5 text-left" onClick={() => view(f)}>
        <Thumb slug={lib.slug} id={f.id} />
        <span className="min-w-0 flex-1 lg:w-72 lg:flex-none">
          <span className="block truncate text-[15px] font-semibold">{words?.what && words.name !== f.title ? words.name : !words && f.part && !lib.generated && !f.title.includes(partWords(f.part).name) ? `${partWords(f.part).name}, ${f.title}` : f.title}</span>
          <span className="block truncate text-[13px] text-fg-secondary">{words?.what || f.source || (lib.uses[f.id]?.length ? `In ${count(lib.uses[f.id].length, "kit")}` : lib.generated ? "" : f.path.split("/").slice(0, -1).map((x) => x.replace(/^\d+\.\s*/, "")).join(", "))}</span>
        </span>
        <span className="hidden w-44 shrink-0 text-sm tabular lg:block">{sizeMm(f.size)}</span>
        <span className={`hidden min-w-0 flex-1 truncate text-sm lg:block ${notes.length ? "text-status-warn" : "text-fg-secondary"}`}>{notes.join(", ")}</span>
        <span className="hidden shrink-0 text-sm text-fg-secondary sm:block">{where.text}</span>
      </button>
    </li>
  );
}

const range = (v: string[], word: string) => (v.length > 1 ? `${v[0]} to ${v[v.length - 1]} ${word}` : v.length ? `${v[0]} ${word}` : "");

/** One kind of part in all its sizes. Open, it's a table of them: size down, depth across. */
function PartRow({ g, open, onOpen, ...a }: { g: PartGroup; open: boolean; onOpen: () => void } & Acts) {
  const { lib, picked } = a;
  const depths = uniq(g.files.flatMap((f) => (f.depth === null ? [] : [String(f.depth)]))).sort(), heights = uniq(g.files.flatMap((f) => (f.height ? [f.height.replace("F", "")] : []))).sort();
  const says = [range(depths, "deep"), range(heights, "high")].filter(Boolean);
  const notes = notesOf(g.files), where = whereFits(g.files, lib.printers);
  const n = g.files.filter((f) => picked.includes(f.id)).length;
  return (
    <li className={open ? "my-1.5 rounded-[20px] bg-surface-raised pb-5" : ""}>
      <button type="button" aria-expanded={open} onClick={onOpen} className={`flex w-full items-center gap-3.5 rounded-[14px] px-2 py-1.5 text-left ${open ? "" : "hover:bg-surface-raised"}`}>
        <Icon name="chevron" className={`h-4 w-4 shrink-0 text-fg-muted transition-transform ${open ? "rotate-90" : ""}`} />
        <Thumb slug={lib.slug} id={g.files[0].id} />
        <span className="min-w-0 flex-1 lg:w-72 lg:flex-none">
          <span className="block truncate text-[15px] font-semibold">{g.name}</span>
          <span className="block truncate text-[13px] text-fg-secondary">
            {g.what}
            <span className="lg:hidden">{g.what && ", "}{count(g.files.length, depths.length || heights.length ? "size" : "model")}</span>
          </span>
        </span>
        <span className="hidden w-44 shrink-0 text-sm font-semibold tabular lg:block">
          {count(g.files.length, depths.length || heights.length ? "size" : "model")}
          {n > 0 && <span className="font-normal text-fg-secondary">, {n} picked</span>}
        </span>
        <span className="hidden min-w-0 flex-1 truncate text-sm text-fg-secondary lg:block">
          {says.join(", ")}
          {notes.length > 0 && <span className="text-status-warn">{says.length > 0 && ", "}{notes.join(", ")}</span>}
        </span>
        <span className="hidden shrink-0 text-sm text-fg-secondary sm:block">{where.text}</span>
      </button>
      {open && <Sizes g={g} {...a} />}
    </li>
  );
}

function Sizes({ g, lib, picked, flip, view }: { g: PartGroup } & Acts) {
  const heights = uniq(g.files.map((f) => f.height)).sort((x, y) => (x ?? "").localeCompare(y ?? ""));
  const [height, setHeight] = useState(heights[0]);
  const high = g.files.filter((f) => f.height === height);
  const styles = uniq(high.map((f) => f.variant)).sort((x, y) => Number(!!x) - Number(!!y) || (x ?? "").localeCompare(y ?? ""));
  const [style, setStyle] = useState<string | null>(styles[0]);
  const now = styles.includes(style) ? style : styles[0];
  const files = high.filter((f) => f.variant === now);
  const depths = uniq(files.map((f) => f.depth)).sort((x, y) => (x ?? 0) - (y ?? 0));
  const families = uniq(files.map((f) => f.family)).sort((x, y) => FAMILY_ORDER.indexOf(x ?? "") - FAMILY_ORDER.indexOf(y ?? "") || (x ?? "").localeCompare(y ?? ""));
  // A table only says something when size and depth both change, with one model for each.
  const table = depths.length > 1 && families.length >= 1 && files.every((f, i) => files.findIndex((x) => x.depth === f.depth && x.family === f.family) === i);
  const [at, setAt] = useState<number | null>(null);
  const on = files.find((f) => f.id === at) ?? files[0];
  const where = on && whereFits([on], lib.printers);
  const names = heights.length > 1 || styles.length > 1;
  return (
    <div className="flex flex-wrap items-start gap-6 px-4 sm:px-6">
      <div className="min-w-0 flex-1 basis-[22rem]">
        {names && (
          <div className="mb-3 flex flex-wrap items-center gap-2.5">
            {heights.length > 1 && <Segmented label="Height" value={height ?? ""} onChange={(h) => setHeight(h || null)} options={heights.map((h) => ({ id: h ?? "", label: h ? `${h.replace("F", "").replace("-", " to ")} high` : "Any height" }))} />}
            {styles.length > 1 && styles.length < 5 && <Segmented label="Kind" value={now ?? ""} onChange={(v) => setStyle(v || null)} options={styles.map((v) => ({ id: v ?? "", label: v ?? "Plain" }))} />}
            {styles.length >= 5 && <FilterMenu one any={styles.includes(null) ? "Plain" : "Kind"} many="" options={styles.filter((v): v is string => !!v).map((v) => ({ id: v, label: v }))} value={now ? [now] : []} onChange={([v]) => setStyle(v ?? null)} />}
          </div>
        )}
        {table ? (
          <div className="overflow-x-auto pb-1">
            <table className="border-separate [border-spacing:6px] -ml-1.5">
              <thead>
                <tr className="text-[13px] text-fg-secondary">
                  <th />
                  {depths.map((x) => (
                    <th key={x} className="font-normal">{x} deep</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {families.map((fam) => (
                  <tr key={fam}>
                    <th className="pr-2 text-left text-sm font-semibold">{fam}</th>
                    {depths.map((x) => {
                      const f = files.find((y) => y.family === fam && y.depth === x);
                      if (!f) return <td key={x} />;
                      const has = picked.includes(f.id), fits = !lib.printers.length || printersFor(f, lib.printers).length === lib.printers.length;
                      return (
                        <td key={x}>
                          <button type="button" aria-pressed={has} aria-label={`${f.title}${has ? ", picked" : ""}`} onClick={() => setAt(f.id)} onDoubleClick={() => flip([f.id])} className={`flex h-10 min-w-[5.5rem] items-center justify-center gap-1.5 whitespace-nowrap rounded-[10px] px-2 text-[13px] font-medium tabular ${has ? "bg-fg text-surface-canvas" : "bg-surface-control hover:bg-surface-selected"} ${!fits && !has ? "text-fg-muted" : ""} ${on?.id === f.id ? "outline outline-2 outline-offset-1 outline-fg" : ""}`}>
                            {has && <Icon name="check" className="h-3.5 w-3.5" weight={3} />}
                            {f.size ? `${Math.round(f.size[0])} × ${Math.round(f.size[1])}` : f.title}
                          </button>
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
            <p className="mt-1 text-[13px] text-fg-muted">Wide × deep, in mm.{files.some((f) => printersFor(f, lib.printers).length < lib.printers.length) && lib.printers.length > 1 && " The dim ones don't fit every printer."}</p>
          </div>
        ) : (
          <ul className="grid grid-cols-1 gap-1 sm:grid-cols-2">
            {files.map((f) => (
              <li key={f.id}>
                <button type="button" aria-pressed={picked.includes(f.id)} onClick={() => setAt(f.id)} onDoubleClick={() => flip([f.id])} className={`flex w-full items-center gap-3 rounded-xl p-1.5 text-left ${on?.id === f.id ? "bg-surface-selected" : "hover:bg-surface-control"}`}>
                  <Thumb slug={lib.slug} id={f.id} className="h-10 w-10 rounded-[10px]" />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-medium">{f.title}</span>
                    <span className="block text-[13px] text-fg-secondary tabular">{sizeMm(f.size)}</span>
                  </span>
                  {picked.includes(f.id) && <Icon name="check" className="mr-1 h-4 w-4" />}
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
      {on && (
        <div className="w-full sm:w-[17rem] xl:w-[20rem]">
          <button type="button" className="block w-full" aria-label={`See ${on.title} in 3D`} onClick={() => view(on)}>
            <Thumb slug={lib.slug} id={on.id} className="aspect-[7/4] w-full rounded-2xl" />
          </button>
          <div className="mt-3 break-words text-[15px] font-semibold">{on.title}</div>
          <div className="text-[13px] text-fg-secondary tabular">
            {sizeMm(on.size)}
            {on.grams !== undefined && `, ${on.sliced ? "" : "about "}${kg(on.grams)}`}
          </div>
          <div className="text-[13px] text-fg-secondary">{[where?.text, ...(notesOf([on]).length ? notesOf([on]) : ["no supports"])].filter(Boolean).join(", ")}</div>
          <div className="-mx-2 mt-1.5 flex flex-wrap">
            <button type="button" className="btn-quiet btn-sm !text-fg" onClick={() => flip([on.id])}>
              {picked.includes(on.id) ? "Unpick it" : "Pick it"}
            </button>
            <button type="button" className="btn-quiet btn-sm !text-fg" onClick={() => view(on)}>
              See it in 3D
            </button>
            <a className="btn-quiet btn-sm !text-fg" href={rawOf(lib.slug, on.id)} download>
              Download
            </a>
            {files.length > 1 && (
              <button type="button" className="btn-quiet btn-sm" onClick={() => flip(files.map((f) => f.id))}>
                {files.every((f) => picked.includes(f.id)) ? "Unpick all" : `Pick all ${files.length}`}
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

/** What's been picked, wherever in the set it was: download it together, or make a kit of it. */
function Picked({ lib, ids, clear, mayKit }: { lib: LibraryData; ids: number[]; clear: () => void; mayKit: boolean }) {
  const nav = useNavigate();
  const acts = useKitActs(lib.slug);
  const { prompt } = useAsk();
  const files = lib.files.filter((f) => ids.includes(f.id));
  const parts = uniq(files.map((f) => (f.part ? partWords(f.part).name.toLowerCase() : f.kind === "bin" ? "bin" : "")).filter(Boolean));
  const name = files.length === 1 ? files[0].title : parts.length && parts.length < 4 ? parts.map((p, i) => (i ? p : p[0].toUpperCase() + p.slice(1))).join(", ") : `${files.length} models`;
  const kit = async (then: "" | "#project") => {
    const title = await prompt({ title: then ? "Put these in a project" : "Make a kit", body: then ? "They go in together, as a kit, so you can add more of them later." : "One of each to start with. You set how many next.", label: "Name of the kit", value: name, action: then ? "Next" : "Make it", check: (v) => !v && "Give it a name" });
    if (title) acts.make.mutate({ name: title, items: bareItems(files.map((f) => ({ fileId: f.id, title: f.title, qty: 1, role: "body" }))) }, { onSuccess: (k) => nav(`/library/${lib.slug}/kits/${k.id}${then}`) });
  };
  const many = files.length > 500;
  return (
    <div className="sticky bottom-4 z-20 flex flex-wrap items-center gap-2.5 rounded-[18px] bg-surface-control px-4 py-3 shadow-lg max-sm:bottom-20" role="region" aria-label="Picked models">
      <div className="min-w-0 flex-1 basis-40">
        <span className="font-semibold">{files.length} picked</span>{" "}
        <span className="text-[13px] text-fg-secondary">
          {parts.length > 0 && parts.length < 4 && `${parts.join(", ")}, `}
          {mb(files.reduce((a, f) => a + f.bytes, 0))}
          {many && ", 500 at most at a time"}
        </span>
      </div>
      <button type="button" className="btn-quiet !text-fg" onClick={clear}>
        Clear
      </button>
      <a className={`btn-ghost !bg-surface-selected ${many ? "pointer-events-none opacity-50" : ""}`} href={files.length === 1 ? rawOf(lib.slug, files[0].id) : zipOf(lib.slug, ids, "files")} download>
        <Icon name="download" className="h-4 w-4" />
        Download
      </a>
      {mayKit && !files.every(isInsert) && (
        <>
          <button type="button" className="btn-ghost !bg-surface-selected max-sm:hidden" disabled={many || acts.make.isPending} onClick={() => void kit("#project")}>
            <Icon name="projects" className="h-4 w-4" />
            Put in a project
          </button>
          <button type="button" className="btn-primary" disabled={many || acts.make.isPending} onClick={() => void kit("")}>
            <Icon name="box" className="h-4 w-4" />
            Make a kit
          </button>
        </>
      )}
    </div>
  );
}
