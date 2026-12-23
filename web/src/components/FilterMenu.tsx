import { useState, type ReactNode } from "react";
import { Popover } from "./dialog.tsx";
import { Icon } from "./icons.tsx";

export interface FilterOption {
  id: string;
  label: string;
  n?: number;
  /** Its color, for filaments. */
  hex?: string;
}

const ROW = "flex min-h-[40px] w-full items-center gap-3 rounded-[10px] px-3 text-left text-sm font-medium hover:bg-surface-control";

/**
 * A filter you can pick several of, each with how many it would find. The button says what's picked: "4 makers", or its
 * name when it's one. `one`: only a single choice, the first option being none.
 */
export function FilterMenu({ any, many, options, value, onChange, one, foot }: { /** "Any maker" */ any: string; /** "makers" */ many: string; options: FilterOption[]; value: string[]; onChange: (v: string[]) => void; one?: boolean; foot?: (close: () => void) => ReactNode }) {
  const [at, setAt] = useState<HTMLElement | null>(null);
  const text = value.length === 0 ? any : value.length === 1 ? (options.find((o) => o.id === value[0])?.label ?? any) : `${value.length} ${many}`;
  const flip = (id: string) => {
    if (one) return (onChange(value[0] === id || !id ? [] : [id]), setAt(null));
    onChange(value.includes(id) ? value.filter((v) => v !== id) : [...value, id]);
  };
  return (
    <>
      <button type="button" aria-haspopup="dialog" aria-expanded={!!at} onClick={(e) => setAt(at ? null : e.currentTarget)} className={`inline-flex h-10 max-w-[14rem] shrink-0 items-center gap-2 rounded-xl pl-3.5 pr-3 text-[13px] font-medium ${value.length ? "bg-surface-selected text-fg" : "bg-surface-sunken text-fg-secondary hover:text-fg"}`}>
        <span className="truncate">{text}</span>
        <Icon name="down" className="h-4 w-4 shrink-0 text-fg-muted" />
      </button>
      {at && (
        <Popover at={at} label={any} width="w-72 max-w-[calc(100vw-2rem)] !rounded-2xl !p-2" onClose={() => setAt(null)}>
          <div role={one ? "radiogroup" : "group"} aria-label={any}>
            {(one ? [{ id: "", label: any }, ...options] : options).map((o: FilterOption) => {
              const on = one ? (value[0] ?? "") === o.id : value.includes(o.id);
              return (
                <button key={o.id} type="button" role={one ? "radio" : "checkbox"} aria-checked={on} className={ROW} onClick={() => flip(o.id)}>
                  <span className={`grid h-5 w-5 shrink-0 place-items-center ${one ? "rounded-full border-[1.5px]" : "rounded-md"} ${on ? (one ? "border-fg" : "bg-fg text-surface-canvas") : `border-fg-muted ${one ? "" : "border-[1.5px]"}`}`}>
                    {on && (one ? <span className="h-2.5 w-2.5 rounded-full bg-fg" /> : <Icon name="check" className="h-3.5 w-3.5" weight={3} />)}
                  </span>
                  {o.hex && <span className="h-3 w-3 shrink-0 rounded-full filament-edge" style={{ background: o.hex }} />}
                  <span className="min-w-0 flex-1 truncate">{o.label}</span>
                  {o.n !== undefined && <span className="tabular text-[13px] text-fg-secondary">{o.n}</span>}
                </button>
              );
            })}
          </div>
          {(foot || (!one && value.length > 0)) && (
            <div className="mt-1.5 border-t border-edge-strong pt-1.5">
              {foot?.(() => setAt(null))}
              {!one && value.length > 0 && (
                <button type="button" className={`${ROW} text-fg-secondary`} onClick={() => (onChange([]), setAt(null))}>
                  {any}
                </button>
              )}
            </div>
          )}
        </Popover>
      )}
    </>
  );
}

export const filterRow = ROW;
