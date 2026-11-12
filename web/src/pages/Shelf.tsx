import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Link } from "react-router-dom";
import { Bar, Empty, FilamentTag, Spinner } from "../components/bits.tsx";
import { api, type Shelf as ShelfData, type Spool, type SpoolStatus } from "../lib/api.ts";
import { date, kg } from "../lib/format.ts";
import { useSession } from "../lib/session.tsx";
import { useToast } from "../lib/toast.tsx";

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
  if (!signedIn) return <Empty>Sign in to see your filament shelf.</Empty>;
  if (!q.data) return <Spinner />;
  const s = q.data;
  const short = s.filaments.filter((f) => f.short && f.spools > 0);
  return (
    <div className="mx-auto max-w-4xl space-y-5">
      <div>
        <h1 className="font-display text-3xl font-bold">Filament shelf</h1>
        <p className="mt-1 max-w-2xl text-sm text-muted">
          Every spool you have, shared by all your projects. A finished plate takes its grams off an open spool of its colour (the one with least left first), and undoing it
          puts them back. Weigh a spool to correct it.
        </p>
      </div>
      {!s.started && <StartShelf shelf={s} />}
      {short.length > 0 && (
        <div className="rounded-2xl border border-bad/50 bg-bad/10 p-4 text-sm">
          <b className="text-bad">Running short:</b> {short.map((f) => `${f.name} (${kg(f.needNext - f.onHand)} more for the next plates)`).join(", ")}
        </div>
      )}
      <AddSpools />
      {s.filaments.length === 0 ? (
        <Empty>No spools yet. Add what's on your shelf above.</Empty>
      ) : (
        <ul className="space-y-3">
          {s.filaments.map((f) => (
            <FilamentCard key={f.code} f={f} spools={s.spools.filter((x) => x.code === f.code)} />
          ))}
        </ul>
      )}
    </div>
  );
}

/** Set the shelf up from the old per-project counts, which the owner confirms or corrects. */
function StartShelf({ shelf }: { shelf: ShelfData }) {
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
        <h2 className="font-display text-lg font-bold">Set up your shelf</h2>
        <p className="text-muted">Add the spools you have below. Plates you finish from then on come off them.</p>
      </section>
    );
  return (
    <section className="card space-y-3 p-4">
      <h2 className="font-display text-lg font-bold">Start from your projects' counts</h2>
      <p className="text-sm text-muted">
        Each project used to keep its own stock. Two projects may have counted the same spools, so each filament starts at the largest count, not the total. Correct anything
        that's off; each becomes one open spool you can weigh later.
      </p>
      <ul className="space-y-2">
        {shelf.starting.map((c) => (
          <li key={c.code} className="flex flex-wrap items-center gap-3 rounded-xl bg-bg2 px-3 py-2 text-sm">
            <span className="min-w-0 flex-1">
              <FilamentTag name={c.name} hex={c.hex} />
              <span className="mt-0.5 block text-xs text-muted">{c.from.join(" · ")}</span>
            </span>
            <label className="flex items-center gap-2 text-xs text-muted">
              <input
                className="input w-24 text-right text-sm tabular"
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
        <button className="btn-ghost" disabled={empty.isPending} onClick={() => confirm("Start with an empty shelf? The counts above are dropped.") && empty.mutate()}>
          Start empty
        </button>
      </div>
    </section>
  );
}

function AddSpools() {
  const action = useShelfAction();
  const fil = useQuery({ queryKey: ["filaments"], queryFn: () => api<FilamentOption[]>("/api/filaments") });
  const [code, setCode] = useState("");
  const [grams, setGrams] = useState(1000);
  const [count, setCount] = useState(1);
  const chosen = fil.data?.find((f) => f.code === code);
  const add = useMutation(
    action(() => api("/api/shelf/spools", { method: "POST", json: { code, grams, count } }), `${count} × ${chosen?.materialName ?? ""} ${chosen?.name ?? ""} added`),
  );
  const groups = [...new Set((fil.data ?? []).map((f) => f.materialName))];
  return (
    <form
      className="card flex flex-col gap-2 p-4 sm:flex-row sm:items-end"
      onSubmit={(e) => {
        e.preventDefault();
        if (code) add.mutate();
      }}
    >
      <label className="flex min-w-0 flex-1 flex-col gap-1">
        <span className="label">Add spools</span>
        <select className="input" value={code} onChange={(e) => setCode(e.target.value)}>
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
      </label>
      <div className="flex gap-2">
        <select className="input" aria-label="Spool size" value={grams} onChange={(e) => setGrams(Number(e.target.value))}>
          {SIZES.map((s) => (
            <option key={s.grams} value={s.grams}>
              {s.label}
            </option>
          ))}
        </select>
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
  const isShort = f.short && f.spools > 0;
  return (
    <li className={`card ${isShort ? "border-bad/60" : ""}`}>
      <button className="flex w-full flex-wrap items-center gap-3 p-4 text-left" onClick={() => setOpen(!open)} aria-expanded={open}>
        <span className="min-w-0 flex-1">
          <FilamentTag name={f.name} hex={f.hex} />
          <span className="mt-0.5 block text-xs text-muted">
            {f.material === "petg-hf" ? "PETG HF" : "PLA Basic"} · #{f.code} · {f.spools === 1 ? "1 spool" : `${f.spools} spools`}
          </span>
        </span>
        <span className="text-right tabular">
          <span className={`block font-display text-xl font-bold ${isShort ? "text-bad" : ""}`}>{f.spools > 0 ? kg(f.onHand) : "none"}</span>
          <span className="block text-xs text-muted">{f.needAll > 0 ? `queued work needs ${kg(f.needAll)}` : "nothing queued"}</span>
        </span>
      </button>
      {f.spools > 0 && (
        <div className="px-4 pb-3">
          <Bar value={f.onHand} of={Math.max(capacity, f.needNext, 1)} colour={isShort ? "rgb(var(--bad))" : "rgb(var(--good))"} />
        </div>
      )}
      {open && (
        <div className="space-y-3 border-t border-line p-4">
          {f.projects.length > 0 && (
            <p className="text-xs text-muted">
              Needed by{" "}
              {f.projects.map((p, i) => (
                <span key={p.slug}>
                  {i > 0 && ", "}
                  <Link className="text-teal" to={`/p/${p.slug}/stock`}>
                    {p.name}
                  </Link>{" "}
                  ({kg(p.needAll)})
                </span>
              ))}
              . The next few plates of each need {kg(f.needNext)}.
            </p>
          )}
          {f.unassigned > 0 && <p className="text-xs text-warn">{kg(f.unassigned)} was printed when the shelf had none of it left. Add or weigh a spool to set it right.</p>}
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
  const action = useShelfAction();
  const patch = useMutation(action((json: { grams?: number; status?: SpoolStatus }) => api(`/api/shelf/spools/${s.id}`, { method: "PATCH", json })));
  const remove = useMutation(action(() => api(`/api/shelf/spools/${s.id}`, { method: "DELETE" }), "Spool removed"));
  const weigh = () => {
    const v = prompt(`Grams of filament on spool #${s.id} now (not counting the spool itself)`, String(Math.max(0, Math.round(s.left))));
    if (v === null) return;
    const g = Number(v);
    if (Number.isFinite(g) && g >= 0) patch.mutate({ grams: g });
  };
  return (
    <li className={`flex flex-wrap items-center gap-x-3 gap-y-1 rounded-xl bg-bg2 px-3 py-2 text-sm ${s.status === "empty" ? "opacity-60" : ""}`}>
      <span className="min-w-0 flex-1">
        <b className="tabular">#{s.id}</b> <span className={`chip ${s.status === "open" ? "border-good/50 text-good" : ""}`}>{STATUS[s.status]}</span>
        {s.note && <span className="ml-2 text-xs text-muted">{s.note}</span>}
        <span className="block text-xs text-muted tabular">
          {s.status === "empty" ? `emptied ${s.emptiedAt ? date(s.emptiedAt) : ""}` : `${kg(Math.max(0, s.left))} left of ${kg(s.grams)}`}
          {s.plates > 0 && ` · ${s.plates === 1 ? "1 plate" : `${s.plates} plates`}`} · added {date(s.addedAt)}
        </span>
      </span>
      <span className="flex gap-3 text-xs">
        {s.status !== "empty" && (
          <button className="text-teal" disabled={patch.isPending} onClick={weigh}>
            Weigh
          </button>
        )}
        {s.status === "sealed" && (
          <button className="text-teal" disabled={patch.isPending} onClick={() => patch.mutate({ status: "open" })}>
            Open
          </button>
        )}
        {s.status !== "empty" ? (
          <button className="text-teal" disabled={patch.isPending} onClick={() => confirm(`Mark spool #${s.id} empty?`) && patch.mutate({ status: "empty" })}>
            Empty
          </button>
        ) : (
          <button className="text-teal" disabled={patch.isPending} onClick={() => patch.mutate({ status: "open" })}>
            Not empty
          </button>
        )}
        {s.plates === 0 && (
          <button className="text-bad" disabled={remove.isPending} onClick={() => confirm(`Remove spool #${s.id}? Use this for one added by mistake.`) && remove.mutate()}>
            Remove
          </button>
        )}
      </span>
    </li>
  );
}
