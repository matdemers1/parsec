import type { ReactNode } from "react";
import { useWide } from "../lib/road.ts";
import { Dialog } from "./dialog.tsx";

/**
 * What's picked in a list: a card beside it that stays in view, or a sheet over the page where there's no room, which
 * opens only once something is pressed. `asked`: someone pressed it, rather than the page picking the first.
 */
export function SidePanel({ label, asked, onClose, children }: { label: string; asked: boolean; onClose: () => void; children: ReactNode }) {
  const wide = useWide();
  if (wide)
    return (
      <aside aria-label={label} className="card sticky top-6 max-h-[calc(100vh-3rem)] w-[340px] shrink-0 overflow-y-auto p-6">
        {children}
      </aside>
    );
  if (!asked) return null;
  return (
    <Dialog title={label} label={label} width="sm" bare onClose={onClose}>
      <div className="p-6">{children}</div>
    </Dialog>
  );
}

export const PanelLabel = ({ children }: { children: ReactNode }) => <h3 className="mb-2 mt-5 text-[13px] text-fg-secondary">{children}</h3>;
