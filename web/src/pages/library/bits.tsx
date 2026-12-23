import { useState, type ReactNode } from "react";
import { Icon } from "../../components/icons.tsx";
import { thumbOf } from "../../lib/library.ts";

/** A model's picture, as it sits on the bed. Nothing shows while the picture isn't made yet. */
export function Thumb({ slug, id, className = "h-12 w-12 rounded-xl" }: { slug: string; id: number; className?: string }) {
  return (
    <span className={`picture relative ${className}`}>
      <img src={thumbOf(slug, id)} alt="" loading="lazy" className="absolute inset-0 h-full w-full object-contain" onError={(e) => (e.currentTarget.style.visibility = "hidden")} />
    </span>
  );
}

/** A common print's picture, in the colour it was last printed in. */
export function PrintPicture({ item, hex, className = "h-12 w-12 rounded-xl" }: { item: { id: number; files: string[]; lastFilament: { hex: string } | null }; hex?: string; className?: string }) {
  const colour = (hex ?? item.lastFilament?.hex ?? "#f1f1ee").replace("#", "").slice(0, 6);
  return (
    <span className={`picture relative ${className}`}>
      <img key={item.files.length} src={`/api/common/items/${item.id}/picture.png?hex=${colour}&n=${item.files.length}`} alt="" loading="lazy" className="absolute inset-0 h-full w-full object-contain p-[6%]" onError={(e) => (e.currentTarget.style.visibility = "hidden")} />
    </span>
  );
}

/** A part of a page that folds away. `right`: what's in it, seen when it's closed. */
export function Fold({ name, note, open, onOpen, right, children }: { name: string; note?: ReactNode; open: boolean; onOpen: () => void; right?: ReactNode; children: ReactNode }) {
  return (
    <section className="border-t border-edge pt-2" aria-label={name}>
      <button type="button" aria-expanded={open} onClick={onOpen} className="flex min-h-[48px] w-full items-center gap-3 rounded-2xl px-2 text-left hover:bg-surface-raised">
        <Icon name="chevron" className={`h-4 w-4 shrink-0 text-fg-muted transition-transform ${open ? "rotate-90" : ""}`} />
        <span className="flex min-w-0 flex-1 flex-wrap items-baseline gap-x-2.5">
          <span className="text-lg font-semibold">{name}</span>
          {note && <span className="text-[13px] text-fg-secondary">{note}</span>}
        </span>
        {!open && right}
      </button>
      {open && <div className="pb-4 pt-2">{children}</div>}
    </section>
  );
}

/** Remembers which parts of a page are folded. */
export function useFolds(key: string, shut: string[] = []) {
  const [closed, setClosed] = useState<string[]>(() => {
    try {
      return JSON.parse(localStorage.getItem(key) ?? "null") ?? shut;
    } catch {
      return shut;
    }
  });
  const flip = (id: string) => {
    const next = closed.includes(id) ? closed.filter((x) => x !== id) : [...closed, id];
    setClosed(next);
    localStorage.setItem(key, JSON.stringify(next));
  };
  return { isOpen: (id: string) => !closed.includes(id), flip };
}

/** A fact in a strip along the top of a page: what it is, and the number. */
export function Fact({ label, children, tone = "" }: { label: string; children: ReactNode; tone?: string }) {
  return (
    <div className="min-w-0">
      <div className="text-[13px] text-fg-secondary">{label}</div>
      <div className={`text-[15px] font-semibold tabular sm:text-[17px] ${tone}`}>{children}</div>
    </div>
  );
}
export const Facts = ({ children }: { children: ReactNode }) => <div className="card grid grid-cols-2 gap-x-8 gap-y-3 px-6 py-4 sm:flex sm:flex-wrap sm:gap-x-12">{children}</div>;

/** A line of a detail panel: a name and its value at the ends of a row. */
export const Line = ({ label, children, tone = "" }: { label: string; children: ReactNode; tone?: string }) => (
  <div className="flex items-baseline justify-between gap-4 py-1.5 text-sm">
    <span className="text-fg-secondary">{label}</span>
    <span className={`text-right font-semibold tabular ${tone}`}>{children}</span>
  </div>
);
