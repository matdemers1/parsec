import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useMemo, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { Spinner } from "../components/bits.tsx";
import { api, ApiError, type StepsReport } from "../lib/api.ts";
import { pct } from "../lib/format.ts";
import { useProject } from "../lib/project.tsx";
import { useToast } from "../lib/toast.tsx";

/**
 * Assembly (PARSEC-REQ-007/008). Pieces are glued, so each step is dry-fit first, then glued. The canEdit builds from
 * the booklet page shown here; visitors see only the progress, never the page images.
 */
export default function Build() {
  const { canEdit, base, info, falcon } = useProject();
  const [params, setParams] = useSearchParams();
  const q = useQuery({ queryKey: [base, "steps"], queryFn: () => api<StepsReport>(`${base}/steps`) });
  const pages = useMemo(() => [...new Set(q.data?.steps.map((s) => s.page) ?? [])], [q.data]);
  const firstOpen = q.data?.steps.find((s) => !s.gluedAt)?.page ?? pages[0];
  const page = Number(params.get("page")) || firstOpen;
  const [jump, setJump] = useState("");
  const [focus, setFocus] = useState<number | null>(null);
  useEffect(() => {
    window.scrollTo({ top: 0 });
  }, [page]);
  if (info && !falcon) return <p className="text-sm text-muted">This project has no booklet steps.</p>;
  if (!q.data) return <Spinner />;
  const r = q.data;
  const idx = pages.indexOf(page);
  const go = (p: number | undefined) => p && setParams({ page: String(p) });
  const onPage = r.steps.filter((s) => s.page === page);
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-2">
        <h1 className="font-display text-3xl font-bold">Assembly</h1>
        <div className="text-sm text-muted tabular">
          {pct((100 * r.glued) / r.total)} glued · {r.dryfit} dry-fit · buildable to step {r.buildableTo}
          {r.blockedAtPage && <> (waiting on parts for p.{r.blockedAtPage})</>}
        </div>
      </div>
      <StepStrip r={r} page={page} onPick={(p) => go(p)} />
      {!canEdit ? (
        <p className="card p-4 text-sm text-muted">Glued steps fill in above as the model comes together. Step-by-step pages are for the builder only.</p>
      ) : (
        <>
          <div className="flex flex-wrap items-center gap-2">
            <button className="btn-ghost" disabled={idx <= 0} onClick={() => go(pages[idx - 1])}>
              ← Page
            </button>
            <span className="px-2 font-mono text-sm">p.{page}</span>
            <button className="btn-ghost" disabled={idx >= pages.length - 1} onClick={() => go(pages[idx + 1])}>
              Page →
            </button>
            <form
              className="ml-auto flex gap-2"
              onSubmit={(e) => {
                e.preventDefault();
                go(r.steps.find((s) => s.step === Number(jump))?.page);
                setJump("");
              }}
            >
              <input className="input w-28" inputMode="numeric" placeholder="Step #" value={jump} onChange={(e) => setJump(e.target.value)} />
              <button className="btn-ghost">Go</button>
            </form>
          </div>
          <div className="space-y-2">
            {onPage.map((s) => (
              <StepRow key={s.step} s={s} buildable={s.step <= r.buildableTo} focused={focus === s.step} onFocus={() => setFocus(s.step)} />
            ))}
          </div>
          <PageImage page={page} steps={onPage} buildableTo={r.buildableTo} focus={focus} onPick={setFocus} />
        </>
      )}
    </div>
  );
}

/** PDF page size in points; step positions come from the booklet's own text boxes. */
const PAGE_W = 1184.88;
const PAGE_H = 807.874;

/** The booklet page with a ring on each step number, coloured by its state. */
function PageImage({ page, steps, buildableTo, focus, onPick }: { page: number; steps: StepsReport["steps"]; buildableTo: number; focus: number | null; onPick: (step: number) => void }) {
  const { files } = useProject();
  return (
    <div className="relative" id="booklet-page">
      <img src={`${files}/booklet/page/${page}.webp`} alt={`Booklet page ${page}`} className="block w-full rounded-xl border border-line bg-white" />
      {steps.map((s) =>
        s.x === null || s.y === null ? null : (
          <button
            key={s.step}
            aria-label={`Step ${s.step}`}
            onClick={() => {
              onPick(s.step);
              document.getElementById(`step-${s.step}`)?.scrollIntoView({ behavior: "smooth", block: "center" });
            }}
            className={`absolute -translate-x-[18%] -translate-y-[12%] rounded-lg border-[3px] ${focus === s.step ? "animate-pulse" : ""} ${s.gluedAt ? "border-good" : s.dryfitAt ? "border-ginger" : s.step <= buildableTo ? "border-teal" : "border-muted/60"}`}
            style={{ left: `${(100 * s.x) / PAGE_W}%`, top: `${(100 * s.y) / PAGE_H}%`, width: "4.2%", height: "6%" }}
          />
        ),
      )}
    </div>
  );
}

function StepRow({ s, buildable, focused, onFocus }: { s: StepsReport["steps"][number]; buildable: boolean; focused: boolean; onFocus: () => void }) {
  const { base } = useProject();
  const qc = useQueryClient();
  const toast = useToast();
  const act = useMutation({
    mutationFn: async (action: "dryfit" | "glued" | "clear") => {
      try {
        await api(`${base}/steps/${s.step}/${action}`, { method: "POST", json: {} });
      } catch (e) {
        if (e instanceof ApiError && e.status === 409 && action === "glued") {
          if (!confirm(`Step ${s.step} was never dry-fit. Glue it anyway? Glue is permanent.`)) return;
          await api(`${base}/steps/${s.step}/glued`, { method: "POST", json: { confirm: true } });
        } else throw e;
      }
    },
    onSuccess: () => void qc.invalidateQueries({ queryKey: [base, "steps"] }),
    onError: (e) => toast({ text: (e as Error).message, tone: "bad" }),
  });
  const state = s.gluedAt ? "glued" : s.dryfitAt ? "dry-fit" : buildable ? "ready" : "waiting on parts";
  return (
    <div id={`step-${s.step}`} className={`card flex flex-wrap items-center gap-3 p-3 ${focused ? "ring-2 ring-ginger" : ""}`}>
      <button
        className="font-display text-2xl font-bold tabular hover:text-ginger"
        title="Show on the page"
        onClick={() => {
          onFocus();
          document.getElementById("booklet-page")?.scrollIntoView({ behavior: "smooth", block: "start" });
        }}
      >
        {s.step}
      </button>
      <span className={`chip ${s.gluedAt ? "border-good/50 text-good" : s.dryfitAt ? "border-ginger/50 text-ginger" : buildable ? "border-teal/50 text-teal" : ""}`}>{state}</span>
      <div className="ml-auto flex gap-2">
        {!s.gluedAt && !s.dryfitAt && (
          <button className="btn-ghost" disabled={act.isPending} onClick={() => act.mutate("dryfit")}>
            Dry-fit
          </button>
        )}
        {!s.gluedAt && (
          <button className="btn-good" disabled={act.isPending} onClick={() => act.mutate("glued")}>
            Glued
          </button>
        )}
        {(s.gluedAt || s.dryfitAt) && (
          <button className="btn-ghost text-sm" disabled={act.isPending} onClick={() => confirm(`Clear step ${s.step}?`) && act.mutate("clear")}>
            Clear
          </button>
        )}
      </div>
    </div>
  );
}

function StepStrip({ r, page, onPick }: { r: StepsReport; page: number; onPick: (page: number) => void }) {
  return (
    <div className="card p-3">
      <div className="flex flex-wrap gap-px sm:gap-[2px]" role="img" aria-label={`${r.glued} of ${r.total} steps glued`}>
        {r.steps.map((s) => (
          <button
            key={s.step}
            title={`Step ${s.step} · p.${s.page}`}
            onClick={() => onPick(s.page)}
            className={`h-1.5 w-1.5 rounded-[1px] sm:h-2.5 sm:w-2.5 sm:rounded-[2px] ${s.page === page ? "ring-1 ring-ink" : ""} ${s.gluedAt ? "bg-good" : s.dryfitAt ? "bg-ginger" : s.step <= r.buildableTo ? "bg-teal/50" : "bg-line"}`}
          />
        ))}
      </div>
      <div className="mt-2 flex flex-wrap gap-3 text-xs text-muted">
        <span><i className="mr-1 inline-block h-2 w-2 rounded-sm bg-good" />glued</span>
        <span><i className="mr-1 inline-block h-2 w-2 rounded-sm bg-ginger" />dry-fit</span>
        <span><i className="mr-1 inline-block h-2 w-2 rounded-sm bg-teal/50" />parts printed</span>
        <span><i className="mr-1 inline-block h-2 w-2 rounded-sm bg-line" />waiting on parts</span>
      </div>
    </div>
  );
}
