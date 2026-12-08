import { useEffect, useRef } from "react";
import { useTheme } from "../lib/theme.ts";

/**
 * Cloudflare Turnstile (PARSEC-P-18): the human check on sign-up and drop-off forms. Calls `onToken` with the answer
 * once solved, and with null when it expires or fails. A token works once: bump `resetKey` after a failed submit.
 */

type TurnstileApi = {
  render: (el: HTMLElement, opts: Record<string, unknown>) => string;
  remove: (id: string) => void;
};
declare global {
  interface Window {
    turnstile?: TurnstileApi;
  }
}

let loading: Promise<TurnstileApi> | null = null;
function loadTurnstile(): Promise<TurnstileApi> {
  loading ??= new Promise((resolve, reject) => {
    if (window.turnstile) return resolve(window.turnstile);
    const s = document.createElement("script");
    s.src = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";
    s.async = true;
    s.onload = () => (window.turnstile ? resolve(window.turnstile) : reject(new Error("Turnstile didn't load")));
    s.onerror = () => {
      loading = null;
      reject(new Error("couldn't load the human check"));
    };
    document.head.appendChild(s);
  });
  return loading;
}

export function Turnstile({ siteKey, action, onToken, resetKey = 0 }: { siteKey: string; action: string; onToken: (token: string | null) => void; resetKey?: number }) {
  const el = useRef<HTMLDivElement>(null);
  const cb = useRef(onToken);
  cb.current = onToken;
  const [theme] = useTheme();
  const failed = useRef<HTMLParagraphElement>(null);

  useEffect(() => {
    let id: string | null = null;
    let gone = false;
    cb.current(null);
    loadTurnstile()
      .then((t) => {
        if (gone || !el.current) return;
        id = t.render(el.current, {
          sitekey: siteKey,
          action,
          theme: theme === "auto" ? "auto" : theme,
          size: "flexible",
          callback: (token: string) => cb.current(token),
          "expired-callback": () => cb.current(null),
          "error-callback": () => cb.current(null),
        });
      })
      .catch((e: Error) => {
        if (failed.current) failed.current.textContent = `${e.message}. Check your connection and reload the page.`;
      });
    return () => {
      gone = true;
      if (id && window.turnstile) window.turnstile.remove(id);
    };
  }, [siteKey, action, theme, resetKey]);

  return (
    <div>
      <div ref={el} className="min-h-[65px]" />
      <p ref={failed} role="alert" className="text-sm text-status-bad empty:hidden" />
    </div>
  );
}
