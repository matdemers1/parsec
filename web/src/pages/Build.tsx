import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useMemo, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { Spinner } from "../components/bits.tsx";
import { api, ApiError, type StepsReport } from "../lib/api.ts";
import { pct } from "../lib/format.ts";
import { useSession } from "../lib/session.tsx";
import { useToast } from "../lib/toast.tsx";

/**
 * Assembly (PARSEC-REQ-007/008). Pieces are glued, so each step is dry-fit first, then glued. The owner builds from
 * the booklet page shown here; visitors see only the progress, never the page images.
 */
export default function Build() {
  const { owner } = useSession();
  const [params, setParams] = useSearchParams();
  const q = useQuery({ queryKey: ["steps"], queryFn: () => api<StepsReport>("/api/steps") });
  const pages = useMemo(() => [...new Set(q.data?.steps.map((s) => s.page) ?? [])], [q.data]);
  const firstOpen = q.data?.steps.find((s) => !s.gluedAt)?.page ?? pages[0];
  const page = Number(params.get("page")) || firstOpen;
  const [jump, setJump] = useState("");
  useEffect(() => {
    window.scrollTo({ top: 0 });
  }, [page]);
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
      {!owner ? (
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
              <StepRow key={s.step} s={s} buildable={s.step <= r.buildableTo} />
            ))}
          </div>
          <img src={`/files/booklet/page/${page}.webp`} alt={`Booklet page ${page}`} className="w-full rounded-xl border border-line bg-white" />
        </>
      )}
    </div>
  );
}

function StepRow({ s, buildable }: { s: StepsReport["steps"][number]; buildable: boolean }) {
  const qc = useQueryClient();
  const toast = useToast();
  const act = useMutation({
    mutationFn: async (action: "dryfit" | "glued" | "clear") => {
      try {
        await api(`/api/steps/${s.step}/${action}`, { method: "POST", json: {} });
      } catch (e) {
        if (e instanceof ApiError && e.status === 409 && action === "glued") {
          if (!confirm(`Step ${s.step} was never dry-fit. Glue it anyway? Glue is permanent.`)) return;
          await api(`/api/steps/${s.step}/glued`, { method: "POST", json: { confirm: true } });
        } else throw e;
      }
    },
    onSuccess: () => void qc.invalidateQueries({ queryKey: ["steps"] }),
    onError: (e) => toast({ text: (e as Error).message, tone: "bad" }),
  });
  const state = s.gluedAt ? "glued" : s.dryfitAt ? "dry-fit" : buildable ? "ready" : "waiting on parts";
  return (
    <div className="card flex flex-wrap items-center gap-3 p-3">
      <span className="font-display text-2xl font-bold tabular">{s.step}</span>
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
