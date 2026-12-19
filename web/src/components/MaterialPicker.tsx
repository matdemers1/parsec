import { useMemo } from "react";
import { materialLabel, needsHardened, useMaterials, type MaterialInfo } from "../lib/materials.ts";

/**
 * Pick what a project prints in (PARSEC-T-22.2): Bambu Studio's filament lines, the two Parsec always had first, then the
 * rest by brand and type. Bambu's own lines come with Bambu's colours; other brands take colours you add. Support
 * filaments are left out: Parsec doesn't print supports in another filament.
 */
export function MaterialPicker({ value, onChange, disabled, label = "Material" }: { value: string; onChange: (id: string, m: MaterialInfo | undefined) => void; disabled?: boolean; label?: string }) {
  const { list, source } = useMaterials();
  const groups = useMemo(() => {
    const out = new Map<string, MaterialInfo[]>();
    for (const m of list) {
      if (m.seeded || m.support) continue;
      const k = `${m.vendor === "Bambu Lab" ? "Bambu" : m.vendor} ${m.type}`;
      out.set(k, [...(out.get(k) ?? []), m]);
    }
    return [...out].sort(([a], [b]) => (a.startsWith("Bambu") === b.startsWith("Bambu") ? a.localeCompare(b) : a.startsWith("Bambu") ? -1 : 1));
  }, [list]);
  const seeded = list.filter((m) => m.seeded);
  const known = list.some((m) => m.id === value);
  return (
    <span className="inline-flex flex-wrap items-center gap-2">
      <select
        className="input input-sm w-auto max-w-full"
        aria-label={label}
        value={value}
        disabled={disabled}
        onChange={(e) => onChange(e.target.value, list.find((m) => m.id === e.target.value))}
      >
        {!known && <option value={value}>{materialLabel(value, list)}</option>}
        <optgroup label="Most used">
          {seeded.map((m) => (
            <option key={m.id} value={m.id}>
              {m.name}
            </option>
          ))}
        </optgroup>
        {groups.map(([g, ms]) => (
          <optgroup key={g} label={g}>
            {ms.map((m) => (
              <option key={m.id} value={m.id}>
                {m.name}
                {needsHardened(m) ? " (hardened nozzle)" : ""}
              </option>
            ))}
          </optgroup>
        ))}
      </select>
      {source === "seed" && <span className="text-xs text-fg-muted">More filaments appear once the slicer service is running.</span>}
    </span>
  );
}
