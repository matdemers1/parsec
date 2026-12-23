import type { ReactNode } from "react";

/** A few lines of plain words with the ones you can change marked: New project's review and Add spools, nowhere else. */
export const WORD = "inline-block max-w-full truncate rounded-xl bg-surface-control px-3 py-1 align-middle font-semibold leading-snug text-fg hover:bg-surface-selected disabled:opacity-60";
export const Line = ({ children }: { children: ReactNode }) => <div className="text-[17px] leading-[42px] text-fg-secondary sm:text-[22px] sm:leading-[46px]">{children}</div>;
