import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useMemo, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { stepPlates } from "../../../../src/shared/stepPlates.ts";
import { Loading } from "../../components/bits.tsx";
import { useAsk } from "../../components/dialog.tsx";
import { Icon } from "../../components/icons.tsx";
import { SearchField } from "../../components/ui.tsx";
import { api, ApiError, type Board, type StepsReport } from "../../lib/api.ts";
import { int } from "../../lib/format.ts";
import { usePlates, usePlateWords } from "../../lib/plates.ts";
import { useProject } from "../../lib/project.tsx";
import { useLit, useRoadPlates } from "../../lib/road.ts";
import { useToast } from "../../lib/toast.tsx";
import { Rows } from "./Plates.tsx";

/**
 * Building from the instruction booklet (PARSEC-REQ-007/008, PARSEC-T-41.4): the plates that hold up the next page, the
 * page itself with its steps to tick off, and the whole booklet at a glance. Pages show to people who can edit; visitors
 * see only how far it is.
 */

type Step = StepsReport["steps"][number];
/** PDF page size in points; step positions come from the booklet's own text boxes. */
const PAGE_W = 1184.88;
const PAGE_H = 807.874;

export default function Booklet() {
  const { canEdit, isOwner, base, to } = useProject();
  const nav = useNavigate();
  const [params, setParams] = useSearchParams();
  const q = useQuery({ queryKey: [base, "steps"], queryFn: () => api<StepsReport>(`${base}/steps`) });
  const printed = useQuery({ queryKey: [base, "pages"], queryFn: () => api<{ pages: { page: number; pieces: number; done: number }[] }>(`${base}/progress/pages`) }).data?.pages;
  const board = useQuery({ queryKey: [base, "board"], queryFn: () => api<Board>(`${base}/board`), enabled: canEdit }).data;
  const plates = usePlates(canEdit).data;
  const at = useRoadPlates();
  const words = usePlateWords();
  const [find, setFind] = useState("");
  const pages = useMemo(() => [...new Set(q.data?.steps.map((s) => s.page) ?? [])], [q.data]);
  const coming = useMemo(() => (plates?.printers ?? []).flatMap((p) => [...p.printing, ...p.queued]).sort((a, b) => (at.get(a.id)?.end ?? "9").localeCompare(at.get(b.id)?.end ?? "9")), [plates, at]);
  const blocked = q.data?.blockedAtPage ?? null;
  // The plates that hold up the first page that can't be built yet.
  const holding = useMemo(() => {
    if (!board || blocked === null) return [];
    const steps = board.sections.flatMap((s) => s.steps);
    const takes = stepPlates(steps.map((x) => ({ id: x.id, parts: x.parts.map((p) => ({ elem: p.elem, qty: p.qty, printed: p.reached[0] })) })), coming);
    const ids = new Set(steps.filter((s) => s.page !== null && s.page <= blocked).flatMap((s) => (takes.get(s.id) ?? []).map((p) => p.id)));
    return coming.filter((p) => ids.has(p.id));
  }, [board, coming, blocked]);
  useLit(holding.map((p) => p.id));
  if (!q.data) return <Loading q={q} what="the steps" />;
  const r = q.data;
  const next = r.steps.find((s) => !s.gluedAt);
  const page = pages.includes(Number(params.get("page"))) ? Number(params.get("page")) : (next?.page ?? pages[0]);
  const go = (p?: number) => p && setParams({ page: String(p) }, { replace: true });
  const ready = next && next.step <= r.buildableTo;
  const kinds = blocked === null || !board ? 0 : new Set(board.sections.flatMap((s) => s.steps).filter((s) => s.page === blocked).flatMap((s) => s.parts.filter((p) => p.reached[0] < p.qty).map((p) => p.elem))).size;
  const n = holding.length;
  const more = `${int(n)} more ${n === 1 ? "plate" : "plates"}`;
  const found = r.steps.find((s) => s.step === Number(find));
  return (
    <div className="space-y-5">
      <div className="flex flex-col items-start gap-5 lg:flex-row">
        <div className={`w-full min-w-0 flex-1 ${ready ? "order-1 lg:order-none" : ""}`}>
          <div className="px-3 pb-2 sm:px-4">
            <h2 className="text-xl font-semibold">
              {!next ? "Every step is glued" : ready ? `Ready to build, up to step ${int(r.buildableTo)}` : n ? `${more} and you can ${r.glued || r.dryfit ? "carry on" : "start"} building` : blocked === null ? "Every piece is printed" : `Page ${blocked} is waiting for pieces`}
            </h2>
            <p className="text-sm text-fg-secondary">
              {blocked === null ? "Nothing is waiting for a plate." : ready ? `Page ${blocked} is next. ${n ? `It waits for ${more}.` : "Its pieces aren't printed yet."}` : `Page ${blocked} comes first.${kinds ? ` ${kinds === 1 ? "One kind of piece on it isn't" : `${int(kinds)} kinds of piece on it aren't`} all printed yet.` : ""}`}
            </p>
          </div>
          {n > 0 && (
            <>
              <Rows plates={holding} at={at} words={words} one={(plates?.printers.length ?? 0) < 2} onPick={(p) => nav(to(`/plates/${p.id}`))} printers={plates?.printers ?? []} first={6} />
              <PrintFirst plates={holding.filter((p) => p.status === "queued")} queued={(plates?.printers ?? []).map((p) => p.queued.map((x) => x.id))} />
            </>
          )}
          {!canEdit && <p className="px-3 text-sm text-fg-muted sm:px-4">The booklet's pages show to the people building it.</p>}
        </div>
        {canEdit && <PageCard page={page} pages={pages} steps={r.steps.filter((s) => s.page === page)} buildableTo={r.buildableTo} onGo={go} />}
      </div>
      <section className="card p-5 sm:p-6">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
          <h2 className="section">The whole booklet</h2>
          <span className="text-sm text-fg-secondary">
            {int(r.glued)} of {int(r.total)} steps glued{r.dryfit ? `, ${int(r.dryfit)} dry fitted` : ""}
          </span>
          {canEdit && (
            <form className="ml-auto" onSubmit={(e) => (e.preventDefault(), found && (go(found.page), setFind("")))}>
              <SearchField value={find} onChange={setFind} placeholder="Find a step by number" className="w-56" />
            </form>
          )}
        </div>
        <Strip steps={r.steps} pages={pages} printed={printed} page={canEdit ? page : undefined} found={found?.page} onGo={canEdit ? go : undefined} />
        <div className="mt-2 flex flex-wrap items-center justify-between gap-3 text-[13px] text-fg-secondary">
          <span>
            Page {pages[0]} to {pages.at(-1)}
          </span>
          <span className="flex flex-wrap gap-4">
            <Key colour="bg-accent-teal" text="Glued" />
            <Key colour="bg-status-good" text="Pieces printed" />
            <Key colour="bg-status-good/45" text="Some printed" />
            <Key colour="bg-surface-control" text="Not yet" />
          </span>
        </div>
      </section>
      {isOwner && (
        <p className="px-3 text-[13px] text-fg-muted sm:px-4">
          <Link className="link" to={to("/steps")}>
            Every step as a list
          </Link>
          , with what's in each and what happens after printing.
        </p>
      )}
    </div>
  );
}

const Key = ({ colour, text }: { colour: string; text: string }) => (
  <span className="flex items-center gap-1.5">
    <i className={`h-2.5 w-2.5 rounded-[3px] ${colour}`} />
    {text}
  </span>
);

/** One mark per page: glued, or how many of its pieces are printed. */
function Strip({ steps, pages, printed, page, found, onGo }: { steps: Step[]; pages: number[]; printed?: { page: number; pieces: number; done: number }[]; page?: number; found?: number; onGo?: (p: number) => void }) {
  const by = useMemo(() => {
    const p = new Map(printed?.map((x) => [x.page, x]));
    const glued = new Map<number, boolean>();
    for (const s of steps) glued.set(s.page, (glued.get(s.page) ?? true) && !!s.gluedAt);
    let sofar = true;
    return pages.map((n) => {
      const x = p.get(n);
      // A page with no new pieces of its own is as ready as the one before it.
      const all = x ? x.done >= x.pieces : sofar;
      sofar = all;
      return { n, colour: glued.get(n) ? "bg-accent-teal" : all ? "bg-status-good" : x && x.done > 0 ? "bg-status-good/45" : "bg-surface-control", text: glued.get(n) ? "glued" : x ? `${int(x.done)} of ${int(x.pieces)} pieces printed` : all ? "no new pieces" : "waits for an earlier page" };
    });
  }, [steps, pages, printed]);
  return (
    <div className="mt-4 flex flex-wrap gap-[3px]">
      {by.map((x) => {
        const cls = `h-3.5 w-2 rounded-[3px] ${x.colour} ${page === x.n ? "ring-2 ring-fg" : found === x.n ? "ring-2 ring-accent-teal" : ""}`;
        const text = `Page ${x.n}, ${x.text}`;
        return onGo ? <button key={x.n} className={cls} title={text} aria-label={text} onClick={() => onGo(x.n)} /> : <span key={x.n} className={cls} title={text} />;
      })}
    </div>
  );
}

/** Puts the plates the next page waits for at the front of their printers' lines. */
function PrintFirst({ plates, queued }: { plates: { id: number; printerId: number }[]; queued: number[][] }) {
  const { base } = useProject();
  const qc = useQueryClient();
  const toast = useToast();
  const go = useMutation({
    mutationFn: async () => {
      // Last one first: each goes in front of the ones before it.
      for (const p of [...plates].reverse()) await api(`${base}/plates/${p.id}/printer`, { method: "POST", json: { printerId: p.printerId, at: "next" } });
    },
    onSuccess: () => toast({ text: "They're next on their printers.", tone: "good" }),
    onError: (e) => toast({ text: (e as Error).message, tone: "bad" }),
    onSettled: () => qc.invalidateQueries(),
  });
  const ids = new Set(plates.map((p) => p.id));
  // Already in front everywhere: nothing to do.
  const first = queued.every((line) => {
    const mine = line.filter((id) => ids.has(id)).length;
    return line.slice(0, mine).every((id) => ids.has(id));
  });
  if (!plates.length || first) return null;
  return (
    <button className="btn-white ml-3 mt-3 sm:ml-4" disabled={go.isPending} onClick={() => go.mutate()}>
      <Icon name="right" className="h-4 w-4" />
      Print these first
    </button>
  );
}

/** A booklet page: a press on a step says it's dry fitted, the next that it's glued. */
function PageCard({ page, pages, steps, buildableTo, onGo }: { page: number; pages: number[]; steps: Step[]; buildableTo: number; onGo: (p?: number) => void }) {
  const { confirm } = useAsk();
  const { base, files } = useProject();
  const qc = useQueryClient();
  const toast = useToast();
  const i = pages.indexOf(page);
  const act = useMutation({
    mutationFn: async ({ s, what }: { s: Step; what: "dryfit" | "glued" | "clear" }) => {
      const send = (sure?: boolean) => api(`${base}/steps/${s.step}/${what}`, { method: "POST", json: sure ? { confirm: true } : {} });
      try {
        await send();
      } catch (e) {
        if (!(e instanceof ApiError && e.status === 409 && what === "glued")) throw e;
        if (await confirm({ title: `Glue step ${s.step} without a dry fit?`, body: "Glue is permanent, and it was never dry fitted.", action: "It's glued", bad: true })) await send(true);
      }
    },
    onSuccess: () => void qc.invalidateQueries({ queryKey: [base] }),
    onError: (e) => toast({ text: (e as Error).message, tone: "bad" }),
  });
  const clear = async (s: Step) => (await confirm({ title: `Take step ${s.step} back?`, body: "It goes back to not built.", action: "Take it back" })) && act.mutate({ s, what: "clear" });
  const press = (s: Step) => (s.gluedAt ? void clear(s) : act.mutate({ s, what: s.dryfitAt ? "glued" : "dryfit" }));
  const first = steps[0]?.step, last = steps.at(-1)?.step;
  return (
    <aside aria-label={`Page ${page}`} className="card w-full shrink-0 p-5 sm:p-6 lg:w-[340px] 2xl:w-[440px]">
      <div className="flex items-start gap-2">
        <div className="min-w-0 flex-1">
          <h2 className="text-xl font-semibold">Page {page}</h2>
          <p className="text-sm text-fg-secondary">{first === last ? `Step ${first}` : `Steps ${first} to ${last}`}</p>
        </div>
        <a className="icon-btn" href={`${files}/booklet/page/${page}.webp`} target="_blank" rel="noreferrer" aria-label="Open the page on its own">
          <Icon name="external" className="h-4 w-4" />
        </a>
        <button className="icon-btn" aria-label="The page before" disabled={i <= 0} onClick={() => onGo(pages[i - 1])}>
          <Icon name="left" className="h-4 w-4" />
        </button>
        <button className="icon-btn" aria-label="The next page" disabled={i >= pages.length - 1} onClick={() => onGo(pages[i + 1])}>
          <Icon name="right" className="h-4 w-4" />
        </button>
      </div>
      <div className="relative mt-4 overflow-hidden rounded-xl bg-white">
        <img src={`${files}/booklet/page/${page}.webp`} alt={`Booklet page ${page}`} className="block w-full" style={{ aspectRatio: `${PAGE_W} / ${PAGE_H}` }} />
        {steps.map((s) =>
          s.x === null || s.y === null ? null : (
            <button
              key={s.step}
              aria-label={`Step ${s.step}, ${s.gluedAt ? "glued" : s.dryfitAt ? "dry fitted" : "not built"}`}
              disabled={act.isPending}
              onClick={() => press(s)}
              className={`absolute -translate-x-[18%] -translate-y-[12%] rounded-lg border-[3px] ${s.gluedAt ? "border-status-good bg-status-good/25" : s.dryfitAt ? "border-accent-teal bg-accent-teal/20" : s.step <= buildableTo ? "border-accent-teal" : "border-black/25"}`}
              style={{ left: `${(100 * s.x) / PAGE_W}%`, top: `${(100 * s.y) / PAGE_H}%`, width: "6%", height: "8.5%" }}
            />
          ),
        )}
      </div>
      <p className="mt-3 text-[13px] text-fg-secondary">Press a step when it's dry fitted, then again when it's glued.</p>
      <ul className="mt-3 space-y-1.5">
        {steps.map((s) => (
          <li key={s.step} className="flex flex-wrap items-center gap-2 rounded-xl bg-surface-sunken py-1.5 pl-3.5 pr-1.5">
            <span className="w-10 text-[15px] font-semibold tabular">{s.step}</span>
            <span className={`flex-1 text-sm ${s.gluedAt ? "text-status-good" : s.dryfitAt || s.step <= buildableTo ? "" : "text-fg-muted"}`}>{s.gluedAt ? "Glued" : s.dryfitAt ? "Dry fitted" : s.step <= buildableTo ? "Ready" : "Waiting"}</span>
            {!s.gluedAt && !s.dryfitAt && (
              <button className="btn-ghost btn-sm" disabled={act.isPending} onClick={() => act.mutate({ s, what: "dryfit" })}>
                Dry fitted
              </button>
            )}
            {!s.gluedAt && (
              <button className="btn-ghost btn-sm" disabled={act.isPending} onClick={() => act.mutate({ s, what: "glued" })}>
                Glued
              </button>
            )}
            {(s.gluedAt || s.dryfitAt) && (
              <button className="btn-quiet btn-sm" disabled={act.isPending} onClick={() => void clear(s)}>
                Take back
              </button>
            )}
          </li>
        ))}
      </ul>
    </aside>
  );
}
