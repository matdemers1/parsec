import { createContext, useCallback, useContext, useState, type ReactNode } from "react";

interface Toast {
  id: number;
  text: string;
  tone: "good" | "bad" | "info";
  action?: { label: string; run: () => void | Promise<void> };
}

const Ctx = createContext<(t: Omit<Toast, "id">, ms?: number) => void>(() => {});
export const useToast = () => useContext(Ctx);

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<Toast[]>([]);
  const push = useCallback((t: Omit<Toast, "id">, ms = 8000) => {
    const id = Date.now() + Math.random();
    setToasts((all) => [...all.slice(-2), { ...t, id }]);
    setTimeout(() => setToasts((all) => all.filter((x) => x.id !== id)), ms);
  }, []);
  return (
    <Ctx.Provider value={push}>
      {children}
      <div className="pointer-events-none fixed inset-x-0 bottom-14 z-[60] lg:bottom-0 flex flex-col items-center gap-2 p-4 pb-[max(1rem,env(safe-area-inset-bottom))]">
        {toasts.map((t) => (
          <div
            key={t.id}
            role="status"
            className={`pointer-events-auto flex w-full max-w-md items-center gap-3 rounded-xl border px-4 py-3 shadow-2xl ${t.tone === "bad" ? "border-status-bad/50 bg-surface-raised" : "border-edge bg-surface-raised"}`}
          >
            <span className={`h-2.5 w-2.5 shrink-0 rounded-full ${t.tone === "good" ? "bg-status-good" : t.tone === "bad" ? "bg-status-bad" : "bg-accent-teal"}`} />
            <span className="flex-1 text-sm">{t.text}</span>
            {t.action && (
              <button
                className="btn-ghost"
                onClick={async () => {
                  setToasts((all) => all.filter((x) => x.id !== t.id));
                  await t.action!.run();
                }}
              >
                {t.action.label}
              </button>
            )}
          </div>
        ))}
      </div>
    </Ctx.Provider>
  );
}
