import { useEffect, useRef } from "react";

/**
 * Run something once typing pauses: `run` is the page's own as it is by then, not as it was at the key press. A router
 * change made in between (Clear, another filter) would otherwise be undone by the older one.
 */
export function useAfterTyping(typed: string, run: () => void, ms = 300) {
  const now = useRef(run);
  now.current = run;
  const first = useRef(true);
  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    const t = setTimeout(() => now.current(), ms);
    return () => clearTimeout(t);
  }, [typed]);
}
