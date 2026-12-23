import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Link, useParams, useSearchParams } from "react-router-dom";
import { plateNeeds } from "../../../../src/shared/plateFilter.ts";
import { Bar, Loading, PartThumb, Swatch } from "../../components/bits.tsx";
import { CheckInCard } from "../../components/CheckIn.tsx";
import { Switch } from "../../components/dialog.tsx";
import { Icon } from "../../components/icons.tsx";
import { ModelView } from "../../components/ModelView.tsx";
import { BedView } from "../../components/PlateEditor.tsx";
import { PlateMenu, usePlateActs } from "../../components/plates.tsx";
import { Segmented } from "../../components/ui.tsx";
import { api, ApiError, type Plate, type PlateLive, type ReplanResult } from "../../lib/api.ts";
import { hours, kg, pieces } from "../../lib/format.ts";
import { useProject } from "../../lib/project.tsx";
import { useRoad, useRoadPlates } from "../../lib/road.ts";
import { useToast } from "../../lib/toast.tsx";
import { atWhen, soft } from "../../lib/today.ts";
import { useStock } from "./stock.ts";

/** One plate with everything about it (PARSEC-T-41.2): what it looks like, its pieces, its filament, and what you can do. */

/** ‹ a project, or ‹ its plates. */
export function Back({ to, children }: { to: string; children: React.ReactNode }) {
  return (
    <Link to={to} className="-ml-1 mb-2 inline-flex items-center gap-1 text-sm text-fg-secondary hover:text-fg">
      <Icon name="left" className="h-4 w-4" />
      {children}
    </Link>
  );
}

export function usePlate(id: string | undefined) {
  const { base } = useProject();
  return useQuery({
    queryKey: [base, "plate", id],
    queryFn: () => api<Plate & { live?: PlateLive | null }>(`${base}/plates/${id}`),
    // A plate that's gone stays gone: say so at once.
    retry: (n, e) => !(e instanceof ApiError && e.status === 404) && n < 1,
    refetchInterval: (q) => (q.state.data?.status === "printing" ? 15_000 : false),
  });
}

export function PlateGone() {
  const { to } = useProject();
  return (
    <div className="card mx-auto max-w-md space-y-3 p-6 text-center">
      <h1 className="section">This plate isn't in the plan any more</h1>
      <p className="text-sm text-fg-secondary">It was planned again or removed. Its pieces that still need printing are on the project's other plates.</p>
      <Link className="btn-primary" to={to("/")}>
        See the plates
      </Link>
    </div>
  );
}

export default function PlatePage() {
  const { id } = useParams();
  // ?again=1 (from "Something failed" on a finished plate): open the piece counts.
  const [params] = useSearchParams();
  const { base, to, canEdit, falcon, info } = useProject();
  const qc = useQueryClient();
  const toast = useToast();
  const q = usePlate(id);
  const road = useRoad();
  const at = useRoadPlates();
  const acts = usePlateActs();
  const stock = useStock(canEdit).data;
  const refresh = () => qc.invalidateQueries({ queryKey: [base] });
  const fail = (e: unknown) => toast({ text: (e as Error).message, tone: "bad" });
  // Pieces that came out unusable go back in line; the plate keeps them as printed.
  const reprint = useMutation({ mutationFn: (v: { elem: string; count: number }) => api<ReplanResult>(`${base}/plates/${id}/reprint`, { method: "POST", json: v }), onError: fail, onSettled: refresh });
  // Bambu's tree supports, per part: changes what the plate's file prints, never where the pieces sit.
  const supports = useMutation({
    mutationFn: (v: { elem: string; name: string; on: boolean }) => api(`${base}/parts/${encodeURIComponent(v.elem)}`, { method: "PATCH", json: { supports: v.on } }),
    onSuccess: (_r, v) => toast({ text: `${v.name} prints ${v.on ? "with" : "without"} supports.`, tone: "good" }),
    onError: fail,
    onSettled: refresh,
  });
  if (q.error instanceof ApiError && q.error.status === 404) return <PlateGone />;
  if (!q.data) return <Loading q={q} what="this plate" />;
  const p = q.data;
  // The freighter's parts are known by their element number; everyone else's by name.
  const nameOf = (i: Plate["items"][number]) => (falcon ? i.elem : i.name || i.elem);
  const r = at.get(p.id);
  const queued = p.status === "queued";
  const filaments = p.filaments ?? [p.filament];
  const needs = plateNeeds(p);
  const line =
    p.status === "done"
      ? `Printed on ${p.printerName}${p.doneAt ? `, done ${atWhen(p.doneAt)}` : ""}`
      : p.status === "printing"
        ? `Printing on ${p.printerName}${r?.end && Date.parse(r.end) > Date.now() ? `, done ${atWhen(r.end)}` : ""}`
        : r?.waits
          ? `Waiting for ${soft(p.filament.name)}`
          : `${hours(p.hours)} on ${p.printerName}${r?.start ? `, starts ${atWhen(r.start)}` : ""}`;
  return (
    <div className="mx-auto max-w-[1180px]">
      <Back to={to("/")}>{info?.name}</Back>
      <div className="mb-5 flex flex-wrap items-start gap-x-4 gap-y-3">
        <div className="min-w-0 flex-1 basis-60 space-y-1">
          <h1 className="title">Plate {p.seq}</h1>
          <p className={`text-[15px] ${r?.waits ? "text-status-warn" : "text-fg-secondary"}`}>{line}</p>
        </div>
        {canEdit && (
          <div className="flex flex-wrap items-center gap-2">
            <PlateMenu plate={p} printers={info?.printers ?? []} inside="page" className="btn-ghost px-3" />
            {queued && (
              <Link className="btn-ghost" to={to(`/plates/${p.id}/arrange`)}>
                <Icon name="grid" className="h-4 w-4" />
                Rearrange
              </Link>
            )}
            {queued && (
              <button className="btn-primary" onClick={() => acts.go(p)}>
                <Icon name={acts.starts(p) ? "play" : "download"} className="h-4 w-4" />
                {acts.starts(p) ? "Start it" : "Get the 3MF"}
              </button>
            )}
          </div>
        )}
      </div>
      {p.status === "printing" && <Printing plate={p} live={p.live ?? null} />}
      {canEdit && p.status === "done" && (
        <div className="mb-5">
          <CheckInCard key={`${p.id}-${p.checkIn}`} plate={p} startOpen={params.get("again") === "1"} />
        </div>
      )}
      <div className="grid grid-cols-1 items-start gap-5 lg:grid-cols-[minmax(0,1fr)_340px]">
        <div className="min-w-0 space-y-5">
          {p.bed && <Picture plate={p} />}
          <section className="card p-3 sm:p-4" aria-label="On this plate">
            <div className="flex flex-wrap items-baseline justify-between gap-x-3 px-2 pb-2 pt-1">
              <h2 className="section">On this plate</h2>
              <span className="text-sm text-fg-secondary">
                {pieces(p.pieces)}
                {canEdit && queued && ". Turn on supports for the ones that overhang"}
              </span>
            </div>
            <ul>
              {p.items.map((i) => (
                <li key={i.elem} className="flex items-center gap-3 rounded-xl px-2 py-1.5 hover:bg-surface-sunken">
                  <PartThumb elem={i.elem} name={nameOf(i)} size={48} className="!bg-transparent" />
                  <div className="min-w-0 flex-1">
                    <Link to={to(`/parts?piece=${encodeURIComponent(i.elem)}`)} className="block truncate text-[15px] font-medium hover:underline">
                      {nameOf(i)}
                    </Link>
                    <div className="text-[13px] text-fg-secondary">
                      {pieces(i.count)}
                      {i.supports && !(canEdit && queued) && ", with supports"}
                      {!!i.reprint && !(canEdit && p.status === "printing") && `, ${i.reprint} printing again`}
                    </div>
                  </div>
                  {canEdit && queued && (
                    <label className="flex shrink-0 items-center gap-2 text-[13px] text-fg-secondary">
                      Supports
                      <Switch on={(supports.isPending && supports.variables?.elem === i.elem ? supports.variables.on : i.supports) ?? false} disabled={supports.isPending} label={`Supports for ${nameOf(i)}`} onChange={(on) => supports.mutate({ elem: i.elem, name: nameOf(i), on })} />
                    </label>
                  )}
                  {canEdit && p.status === "printing" && (
                    <select className="input w-auto max-w-44 shrink-0" aria-label={`Print ${nameOf(i)} again`} value={i.reprint ?? 0} disabled={reprint.isPending} onChange={(e) => reprint.mutate({ elem: i.elem, count: Number(e.target.value) })}>
                      <option value={0}>{reprint.isPending && reprint.variables?.elem === i.elem ? "Planning…" : "Print again…"}</option>
                      {Array.from({ length: i.count }, (_, n) => (
                        <option key={n} value={n + 1}>
                          {i.count === 1 ? "Print it again" : n + 1 === i.count ? `All ${i.count} again` : `${n + 1} again`}
                        </option>
                      ))}
                    </select>
                  )}
                </li>
              ))}
            </ul>
          </section>
        </div>
        <aside aria-label="About this plate" className="space-y-4">
          <section className="card p-5" aria-label="Uses">
            <h2 className="mb-3 section">Uses</h2>
            <div className="space-y-3">
              {needs.map((u, i) => {
                const s = stock?.find((x) => x.code === u.code);
                const runs = road.data?.runsOut.find((x) => x.code === u.code);
                return (
                  <Link key={i} to={to(`/stock?filament=${encodeURIComponent(u.code)}`)} className="flex items-center gap-3 hover:opacity-80">
                    <Swatch hex={filaments[i]?.hex ?? "#888888"} size="h-8 w-8 !rounded-[10px]" />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm font-medium">{filaments[i]?.name}</span>
                      <span className={`block text-[13px] ${queued && s?.tracked && s.onHand < u.grams ? "text-status-warn" : "text-fg-secondary"}`}>
                        {queued && s?.tracked ? `${kg(s.onHand)} on the shelf` : runs && queued ? "Running low" : filaments[i]?.code}
                      </span>
                    </span>
                    <span className="text-sm font-semibold tabular">{kg(u.grams)}</span>
                  </Link>
                );
              })}
            </div>
          </section>
          <section className="card space-y-2 p-5 text-sm" aria-label="How it prints">
            <h2 className="mb-3 section">How it prints</h2>
            <Fact k="Time" v={hours(p.hours)} />
            <Fact k="Strength" v={p.preset === "strength" ? "Strong" : "Standard"} />
            {falcon ? <Fact k="Needed by" v={`Page ${p.minPage}`} /> : p.step && <Fact k="For" v={p.step.name} />}
            {p.failCount > 0 && <Fact k="Failed before" v={p.failCount === 1 ? "Once" : `${p.failCount} times`} />}
            {p.startedAt && <Fact k="Started" v={atWhen(p.startedAt)} />}
            {p.doneAt && <Fact k="Done" v={atWhen(p.doneAt)} />}
          </section>
          {canEdit && queued && (
            <section className="card flex items-center gap-4 p-5">
              <div className="min-w-0 flex-1">
                <h2 className="text-[15px] font-semibold">Keep it as it is</h2>
                <p className="text-[13px] text-fg-secondary">Planning the plates again leaves this one alone.</p>
              </div>
              <Switch on={p.pinned} disabled={acts.busy} onChange={(on) => acts.pin(p, on)} label="Keep it as it is" />
            </section>
          )}
        </aside>
      </div>
    </div>
  );
}

const Fact = ({ k, v }: { k: string; v: string }) => (
  <div className="flex justify-between gap-3">
    <span className="text-fg-secondary">{k}</span>
    <span className="text-right font-medium">{v}</span>
  </div>
);

/** What the printer says about it as it goes. */
function Printing({ plate: p, live }: { plate: Plate; live: PlateLive | null }) {
  const { canEdit } = useProject();
  const acts = usePlateActs();
  const on = live?.connected ? live : null;
  const bad = on?.state === "PAUSE" || on?.state === "FAILED";
  return (
    <section className="card mb-5 flex flex-wrap items-center gap-x-6 gap-y-3 p-5" aria-label="Printing now">
      <div className="min-w-[min(100%,16rem)] flex-1">
        <div className="mb-2 flex items-baseline gap-3">
          <span className="text-2xl font-semibold tabular">{on?.percent != null ? `${on.percent}%` : "Printing"}</span>
          <span className={`text-sm ${bad ? "text-status-warn" : "text-fg-secondary"}`}>
            {on?.state === "PAUSE"
              ? "Paused at the printer"
              : on?.state === "FAILED"
                ? "The printer says it stopped"
                : on
                  ? [on.remainingMin != null && `${hours(on.remainingMin / 60)} left`, on.layer != null && on.layers && `layer ${on.layer} of ${on.layers}`].filter(Boolean).join(", ")
                  : canEdit ? `${p.printerName} isn't reporting. Say how it went when it's done.` : `on ${p.printerName}`}
          </span>
        </div>
        <Bar value={on?.percent ?? 0} of={100} />
      </div>
      {canEdit && (
        <div className="flex gap-2">
          <button className="btn-ghost" disabled={acts.busy} onClick={() => acts.mark(p, "failed")}>
            It failed
          </button>
          <button className="btn-white" disabled={acts.busy} onClick={() => acts.mark(p, "done")}>
            It's finished
          </button>
        </div>
      )}
    </section>
  );
}

/** A short key for what a plate's 3D view shows, so an edited layout loads afresh rather than from the browser's cache. */
export function viewKey(p: Plate) {
  const s = JSON.stringify([p.layout, p.filaments?.map((f) => f.code) ?? p.filament.code]);
  let h = 0;
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0;
  return (h >>> 0).toString(36);
}

/** The plate in 3D, in its filaments, on its printer's bed (PARSEC-T-22.7). */
export function Plate3D({ plate: p, className }: { plate: Plate; className: string }) {
  const { base } = useProject();
  const tower = p.tower ?? null;
  const zones = (p.exclude ?? []).filter((e) => !(tower && e.x === tower.x && e.y === tower.y && e.w === tower.w && e.h === tower.h));
  return <ModelView url={`${base}/plates/${p.id}/preview.bin?v=${viewKey(p)}`} colour={p.filament.hex} bed={p.bed} zones={zones} tower={tower} label={`Plate ${p.seq} in 3D`} className={className} />;
}

function Picture({ plate: p }: { plate: Plate }) {
  const [view, setView] = useState<"3d" | "layout">("3d");
  return (
    <section className="card overflow-hidden" aria-label="The plate">
      <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-3">
        <span className="text-[13px] text-fg-muted">{view === "3d" ? `Drag to turn it${p.tower ? ". Amber is the prime tower's corner" : ""}` : "Seen from above"}</span>
        <Segmented label="Plate view" value={view} onChange={setView} options={[{ id: "3d", label: "3D" }, { id: "layout", label: "Layout" }]} />
      </div>
      {view === "3d" ? (
        <Plate3D plate={p} className="h-[52vh] max-h-[560px] min-h-[300px] bg-surface-viewer" />
      ) : (
        <div className="grid place-items-center bg-surface-viewer p-4">
          <BedView plate={p} className="max-h-[528px] w-full" />
        </div>
      )}
    </section>
  );
}
