import { Link } from "react-router-dom";
import type { WorkspacePrinter } from "../lib/api.ts";
import { kg } from "../lib/format.ts";

/**
 * The colours a printer sticks to until they're finished, and how much of each is left. Each project chooses its own
 * (src/domain/focus.ts), so a line goes to that project's printers, where it's changed.
 */
export function FocusNote({ focus }: { focus: WorkspacePrinter["focus"] }) {
  if (!focus.length) return null;
  return (
    <ul className="space-y-1.5">
      {focus.map((f) => (
        <li key={f.slug}>
          <Link to={`/p/${f.slug}/settings#printers`} className="flex items-start gap-2 text-[13px] text-fg-secondary hover:text-fg">
            <span className="mt-[5px] h-2.5 w-2.5 shrink-0 rounded-full filament-edge" style={{ background: f.hex }} />
            <span className="min-w-0">
              {f.plates ? `${f.name} until it's finished: ${f.plates} ${f.plates === 1 ? "plate" : "plates"}, ${kg(f.grams)}` : `Set to ${f.name}, with no plates in it now`}
              <span className="block truncate text-fg-muted">{f.project}</span>
            </span>
          </Link>
        </li>
      ))}
    </ul>
  );
}
