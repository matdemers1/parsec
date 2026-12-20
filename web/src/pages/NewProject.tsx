import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type DragEvent,
  type ReactNode,
} from "react";
import { Link, Navigate, useNavigate, useSearchParams } from "react-router-dom";
import type { ProjectInfo } from "../lib/api.ts";
import { Bar, Loading, Spinner } from "../components/bits.tsx";
import { Icon } from "../components/Layout.tsx";
import { PlateSketch } from "../components/PlateSketch.tsx";
import { PageHead, Panel, Segmented } from "../components/ui.tsx";
import {
  api,
  MATERIALS,
  type Filament,
  type ImportPlan,
  type Material,
  type MyPrinter,
} from "../lib/api.ts";
import { hours, int, kg } from "../lib/format.ts";
import { materialLabel, useMaterials } from "../lib/materials.ts";
import { MaterialPicker } from "../components/MaterialPicker.tsx";
import {
  holdFiles,
  nameFromFile,
  peekFiles,
  takeFiles,
} from "../lib/newProject.ts";
import { useProject } from "../lib/project.tsx";
import { useToast } from "../lib/toast.tsx";
import {
  filesFromDrop,
  filesFromInput,
  uploadFile,
  type PickedFile,
} from "../lib/upload.ts";
import { BRAND } from "../lib/brand.ts";
import { useAsk } from "../components/dialog.tsx";

/**
 * The guided New project flow (PARSEC-T-6.7), made for a Bambu Studio 3MF with many pieces in it:
 *  1. Name it (and what it prints in, on which printers): the project is made as a hidden draft.
 *  2. Drop the file in: it uploads, and Parsec reads every piece (orientation, colour, which plate it sat on).
 *  3. Plates: the plates Parsec would make on your printers, worked out as on commit but not saved.
 *  4. Materials: one row per colour the file used, matched to your nearest filament; change a row, its pieces follow.
 * Create commits the import and the project shows up everywhere. Cancel deletes the draft and its upload.
 */

const STEPS = ["Name", "File", "Plates", "Materials"] as const;
type StepName = (typeof STEPS)[number];

function Steps({
  at,
  reached,
  onPick,
}: {
  at: StepName;
  reached: number;
  onPick?: (s: StepName) => void;
}) {
  return (
    <ol
      className="flex flex-wrap items-center gap-2 text-sm"
      aria-label="New project steps"
    >
      {STEPS.map((s, i) => {
        const on = s === at;
        const done = i < STEPS.indexOf(at);
        const can = !!onPick && i > 0 && i <= reached && !on;
        return (
          <li key={s} className="flex items-center gap-2">
            {i > 0 && <span className="h-px w-6 bg-edge-strong" />}
            <button
              type="button"
              disabled={!can}
              onClick={() => can && onPick!(s)}
              className={`flex items-center gap-2 ${can ? "hover:underline" : "cursor-default"}`}
              aria-current={on ? "step" : undefined}
            >
              <span
                className={`grid h-6 w-6 place-items-center rounded-full text-xs font-semibold ${done || on ? "bg-accent-teal text-fg-on-accent" : "border border-edge-strong text-fg-muted"}`}
              >
                {done ? "✓" : i + 1}
              </span>
              <span
                className={
                  on ? "font-semibold" : done ? "text-fg" : "text-fg-muted"
                }
              >
                {s}
              </span>
            </button>
          </li>
        );
      })}
    </ol>
  );
}

const label = "mb-1.5 block text-xs font-medium text-fg-muted";

// ---------- 1. Name ----------

/** /projects/new: name the project. A file dropped on the Projects page waits here and names it. */
export function NewProjectStart() {
  const nav = useNavigate();
  const toast = useToast();
  const held = peekFiles();
  const printers = useQuery({
    queryKey: ["printers"],
    queryFn: () => api<MyPrinter[]>("/api/printers"),
  });
  const [name, setName] = useState(
    held.length === 1 ? nameFromFile(held[0].path) : "",
  );
  const [material, setMaterial] = useState<Material>("pla-basic");
  const [picked, setPicked] = useState<number[] | null>(null);
  const [due, setDue] = useState("");
  const [visibility, setVisibility] = useState<"private" | "public">("private");
  // Yours, and ones shared with you to print on (PARSEC-P-19); yours are picked to start with.
  const usable = (printers.data ?? []).filter((p) => p.access !== "watch");
  const ids =
    picked ?? usable.filter((p) => p.access === "owner").map((p) => p.id);
  const create = useMutation({
    mutationFn: () =>
      api<{ slug: string }>("/api/projects", {
        method: "POST",
        json: {
          name,
          public: visibility === "public",
          printerIds: ids,
          material,
          dueDate: due || null,
          setup: true,
        },
      }),
    onSuccess: (r) => nav(`/p/${r.slug}/setup`),
    onError: (e) => toast({ text: (e as Error).message, tone: "bad" }),
  });
  return (
    <div className="max-w-3xl space-y-5">
      <Steps at="Name" reached={0} />
      <PageHead
        title="New project"
        sub="Name it, drop in a Bambu Studio 3MF (or STLs), check the plates and colours, then create it. Nothing shows up anywhere until you do."
      />
      {held.length > 0 && (
        <p className="flex items-center gap-2 rounded-lg border border-edge bg-surface-raised px-3 py-2 text-sm">
          <Icon name="import" className="h-4 w-4 text-accent-teal" />
          <span className="min-w-0 truncate">
            {held.length === 1 ? held[0].path : `${held.length} files`} ready to
            go in next
          </span>
        </p>
      )}
      <Panel>
        <form
          className="space-y-4 p-5"
          onSubmit={(e) => {
            e.preventDefault();
            if (name.trim()) create.mutate();
          }}
        >
          <label className="block">
            <span className={label}>Name</span>
            <input
              className="input"
              placeholder="e.g. Desk organiser"
              value={name}
              maxLength={80}
              onChange={(e) => setName(e.target.value)}
              autoFocus
            />
          </label>
          <div>
            <span className={label}>Material</span>
            <Segmented
              label="Material"
              options={[...MATERIALS.map((m) => ({ id: m.id, label: m.name })), { id: "other", label: "Other filament…" }]}
              value={MATERIALS.some((m) => m.id === material) ? material : "other"}
              onChange={(v) => setMaterial(v === "other" ? (MATERIALS.some((m) => m.id === material) ? "bambu-pla-matte" : material) : v)}
            />
            {!MATERIALS.some((m) => m.id === material) && (
              <div className="mt-2">
                <MaterialPicker value={material} onChange={(id) => setMaterial(id)} label="Other filament" />
              </div>
            )}
            <p className="mt-1.5 text-xs text-fg-muted">
              {MATERIALS.some((m) => m.id === material)
                ? "The file's colours are matched to your nearest filament in this material."
                : "The file's colours become colours of yours in this filament, named after the nearest PLA colour."}
            </p>
          </div>
          <div>
            <span className={label}>Prints on</span>
            {printers.data && usable.length === 0 ? (
              <p className="text-sm text-fg-muted">
                No printers yet:{" "}
                <Link className="text-accent-teal" to="/printers">
                  add one
                </Link>{" "}
                first, so {BRAND.name} can lay out the plates.
              </p>
            ) : (
              <div className="flex flex-wrap gap-2">
                {usable.map((p) => {
                  const on = ids.includes(p.id);
                  return (
                    <button
                      key={p.id}
                      type="button"
                      aria-pressed={on}
                      onClick={() =>
                        setPicked(
                          on ? ids.filter((x) => x !== p.id) : [...ids, p.id],
                        )
                      }
                      className={`flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-sm font-medium ${on ? "border-accent-teal bg-accent-teal/10 text-fg" : "border-edge text-fg-muted hover:text-fg"}`}
                    >
                      {on && (
                        <Icon
                          name="check"
                          className="h-3.5 w-3.5 text-accent-teal"
                        />
                      )}
                      {p.name}
                      {p.access !== "owner" && (
                        <span className="text-xs font-normal text-fg-muted">
                          {p.owner}'s
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
            )}
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <label className="block">
              <span className={label}>Due date (optional)</span>
              <input
                type="date"
                className="input font-mono"
                value={due}
                onChange={(e) => setDue(e.target.value)}
              />
            </label>
            <div>
              <span className={label}>Who can see it</span>
              <Segmented
                label="Who can see it"
                options={[
                  { id: "private", label: "Only members" },
                  { id: "public", label: "Public page" },
                ]}
                value={visibility}
                onChange={setVisibility}
              />
            </div>
          </div>
          <div className="flex justify-end gap-2 pt-1">
            <button
              type="button"
              className="btn-ghost"
              onClick={() => {
                holdFiles([]);
                nav("/projects");
              }}
            >
              Cancel
            </button>
            <button
              className="btn-primary"
              disabled={!name.trim() || create.isPending}
            >
              Next: {held.length ? "read the file" : "add a file"}
            </button>
          </div>
        </form>
      </Panel>
    </div>
  );
}

// ---------- 2–4: the setup page ----------

interface DraftPart {
  elem: string;
  name: string;
  section: string;
  qty: number;
  filament: string | null;
  slicing: "slicing" | "done" | "failed" | "none";
  needsSplit: boolean;
  sourceColour: string | null;
}
interface Draft {
  id: number;
  status: string;
  warnings: string[];
  parts: DraftPart[];
}

/** /p/<slug>/setup: the file, plates and materials steps of a project still being set up. */
export default function ProjectSetup() {
  const { confirm } = useAsk();
  const { base, info, isOwner, missing } = useProject();
  const nav = useNavigate();
  const qc = useQueryClient();
  const toast = useToast();
  const [params, setParams] = useSearchParams();
  const drafts = useQuery({
    queryKey: [base, "imports"],
    queryFn: () => api<{ id: number; parts: number }[]>(`${base}/imports`),
    enabled: !!info?.setup,
  });
  const importId = drafts.data?.[0]?.id ?? null;
  const asked = params.get("step") as StepName | null;
  const step: StepName = !importId
    ? "File"
    : asked === "Materials" || asked === "Plates"
      ? asked
      : asked === "File"
        ? "File"
        : "Plates";
  const go = (s: StepName) =>
    setParams(s === "Plates" ? {} : { step: s }, { replace: false });
  const cancel = useMutation({
    mutationFn: () => api(`${base}/setup`, { method: "DELETE" }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ["projects-setup"] });
      nav("/projects");
    },
    onError: (e) => toast({ text: (e as Error).message, tone: "bad" }),
  });

  if (missing)
    return (
      <p className="text-sm text-fg-muted">
        No such project. It may have been cancelled.
      </p>
    );
  if (!info) return <Spinner />;
  // Already created (Create was pressed, or an old link): back to the list.
  if (!info.setup) return <Navigate to="/projects" replace />;
  if (!isOwner)
    return (
      <p className="text-sm text-fg-muted">
        Only the owner can finish setting up {info.name}.
      </p>
    );
  if (!drafts.data) return <Loading q={drafts} what="the upload" />;

  const reached = importId ? 3 : 1;
  const cancelButton = (
    <button
      className="btn-ghost"
      disabled={cancel.isPending}
      onClick={async () =>
        (await confirm({ title: `Cancel ${info.name}?`, body: "The project and its upload are deleted. This can't be undone.", action: "Delete project", cancel: "Keep it", bad: true })) && cancel.mutate()
      }
    >
      Cancel project
    </button>
  );
  return (
    <div className="space-y-5">
      <Steps at={step} reached={reached} onPick={go} />
      <PageHead
        title={info.name}
        sub={`${info.materialName} · ${info.printers.map((p) => p.name).join(", ") || "no printers yet"} · being set up`}
      >
        {cancelButton}
      </PageHead>
      {step === "File" && (
        <FileStep
          base={base}
          replacing={importId}
          onRead={() => go("Plates")}
        />
      )}
      {step === "Plates" && importId && (
        <PlatesStep
          base={base}
          importId={importId}
          onBack={() => go("File")}
          onNext={() => go("Materials")}
        />
      )}
      {step === "Materials" && importId && (
        <MaterialsStep
          base={base}
          importId={importId}
          material={info.material}
          onBack={() => go("Plates")}
        />
      )}
    </div>
  );
}

/**
 * The project is created: say so in the cache at once. Otherwise the project page reads the cached draft before the
 * refetch lands and sends you back here.
 */
function markCreated(qc: ReturnType<typeof useQueryClient>, base: string) {
  qc.setQueryData<ProjectInfo>([base, "project"], (old) => (old ? { ...old, setup: false } : old));
  void qc.invalidateQueries({ queryKey: ["projects-setup"] });
}

// ---------- 2. File ----------

type Row = PickedFile & {
  sent: number;
  state: "waiting" | "sending" | "done" | "failed";
  error?: string;
};

function FileStep({
  base,
  replacing,
  onRead,
}: {
  base: string;
  replacing: number | null;
  onRead: () => void;
}) {
  const qc = useQueryClient();
  const nav = useNavigate();
  const toast = useToast();
  const { slug } = useProject();
  const [rows, setRows] = useState<Row[]>([]);
  const [phase, setPhase] = useState<"pick" | "upload" | "read">("pick");
  const [over, setOver] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const started = useRef(false);

  const go = async (picked: PickedFile[]) => {
    if (!picked.length)
      return toast({
        text: "No .3mf, .stl, .zip or .csv files in that",
        tone: "bad",
      });
    const list: Row[] = picked.map((p) => ({
      ...p,
      sent: 0,
      state: "waiting",
    }));
    setRows(list);
    setPhase("upload");
    const patch = (path: string, p: Partial<Row>) =>
      setRows((rs) => rs.map((r) => (r.path === path ? { ...r, ...p } : r)));
    const stored: string[] = [];
    for (const r of list) {
      patch(r.path, { state: "sending" });
      try {
        const res = await uploadFile(base, r, (sent) =>
          patch(r.path, { sent }),
        );
        patch(r.path, { state: "done", sent: r.file.size });
        stored.push(res.path);
      } catch (e) {
        patch(r.path, { state: "failed", error: (e as Error).message });
      }
    }
    if (stored.length < list.length) {
      setPhase("pick");
      return toast({
        text: "The upload didn't finish: drop the file again to carry on where it stopped",
        tone: "bad",
      });
    }
    setPhase("read");
    try {
      // Another file replaces the one read before.
      if (replacing)
        await api(`${base}/imports/${replacing}/discard`, { method: "POST" });
      await api(`${base}/imports`, {
        method: "POST",
        json: { paths: [...new Set(stored)] },
      });
      await qc.invalidateQueries({ queryKey: [base, "imports"] });
      onRead();
    } catch (e) {
      setPhase("pick");
      toast({ text: (e as Error).message, tone: "bad" });
    }
  };

  // A file dropped on the Projects page goes straight in.
  useEffect(() => {
    if (started.current) return;
    started.current = true;
    const held = takeFiles();
    if (held.length) void go(held);
  }, []);

  const skip = useMutation({
    mutationFn: () => api(`${base}/setup/finish`, { method: "POST", json: {} }),
    onSuccess: () => {
      markCreated(qc, base);
      void qc.invalidateQueries();
      nav(`/p/${slug}/import`);
    },
    onError: (e) => toast({ text: (e as Error).message, tone: "bad" }),
  });

  const total = rows.reduce((a, r) => a + r.file.size, 0);
  const sent = rows.reduce((a, r) => a + r.sent, 0);
  if (phase !== "pick")
    return (
      <Panel>
        <div className="space-y-3 p-6">
          <div className="flex items-center justify-between gap-3 text-sm">
            <span className="font-medium">
              {phase === "upload"
                ? `Uploading ${rows.length === 1 ? rows[0].path : `${rows.length} files`}…`
                : "Reading the pieces, their colours and plates…"}
            </span>
            <span className="tabular text-xs text-fg-muted">
              {phase === "upload"
                ? `${(sent / 2 ** 20).toFixed(1)} / ${(total / 2 ** 20).toFixed(1)} MB`
                : "a big 3MF takes up to a minute"}
            </span>
          </div>
          <Bar
            value={phase === "upload" ? sent : 1}
            of={phase === "upload" ? Math.max(total, 1) : 1}
            className={phase === "read" ? "animate-pulse" : ""}
          />
          <p className="text-xs text-fg-muted">
            Keep this page open. If it reloads mid-upload, drop the same file
            again: it carries on where it stopped.
          </p>
        </div>
      </Panel>
    );
  const onDrop = async (e: DragEvent) => {
    e.preventDefault();
    setOver(false);
    void go(await filesFromDrop(e.dataTransfer));
  };
  return (
    <div className="space-y-3">
      <div
        onDragOver={(e) => {
          e.preventDefault();
          setOver(true);
        }}
        onDragLeave={() => setOver(false)}
        onDrop={onDrop}
        className={`card flex flex-col items-center gap-3 border-2 border-dashed p-10 text-center ${over ? "border-accent-teal bg-accent-teal/5" : ""}`}
      >
        <Icon name="import" className="h-8 w-8 text-fg-muted" />
        <div className="text-base font-semibold">
          {replacing
            ? "Drop another file to use instead"
            : "Drop the Bambu Studio 3MF here"}
        </div>
        <p className="max-w-md text-sm text-fg-muted">
          Every piece comes in the way the designer laid it on the plate, with
          its colour, supports and which plate it was on. STLs or a zip work
          too.
        </p>
        <button className="btn-primary" onClick={() => input.current?.click()}>
          Choose a file
        </button>
        <input
          ref={input}
          type="file"
          className="hidden"
          multiple
          accept=".3mf,.stl,.zip,.csv"
          onChange={(e) =>
            e.target.files && void go(filesFromInput(e.target.files))
          }
        />
      </div>
      <p className="text-center text-sm text-fg-muted">
        {replacing ? (
          <button className="btn-quiet btn-sm" onClick={onRead}>
            Keep the file you already read
          </button>
        ) : (
          <>
            No file yet?{" "}
            <button
              className="text-accent-teal"
              disabled={skip.isPending}
              onClick={() => skip.mutate()}
            >
              Create it empty and import later
            </button>
          </>
        )}
      </p>
    </div>
  );
}

// ---------- 3. Plates ----------

function useDraft(base: string, importId: number) {
  return useQuery({
    queryKey: [base, "import", String(importId)],
    queryFn: () => api<Draft>(`${base}/imports/${importId}`),
    refetchInterval: (q) =>
      q.state.data?.parts.some((p) => p.slicing === "slicing") ? 4000 : false,
  });
}

function usePlan(base: string, importId: number) {
  return useQuery({
    queryKey: [base, "import-plan", importId],
    queryFn: () => api<ImportPlan>(`${base}/imports/${importId}/plan`),
    // Grams and hours firm up as the parts slice.
    refetchInterval: (q) => ((q.state.data?.slicing ?? 0) > 0 ? 6000 : false),
  });
}

function Totals({ plan, extra }: { plan: ImportPlan; extra?: ReactNode }) {
  const grams = plan.plates.reduce((a, p) => a + p.grams, 0);
  const hrs = plan.plates.reduce((a, p) => a + p.hours, 0);
  const pieces = plan.plates.reduce((a, p) => a + p.pieces, 0);
  const used = new Set(plan.plates.map((p) => p.printerId)).size;
  return (
    <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
      {[
        [
          "Plates",
          int(plan.plates.length),
          `on ${used} printer${used === 1 ? "" : "s"}`,
        ],
        [
          "Pieces",
          int(pieces),
          plan.needsSplit.length
            ? `${plan.needsSplit.length} too big`
            : "all fit",
        ],
        [
          "Filament",
          kg(grams),
          ((n) => `${n} ${n === 1 ? "colour" : "colours"}`)(new Set(plan.plates.map((p) => p.filament.code)).size),
        ],
        [
          "Printing",
          hours(hrs),
          plan.slicing
            ? `≈ · ${plan.slicing} part${plan.slicing === 1 ? "" : "s"} slicing`
            : "sliced",
        ],
      ].map(([k, v, s]) => (
        <div key={k} className="card space-y-0.5 p-3">
          <div className="text-xs text-fg-muted">{k}</div>
          <div className="text-xl font-semibold tabular">{v}</div>
          <div
            className={`text-xs ${s.includes("too big") ? "text-status-bad" : "text-fg-muted"}`}
          >
            {s}
          </div>
        </div>
      ))}
      {extra}
    </div>
  );
}

function PlatesStep({
  base,
  importId,
  onBack,
  onNext,
}: {
  base: string;
  importId: number;
  onBack: () => void;
  onNext: () => void;
}) {
  const draft = useDraft(base, importId);
  const plan = usePlan(base, importId);
  if (!plan.data || !draft.data) return <Loading q={[plan, draft]} what="the plates" />;
  const p = plan.data;
  const d = draft.data;
  const sections = [...new Set(d.parts.map((x) => x.section))];
  const printers = p.printers.filter((pr) =>
    p.plates.some((x) => x.printerId === pr.id),
  );
  return (
    <div className="space-y-5">
      <Totals plan={p} />
      <Notes warnings={d.warnings} plan={p} />
      <Panel title="From the file">
        <p className="px-5 pt-3 text-sm text-fg-muted">
          The file had {sections.length} plate{sections.length === 1 ? "" : "s"}{" "}
          for its own printer. {BRAND.name} keeps them as groups in build order and
          packs the pieces onto your printers: one colour per plate, colour runs
          to save swaps.
        </p>
        <ul className="flex flex-wrap gap-2 p-5">
          {sections.map((s) => {
            const parts = d.parts.filter((x) => x.section === s);
            return (
              <li
                key={s}
                className="rounded-lg border border-edge px-3 py-1.5 text-sm"
              >
                <span className="font-medium">{s}</span>{" "}
                <span className="text-fg-muted">
                  · {int(parts.reduce((a, x) => a + x.qty, 0))} pieces
                </span>
              </li>
            );
          })}
        </ul>
      </Panel>
      <div
        className={`grid gap-5 ${printers.length > 1 ? "xl:grid-cols-2" : ""}`}
      >
        {printers.map((pr) => {
          const plates = p.plates.filter((x) => x.printerId === pr.id);
          return (
            <Panel
              key={pr.id}
              title={`${pr.name} · ${plates.length} plate${plates.length === 1 ? "" : "s"}`}
              right={
                <span className="tabular text-xs text-fg-muted">
                  {hours(plates.reduce((a, x) => a + x.hours, 0))}
                </span>
              }
            >
              <ol className="grid gap-3 p-4 sm:grid-cols-2">
                {plates.map((pl, i) => (
                  <li
                    key={i}
                    className="space-y-2 rounded-lg border border-edge p-2.5"
                  >
                    <PlateSketch
                      bed={pr.bed}
                      exclude={pr.exclude}
                      layout={pl.layout}
                      footprints={p.footprints}
                      scale={p.scale}
                      hex={pl.filament.hex}
                      title={`${pr.name} plate ${i + 1}, ${pl.filament.name}`}
                    />
                    <div className="flex items-center gap-2 text-sm">
                      <span className="tabular text-xs text-fg-muted">
                        #{i + 1}
                      </span>
                      {(pl.filaments ?? [pl.filament]).map((f, k) => (
                        <span
                          key={k}
                          className="-mr-1 h-3 w-3 shrink-0 rounded-full border border-edge"
                          style={{ background: f.hex }}
                        />
                      ))}
                      <span className="ml-1 min-w-0 flex-1 truncate font-medium">
                        {(pl.filaments ?? [pl.filament])
                          .map((f) => f.name)
                          .join(" + ")}
                      </span>
                      <span className="tabular text-xs text-fg-muted">
                        {pl.pieces} pc · {hours(pl.hours)}
                      </span>
                    </div>
                    <div
                      className="truncate text-xs text-fg-muted"
                      title={pl.items
                        .map((x) => `${x.count}× ${x.name}`)
                        .join(", ")}
                    >
                      {pl.items
                        .map(
                          (x) =>
                            `${x.count > 1 ? `${x.count}× ` : ""}${x.name}`,
                        )
                        .join(", ")}
                    </div>
                  </li>
                ))}
              </ol>
            </Panel>
          );
        })}
      </div>
      {p.plates.length === 0 && (
        <p className="text-sm text-fg-muted">
          No plates:{" "}
          {p.printers.length
            ? "nothing fits the printers it prints on."
            : "pick printers for the project first (Settings, once it's created)."}
        </p>
      )}
      <Footer>
        <button className="btn-ghost" onClick={onBack}>
          Use another file
        </button>
        <button className="btn-primary" onClick={onNext}>
          Next: materials
        </button>
      </Footer>
    </div>
  );
}

function Notes({ warnings, plan }: { warnings: string[]; plan: ImportPlan }) {
  if (!warnings.length && !plan.needsSplit.length && !plan.waiting.length)
    return null;
  return (
    <div className="space-y-2">
      {plan.needsSplit.length > 0 && (
        <p className="rounded-lg border border-status-bad/50 bg-status-bad/10 p-3 text-sm">
          Too big for every printer this project uses, so not on any plate:{" "}
          {plan.needsSplit.map((x) => `${x.qty}× ${x.name}`).join(", ")}. Cut
          them in Bambu Studio and import again, or add a bigger printer.
        </p>
      )}
      {plan.waiting.length > 0 && (
        <p className="rounded-lg border border-status-warn/50 bg-status-warn/10 p-3 text-sm">
          Only a paused printer takes{" "}
          {plan.waiting.map((x) => x.name).join(", ")}: they're planned when it
          resumes.
        </p>
      )}
      {warnings.length > 0 && (
        <details className="card p-3 text-sm" open={warnings.length < 4}>
          <summary className="cursor-pointer font-medium text-status-warn">
            {warnings.length} note{warnings.length === 1 ? "" : "s"} from
            reading the file
          </summary>
          <ul className="mt-2 list-disc space-y-1 pl-5 text-fg-muted">
            {warnings.map((w, i) => (
              <li key={i}>{w}</li>
            ))}
          </ul>
        </details>
      )}
    </div>
  );
}

function Footer({ children }: { children: ReactNode }) {
  return (
    <div className="sticky bottom-0 -mx-1 flex justify-end gap-2 border-t border-edge bg-surface-canvas/95 px-1 py-3 backdrop-blur">
      {children}
    </div>
  );
}

// ---------- 4. Materials ----------

function FilamentPick({
  value,
  filaments,
  onChange,
  label: aria,
}: {
  value: string | null;
  filaments: Filament[];
  onChange: (code: string) => void;
  label: string;
}) {
  const f = filaments.find((x) => x.code === value);
  return (
    <span className="flex min-w-0 items-center gap-2">
      <span
        className="h-5 w-5 shrink-0 rounded-md border border-edge"
        style={{ background: f?.hex ?? "transparent" }}
      />
      <select
        className="input input-sm min-w-0"
        aria-label={aria}
        value={value ?? ""}
        onChange={(e) => onChange(e.target.value)}
      >
        {!f && <option value="">Pick a filament…</option>}
        {filaments.map((x) => (
          <option key={x.code} value={x.code}>
            {x.name}
          </option>
        ))}
      </select>
    </span>
  );
}

function MaterialsStep({
  base,
  importId,
  material,
  onBack,
}: {
  base: string;
  importId: number;
  material: Material;
  onBack: () => void;
}) {
  const nav = useNavigate();
  const qc = useQueryClient();
  const toast = useToast();
  const draft = useDraft(base, importId);
  const plan = usePlan(base, importId);
  const filaments = useQuery({
    queryKey: [base, "filaments", material],
    queryFn: () =>
      api<{ filaments: Filament[] }>(`${base}/colours`).then(
        (r) => r.filaments,
      ),
    staleTime: Infinity,
  });
  const [open, setOpen] = useState<string | null>(null);
  const refresh = () => {
    void qc.invalidateQueries({ queryKey: [base, "import", String(importId)] });
    void qc.invalidateQueries({ queryKey: [base, "import-plan", importId] });
  };
  const onError = (e: unknown) =>
    toast({ text: (e as Error).message, tone: "bad" });
  const setMany = useMutation({
    mutationFn: ({ code, elems }: { code: string; elems: string[] }) =>
      api(`${base}/materials`, { method: "PUT", json: { code, elems } }),
    onSuccess: refresh,
    onError,
  });
  const create = useMutation({
    mutationFn: () =>
      api<{ plates: number }>(`${base}/setup/finish`, {
        method: "POST",
        json: { importId },
      }),
    onSuccess: (r) => {
      toast({ text: `Created, with ${r.plates} plate${r.plates === 1 ? "" : "s"} queued`, tone: "good" });
      // The draft is committed now: its preview would only answer 409.
      qc.removeQueries({ queryKey: [base, "import-plan", importId] });
      qc.removeQueries({ queryKey: [base, "import", String(importId)] });
      markCreated(qc, base);
      void qc.invalidateQueries();
      nav("/projects");
    },
    onError,
  });
  // One row per colour the file used; parts with no colour in the file share a row.
  const groups = useMemo(() => {
    const m = new Map<string, DraftPart[]>();
    for (const p of draft.data?.parts ?? [])
      m.set(p.sourceColour ?? "", [...(m.get(p.sourceColour ?? "") ?? []), p]);
    return [...m.entries()].sort(
      (a, b) =>
        b[1].reduce((s, p) => s + p.qty, 0) -
        a[1].reduce((s, p) => s + p.qty, 0),
    );
  }, [draft.data]);
  const materials = useMaterials();
  if (!draft.data || !filaments.data) return <Loading q={[draft, filaments]} what="the colours" />;
  const fil = filaments.data;
  const name = (code: string | null) =>
    fil.find((f) => f.code === code)?.name ?? "—";
  return (
    <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,1fr)_300px]">
      <div className="min-w-0 space-y-4">
        <Panel
          title="Colours in the file"
          right={
            <span className="text-xs text-fg-muted">
              {materialLabel(material, materials.list)}
            </span>
          }
        >
          <p className="px-5 pt-3 text-sm text-fg-muted">
            Each colour the designer used, matched to your nearest filament.
            Change one and every piece in it follows; open a row to change
            single pieces.
          </p>
          <ul className="divide-y divide-edge">
            {groups.map(([colour, parts]) => {
              const codes = [...new Set(parts.map((p) => p.filament))];
              const mixed = codes.length > 1;
              const pieces = parts.reduce((a, p) => a + p.qty, 0);
              const isOpen = open === colour;
              return (
                <li key={colour || "none"} className="px-5 py-3">
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
                    <span
                      className="h-8 w-8 shrink-0 rounded-lg border border-edge"
                      style={{
                        background:
                          colour ||
                          "repeating-linear-gradient(45deg, transparent 0 4px, rgb(var(--border-default)) 4px 6px)",
                      }}
                      title={colour || "No colour in the file"}
                    />
                    <div className="min-w-[9rem] flex-1">
                      <div className="font-medium">
                        {colour ? (
                          <span className="font-mono">{colour}</span>
                        ) : (
                          "No colour in the file"
                        )}
                      </div>
                      <div className="text-xs text-fg-muted">
                        {int(pieces)} piece{pieces === 1 ? "" : "s"} ·{" "}
                        {parts.length} part{parts.length === 1 ? "" : "s"}
                        {mixed && " · mixed"}
                      </div>
                    </div>
                    <div className="w-full min-w-0 sm:w-64">
                      <FilamentPick
                        value={mixed ? null : codes[0]}
                        filaments={fil}
                        label={`Filament for ${colour || "pieces with no colour"}`}
                        onChange={(code) =>
                          code &&
                          setMany.mutate({
                            code,
                            elems: parts.map((p) => p.elem),
                          })
                        }
                      />
                    </div>
                    <button
                      className="btn-ghost btn-sm"
                      aria-expanded={isOpen}
                      onClick={() => setOpen(isOpen ? null : colour)}
                    >
                      {isOpen ? "Hide pieces" : "Pieces"}
                    </button>
                  </div>
                  {isOpen && (
                    <ul className="mt-3 space-y-2 border-l-2 border-edge pl-4">
                      {parts.map((p) => (
                        <li
                          key={p.elem}
                          className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm"
                        >
                          <span className="min-w-[10rem] flex-1 truncate">
                            {p.qty > 1 && (
                              <span className="tabular text-xs text-fg-muted">
                                {p.qty}×{" "}
                              </span>
                            )}
                            {p.name}{" "}
                            <span className="text-xs text-fg-muted">
                              · {p.section}
                            </span>
                          </span>
                          <span className="w-full min-w-0 sm:w-56">
                            <FilamentPick
                              value={p.filament}
                              filaments={fil}
                              label={`Filament for ${p.name}`}
                              onChange={(code) =>
                                code &&
                                setMany.mutate({ code, elems: [p.elem] })
                              }
                            />
                          </span>
                        </li>
                      ))}
                    </ul>
                  )}
                </li>
              );
            })}
          </ul>
        </Panel>
      </div>
      <aside className="space-y-3 lg:sticky lg:top-4">
        <Panel title="What it'll print">
          {plan.data ? (
            <div className="space-y-3 p-4 text-sm">
              <div className="flex justify-between">
                <span className="text-fg-muted">Plates</span>
                <span className="tabular">{plan.data.plates.length}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-fg-muted">Filament</span>
                <span className="tabular">
                  {kg(plan.data.plates.reduce((a, p) => a + p.grams, 0))}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-fg-muted">Printing</span>
                <span className="tabular">
                  {hours(plan.data.plates.reduce((a, p) => a + p.hours, 0))}
                </span>
              </div>
              <ul className="space-y-1.5 border-t border-edge pt-3">
                {[
                  ...new Map(
                    plan.data.plates.map((p) => [p.filament.code, p.filament]),
                  ).values(),
                ].map((f) => {
                  const mine = plan.data!.plates.filter(
                    (p) => p.filament.code === f.code,
                  );
                  return (
                    <li key={f.code} className="flex items-center gap-2">
                      <span
                        className="h-3 w-3 shrink-0 rounded-full border border-edge"
                        style={{ background: f.hex }}
                      />
                      <span className="min-w-0 flex-1 truncate">
                        {name(f.code)}
                      </span>
                      <span className="tabular text-xs text-fg-muted">
                        {mine.length} pl ·{" "}
                        {kg(mine.reduce((a, p) => a + p.grams, 0))}
                      </span>
                    </li>
                  );
                })}
              </ul>
              {plan.data.slicing > 0 && (
                <p className="text-xs text-fg-muted">
                  {plan.data.slicing} parts still slicing: grams and hours firm
                  up.
                </p>
              )}
            </div>
          ) : (
            <Spinner />
          )}
        </Panel>
      </aside>
      <div className="lg:col-span-2">
        <Footer>
          <button className="btn-ghost" onClick={onBack}>
            Back to plates
          </button>
          <button
            className="btn-primary"
            disabled={create.isPending || setMany.isPending}
            onClick={() => create.mutate()}
          >
            {create.isPending ? "Creating…" : "Create project"}
          </button>
        </Footer>
      </div>
    </div>
  );
}
