import { useQuery } from "@tanstack/react-query";
import { useMemo, useState } from "react";
import { Link, useParams, useSearchParams } from "react-router-dom";
import { Empty, Spinner } from "../components/bits.tsx";
import { ModelDialog } from "../components/ModelView.tsx";
import { api } from "../lib/api.ts";
import { int } from "../lib/format.ts";
import { Addons } from "./Addons.tsx";
import { MakeGridfinity } from "./Gridfinity.tsx";
import { KitsTab } from "./Kits.tsx";
import { useSession } from "../lib/session.tsx";
import { LibraryTabs } from "../components/Layout.tsx";

/**
 * The model library (PARSEC-REQ-030, PARSEC-T-10.2): every file of a purchased archive, read into its place in the
 * system (kind, size family, depth, height, part), with a thumbnail as it sits on the bed, its size, and which of your
 * printers take it. Tick files to download them as one zip; manuals open inline.
 */

export interface LibFile {
  id: number;
  path: string;
  type: "stl" | "doc";
  title: string;
  kind: string | null;
  family: string | null;
  depth: number | null;
  height: string | null;
  part: string | null;
  variant: string | null;
  supports: boolean;
  tpu: boolean;
  bytes: number;
  tris: number | null;
  size: [number, number, number] | null;
  bodies: number | null;
  /** Where an uploaded add-on came from (PARSEC-T-11.6). */
  source: string | null;
}

interface LibPrinter {
  id: number;
  code: string;
  name: string;
  bed: { x: number; y: number; z: number };
}

export interface LibraryData {
  slug: string;
  name: string;
  source: string;
  mine: boolean;
  indexedAt: string | null;
  /** Kits (P-10): whether recipes can build them, and the filament for each colour role. */
  recipes: boolean;
  colours: Record<"body" | "dark" | "accent", string>;
  printers: LibPrinter[];
  files: LibFile[];
  /** Generated libraries (P-11) make files to order. */
  profile: string;
  generated: boolean;
}

export interface LibrarySummary {
  slug: string;
  name: string;
  source: string;
  profile: string;
  mine: boolean;
  files: number;
  bytes: number;
}

export const mb = (b: number) => (b >= 2 ** 30 ? `${(b / 2 ** 30).toFixed(1)} GB` : `${Math.max(0.1, b / 2 ** 20).toFixed(b >= 10 * 2 ** 20 ? 0 : 1)} MB`);

/** As modelled: it can turn on the bed, but not tip over. */
const fits = (size: [number, number, number], bed: LibPrinter["bed"]) => size[2] <= bed.z + 0.01 && ((size[0] <= bed.x + 0.01 && size[1] <= bed.y + 0.01) || (size[0] <= bed.y + 0.01 && size[1] <= bed.x + 0.01));

const KINDS: [string, string][] = [
  ["drawer", "Drawers"],
  ["sustainer", "Sustainers"],
  ["modification", "Modifications"],
];
const FAMILIES = ["S", "M", "L", "L²", "XL", "XL²"];
const GRIDFINITY_KINDS: [string, string][] = [
  ["bin", "Bins"],
  ["baseplate", "Baseplates"],
  ["addon", "Add-ons"],
];
/** "2x3" by area, then width. */
const byArea = (a: string, b: string) => {
  const [aw, ad] = a.split("x").map(Number), [bw, bd] = b.split("x").map(Number);
  return aw * ad - bw * bd || aw - bw;
};
const PAGE = 60;

export function LibraryIndex() {
  const q = useQuery({ queryKey: ["libraries"], queryFn: () => api<LibrarySummary[]>("/api/libraries") });
  if (!q.data) return <Spinner />;
  return (
    <div className="mx-auto max-w-3xl space-y-4">
      <LibraryTabs />
      <h1 className="text-[28px] font-semibold leading-tight">Library</h1>
      {q.data.length === 0 && <Empty>No model libraries yet. A library is a purchased archive the admin adds on the server.</Empty>}
      <ul className="grid gap-3 sm:grid-cols-2">
        {q.data.map((l) => (
          <li key={l.slug}>
            <Link to={`/library/${l.slug}`} className="card block space-y-1 p-4 hover:border-ginger/60">
              <div className="text-base font-semibold">{l.name}</div>
              <div className="text-xs text-muted tabular">
                {int(l.files)} files · {mb(l.bytes)} · {l.mine ? "yours" : "shared with you through a project"}
              </div>
            </Link>
          </li>
        ))}
      </ul>
    </div>
  );
}

export default function Library() {
  const { hosted } = useSession();
  const { slug } = useParams();
  const q = useQuery({ queryKey: ["library", slug], queryFn: () => api<LibraryData>(`/api/libraries/${slug}`), staleTime: 60_000 });
  const [kind, setKind] = useState("drawer");
  const [family, setFamily] = useState<string | null>(null);
  const [depth, setDepth] = useState<number | null>(null);
  const [height, setHeight] = useState<string | null>(null);
  const [part, setPart] = useState("");
  const [text, setText] = useState("");
  const [printer, setPrinter] = useState<number | null>(null);
  const [shown, setShown] = useState(PAGE);
  const [picked, setPicked] = useState<Set<number>>(new Set());
  const [params, setParams] = useSearchParams();
  const tab = params.get("tab") === "kits" ? "kits" : params.get("tab") === "plan" ? "plan" : "files";

  const d = q.data;
  const models = useMemo(() => d?.files.filter((f) => f.type === "stl") ?? [], [d]);
  const docs = useMemo(() => d?.files.filter((f) => f.type === "doc") ?? [], [d]);
  const gf = d?.profile === "gridfinity";
  const kinds = gf ? GRIDFINITY_KINDS : KINDS;
  // The kind shown: the one picked, if this library has it.
  const k = kinds.some(([x]) => x === kind) ? kind : kinds[0][0];
  const inKind = models.filter((f) => f.kind === k);
  const families = gf ? [...new Set(inKind.map((f) => f.family).filter(Boolean) as string[])].sort(byArea) : FAMILIES.filter((f) => inKind.some((x) => x.family === f));
  const heights = gf ? [...new Set(inKind.map((f) => f.height).filter(Boolean) as string[])].sort((a, b) => parseFloat(a) - parseFloat(b)) : ["1F", "2F", "4F"];
  const parts = [...new Set(inKind.map((f) => f.part).filter(Boolean))].sort() as string[];
  const words = text.toLowerCase().split(/\s+/).filter(Boolean);
  const list = inKind.filter(
    (f) =>
      (!family || f.family === family || f.family?.split("-").includes(family)) &&
      (!depth || f.depth === depth) &&
      (!height || f.height === height || (height !== "1F" && f.height === "2-4F")) &&
      (!part || f.part === part) &&
      (!printer || (f.size && fits(f.size, d!.printers.find((p) => p.id === printer)!.bed))) &&
      words.every((w) => `${f.title} ${f.path} ${f.variant ?? ""}`.toLowerCase().includes(w)),
  );
  if (!d) return q.error ? <Empty>{(q.error as Error).message}</Empty> : <Spinner />;
  const pickedFiles = d.files.filter((f) => picked.has(f.id));
  const toggle = (id: number) =>
    setPicked((s) => {
      const n = new Set(s);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });
  const reset = (f: () => void) => () => (f(), setShown(PAGE));
  const chip = (on: boolean, label: string, onClick: () => void) => (
    <button key={label} className={`chip min-h-[30px] ${on ? "border-ginger bg-ginger/15 text-ink" : ""}`} onClick={onClick} aria-pressed={on}>
      {label}
    </button>
  );
  const zipUrl = `/api/libraries/${d.slug}/zip?ids=${[...picked].join(",")}&name=${encodeURIComponent(text || part || k)}`;

  return (
    <div className="space-y-4 pb-24">
      <div className="flex flex-wrap items-end justify-between gap-2">
        <div>
          <Link to="/library" className="text-sm text-teal">
            ← Library
          </Link>
          <h1 className="text-[28px] font-semibold leading-tight">{d.name}</h1>
          <p className="text-sm text-muted tabular">
            {int(models.length)} models · {mb(d.files.reduce((a, f) => a + f.bytes, 0))}
            {!d.mine && " · shared with you through a project; please keep the files to yourself"}
          </p>
        </div>
      </div>

      <div className="flex gap-1 border-b border-line" role="tablist">
        {(d.generated ? (["files", "plan", "kits"] as const) : (["files", "kits"] as const)).map((t) => (
          <button key={t} role="tab" aria-selected={tab === t} className={`-mb-px border-b-2 px-4 py-2 text-sm font-semibold ${tab === t ? "border-ginger text-ink" : "border-transparent text-muted"}`} onClick={() => setParams(t === "files" ? {} : { tab: t })}>
            {t === "files" ? "Files" : t === "plan" ? "Grid planner" : d.generated && !hosted ? "VAULT kits" : "Kits"}
          </button>
        ))}
      </div>
      {tab === "kits" && <KitsTab lib={d} />}
      {tab === "plan" && d.generated && <KitsTab lib={d} planner />}
      {tab === "files" && docs.length > 0 && (
        <details className="card p-3 text-sm">
          <summary className="cursor-pointer font-semibold">Manuals and naming charts ({docs.length})</summary>
          <ul className="mt-2 grid gap-1 sm:grid-cols-2">
            {docs.map((f) => (
              <li key={f.id}>
                <a className="text-teal" href={`/api/libraries/${d.slug}/files/${f.id}/raw`} target="_blank" rel="noreferrer">
                  {f.title}
                </a>{" "}
                <span className="text-xs text-muted">{mb(f.bytes)}</span>
              </li>
            ))}
          </ul>
        </details>
      )}

      {tab === "files" && d.generated && <MakeGridfinity lib={d} />}
      {tab === "files" && d.generated && <Addons lib={d} />}
      {tab === "files" && (
        <>
      <div className="card space-y-3 p-3">
        <div className="flex flex-wrap gap-1.5">
          {kinds.map(([x, label]) => chip(k === x, `${label} ${models.filter((f) => f.kind === x).length}`, reset(() => (setKind(x), setPart(""), setFamily(null), setHeight(null)))))}
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="label w-14">Size</span>
          {families.map((f) => chip(family === f, gf ? f.replace("x", "×") : f, reset(() => setFamily(family === f ? null : f))))}
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          {!gf && (
            <>
              <span className="label w-14">Depth</span>
              {[3, 4, 5, 6, 7].map((n) => chip(depth === n, String(n), reset(() => setDepth(depth === n ? null : n))))}
            </>
          )}
          {heights.length > 0 && <span className={`label ${gf ? "w-14" : "ml-3"}`}>Height</span>}
          {heights.map((h) => chip(height === h, h, reset(() => setHeight(height === h ? null : h))))}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <select className="input !w-auto py-1" value={part} onChange={(e) => (setPart(e.target.value), setShown(PAGE))} aria-label="Part">
            <option value="">Every part</option>
            {parts.map((p) => (
              <option key={p} value={p}>
                {p}
              </option>
            ))}
          </select>
          <select className="input !w-auto py-1" value={printer ?? ""} onChange={(e) => (setPrinter(e.target.value ? Number(e.target.value) : null), setShown(PAGE))} aria-label="Fits printer">
            <option value="">Any printer</option>
            {d.printers.map((p) => (
              <option key={p.id} value={p.id}>
                Fits the {p.name}
              </option>
            ))}
          </select>
          <input className="input min-w-0 flex-1 py-1" placeholder="Search names, e.g. grid roof" value={text} onChange={(e) => (setText(e.target.value), setShown(PAGE))} />
        </div>
      </div>

      <div className="flex items-center justify-between text-sm text-muted">
        <span>{int(list.length)} files</span>
        {list.length > 0 && (
          <button className="text-teal" onClick={() => setPicked(new Set([...picked, ...list.map((f) => f.id)]))}>
            Tick all {list.length}
          </button>
        )}
      </div>
      <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
        {list.slice(0, shown).map((f) => (
          <FileCard key={f.id} f={f} slug={d.slug} printers={d.printers} picked={picked.has(f.id)} onPick={() => toggle(f.id)} />
        ))}
      </ul>
      {list.length > shown && (
        <button className="btn-ghost w-full" onClick={() => setShown(shown + PAGE)}>
          Show more ({list.length - shown} left)
        </button>
      )}
      {list.length === 0 && <Empty>Nothing matches. Try fewer filters.</Empty>}

        </>
      )}
      {picked.size > 0 && (
        <div className="fixed inset-x-0 bottom-0 z-40 border-t border-line bg-bg/95 px-4 py-3 backdrop-blur">
          <div className="mx-auto flex max-w-6xl flex-wrap items-center gap-3 text-sm">
            <b>{picked.size} ticked</b>
            <span className="text-muted tabular">{mb(pickedFiles.reduce((a, f) => a + f.bytes, 0))}</span>
            <span className="flex-1" />
            <button className="text-muted" onClick={() => setPicked(new Set())}>
              Clear
            </button>
            <a className="btn-primary" href={zipUrl} download>
              Download zip
            </a>
          </div>
        </div>
      )}
    </div>
  );
}

function FileCard({ f, slug, printers, picked, onPick }: { f: LibFile; slug: string; printers: LibPrinter[]; picked: boolean; onPick: () => void }) {
  const takes = f.size ? printers.filter((p) => fits(f.size!, p.bed)) : [];
  const [view, setView] = useState(false);
  return (
    <li className={`card relative flex flex-col overflow-hidden ${picked ? "border-ginger ring-2 ring-ginger/30" : ""}`}>
      <button className="absolute right-2 top-2 z-10 rounded-md border border-line bg-card/80 px-1.5 py-0.5 text-[11px] font-semibold text-ink2 hover:border-ginger hover:text-ink" onClick={() => setView(true)} aria-label={`See ${f.title} in 3D`}>
        3D
      </button>
      {view && <ModelDialog slug={slug} file={f} onClose={() => setView(false)} />}
      <button className="relative block bg-bg2" onClick={onPick} aria-pressed={picked} aria-label={`Tick ${f.title}`}>
        <img
          src={`/api/libraries/${slug}/files/${f.id}/thumb.png`}
          alt=""
          loading="lazy"
          width={256}
          height={256}
          className="aspect-square w-full object-contain"
          // Not rendered yet (a big model, before the index has finished): show the part name instead of a broken image.
          onError={(e) => (e.currentTarget.style.visibility = "hidden")}
        />
        <span className={`absolute left-2 top-2 flex h-6 w-6 items-center justify-center rounded-md border text-xs ${picked ? "border-ginger bg-ginger text-bg" : "border-line bg-card/80"}`}>{picked ? "✓" : ""}</span>
      </button>
      <div className="flex flex-1 flex-col gap-1 p-2 text-xs">
        <div className="font-semibold leading-tight text-ink" title={f.path}>
          {f.title}
        </div>
        {f.variant && <div className="text-muted">{f.variant}</div>}
        {f.size && (
          <div className="text-muted tabular">
            {f.size.map((v) => Math.round(v)).join(" × ")} mm
          </div>
        )}
        <div className="flex flex-wrap gap-1">
          {f.supports && <span className="chip border-warn/50 text-warn">supports</span>}
          {f.tpu && <span className="chip">TPU</span>}
          {f.bodies !== null && f.bodies > 1 && <span className="chip">{f.bodies} pieces</span>}
          {f.size && (takes.length === 0 ? <span className="chip border-bad/50 text-bad">too big</span> : takes.length < printers.length && <span className="chip">{takes.map((p) => p.code.toUpperCase()).join(", ")} only</span>)}
        </div>
        <div className="mt-auto flex items-center justify-between pt-1 text-muted tabular">
          <span>{mb(f.bytes)}</span>
          <a className="font-semibold text-teal" href={`/api/libraries/${slug}/files/${f.id}/raw`} download>
            Download
          </a>
        </div>
      </div>
    </li>
  );
}
