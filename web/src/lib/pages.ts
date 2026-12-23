import { lazy, type ComponentType } from "react";

/**
 * Pages load when they're opened, so a phone at the printer doesn't fetch Admin first (PARSEC-T-33.5). The rest follow
 * once the first page is quiet, so moving around is still instant.
 */
const RELOADED = "parsec.reloaded";
const waiting: (() => Promise<unknown>)[] = [];

export function page<M, K extends keyof M>(load: () => Promise<M>, name: K) {
  waiting.push(load);
  return lazy(async () => {
    try {
      return { default: (await load())[name] as ComponentType };
    } catch (e) {
      // An update took the old files away while this tab was open: load the new ones, once.
      const last = Number(sessionStorage.getItem(RELOADED) ?? 0);
      if (Date.now() - last < 60_000) throw e;
      sessionStorage.setItem(RELOADED, String(Date.now()));
      location.reload();
      return new Promise<never>(() => undefined);
    }
  });
}

/** Fetch every other page, one at a time, when there's nothing else to do. Not on a connection that asks to save data. */
export function loadTheRest() {
  if ((navigator as { connection?: { saveData?: boolean } }).connection?.saveData) return;
  const next = () => {
    const load = waiting.shift();
    if (load) void load().then(() => setTimeout(next, 50), () => undefined);
  };
  setTimeout(next, 3000);
}
