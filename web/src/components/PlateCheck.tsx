import { useQuery } from "@tanstack/react-query";
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { api, type FailReason, type Plate } from "../lib/api.ts";
import { pieces } from "../lib/format.ts";
import { atWhen } from "../lib/today.ts";
import { BedMap } from "./BedMap.tsx";
import { PartThumb, PlatePicture } from "./bits.tsx";
import { Dialog } from "./dialog.tsx";
import { Icon, type IconName } from "./icons.tsx";

/**
 * How a plate came out (PARSEC-T-39.4): all good in one press, or tap the pieces that failed and say what happened.
 * Several plates at once are a line each.
 */

export interface CheckPlate {
  id: number;
  slug: string;
  seq: number;
  project: string;
  printer: string;
  pieces: number;
  doneAt?: string | null;
}
export interface Answer {
  outcome: "good" | "some";
  failed: { elem: string; count: number }[];
  at?: number[];
  reason?: FailReason | null;
}

const REASONS: [FailReason, string][] = [
  ["lifted", "Lifted"],
  ["stringy", "Stringy"],
  ["snapped", "Snapped"],
  ["supports", "Supports"],
  ["other", "Something else"],
];
export const reasonWord = (r: FailReason | null | undefined) => REASONS.find(([id]) => id === r)?.[1] ?? null;

/** What the main button does once the answer's in: get or start the next plate. */
export interface Then {
  good: string;
  some: string;
  icon: IconName;
  /** "Gray is loaded, with enough for plate 4". */
  note?: ReactNode;
}

const later = (onLater: () => void) => (
  <button type="button" className="btn-quiet btn-sm shrink-0" onClick={onLater}>
    <Icon name="clock" className="h-4 w-4" />
    Ask me in an hour
  </button>
);

export function CheckWindow({ plates, must, then, onAnswer, onLater, onClose }: {
  plates: CheckPlate[];
  /** It opened by itself and wants an answer. */
  must?: boolean;
  then?: Then | null;
  /** `go`: carry on with the next plate. */
  onAnswer: (plate: CheckPlate, a: Answer, go: boolean) => void;
  onLater?: () => void;
  onClose: () => void;
}) {
  const [at, setAt] = useState<number | null>(plates.length === 1 ? plates[0].id : null);
  const one = plates.find((p) => p.id === at) ?? (plates.length === 1 ? plates[0] : null);
  const same = new Set(plates.map((p) => p.project)).size === 1;
  if (one)
    return (
      <Dialog bare width="xl" must={must} title={`How plate ${one.seq} came out`} onClose={onClose}>
        <OnePlate key={one.id} plate={one} then={plates.length === 1 ? then : null} must={must} onAnswer={onAnswer} onLater={onLater} onBack={plates.length > 1 ? () => setAt(null) : undefined} />
      </Dialog>
    );
  return (
    <Dialog bare width="lg" must={must} title="Plates to check" onClose={onClose}>
      <div className="space-y-6 p-5 sm:p-10">
        <div>
          <div className="flex items-start justify-between gap-3">
            <div className="pt-1.5 text-[15px] text-fg-secondary">{same ? plates[0].project : "Off the printers"}</div>
            {onLater && <div className={must ? "" : "mr-10"}>{later(onLater)}</div>}
          </div>
          <div className="mt-1 text-[28px] font-semibold leading-tight tracking-tight sm:text-[34px]">{plates.length} plates came off the bed</div>
          <div className="mt-2 text-fg-secondary">Did every piece come out right?</div>
        </div>
        <ul className="max-h-[46vh] space-y-2.5 overflow-y-auto">
          {plates.map((p) => (
            <li key={p.id} className="flex flex-wrap items-center gap-x-4 gap-y-3 rounded-2xl bg-surface-sunken p-3">
              <PlatePicture plate={p} className="h-16 w-16 rounded-xl" />
              <div className="min-w-0 flex-1 basis-40">
                <div className="font-semibold">
                  Plate {p.seq} on {p.printer}
                </div>
                <div className="text-sm text-fg-secondary">
                  {pieces(p.pieces)}
                  {p.doneAt ? `, ${atWhen(p.doneAt)}` : ""}
                  {same ? "" : `, ${p.project}`}
                </div>
              </div>
              <div className="flex gap-2 max-sm:w-full max-sm:[&>*]:flex-1">
                <button type="button" className="btn-ghost" onClick={() => setAt(p.id)}>
                  Some failed
                </button>
                <button type="button" className="btn-ghost" onClick={() => onAnswer(p, { outcome: "good", failed: [] }, false)}>
                  <Icon name="check" className="h-4 w-4" />
                  All good
                </button>
              </div>
            </li>
          ))}
        </ul>
        <button type="button" className="btn-primary btn-lg w-full" onClick={() => plates.forEach((p, i) => onAnswer(p, { outcome: "good", failed: [] }, i === plates.length - 1))}>
          <Icon name="check" className="h-5 w-5" />
          {then ? `All ${plates.length} are good. ${then.good.replace(/^All good, /, "").replace(/^./, (c) => c.toUpperCase())}` : `All ${plates.length} are good`}
        </button>
      </div>
    </Dialog>
  );
}

function OnePlate({ plate: ref, then, must, onAnswer, onLater, onBack }: { plate: CheckPlate; then?: Then | null; must?: boolean; onAnswer: (plate: CheckPlate, a: Answer, go: boolean) => void; onLater?: () => void; onBack?: () => void }) {
  const base = `/api/p/${ref.slug}`;
  const q = useQuery({ queryKey: [base, "plate", String(ref.id)], queryFn: () => api<Plate>(`${base}/plates/${ref.id}`) });
  const p = q.data;
  const layout = useMemo(() => p?.layout ?? [], [p]);
  const few = layout.length > 0 && layout.length <= 12;
  const spots = useQuery({ queryKey: [base, "spots", ref.id], queryFn: () => api<{ spots: [number, number][] }>(`${base}/plates/${ref.id}/spots`), enabled: few, retry: false, staleTime: Infinity });
  const [failed, setFailed] = useState<ReadonlySet<number>>(new Set());
  const [reason, setReason] = useState<FailReason | null>(null);
  const [adding, setAdding] = useState(false);
  // Someone answered before (Change): start from that. Older answers only say how many of each.
  useEffect(() => {
    if (!p?.layout) return;
    const start = new Set(p.failedAt ?? []);
    for (const i of p.items) {
      let n = (i.reprint ?? 0) - [...start].filter((x) => p.layout![x]?.elem === i.elem).length;
      p.layout.forEach((l, x) => n > 0 && l.elem === i.elem && !start.has(x) && (start.add(x), n--));
    }
    setFailed(start);
    setReason(p.failReason ?? null);
  }, [p]);
  const names = useMemo(() => new Map((p?.items ?? []).map((i) => [i.elem, i.name || i.elem])), [p]);
  const nameOf = (elem: string) => names.get(elem) ?? elem;
  const kinds = p?.items ?? [];
  const count = (elem: string) => [...failed].filter((i) => layout[i]?.elem === elem).length;
  const more = (elem: string, by: 1 | -1) => {
    const next = new Set(failed);
    if (by === 1) {
      const i = layout.findIndex((l, x) => l.elem === elem && !next.has(x));
      if (i >= 0) next.add(i);
    } else {
      const i = [...next].reverse().find((x) => layout[x]?.elem === elem);
      if (i !== undefined) next.delete(i);
    }
    setFailed(next);
  };
  const total = ref.pieces, bad = failed.size, fine = total - bad;
  const answer = (): Answer => ({ outcome: bad ? "some" : "good", failed: kinds.map((i) => ({ elem: i.elem, count: count(i.elem) })), at: [...failed].sort((a, b) => a - b), reason: bad ? reason : null });
  const send = (go: boolean) => onAnswer(ref, answer(), go);
  return (
    <div className="grid grid-cols-1 sm:grid-cols-[minmax(0,1fr)_minmax(0,1.02fr)]">
      <div className="flex flex-col justify-center gap-3 px-4 pt-5 sm:py-8 sm:pl-8 sm:pr-3 max-sm:order-2">
        {p?.bed && (!few || spots.data || spots.isError) ? (
          <BedMap plate={p} slug={ref.slug} spots={few ? spots.data?.spots : undefined} failed={failed} onChange={setFailed} nameOf={nameOf} />
        ) : (
          <div className={`grid aspect-square place-items-center rounded-2xl bg-surface-sunken text-sm text-fg-muted ${q.isError ? "" : "wait"}`}>{q.isError ? "No picture of this plate" : ""}</div>
        )}
        <div className="text-center text-[13px] text-fg-muted">
          {!few && <div className="mb-1.5 text-xs">Front of the printer</div>}
          {bad ? "Tap it again if it's fine after all" : few ? "Tap any that failed" : "Tap a piece that failed, or drag over a few"}
        </div>
      </div>
      <div className="contents sm:flex sm:min-h-[520px] sm:flex-col sm:py-8 sm:pl-5 sm:pr-8">
        <div className="px-5 pt-6 max-sm:order-1 sm:px-0 sm:pt-0">
          <div className="flex min-h-8 items-start justify-between gap-3">
            <div className="pt-1.5 text-sm text-fg-secondary">
              {onBack && (
                <button type="button" className="mr-2 text-fg hover:underline" onClick={onBack}>
                  Back
                </button>
              )}
              {ref.printer}, plate {ref.seq}, {ref.project}
            </div>
            {onLater && !bad && <div className={must ? "" : "mr-9"}>{later(onLater)}</div>}
          </div>
          <div className="mt-2 text-[26px] font-semibold leading-tight tracking-tight sm:text-[30px]">{bad ? (fine ? `${bad} failed, ${fine} ${fine === 1 ? "is" : "are"} fine` : total === 1 ? "It failed" : `All ${total} failed`) : total === 1 ? "Did it come out right?" : `Did all ${total} come out right?`}</div>
          <p className="mt-2 text-[15px] text-fg-secondary">{bad ? `${bad === 1 ? "It goes" : `The ${bad} go`} back in line to print again.` : "If something failed, tap it on the plate."}</p>
        </div>
        <div className="flex flex-1 flex-col gap-4 px-5 pb-5 pt-4 max-sm:order-3 sm:px-0 sm:pb-0">
          {bad > 0 ? (
            <>
              <ul className="max-h-[30vh] space-y-2 overflow-y-auto">
                {kinds
                  .filter((i) => count(i.elem) > 0 || adding)
                  .map((i) => (
                    <li key={i.elem} className="flex items-center gap-3 rounded-2xl bg-surface-sunken p-2 pr-3">
                      <PartThumb elem={i.elem} name="" base={base} size={44} />
                      <div className="min-w-0 flex-1">
                        <div className="text-sm font-semibold">
                          {count(i.elem)} of {i.count} failed
                        </div>
                        <div className="truncate text-[13px] text-fg-secondary">{nameOf(i.elem)}</div>
                      </div>
                      <button type="button" className="icon-btn bg-surface-control" aria-label={`One fewer ${nameOf(i.elem)} failed`} disabled={!count(i.elem)} onClick={() => more(i.elem, -1)}>
                        <Icon name="minus" className="h-4 w-4" />
                      </button>
                      <span className="w-5 text-center font-semibold tabular">{count(i.elem)}</span>
                      <button type="button" className="icon-btn bg-surface-control" aria-label={`One more ${nameOf(i.elem)} failed`} disabled={count(i.elem) >= i.count} onClick={() => more(i.elem, 1)}>
                        <Icon name="plus" className="h-4 w-4" />
                      </button>
                    </li>
                  ))}
              </ul>
              {!adding && kinds.some((i) => !count(i.elem)) && (
                <button type="button" className="btn-quiet btn-sm self-start" onClick={() => setAdding(true)}>
                  <Icon name="plus" className="h-4 w-4" />
                  Another kind of piece
                </button>
              )}
              <div>
                <div className="text-sm font-semibold">What happened?</div>
                <div className="mt-2.5 flex flex-wrap gap-2" role="group" aria-label="What happened?">
                  {REASONS.map(([id, label]) => (
                    <button key={id} type="button" className="chip" aria-pressed={reason === id} onClick={() => setReason(reason === id ? null : id)}>
                      {label}
                    </button>
                  ))}
                </div>
                <p className="mt-2.5 text-[13px] text-fg-secondary">You can skip this. It shows up in Activity and Stats.</p>
              </div>
            </>
          ) : (
            kinds.length > 1 && (
              <div className="grid max-h-[34vh] grid-cols-4 gap-2 overflow-y-auto sm:grid-cols-5" role="group" aria-label="Kinds of piece on this plate">
                {kinds.map((i) => (
                  <button key={i.elem} type="button" title={`${nameOf(i.elem)}: say one failed`} aria-label={`One ${nameOf(i.elem)} failed`} onClick={() => more(i.elem, 1)} className="grid justify-items-center gap-0.5 rounded-2xl bg-surface-sunken p-2 transition hover:bg-surface-control">
                    <PartThumb elem={i.elem} name="" base={base} size={46} className="!bg-transparent" />
                    <span className="text-xs text-fg-secondary tabular">×{i.count}</span>
                  </button>
                ))}
              </div>
            )
          )}
          {then?.note && <div className="mt-auto text-sm">{then.note}</div>}
          <div className={`space-y-2.5 ${then?.note ? "" : "mt-auto"}`}>
            <button type="button" className="btn-primary btn-lg w-full" disabled={!p && !q.isError} onClick={() => send(true)}>
              <Icon name={then ? then.icon : bad ? "repeat" : "check"} className="h-5 w-5" />
              {then ? (bad ? then.some : then.good) : bad ? (bad === 1 ? "Print that one again" : `Print these ${bad} again`) : total === 1 ? "It's good" : `All ${total} are good`}
            </button>
            {then ? (
              <button type="button" className="btn-ghost btn-lg w-full" onClick={() => send(false)}>
                {bad ? "Just print them again" : "All good, nothing else now"}
              </button>
            ) : (
              !bad &&
              total > 1 && (
                <button type="button" className="btn-ghost btn-lg w-full" disabled={!p} onClick={() => setFailed(new Set(layout.map((_, i) => i)))}>
                  They all failed
                </button>
              )
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
