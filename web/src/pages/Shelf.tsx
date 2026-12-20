import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { Bar, Empty, FilamentTag, Loading, Spinner, Swatch } from "../components/bits.tsx";
import { PageHead, Segmented } from "../components/ui.tsx";
import { Scanner, type Read } from "../components/Scanner.tsx";
import { api, type KnownBarcode, type Shelf as ShelfData, type Spool, type SpoolStatus } from "../lib/api.ts";
import { date, kg } from "../lib/format.ts";
import { useSession } from "../lib/session.tsx";
import { useToast } from "../lib/toast.tsx";
import { materialLabel } from "../lib/materials.ts";
import { BRAND } from "../lib/brand.ts";
import { shoppingList } from "../../../src/shared/shopping.ts";
import { useAsk } from "../components/dialog.tsx";

type FilamentOption = { code: string; name: string; hex: string; material: string; materialName: string };

const SIZES = [
  { grams: 1000, label: "1 kg" },
  { grams: 500, label: "500 g" },
  { grams: 250, label: "250 g" },
  { grams: 750, label: "750 g" },
  { grams: 2000, label: "2 kg" },
  { grams: 3000, label: "3 kg" },
];

function useShelfAction() {
  const qc = useQueryClient();
  const toast = useToast();
  return <T = void,>(fn: (v: T) => Promise<unknown>, done?: string) => ({
    mutationFn: fn,
    onSuccess: () => {
      void qc.invalidateQueries();
      if (done) toast({ text: done, tone: "good" }, 4000);
    },
    onError: (e: unknown) => toast({ text: (e as Error).message, tone: "bad" }),
  });
}

/**
 * Your filament shelf (PARSEC-P-14, PARSEC-T-14.1): every spool you have, shared by all the projects you own. A
 * finished plate takes its grams off an open spool of its colour; undo puts them back.
 */
export default function Shelf() {
  const { signedIn } = useSession();
  const q = useQuery({ queryKey: ["shelf"], queryFn: () => api<ShelfData>("/api/shelf"), enabled: signedIn });
  // ?add=<filament> (from a project's Filament page, or the shopping list): the form below, with it picked.
  const [params, setParams] = useSearchParams();
  const adding = params.get("add");
  const ready = !!q.data;
  useEffect(() => {
    if (ready && adding) document.getElementById("add-spools")?.scrollIntoView({ block: "center" });
  }, [ready, adding]);
  if (!signedIn) return <Empty>Sign in to see your filament shelf.</Empty>;
  if (!q.data) return <Loading q={q} what="the filament shelf" />;
  const s = q.data;
  return (
    <div className="space-y-5">
      <PageHead title="Filament shelf" sub="Every spool you have, shared by all your projects, against what their queued plates need. A finished plate takes its grams off an open spool of its colour; weigh a spool to correct it." />
      {!s.started && <StartShelf shelf={s} />}
      <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,1fr)_340px]">
        <div className="min-w-0 space-y-5">
          <ScanPanel barcodes={s.barcodes} />
          <AddSpools key={adding} initial={adding ?? ""} />
          {s.filaments.length === 0 ? (
            <Empty title="No spools yet">Add what's on your shelf above, by scanning a box or by hand.</Empty>
          ) : (
            <ul className="space-y-3">
              {s.filaments.map((f) => (
                <FilamentCard key={f.code} f={f} spools={s.spools.filter((x) => x.code === f.code)} />
              ))}
            </ul>
          )}
          {s.barcodes.length > 0 && <Barcodes barcodes={s.barcodes} />}
        </div>
        <ShoppingList filaments={s.filaments} onAdd={(code) => setParams({ add: code }, { replace: true })} />
      </div>
    </div>
  );
}

/** What to buy (shared/shopping.ts), for the next few plates or for everything queued. */
function ShoppingList({ filaments, onAdd }: { filaments: ShelfData["filaments"]; onAdd: (code: string) => void }) {
  const toast = useToast();
  const [scope, setScope] = useState<"next" | "all">("next");
  const rows = shoppingList(filaments, scope);
  const unlogged = rows.some((r) => r.unlogged);
  const total = rows.reduce((a, r) => a + r.spools, 0);
  const text = rows.map((r) => `${materialLabel(r.f.material)} ${r.f.name} (${r.f.code}) × ${r.spools}`).join("\n");
  return (
    <section className="card overflow-hidden lg:sticky lg:top-20">
      <div className="flex items-center gap-2 border-b border-edge px-5 py-3.5">
        <h2 className="min-w-0 flex-1 font-semibold">Shopping list</h2>
        {rows.length > 0 && <span className="rounded-md bg-status-bad/10 px-2 py-0.5 text-xs font-medium text-status-bad">{rows.length} {rows.length === 1 ? "colour" : "colours"}</span>}
      </div>
      <div className="space-y-4 p-5">
        <Segmented
          label="Cover"
          options={[
            { id: "next", label: "Next plates" },
            { id: "all", label: "Everything queued" },
          ]}
          value={scope}
          onChange={setScope}
        />
        {rows.length === 0 ? (
          <p className="text-sm text-fg-muted">Nothing to buy: {filaments.some((f) => f.needAll > 0) ? `the shelf covers ${scope === "next" ? "the next plates" : "everything queued"}.` : "nothing is queued."}</p>
        ) : (
          <ul className="space-y-3">
            {rows.map((r) => (
              <li key={r.f.code} className="flex items-start gap-3">
                <Swatch hex={r.f.hex} size="h-7 w-7" />
                <div className="min-w-0 flex-1">
                  <div className="flex items-baseline justify-between gap-2">
                    <span className="truncate text-sm font-semibold">
                      {r.f.name} <span className="font-mono text-xs font-normal text-fg-muted">{r.f.code}</span>
                    </span>
                    <span className="shrink-0 tabular text-xs text-fg-secondary">{r.spools} × 1 kg</span>
                  </div>
                  <div className={`text-xs ${r.f.short ? "text-status-bad" : "text-fg-muted"}`}>
                    Need {kg(r.need)}, {r.unlogged ? "none on your shelf" : `have ${kg(r.f.onHand)}`}
                  </div>
                  <div className="truncate text-xs text-fg-muted">{r.f.projects.map((p) => p.name).join(", ")}</div>
                  {r.unlogged && (
                    <button className="btn-quiet btn-sm -ml-2" onClick={() => onAdd(r.f.code)}>
                      Already have some? Add spools
                    </button>
                  )}
                </div>
              </li>
            ))}
          </ul>
        )}
        {rows.length > 0 && (
          <div className="flex items-center gap-2 border-t border-edge pt-3">
            <span className="min-w-0 flex-1 text-sm font-medium">{total} {total === 1 ? "spool" : "spools"}</span>
            <button className="btn-ghost btn-sm" onClick={() => void navigator.clipboard?.writeText(text).then(() => toast({ text: "List copied", tone: "good" }, 2000))}>
              Copy list
            </button>
          </div>
        )}
        <p className="text-xs text-fg-muted">
          Rounded up to whole 1 kg spools.{unlogged && ` Until a colour is on your shelf, ${BRAND.name} can't hold its plates back when it runs low.`}
        </p>
      </div>
    </section>
  );
}

function StartShelf({ shelf }: { shelf: ShelfData }) {
  const { confirm } = useAsk();
  const action = useShelfAction();
  const [grams, setGrams] = useState<Record<string, string>>(() => Object.fromEntries(shelf.starting.map((c) => [c.code, String(c.grams / 1000)])));
  const start = useMutation(
    action(
      () =>
        api("/api/shelf/start", {
          method: "POST",
          json: { counts: shelf.starting.map((c) => ({ code: c.code, grams: Math.round(Number(grams[c.code] || 0) * 1000) })).filter((c) => Number.isFinite(c.grams) && c.grams > 0) },
        }),
      "Shelf set up",
    ),
  );
  const empty = useMutation(action(() => api("/api/shelf/start", { method: "POST", json: { counts: [] } }), "Shelf set up, empty"));
  if (shelf.starting.length === 0)
    return (
      <section className="card space-y-2 p-4 text-sm">
        <h2 className="text-base font-semibold">Set up your shelf</h2>
        <p className="text-fg-muted">Add the spools you have below. Plates you finish from then on come off them.</p>
      </section>
    );
  return (
    <section className="card space-y-3 p-4">
      <h2 className="text-base font-semibold">Start from your projects' counts</h2>
      <p className="text-sm text-fg-muted">
        Each project used to keep its own stock. Two projects may have counted the same spools, so each filament starts at the largest count, not the total. Correct anything
        that's off; each becomes one open spool you can weigh later.
      </p>
      <ul className="space-y-2">
        {shelf.starting.map((c) => (
          <li key={c.code} className="flex flex-wrap items-center gap-3 rounded-xl bg-surface-sunken px-3 py-2 text-sm">
            <span className="min-w-0 flex-1">
              <FilamentTag name={c.name} hex={c.hex} />
              <span className="mt-0.5 block text-xs text-fg-muted">{c.from.join(" · ")}</span>
            </span>
            <label className="flex items-center gap-2 text-xs text-fg-muted">
              <input
                className="input w-24 text-right tabular"
                inputMode="decimal"
                aria-label={`${c.name} on hand, kg`}
                value={grams[c.code] ?? ""}
                onChange={(e) => setGrams({ ...grams, [c.code]: e.target.value })}
              />
              kg
            </label>
          </li>
        ))}
      </ul>
      <div className="flex flex-wrap gap-2">
        <button className="btn-primary" disabled={start.isPending} onClick={() => start.mutate()}>
          Start the shelf with these
        </button>
        <button className="btn-ghost" disabled={empty.isPending} onClick={async () => (await confirm({ title: "Start with an empty shelf?", body: "The counts above are dropped, and you add spools yourself.", action: "Start empty", bad: true })) && empty.mutate()}>
          Start empty
        </button>
      </div>
    </section>
  );
}

function useFilaments() {
  return useQuery({ queryKey: ["filaments"], queryFn: () => api<FilamentOption[]>("/api/filaments") });
}

function FilamentSelect({ value, onChange, label }: { value: string; onChange: (code: string) => void; label?: string }) {
  const fil = useFilaments();
  const groups = [...new Set((fil.data ?? []).map((f) => f.materialName))];
  return (
    <select className="input" aria-label={label} value={value} onChange={(e) => onChange(e.target.value)}>
      <option value="">Filament…</option>
      {groups.map((g) => (
        <optgroup key={g} label={g}>
          {(fil.data ?? [])
            .filter((f) => f.materialName === g)
            .map((f) => (
              <option key={f.code} value={f.code}>
                {f.name} ({f.code})
              </option>
            ))}
        </optgroup>
      ))}
    </select>
  );
}

function SizeSelect({ value, onChange }: { value: number; onChange: (grams: number) => void }) {
  return (
    <select className="input" aria-label="Spool size" value={value} onChange={(e) => onChange(Number(e.target.value))}>
      {SIZES.map((s) => (
        <option key={s.grams} value={s.grams}>
          {s.label}
        </option>
      ))}
    </select>
  );
}

const materialName = (m: string) => materialLabel(m);

type ScanResult = { text: string; format: string; known: KnownBarcode | null; spoolId: number | null };

/**
 * Scan a box (PARSEC-T-14.2). A barcode Parsec knows adds its spool straight away; a new one asks once what it is.
 * Every scan shows its raw text and symbology, so what a maker's barcode holds is plain to see.
 */
function ScanPanel({ barcodes }: { barcodes: KnownBarcode[] }) {
  const qc = useQueryClient();
  const toast = useToast();
  const fil = useFilaments();
  const [open, setOpen] = useState(false);
  const [round, setRound] = useState(0);
  const [result, setResult] = useState<ScanResult | null>(null);
  const [code, setCode] = useState("");
  const [grams, setGrams] = useState(1000);
  const next = () => {
    setResult(null);
    setCode("");
    setRound((r) => r + 1);
  };
  const fail = (e: unknown) => toast({ text: (e as Error).message, tone: "bad" });
  const scan = useMutation({
    mutationFn: (r: Read) => api<Omit<ScanResult, "format">>("/api/shelf/scan", { method: "POST", json: { text: r.text } }).then((x) => ({ ...x, format: r.format })),
    onSuccess: (r) => {
      setResult(r);
      if (r.known) void qc.invalidateQueries();
    },
    onError: (e) => {
      fail(e);
      next();
    },
  });
  const learn = useMutation({
    mutationFn: () => api<{ text: string; spoolId: number }>("/api/shelf/barcodes", { method: "POST", json: { text: result!.text, format: result!.format === "typed" ? "" : result!.format, code, grams } }),
    onSuccess: (r) => {
      const f = fil.data?.find((x) => x.code === code);
      setResult({ ...result!, known: f ? { text: r.text, format: result!.format, code, name: f.name, hex: f.hex, material: f.material, grams, spools: 1 } : null, spoolId: r.spoolId });
      void qc.invalidateQueries();
    },
    onError: fail,
  });
  const undo = useMutation({
    mutationFn: (id: number) => api(`/api/shelf/spools/${id}`, { method: "DELETE" }),
    onSuccess: () => {
      toast({ text: "Spool taken off again", tone: "good" }, 3000);
      void qc.invalidateQueries();
      next();
    },
    onError: fail,
  });
  if (!open)
    return (
      <button className="btn-primary w-full" onClick={() => setOpen(true)}>
        Scan a box
      </button>
    );
  return (
    <section className="card space-y-3 p-4">
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-base font-semibold">Scan a box</h2>
        <button className="btn-quiet btn-sm" onClick={() => setOpen(false)}>
          Close
        </button>
      </div>
      {!result ? (
        <>
          <p className="text-sm text-fg-muted">
            Point the camera at the barcode on the box or spool label. The first time {BRAND.name} sees one, you say what it is
            {barcodes.length ? ` (it knows ${barcodes.length === 1 ? "1 barcode" : `${barcodes.length} barcodes`} so far)` : ""}.
          </p>
          {scan.isPending ? <Spinner inline /> : <Scanner key={round} onRead={(r) => scan.mutate(r)} />}
        </>
      ) : (
        <div className="space-y-3">
          <p className="rounded-xl bg-surface-sunken px-3 py-2 font-mono text-xs break-all">
            {result.text} <span className="text-fg-muted">· {result.format === "typed" ? "typed" : result.format}</span>
          </p>
          {result.known && result.spoolId ? (
            <>
              <p className="flex flex-wrap items-center gap-2 text-sm">
                Added <FilamentTag name={result.known.name} hex={result.known.hex} /> {materialName(result.known.material)}, {result.known.grams >= 1000 ? `${result.known.grams / 1000} kg` : `${result.known.grams} g`}{" "}
                <span className="text-fg-muted">(spool #{result.spoolId})</span>
              </p>
              <div className="flex gap-2">
                <button className="btn-primary flex-1" onClick={next}>
                  Scan the next one
                </button>
                <button className="btn-ghost" disabled={undo.isPending} onClick={() => undo.mutate(result.spoolId!)}>
                  Undo
                </button>
              </div>
            </>
          ) : (
            <form
              className="space-y-2"
              onSubmit={(e) => {
                e.preventDefault();
                if (code) learn.mutate();
              }}
            >
              <p className="text-sm">
                <b>New barcode.</b> What is it? {BRAND.name} remembers, so the next box of it is one scan.
              </p>
              <div className="grid gap-2 sm:grid-cols-[1fr_8rem]">
                <FilamentSelect value={code} onChange={setCode} label="Filament" />
                <SizeSelect value={grams} onChange={setGrams} />
              </div>
              <div className="flex gap-2">
                <button className="btn-primary flex-1" disabled={!code || learn.isPending}>
                  Remember it and add the spool
                </button>
                <button type="button" className="btn-ghost" onClick={next}>
                  Skip
                </button>
              </div>
            </form>
          )}
        </div>
      )}
    </section>
  );
}

/** The barcodes Parsec has learned, to correct or forget one. */
function Barcodes({ barcodes }: { barcodes: KnownBarcode[] }) {
  const { confirm } = useAsk();
  const action = useShelfAction();
  const forget = useMutation(action((text: string) => api("/api/shelf/barcodes", { method: "DELETE", json: { text } }), "Barcode forgotten"));
  return (
    <details className="card p-4">
      <summary className="cursor-pointer text-base font-semibold">Barcodes {BRAND.name} knows ({barcodes.length})</summary>
      <p className="mt-2 text-xs text-fg-muted">Scanning one adds a spool of it. Forget one that was named wrong, and the next scan asks again.</p>
      <ul className="mt-3 space-y-2">
        {barcodes.map((b) => (
          <li key={b.text} className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-xl bg-surface-sunken px-3 py-2 text-sm">
            <span className="min-w-0 flex-1">
              <FilamentTag name={b.name} hex={b.hex} /> <span className="text-xs text-fg-muted">{materialName(b.material)} · {kg(b.grams)}</span>
              <span className="mt-0.5 block font-mono text-xs break-all text-fg-muted">
                {b.text}
                {b.format && ` · ${b.format}`} · {b.spools === 1 ? "1 spool" : `${b.spools} spools`}
              </span>
            </span>
            <button className="btn-quiet btn-sm text-status-bad" disabled={forget.isPending} onClick={async () => (await confirm({ title: `Forget this barcode?`, body: `The next scan of ${b.text} asks what it is. Spools already added stay.`, action: "Forget", bad: true })) && forget.mutate(b.text)}>
              Forget
            </button>
          </li>
        ))}
      </ul>
    </details>
  );
}

function AddSpools({ initial }: { initial: string }) {
  const action = useShelfAction();
  const fil = useFilaments();
  const [code, setCode] = useState(initial);
  const [grams, setGrams] = useState(1000);
  const [count, setCount] = useState(1);
  const chosen = fil.data?.find((f) => f.code === code);
  const add = useMutation(
    action(() => api("/api/shelf/spools", { method: "POST", json: { code, grams, count } }), `${count} × ${chosen?.materialName ?? ""} ${chosen?.name ?? ""} added`),
  );
  return (
    <form
      id="add-spools"
      className={`card flex scroll-mt-20 flex-col gap-2 p-4 sm:flex-row sm:items-end ${initial ? "border-accent-teal" : ""}`}
      onSubmit={(e) => {
        e.preventDefault();
        if (code) add.mutate();
      }}
    >
      <label className="flex min-w-0 flex-1 flex-col gap-1">
        <span className="label">Add spools by hand</span>
        <FilamentSelect value={code} onChange={setCode} />
      </label>
      <div className="flex gap-2">
        <SizeSelect value={grams} onChange={setGrams} />
        <input className="input w-16 text-right tabular" aria-label="How many" inputMode="numeric" type="number" min={1} max={50} value={count} onChange={(e) => setCount(Math.max(1, Math.min(50, Number(e.target.value) || 1)))} />
        <button className="btn-primary" disabled={!code || add.isPending}>
          Add
        </button>
      </div>
    </form>
  );
}

function FilamentCard({ f, spools }: { f: ShelfData["filaments"][number]; spools: Spool[] }) {
  const [open, setOpen] = useState(false);
  const live = spools.filter((s) => s.status !== "empty");
  const capacity = live.reduce((a, s) => a + s.grams, 0);
  const isShort = f.short;
  return (
    <li className={`card ${isShort ? "border-status-bad/60" : ""}`}>
      <button className="flex w-full flex-wrap items-center gap-3 p-4 text-left" onClick={() => setOpen(!open)} aria-expanded={open}>
        <span className="min-w-0 flex-1">
          <FilamentTag name={f.name} hex={f.hex} />
          <span className="mt-0.5 block text-xs text-fg-muted">
            {materialName(f.material)} · #{f.code} · {f.spools === 1 ? "1 spool" : `${f.spools} spools`}
          </span>
        </span>
        <span className="text-right tabular">
          <span className={`block text-lg font-semibold ${isShort ? "text-status-bad" : ""}`}>{f.spools > 0 ? kg(f.onHand) : "none"}</span>
          <span className="block text-xs text-fg-muted">{f.needAll > 0 ? `queued work needs ${kg(f.needAll)}` : "nothing queued"}</span>
        </span>
      </button>
      {f.spools > 0 && (
        <div className="px-4 pb-3">
          <Bar value={f.onHand} of={Math.max(capacity, f.needNext, 1)} colour={isShort ? "rgb(var(--status-bad))" : "rgb(var(--status-good))"} />
        </div>
      )}
      {open && (
        <div className="space-y-3 border-t border-edge p-4">
          {f.projects.length > 0 && (
            <p className="text-xs text-fg-muted">
              Needed by{" "}
              {f.projects.map((p, i) => (
                <span key={p.slug}>
                  {i > 0 && ", "}
                  <Link className="text-accent-teal" to={`/p/${p.slug}/stock`}>
                    {p.name}
                  </Link>{" "}
                  ({kg(p.needAll)})
                </span>
              ))}
              . The next few plates of each need {kg(f.needNext)}.
            </p>
          )}
          {f.unassigned > 0 && <p className="text-xs text-status-warn">{kg(f.unassigned)} was printed when the shelf had none of it left. Add or weigh a spool to set it right.</p>}
          <ul className="space-y-2">
            {spools.map((s) => (
              <SpoolRow key={s.id} s={s} />
            ))}
          </ul>
        </div>
      )}
    </li>
  );
}

const STATUS: Record<SpoolStatus, string> = { sealed: "sealed", open: "open", empty: "empty" };

function SpoolRow({ s }: { s: Spool }) {
  const { confirm, prompt } = useAsk();
  const action = useShelfAction();
  const patch = useMutation(action((json: { grams?: number; status?: SpoolStatus }) => api(`/api/shelf/spools/${s.id}`, { method: "PATCH", json })));
  const remove = useMutation(action(() => api(`/api/shelf/spools/${s.id}`, { method: "DELETE" }), "Spool removed"));
  const weigh = async () => {
    const v = await prompt({
      title: `Weigh spool #${s.id}`,
      label: "Filament left on it",
      hint: "Not counting the empty spool itself.",
      unit: "g",
      number: true,
      value: String(Math.max(0, Math.round(s.left))),
      check: (x) => !(x !== "" && Number.isFinite(Number(x)) && Number(x) >= 0) && "A number of grams, 0 or more",
    });
    if (v !== null) patch.mutate({ grams: Number(v) });
  };
  return (
    <li className={`flex flex-wrap items-center gap-x-3 gap-y-1 rounded-xl bg-surface-sunken px-3 py-2 text-sm ${s.status === "empty" ? "opacity-60" : ""}`}>
      <span className="min-w-0 flex-1">
        <b className="tabular">#{s.id}</b> <span className={`chip ${s.status === "open" ? "border-status-good/50 text-status-good" : ""}`}>{STATUS[s.status]}</span>
        {s.note && <span className="ml-2 text-xs text-fg-muted">{s.note}</span>}
        <span className="block text-xs text-fg-muted tabular">
          {s.status === "empty" ? `emptied ${s.emptiedAt ? date(s.emptiedAt) : ""}` : `${kg(Math.max(0, s.left))} left of ${kg(s.grams)}`}
          {s.plates > 0 && ` · ${s.plates === 1 ? "1 plate" : `${s.plates} plates`}`} · added {date(s.addedAt)}
        </span>
      </span>
      <span className="flex gap-1">
        {s.status !== "empty" && (
          <button className="btn-quiet btn-sm" disabled={patch.isPending} onClick={weigh}>
            Weigh
          </button>
        )}
        {s.status === "sealed" && (
          <button className="btn-quiet btn-sm" disabled={patch.isPending} onClick={() => patch.mutate({ status: "open" })}>
            Open
          </button>
        )}
        {s.status !== "empty" ? (
          <button className="btn-quiet btn-sm" disabled={patch.isPending} title="You can mark it not empty again" onClick={() => patch.mutate({ status: "empty" })}>
            Empty
          </button>
        ) : (
          <button className="btn-quiet btn-sm" disabled={patch.isPending} onClick={() => patch.mutate({ status: "open" })}>
            Not empty
          </button>
        )}
        {s.plates === 0 && (
          <button className="btn-quiet btn-sm text-status-bad" disabled={remove.isPending} onClick={async () => (await confirm({ title: `Remove spool #${s.id}?`, body: "For one added by mistake. A spool you've used up is Empty instead, so its history stays.", action: "Remove spool", bad: true })) && remove.mutate()}>
            Remove
          </button>
        )}
      </span>
    </li>
  );
}
