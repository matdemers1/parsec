import { useCallback, useSyncExternalStore } from "react";

/** Dark is the default; Light and Auto (follow the system) are opt-in, stored per browser (PARSEC-T-16.1). */
export type Theme = "dark" | "light" | "auto";

const KEY = "parsec-theme";
const listeners = new Set<() => void>();

export function readTheme(): Theme {
  const t = document.documentElement.dataset.theme;
  return t === "light" || t === "auto" ? t : "dark";
}

export function setTheme(t: Theme) {
  document.documentElement.dataset.theme = t;
  try {
    if (t === "dark") localStorage.removeItem(KEY);
    else localStorage.setItem(KEY, t);
  } catch {
    // private mode: the choice lasts until the tab closes
  }
  listeners.forEach((l) => l());
}

function subscribe(l: () => void) {
  listeners.add(l);
  return () => listeners.delete(l);
}

export function useTheme(): [Theme, (t: Theme) => void] {
  const theme = useSyncExternalStore(subscribe, readTheme, () => "dark" as Theme);
  return [theme, useCallback(setTheme, [])];
}
