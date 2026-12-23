import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";

/*
 * Small SVG charts for the Stats page (PARSEC-P-20), drawn from the data at the container's own width. Thin marks with
 * rounded data ends, recessive grid and axes, one y-scale per chart, a hover tooltip on every mark, and a legend
 * whenever there's more than one series. Colours come from index.css (--series-N for printers, --seq-N for amounts).
 */

export const SERIES = ["var(--series-1)", "var(--series-2)", "var(--series-3)"];
export const SEQ = ["var(--seq-1)", "var(--seq-2)", "var(--seq-3)", "var(--seq-4)", "var(--seq-5)"];

function useWidth() {
  const ref = useRef<HTMLDivElement>(null);
  const [w, setW] = useState(0);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setW(Math.floor(e.contentRect.width)));
    ro.observe(el);
    setW(Math.floor(el.getBoundingClientRect().width));
    return () => ro.disconnect();
  }, []);
  return [ref, w] as const;
}

interface Tip {
  x: number;
  y: number;
  content: ReactNode;
}

function Tooltip({ tip, width }: { tip: Tip | null; width: number }) {
  if (!tip) return null;
  const left = Math.min(Math.max(tip.x + 12, 0), Math.max(0, width - 220));
  return (
    <div className="pointer-events-none absolute z-10 max-w-[220px] rounded-lg border border-edge bg-surface-raised px-3 py-2 text-xs shadow-lg" style={{ left, top: Math.max(0, tip.y - 8) }}>
      {tip.content}
    </div>
  );
}

export function Legend({ items }: { items: { name: string; colour: string }[] }) {
  if (items.length < 2) return null;
  return (
    <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-fg-secondary">
      {items.map((i) => (
        <span key={i.name} className="inline-flex items-center gap-1.5">
          <span className="h-2.5 w-2.5 rounded-sm" style={{ background: i.colour }} />
          {i.name}
        </span>
      ))}
    </div>
  );
}

/** Round "nice" upper bound and tick step for a y axis. */
export function niceScale(max: number, ticks = 4): { top: number; step: number } {
  if (!(max > 0)) return { top: 1, step: 0.25 };
  const raw = max / ticks;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => s >= raw) ?? 10 * mag;
  return { top: Math.ceil(max / step) * step, step };
}

/** A bar's path: rounded 4px at the data end, square on the baseline. */
function barPath(x: number, y: number, w: number, h: number, r = 4) {
  if (h <= 0 || w <= 0) return "";
  const rr = Math.min(r, w / 2, h);
  return `M${x},${y + h}V${y + rr}Q${x},${y} ${x + rr},${y}H${x + w - rr}Q${x + w},${y} ${x + w},${y + rr}V${y + h}Z`;
}

export interface BarDatum {
  key: string;
  /** Tick label (shown sparsely when there are many bars). */
  label: string;
  /** One value per series, stacked bottom-up in series order. */
  values: number[];
  /** Tooltip heading; defaults to the label. */
  title?: string;
}

/** Vertical bars, stacked by series. */
export function Bars({ data, series, height = 180, format = (v: number) => String(Math.round(v)), unit = "", every }: { data: BarDatum[]; series: { name: string; colour: string }[]; height?: number; format?: (v: number) => string; unit?: string; every?: number }) {
  const [ref, width] = useWidth();
  const [tip, setTip] = useState<Tip | null>(null);
  const pad = { l: 40, r: 8, t: 8, b: 22 };
  const max = Math.max(0, ...data.map((d) => d.values.reduce((a, b) => a + b, 0)));
  const { top, step } = niceScale(max);
  const iw = Math.max(0, width - pad.l - pad.r);
  const ih = height - pad.t - pad.b;
  const slot = data.length ? iw / data.length : 0;
  const bw = Math.max(1, Math.min(28, slot * 0.7));
  const y = (v: number) => pad.t + ih - (v / top) * ih;
  const labelEvery = every ?? Math.max(1, Math.ceil(data.length / Math.max(1, Math.floor(iw / 44))));
  return (
    <div className="space-y-2">
      <Legend items={series} />
      <div ref={ref} className="relative" onMouseLeave={() => setTip(null)}>
        {width > 0 && (
          <svg width={width} height={height} role="img" aria-label={`Bar chart, ${data.length} bars`}>
            {Array.from({ length: Math.round(top / step) + 1 }, (_, i) => i * step).map((t) => (
              <g key={t}>
                <line x1={pad.l} x2={width - pad.r} y1={y(t)} y2={y(t)} stroke={t === 0 ? "var(--chart-axis)" : "var(--chart-grid)"} strokeWidth={1} />
                <text x={pad.l - 6} y={y(t)} dy="0.32em" textAnchor="end" className="fill-fg-muted text-[10px] tabular-nums">
                  {format(t)}
                </text>
              </g>
            ))}
            {data.map((d, i) => {
              const x = pad.l + i * slot + (slot - bw) / 2;
              let acc = 0;
              const total = d.values.reduce((a, b) => a + b, 0);
              return (
                <g key={d.key}>
                  {d.values.map((v, si) => {
                    if (v <= 0) return null;
                    const y0 = y(acc);
                    acc += v;
                    const y1 = y(acc);
                    const last = d.values.slice(si + 1).every((x) => x <= 0);
                    // 2px surface gap between stacked segments.
                    const h = Math.max(0, y0 - y1 - (si > 0 ? 2 : 0));
                    return last ? <path key={si} d={barPath(x, y1, bw, h)} fill={series[si]?.colour} /> : <rect key={si} x={x} y={y1} width={bw} height={h} fill={series[si]?.colour} />;
                  })}
                  {i % labelEvery === 0 && (
                    <text x={x + bw / 2} y={height - 6} textAnchor="middle" className="fill-fg-muted text-[10px]">
                      {d.label}
                    </text>
                  )}
                  {/* Hit target: the whole column. */}
                  <rect
                    x={pad.l + i * slot}
                    y={pad.t}
                    width={slot}
                    height={ih}
                    fill="transparent"
                    onMouseMove={(e) =>
                      setTip({
                        x: e.nativeEvent.offsetX,
                        y: e.nativeEvent.offsetY,
                        content: (
                          <>
                            <div className="font-medium text-fg">{d.title ?? d.label}</div>
                            {series.length > 1 &&
                              series.map((s, si) => (
                                <div key={s.name} className="flex items-center gap-1.5 text-fg-secondary">
                                  <span className="h-2 w-2 rounded-sm" style={{ background: s.colour }} />
                                  {s.name}: <span className="tabular-nums text-fg">{format(d.values[si] ?? 0)}{unit}</span>
                                </div>
                              ))}
                            <div className="text-fg-secondary">
                              {series.length > 1 ? "Total: " : ""}
                              <span className="tabular-nums text-fg">{format(total)}{unit}</span>
                            </div>
                          </>
                        ),
                      })
                    }
                  />
                </g>
              );
            })}
          </svg>
        )}
        <Tooltip tip={tip} width={width} />
      </div>
    </div>
  );
}

/** A calendar of days: a column per week (Monday first), coloured by amount in five steps. */
export function Calendar({ days, format, unit = "" }: { days: { day: string; value: number; detail?: ReactNode }[]; format: (v: number) => string; unit?: string }) {
  const [ref, width] = useWidth();
  const [tip, setTip] = useState<Tip | null>(null);
  const cells = useMemo(() => {
    if (!days.length) return { weeks: 0, items: [] as { day: string; value: number; detail?: ReactNode; col: number; row: number }[], max: 0, months: [] as { col: number; label: string }[] };
    const first = new Date(`${days[0].day}T12:00:00`);
    const offset = (first.getDay() + 6) % 7;
    const items = days.map((d, i) => ({ ...d, col: Math.floor((i + offset) / 7), row: (i + offset) % 7 }));
    const months: { col: number; label: string }[] = [];
    for (const it of items) if (it.day.endsWith("-01") || it === items[0]) months.push({ col: it.col, label: new Date(`${it.day}T12:00:00`).toLocaleDateString(undefined, { month: "short" }) });
    return { weeks: items[items.length - 1].col + 1, items, max: Math.max(0, ...days.map((d) => d.value)), months };
  }, [days]);
  const left = 24;
  const cell = Math.max(6, Math.min(22, Math.floor((width - left) / Math.max(1, cells.weeks)) - 2));
  const gap = 2;
  const height = 16 + 7 * (cell + gap);
  const step = (v: number) => (v <= 0 ? -1 : Math.min(4, Math.floor((v / (cells.max || 1)) * 5 - 1e-9)));
  return (
    <div className="space-y-2">
      <div ref={ref} className="relative" onMouseLeave={() => setTip(null)}>
        {width > 0 && (
          <svg width={width} height={height} role="img" aria-label="Calendar of print time per day">
            {cells.months.map((m) => (
              <text key={`${m.col}${m.label}`} x={left + m.col * (cell + gap)} y={10} className="fill-fg-muted text-[10px]">
                {m.label}
              </text>
            ))}
            {["Mon", "", "Wed", "", "Fri", "", ""].map((l, i) =>
              l ? (
                <text key={i} x={0} y={16 + i * (cell + gap) + cell / 2} dy="0.32em" className="fill-fg-muted text-[9px]">
                  {l}
                </text>
              ) : null,
            )}
            {cells.items.map((c) => {
              const s = step(c.value);
              return (
                <rect
                  key={c.day}
                  x={left + c.col * (cell + gap)}
                  y={16 + c.row * (cell + gap)}
                  width={cell}
                  height={cell}
                  rx={2}
                  fill={s < 0 ? "rgb(var(--surface-sunken))" : SEQ[s]}
                  stroke={s < 0 ? "rgb(var(--border-default))" : "none"}
                  strokeWidth={0.5}
                  onMouseMove={(e) =>
                    setTip({
                      x: e.nativeEvent.offsetX,
                      y: e.nativeEvent.offsetY + 12,
                      content: (
                        <>
                          <div className="font-medium text-fg">{new Date(`${c.day}T12:00:00`).toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric", year: "numeric" })}</div>
                          <div className="tabular-nums text-fg-secondary">
                            {format(c.value)}
                            {unit}
                          </div>
                          {c.detail}
                        </>
                      ),
                    })
                  }
                />
              );
            })}
          </svg>
        )}
        <Tooltip tip={tip} width={width} />
      </div>
      <div className="flex items-center gap-1.5 text-[10px] text-fg-muted">
        Less
        {SEQ.map((c) => (
          <span key={c} className="h-2.5 w-2.5 rounded-sm" style={{ background: c }} />
        ))}
        More
      </div>
    </div>
  );
}

export interface LineSeries {
  name: string;
  colour: string;
  points: { t: number; v: number | null }[];
}

/** Lines over time with a crosshair. Gaps (null) break the line. */
export function Lines({ series, height = 180, format = (v: number) => v.toFixed(0), unit = "", yMin, yMax }: { series: LineSeries[]; height?: number; format?: (v: number) => string; unit?: string; yMin?: number; yMax?: number }) {
  const [ref, width] = useWidth();
  const [hover, setHover] = useState<number | null>(null);
  const pad = { l: 40, r: 64, t: 8, b: 22 };
  const all = series.flatMap((s) => s.points);
  const ts = all.map((p) => p.t);
  const vs = all.map((p) => p.v).filter((v): v is number => v !== null);
  if (!vs.length) return <p className="text-sm text-fg-secondary">No readings yet.</p>;
  const t0 = Math.min(...ts);
  const t1 = Math.max(...ts);
  const lo0 = yMin ?? Math.min(...vs);
  const hi0 = yMax ?? Math.max(...vs);
  const { step } = niceScale(hi0 - lo0 || Math.abs(hi0) || 1);
  // Ticks on round numbers: snap both ends to the step.
  const lo = yMin ?? Math.floor(lo0 / step) * step;
  const hi = yMax ?? Math.max(lo + step, Math.ceil(hi0 / step) * step);
  const iw = Math.max(1, width - pad.l - pad.r);
  const ih = height - pad.t - pad.b;
  const x = (t: number) => pad.l + ((t - t0) / (t1 - t0 || 1)) * iw;
  const y = (v: number) => pad.t + ih - ((v - lo) / (hi - lo || 1)) * ih;
  const ticks: number[] = [];
  for (let v = lo; v <= hi + 1e-9; v += step) ticks.push(v);
  const days = (t1 - t0) / 86400_000;
  const tlabel = (t: number) => new Date(t).toLocaleString(undefined, days > 2 ? { month: "short", day: "numeric" } : { hour: "numeric", minute: "2-digit" });
  const nearest = (t: number) => series.map((s) => s.points.reduce<{ t: number; v: number | null } | null>((best, p) => (!best || Math.abs(p.t - t) < Math.abs(best.t - t) ? p : best), null));
  return (
    <div className="space-y-2">
      <div ref={ref} className="relative" onMouseLeave={() => setHover(null)}>
        {width > 0 && (
          <svg
            width={width}
            height={height}
            role="img"
            aria-label={`Line chart: ${series.map((s) => s.name).join(", ")}`}
            onMouseMove={(e) => {
              const px = e.nativeEvent.offsetX;
              if (px < pad.l || px > width - pad.r) return setHover(null);
              setHover(t0 + ((px - pad.l) / iw) * (t1 - t0));
            }}
          >
            {ticks.map((t) => (
              <g key={t}>
                <line x1={pad.l} x2={width - pad.r} y1={y(t)} y2={y(t)} stroke="var(--chart-grid)" />
                <text x={pad.l - 6} y={y(t)} dy="0.32em" textAnchor="end" className="fill-fg-muted text-[10px] tabular-nums">
                  {format(t)}
                </text>
              </g>
            ))}
            {[0, 0.25, 0.5, 0.75, 1].map((f) => (
              <text key={f} x={pad.l + f * iw} y={height - 6} textAnchor={f === 0 ? "start" : f === 1 ? "end" : "middle"} className="fill-fg-muted text-[10px]">
                {tlabel(t0 + f * (t1 - t0))}
              </text>
            ))}
            {(() => {
              // End labels, nudged apart so two lines ending close together stay readable.
              const ends = series
                .map((s) => ({ s, last: [...s.points].reverse().find((p) => p.v !== null) }))
                .filter((e): e is { s: LineSeries; last: { t: number; v: number } } => !!e.last)
                .map((e) => ({ name: e.s.name, x: x(e.last.t) + 6, y: y(e.last.v) }))
                .sort((a, b) => a.y - b.y);
              for (let i = 1; i < ends.length; i++) if (ends[i].y - ends[i - 1].y < 12) ends[i].y = ends[i - 1].y + 12;
              return ends.map((e) => (
                <text key={e.name} x={e.x} y={e.y} dy="0.32em" className="fill-fg-secondary text-[10px]">
                  {e.name}
                </text>
              ));
            })()}
            {series.map((s) => {
              let d = "";
              let pen = false;
              for (const p of s.points) {
                if (p.v === null) {
                  pen = false;
                  continue;
                }
                d += `${pen ? "L" : "M"}${x(p.t).toFixed(1)},${y(p.v).toFixed(1)}`;
                pen = true;
              }
              return <path key={s.name} d={d} fill="none" stroke={s.colour} strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />;
            })}
            {hover !== null && (
              <>
                <line x1={x(hover)} x2={x(hover)} y1={pad.t} y2={pad.t + ih} stroke="var(--chart-axis)" />
                {nearest(hover).map((p, i) => (p && p.v !== null ? <circle key={i} cx={x(p.t)} cy={y(p.v)} r={4} fill={series[i].colour} stroke="rgb(var(--surface-raised))" strokeWidth={2} /> : null))}
              </>
            )}
          </svg>
        )}
        {hover !== null && width > 0 && (
          <Tooltip
            width={width}
            tip={{
              x: x(hover),
              y: pad.t,
              content: (
                <>
                  <div className="font-medium text-fg">{new Date(nearest(hover).find(Boolean)?.t ?? hover).toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })}</div>
                  {series.map((s, i) => {
                    const p = nearest(hover)[i];
                    return (
                      <div key={s.name} className="flex items-center gap-1.5 text-fg-secondary">
                        <span className="h-2 w-2 rounded-sm" style={{ background: s.colour }} />
                        {s.name}: <span className="tabular-nums text-fg">{p?.v === null || p?.v === undefined ? "—" : `${format(p.v)}${unit}`}</span>
                      </div>
                    );
                  })}
                </>
              ),
            }}
          />
        )}
      </div>
    </div>
  );
}

export interface Dot {
  x: number;
  y: number;
  series: number;
  title: ReactNode;
  href?: string;
}

/** Points on two shared-unit axes, with the y = x line (for "planned against actual"). */
export function Scatter({ dots, series, xLabel, yLabel, format = (v: number) => v.toFixed(0), height = 260, onPick }: { dots: Dot[]; series: { name: string; colour: string }[]; xLabel: string; yLabel: string; format?: (v: number) => string; height?: number; onPick?: (d: Dot) => void }) {
  const [ref, width] = useWidth();
  const [tip, setTip] = useState<Tip | null>(null);
  const pad = { l: 44, r: 12, t: 8, b: 34 };
  const max = Math.max(1, ...dots.flatMap((d) => [d.x, d.y]));
  const { top, step } = niceScale(max);
  const iw = Math.max(1, width - pad.l - pad.r);
  const ih = height - pad.t - pad.b;
  const x = (v: number) => pad.l + (v / top) * iw;
  const y = (v: number) => pad.t + ih - (v / top) * ih;
  const ticks = Array.from({ length: Math.round(top / step) + 1 }, (_, i) => i * step);
  return (
    <div className="space-y-2">
      <Legend items={series} />
      <div ref={ref} className="relative" onMouseLeave={() => setTip(null)}>
        {width > 0 && (
          <svg width={width} height={height} role="img" aria-label={`${yLabel} against ${xLabel}`}>
            {ticks.map((t) => (
              <g key={t}>
                <line x1={pad.l} x2={width - pad.r} y1={y(t)} y2={y(t)} stroke="var(--chart-grid)" />
                <text x={pad.l - 6} y={y(t)} dy="0.32em" textAnchor="end" className="fill-fg-muted text-[10px] tabular-nums">
                  {format(t)}
                </text>
                <text x={x(t)} y={pad.t + ih + 14} textAnchor="middle" className="fill-fg-muted text-[10px] tabular-nums">
                  {format(t)}
                </text>
              </g>
            ))}
            <line x1={x(0)} y1={y(0)} x2={x(top)} y2={y(top)} stroke="var(--chart-axis)" strokeDasharray="4 4" />
            <text x={x(top) - 4} y={y(top) + 12} textAnchor="end" className="fill-fg-muted text-[10px]">
              on the estimate
            </text>
            <text x={pad.l + iw / 2} y={height - 4} textAnchor="middle" className="fill-fg-secondary text-[10px]">
              {xLabel}
            </text>
            <text transform={`translate(10 ${pad.t + ih / 2}) rotate(-90)`} textAnchor="middle" className="fill-fg-secondary text-[10px]">
              {yLabel}
            </text>
            {dots.map((d, i) => (
              <g key={i}>
                <circle cx={x(d.x)} cy={y(d.y)} r={4.5} fill={series[d.series]?.colour} stroke="rgb(var(--surface-raised))" strokeWidth={2} />
                <circle
                  cx={x(d.x)}
                  cy={y(d.y)}
                  r={10}
                  fill="transparent"
                  className={onPick ? "cursor-pointer" : ""}
                  onClick={() => onPick?.(d)}
                  onMouseMove={(e) => setTip({ x: e.nativeEvent.offsetX, y: e.nativeEvent.offsetY, content: d.title })}
                />
              </g>
            ))}
          </svg>
        )}
        <Tooltip tip={tip} width={width} />
      </div>
    </div>
  );
}

/** A horizontal bar row: label, bar, value. For ranked lists (filament by colour, errors by count). */
export function HBar({ label, value, of, colour, right }: { label: ReactNode; value: number; of: number; colour: string; right: ReactNode }) {
  return (
    <div className="grid grid-cols-[minmax(0,10rem)_1fr_auto] items-center gap-3 text-sm">
      <div className="min-w-0 truncate">{label}</div>
      <div className="h-2.5 rounded-sm bg-surface-sunken">
        <div className="h-2.5 rounded-r" style={{ width: `${of > 0 ? Math.max(1, (value / of) * 100) : 0}%`, background: colour }} />
      </div>
      <div className="whitespace-nowrap text-right tabular-nums text-fg-secondary">{right}</div>
    </div>
  );
}

/* Small ones, for a card that answers a question: no axes, the numbers are said beside them. */

/** A line on two quiet guides, its last point marked. Gaps are left out. */
export function TinyLine({ points, lo, hi, label, height = 92 }: { points: (number | null)[]; lo: number; hi: number; label: string; height?: number }) {
  const [ref, width] = useWidth();
  const at = points.flatMap((v, i) => (v === null ? [] : [[8 + (i * (width - 16)) / Math.max(1, points.length - 1), 8 + (1 - (v - lo) / (hi - lo || 1)) * (height - 16)] as const]));
  return (
    <div ref={ref} className="min-w-0">
      {width > 0 && (
        <svg width={width} height={height} role="img" aria-label={label} className="block">
          <path d={`M0 8H${width}M0 ${height - 8}H${width}`} stroke="var(--chart-grid)" />
          <path d={at.map(([x, y], i) => `${i ? "L" : "M"}${x.toFixed(1)} ${y.toFixed(1)}`).join("")} fill="none" stroke="var(--series-1)" strokeWidth={2.5} strokeLinecap="round" strokeLinejoin="round" />
          {at.length > 0 && <circle cx={at[at.length - 1][0]} cy={at[at.length - 1][1]} r={5} fill="var(--series-1)" />}
        </svg>
      )}
    </div>
  );
}

/** Columns side by side, one per value; hover or a screen reader gets each. */
export function TinyBars({ values, titles, height = 76 }: { values: number[]; titles: string[]; height?: number }) {
  const max = Math.max(...values, 0);
  return (
    <div className="flex items-end gap-[3px] sm:gap-1" style={{ height }}>
      {values.map((v, i) => (
        <div key={i} title={titles[i]} className="flex h-full min-w-0 flex-1 items-end">
          <div className="w-full rounded-t-[3px]" style={{ height: v > 0 ? Math.max(3, (v / max) * height) : 2, background: v > 0 ? "var(--series-1)" : "rgb(var(--border-strong))" }} />
        </div>
      ))}
    </div>
  );
}

/** A name, a bar and its figure on one line. */
export function NameBar({ name, share, value, colour = "var(--series-1)", edge }: { name: ReactNode; share: number; value: ReactNode; colour?: string; edge?: boolean }) {
  return (
    <div className="grid h-8 grid-cols-[minmax(0,6.5rem)_minmax(0,1fr)_auto] items-center gap-3 text-sm">
      <span className="truncate">{name}</span>
      <span className="h-2.5 overflow-hidden rounded-full bg-surface-control">
        <span className={`block h-full rounded-full ${edge ? "filament-edge" : ""}`} style={{ width: `${Math.max(share > 0 ? 3 : 0, Math.min(1, share) * 100)}%`, background: colour }} />
      </span>
      <span className="min-w-[2.75rem] text-right font-semibold tabular">{value}</span>
    </div>
  );
}

/** Days in columns of a week, darker for more; for a card. */
export function TinyDays({ days, format }: { days: { day: string; value: number }[]; format: (v: number) => string }) {
  if (!days.length) return null;
  const max = Math.max(...days.map((d) => d.value)), lead = (new Date(`${days[0].day}T12:00:00`).getDay() + 6) % 7;
  return (
    <div className="grid grid-flow-col grid-rows-7 gap-1" role="img" aria-label="Print time each day">
      {Array.from({ length: lead }, (_, i) => <span key={-i - 1} />)}
      {days.map((d) => (
        <span key={d.day} title={`${new Date(`${d.day}T12:00:00`).toLocaleDateString("en-US", { month: "short", day: "numeric" })}: ${d.value ? format(d.value) : "nothing"}`} className={`h-2.5 rounded-[3px] ${d.value ? "" : "bg-surface-control"}`} style={d.value ? { background: SEQ[Math.min(4, Math.floor((d.value / max) * 5 - 1e-9))] } : undefined} />
      ))}
    </div>
  );
}
