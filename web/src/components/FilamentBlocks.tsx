import { spoolKind, useTrayName } from "../lib/colourName.ts";
import { useMaterials } from "../lib/materials.ts";
import type { AmsTray, PrinterLive } from "../lib/printers.ts";
import { loadedTrays, loadOf } from "../lib/today.ts";
import type { ScheduleSlot } from "../lib/api.ts";
import { clockDay } from "./PrinterCards.tsx";
import { Icon } from "./icons.tsx";

/** One spool as a block of its colour, filled by how much is left (PARSEC-T-40.1). */
export function FilamentBlock({ hex, left, active, className = "h-[84px]", label }: { hex: string | null; /** 0-100; null when nobody knows. */ left: number | null; active?: boolean; className?: string; label?: string }) {
  return (
    <span role={label ? "img" : undefined} aria-label={label} title={label} className={`relative block w-full overflow-hidden rounded-[14px] bg-surface-sunken ${active ? "outline outline-2 outline-offset-2 outline-fg" : ""} ${className}`}>
      {hex ? (
        <span className="absolute inset-x-0 bottom-0 filament-edge" style={{ height: `${left === null ? 100 : Math.max(5, left)}%`, background: hex, borderRadius: left !== null && left < 92 ? "0 0 14px 14px" : "14px" }} />
      ) : (
        <span className="absolute inset-0 rounded-[14px] border border-dashed border-edge-strong" />
      )}
    </span>
  );
}

interface Want {
  name: string;
  /** The plate's material id. */
  material: string;
  hex: string;
  /** null: before the next plate can start. */
  at: string | null;
}

/** What has to go in next: for the plate starting now, else the first planned one whose colour isn't loaded. */
export function wanted(plates: ScheduleSlot[], live: PrinterLive | undefined, now: boolean): Want | null {
  for (const [i, p] of plates.entries()) {
    const l = loadOf({ ...p, slots: p.slots ?? null }, live);
    if (l.state === "swap" || (l.state === "guess" && !l.same)) return { name: l.name, material: p.material, hex: l.hex, at: i === 0 && now ? null : p.start };
    // Without a look inside, only the next change is worth guessing at.
    if (l.state === "guess" && i > 0) return null;
  }
  return null;
}

const amount = (t: AmsTray, grams: number | null) => (grams !== null ? `${grams} g` : t.remain !== null ? `${t.remain}%` : "");

/**
 * What's in a printer, in a row of blocks, and the one to load next beside them: an outline while there's room for it,
 * or an arrow from the spool it replaces.
 */
export function LoadedRow({ live, loaded, want, onShelf, small }: { live: PrinterLive | undefined; loaded: { name: string; hex: string } | null; want: Want | null; onShelf?: number | null; small?: boolean }) {
  const name = useTrayName();
  const materials = useMaterials();
  const trays = loadedTrays(live);
  const seen = !!live?.watched && live.connected && !!live.telemetry;
  const h = small ? "h-9 rounded-[11px]" : trays.length > 4 ? "h-[52px]" : "h-[84px]";
  const swap = want && !want.at && (seen ? trays.length === 1 : !!loaded);
  if (!trays.length && !loaded && !want) return null;
  const Item = ({ title, kind, sub, warn, children }: { title: string; kind?: string; sub: string; warn?: boolean; children: React.ReactNode }) => (
    <li className={small ? "w-9" : "min-w-0 max-w-[92px] flex-1 basis-[62px]"}>
      {children}
      {!small && (
        <>
          <span className={`mt-2 block truncate text-[13px] font-semibold leading-tight ${warn ? "text-status-warn" : ""}`} title={title}>
            {title}
          </span>
          {kind && <span className="mt-0.5 line-clamp-2 block text-[13px] leading-tight text-fg-secondary" title={kind}>{kind}</span>}
          <span className={`block truncate text-[13px] tabular ${warn ? "text-status-warn" : "text-fg-secondary"}`}>{sub}</span>
        </>
      )}
    </li>
  );
  const next = want && (
    <Item title={want.name} kind={materials.list.find((m) => m.id === want.material)?.line} sub={want.at ? clockDay(new Date(want.at)) : onShelf != null ? `${onShelf} g` : "Next"} warn={!!want.at || !swap}>
      {swap ? (
        <FilamentBlock hex={want.hex} left={100} className={h} label={`Next: ${want.name}`} />
      ) : (
        <span className={`grid w-full place-items-center rounded-[14px] border border-dashed border-status-warn text-status-warn ${h}`} title={`Load ${want.name}`}>
          <Icon name="plus" className="h-4 w-4" />
        </span>
      )}
    </Item>
  );
  return (
    <ul className={`flex ${small ? "gap-1.5" : "gap-2.5"}`} aria-label="Loaded">
      {seen
        ? trays.map((l) => (
            <Item key={l.label} title={name(l.t)} kind={spoolKind(l.t)} sub={amount(l.t, l.grams)}>
              <FilamentBlock hex={l.t.colour} left={l.t.remain} className={h} label={`${l.label}: ${name(l.t)}, ${spoolKind(l.t)}${l.t.remain !== null ? `, ${l.t.remain}% left` : ""}`} />
            </Item>
          ))
        : loaded && (
            <Item title={loaded.name} sub="Used last">
              <FilamentBlock hex={loaded.hex} left={null} className={h} label={`Used last: ${loaded.name}`} />
            </Item>
          )}
      {swap && (
        <li aria-hidden className={`grid w-7 shrink-0 place-items-center text-status-warn ${h}`}>
          <Icon name="right" className="h-5 w-5" />
        </li>
      )}
      {next}
    </ul>
  );
}
