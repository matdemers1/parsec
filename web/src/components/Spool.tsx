import { useId } from "react";

/**
 * A roll of filament, drawn from its colour and how full it is, seen a little from the side: the front rim with three
 * spokes, the wound filament, the back rim behind it. Two rims in grey that show on black and on white alike.
 */
const HOLE = 11;
const FULL = 41;
export function Spool({ hex, left = 1, size = 44, className = "", label }: { hex: string; /** 0 empty, 1 full. */ left?: number; size?: number; className?: string; label?: string }) {
  const id = useId();
  const f = Math.max(0, Math.min(1, left));
  // The wound radius for what's left: by area, as filament fills a spool.
  const r = f <= 0 ? 0 : Math.sqrt(HOLE * HOLE + f * (FULL * FULL - HOLE * HOLE)) + 1;
  const [cx, cy, bx, by] = [45, 51, 57, 49];
  const side = "rgb(var(--spool-side))";
  const spoke = (deg: number, x: number, y: number, k = 1) => {
    const a = (deg * Math.PI) / 180;
    return <line key={`${deg}${x}`} x1={x + 11 * Math.cos(a) * 0.96} y1={y + 11 * Math.sin(a)} x2={x + 43 * Math.cos(a) * 0.96} y2={y + 43 * Math.sin(a)} strokeWidth={5 * k} />;
  };
  const rings = r > 20 ? Array.from({ length: Math.floor((r - 15) / 4.5) }, (_, i) => 15 + i * 4.5) : [];
  return (
    <svg viewBox="0 0 104 100" width={size * 1.04} height={size} className={`shrink-0 ${className}`} role={label ? "img" : undefined} aria-label={label} aria-hidden={label ? undefined : true}>
      <defs>
        <linearGradient id={id} x1="0.15" y1="0" x2="0.85" y2="1">
          <stop offset="0" stopColor="#fff" stopOpacity="0.22" />
          <stop offset="0.45" stopColor="#fff" stopOpacity="0" />
          <stop offset="1" stopColor="#000" stopOpacity="0.28" />
        </linearGradient>
      </defs>
      <g fill="none" stroke={side} strokeWidth={4} opacity={0.75}>
        <ellipse cx={bx} cy={by} rx={42} ry={44.5} />
        {[-30, 90, 210].map((d) => spoke(d, bx, by, 0.8))}
      </g>
      {r > 0 && (
        <g>
          {/* The wound filament's far edge and side, then its face. */}
          <path d={`M ${cx} ${cy - r} L ${bx} ${by - r} A ${r * 0.96} ${r} 0 0 1 ${bx} ${by + r} L ${cx} ${cy + r} Z`} fill={hex} />
          <path d={`M ${cx} ${cy - r} L ${bx} ${by - r} A ${r * 0.96} ${r} 0 0 1 ${bx} ${by + r} L ${cx} ${cy + r} Z`} fill="#000" opacity={0.3} />
          <ellipse cx={cx} cy={cy} rx={r * 0.96} ry={r} fill={hex} stroke="rgb(var(--filament-line))" strokeWidth={0.9} />
          <ellipse cx={cx} cy={cy} rx={r * 0.96} ry={r} fill={`url(#${id})`} />
          <g fill="none" stroke="#000" strokeOpacity={0.16} strokeWidth={0.9}>
            {rings.map((x) => (
              <ellipse key={x} cx={cx} cy={cy} rx={x * 0.96} ry={x} />
            ))}
          </g>
        </g>
      )}
      <g fill="none" stroke={side}>
        <ellipse cx={cx} cy={cy} rx={42.5} ry={45.5} strokeWidth={4.6} />
        {[-30, 90, 210].map((d) => spoke(d, cx, cy))}
        <ellipse cx={cx} cy={cy} rx={11.5} ry={12.5} strokeWidth={5.5} />
      </g>
      <ellipse cx={cx + 1} cy={cy} rx={8.4} ry={9.4} fill="#000" fillOpacity={0.45} />
    </svg>
  );
}
