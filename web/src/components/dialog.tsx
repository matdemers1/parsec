import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useId, useRef, useState, type FormEvent, type KeyboardEvent as ReactKeyboardEvent, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { Icon } from "./Layout.tsx";

/*
 * The app's dialogs, questions and menus (PARSEC-T-33.2). Nothing in the app calls the browser's confirm, alert or
 * prompt, or draws its own overlay: a window is a <Dialog>, a question is useAsk(), a row's extra actions are a <Menu>.
 */

/** Open dialogs, oldest first: Escape and the focus trap belong to the last one. */
const stack: symbol[] = [];
/** Whether a window is open: something that opens by itself waits its turn. */
export const dialogOpen = () => stack.length > 0;

/** The last thing that had focus: what a dialog hands it back to, when its button was off while the dialog loaded. */
let lastFocus: HTMLElement | null = null;
document.addEventListener("focusin", (e) => (lastFocus = e.target as HTMLElement));

const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), summary, [tabindex]:not([tabindex="-1"])';

const WIDTH = { sm: "sm:max-w-md", md: "sm:max-w-lg", lg: "sm:max-w-3xl", xl: "sm:max-w-[960px]" };

/**
 * A window over the page: a sheet from the bottom on a phone, centred on a desktop, or a drawer from the right with
 * `side`. Keeps the keyboard inside, closes on Escape or a click outside (unless `busy`), and gives focus back.
 */
export function Dialog({ title, sub, label, width = "md", side, bare, busy, must, role = "dialog", onClose, children }: {
  title: ReactNode;
  sub?: ReactNode;
  /** Its name for a screen reader, when `title` isn't plain text. */
  label?: string;
  width?: keyof typeof WIDTH;
  side?: boolean;
  /** No header and no padding: the window draws its own (two panes, a picture). Its close button floats over it. */
  bare?: boolean;
  /** Something is under way: it can't be closed until that ends. */
  busy?: boolean;
  /** It wants an answer: no close button, and Escape or a click outside does nothing. Its own buttons are the way out. */
  must?: boolean;
  role?: "dialog" | "alertdialog";
  onClose: () => void;
  children: ReactNode;
}) {
  const box = useRef<HTMLDivElement>(null);
  // Read while rendering: by the time effects run, an autoFocus field in here has already taken it.
  const [before] = useState(() => (document.activeElement && document.activeElement !== document.body ? (document.activeElement as HTMLElement) : lastFocus));
  const pressed = useRef(false);
  const id = useId();
  const held = busy || must;
  const latest = useRef({ held, onClose });
  latest.current = { held, onClose };
  useEffect(() => {
    const me = Symbol();
    const was = document.body.style.overflow;
    stack.push(me);
    document.body.style.overflow = "hidden";
    // A field that asked for focus (autoFocus) already has it; otherwise the window itself, not its close button.
    if (!box.current?.contains(document.activeElement)) box.current?.focus();
    const key = (e: KeyboardEvent) => {
      if (stack[stack.length - 1] !== me) return;
      if (e.key === "Escape") {
        // The page under it must not take the same key as its own.
        e.stopPropagation();
        if (!latest.current.held) latest.current.onClose();
      }
      if (e.key !== "Tab" || !box.current) return;
      const all = [...box.current.querySelectorAll<HTMLElement>(FOCUSABLE)].filter((x) => x.offsetParent !== null);
      const [first, last] = [all[0], all[all.length - 1]];
      const at = document.activeElement;
      // Past either end, or somewhere outside: wrap round. Anything else moves on by itself.
      const wrap = !box.current.contains(at) || (e.shiftKey ? at === first || at === box.current : at === last);
      if (first && !wrap) return;
      e.preventDefault();
      (e.shiftKey ? last : first)?.focus();
    };
    document.addEventListener("keydown", key, true);
    return () => {
      stack.splice(stack.indexOf(me), 1);
      document.removeEventListener("keydown", key, true);
      document.body.style.overflow = was;
      if (before?.isConnected) before.focus();
    };
  }, [before]);
  // React events cross a portal, so a click or submit in here would also reach the row or form that opened it.
  const hold = (e: { stopPropagation: () => void }) => e.stopPropagation();
  return createPortal(
    <div
      className={`fixed inset-0 z-50 flex bg-black/60 ${side ? "justify-end" : "items-end justify-center sm:items-center sm:p-4"}`}
      onMouseDown={(e) => (hold(e), (pressed.current = e.target === e.currentTarget))}
      onClick={(e) => (hold(e), pressed.current && e.target === e.currentTarget && !held && onClose())}
      onSubmit={hold}
      onKeyDown={hold}
      onPointerDown={hold}
    >
      <div
        ref={box}
        tabIndex={-1}
        role={role}
        aria-modal
        aria-label={label}
        aria-labelledby={label ? undefined : id}
        className={`relative w-full overflow-y-auto shadow-2xl outline-none ${bare ? "" : "border-edge-strong p-5"} ${side ? "h-full max-w-2xl border-l bg-surface-canvas" : `max-h-[94vh] rounded-t-[28px] bg-surface-raised sm:max-h-[90vh] sm:rounded-[28px] ${bare ? "pb-[env(safe-area-inset-bottom)] sm:pb-0" : "pb-[max(1.25rem,env(safe-area-inset-bottom))] sm:p-6"} ${WIDTH[width]}`}`}
      >
        {bare && !must && (
          <button type="button" className="icon-btn absolute right-4 top-4 z-10 rounded-full bg-surface-control text-fg-secondary" aria-label="Close" disabled={busy} onClick={onClose}>
            <Icon name="close" className="h-4 w-4" />
          </button>
        )}
        <div className={bare ? "sr-only" : "mb-4 flex items-start gap-3"}>
          <div className="min-w-0 flex-1 space-y-1">
            <h2 id={id} className="break-words text-lg font-semibold leading-snug">
              {title}
            </h2>
            {sub && <div className="text-sm text-fg-secondary">{sub}</div>}
          </div>
          {!must && !bare && (
            <button type="button" className="icon-btn -mr-1.5 -mt-1" aria-label="Close" disabled={busy} onClick={onClose}>
              <Icon name="close" className="h-4 w-4" />
            </button>
          )}
        </div>
        {bare ? children : <div className="space-y-4">{children}</div>}
      </div>
    </div>,
    document.body,
  );
}

/** A dialog's buttons: the way out first, the action last. */
export function DialogActions({ children, note }: { children: ReactNode; note?: ReactNode }) {
  return (
    <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
      {note && <span className="mr-auto text-xs text-fg-muted">{note}</span>}
      {children}
    </div>
  );
}

interface Confirm {
  /** The question: "Remove H2S?" */
  title: string;
  /** What happens, and whether it can be undone. */
  body?: ReactNode;
  /** The button that does it, as a verb: "Remove printer". */
  action: string;
  cancel?: string;
  /** It takes something away: a red button. */
  bad?: boolean;
}
interface Prompt {
  title: string;
  body?: ReactNode;
  label: string;
  value?: string;
  action?: string;
  hint?: string;
  unit?: string;
  /** A number field; the answer is still text. */
  number?: boolean;
  /** Says what's wrong with an answer, or nothing when it's fine. */
  check?: (v: string) => string | null | undefined | false;
  /** It takes something away: a red button. */
  bad?: boolean;
}
type Asked = { id: number } & ({ kind: "confirm"; q: Confirm; done: (v: boolean) => void } | { kind: "prompt"; q: Prompt; done: (v: string | null) => void });
interface Ask {
  /** Resolves true when they go ahead. */
  confirm: (q: Confirm) => Promise<boolean>;
  /** Resolves the trimmed answer, or null when they back out. */
  prompt: (q: Prompt) => Promise<string | null>;
}

const Ctx = createContext<Ask>({ confirm: () => Promise.resolve(false), prompt: () => Promise.resolve(null) });
export const useAsk = () => useContext(Ctx);

let next = 0;

export function AskProvider({ children }: { children: ReactNode }) {
  const [asked, setAsked] = useState<Asked[]>([]);
  const [ask] = useState<Ask>(() => ({
    confirm: (q) => new Promise((done) => setAsked((a) => [...a, { id: ++next, kind: "confirm", q, done }])),
    prompt: (q) => new Promise((done) => setAsked((a) => [...a, { id: ++next, kind: "prompt", q, done }])),
  }));
  const drop = useCallback((id: number) => setAsked((a) => a.filter((x) => x.id !== id)), []);
  return (
    <Ctx.Provider value={ask}>
      {children}
      {asked.map((a) => (a.kind === "confirm" ? <ConfirmBox key={a.id} q={a.q} done={(v) => (drop(a.id), a.done(v))} /> : <PromptBox key={a.id} q={a.q} done={(v) => (drop(a.id), a.done(v))} />))}
    </Ctx.Provider>
  );
}

function ConfirmBox({ q, done }: { q: Confirm; done: (v: boolean) => void }) {
  return (
    <Dialog title={q.title} width="sm" role="alertdialog" onClose={() => done(false)}>
      {q.body && <div className="text-sm text-fg-secondary">{q.body}</div>}
      <DialogActions>
        {/* Where it takes something away, Enter backs out. */}
        <button type="button" className="btn-ghost" autoFocus={q.bad} onClick={() => done(false)}>
          {q.cancel ?? "Cancel"}
        </button>
        <button type="button" className={q.bad ? "btn-danger" : "btn-primary"} autoFocus={!q.bad} onClick={() => done(true)}>
          {q.action}
        </button>
      </DialogActions>
    </Dialog>
  );
}

function PromptBox({ q, done }: { q: Prompt; done: (v: string | null) => void }) {
  const [v, setV] = useState(q.value ?? "");
  const [tried, setTried] = useState(false);
  const wrong = q.check?.(v.trim()) || null;
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (wrong) setTried(true);
    else done(v.trim());
  };
  return (
    <Dialog title={q.title} sub={q.body} width="sm" onClose={() => done(null)}>
      <form className="space-y-4" onSubmit={submit}>
        <Field label={q.label} hint={q.hint} error={tried ? wrong : null}>
          <span className="flex items-center gap-2">
            <input className="input" value={v} inputMode={q.number ? "decimal" : undefined} autoFocus onFocus={(e) => e.target.select()} onChange={(e) => setV(e.target.value)} aria-invalid={tried && !!wrong} />
            {q.unit && <span className="text-sm text-fg-muted">{q.unit}</span>}
          </span>
        </Field>
        <DialogActions>
          <button type="button" className="btn-ghost" onClick={() => done(null)}>
            Cancel
          </button>
          <button className={q.bad ? "btn-danger" : "btn-primary"}>{q.action ?? "Save"}</button>
        </DialogActions>
      </form>
    </Dialog>
  );
}

/** One field: its label above, then the control, then a hint or what's wrong. */
export function Field({ label, hint, error, className = "", children }: { label: ReactNode; hint?: ReactNode; error?: ReactNode; className?: string; children: ReactNode }) {
  return (
    <label className={`block space-y-1.5 ${className}`}>
      <span className="label block">{label}</span>
      {children}
      {error ? (
        <span className="block text-xs text-status-bad" role="alert">
          {error}
        </span>
      ) : (
        hint && <span className="block text-xs text-fg-muted">{hint}</span>
      )}
    </label>
  );
}

/**
 * Opens `el` in the browser's top layer, so a card that hides its overflow can't cut it off, and keeps it by its button
 * while the page moves: under it, or above when there's no room. A press outside calls `away`.
 */
function openBeside(el: HTMLElement, button: Element, side: "left" | "right", away: (target: Node) => void) {
  el.showPopover();
  const place = () => {
    const at = button.getBoundingClientRect();
    const up = at.bottom + el.offsetHeight + 8 > innerHeight && at.top > el.offsetHeight + 8;
    el.style.top = `${up ? at.top - el.offsetHeight - 4 : at.bottom + 4}px`;
    el.style.left = `${Math.max(8, Math.min(side === "left" ? at.left : at.right - el.offsetWidth, innerWidth - el.offsetWidth - 8))}px`;
  };
  place();
  const press = (e: MouseEvent) => away(e.target as Node);
  document.addEventListener("mousedown", press);
  window.addEventListener("scroll", place, true);
  window.addEventListener("resize", place);
  return () => {
    document.removeEventListener("mousedown", press);
    window.removeEventListener("scroll", place, true);
    window.removeEventListener("resize", place);
  };
}

const POPOVER = "fixed inset-auto m-0 max-h-[80vh] overflow-y-auto rounded-lg border border-edge-strong bg-surface-raised text-left text-fg shadow-lg";

/** More about one thing on the page, beside it: `at` is the button that opened it. Escape or a press outside closes it. */
export function Popover({ at, label, onClose, children, width = "w-72" }: { at: HTMLElement; label: string; onClose: () => void; children: ReactNode; width?: string }) {
  const box = useRef<HTMLDivElement>(null);
  const shut = useRef(onClose);
  shut.current = onClose;
  useLayoutEffect(() => {
    const el = box.current!;
    const stop = openBeside(el, at, "left", (t) => !el.contains(t) && !at.contains(t) && shut.current());
    el.focus({ preventScroll: true });
    return stop;
  }, [at]);
  return (
    <div
      ref={box}
      popover="manual"
      role="dialog"
      aria-label={label}
      tabIndex={-1}
      className={`${POPOVER} p-4 focus:outline-none ${width}`}
      onKeyDown={(e) => e.key === "Escape" && (e.stopPropagation(), onClose(), at.focus())}
      onBlur={(e) => e.relatedTarget && !e.currentTarget.contains(e.relatedTarget) && e.relatedTarget !== at && onClose()}
    >
      {children}
    </div>
  );
}

const MenuCtx = createContext<(focus?: boolean) => void>(() => {});

/**
 * A row's extra actions behind one button. Arrow keys move through it; picking one, Escape or a click away closes
 * it.
 */
export function Menu({ label, children, className = "btn-ghost btn-sm", trigger, width = "w-56" }: { label: string; children: ReactNode; className?: string; trigger?: ReactNode; width?: string }) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const items = () => [...(box.current?.querySelectorAll<HTMLElement>('[role="menuitem"]:not([disabled])') ?? [])];
  const close = useCallback((focus = true) => {
    setOpen(false);
    if (focus) box.current?.querySelector<HTMLElement>("[aria-haspopup]")?.focus();
  }, []);
  useLayoutEffect(() => {
    const button = box.current?.querySelector("[aria-haspopup]");
    const el = list.current;
    if (!open || !button || !el) return;
    const stop = openBeside(el, button, "right", (t) => !box.current?.contains(t) && close(false));
    items()[0]?.focus({ preventScroll: true });
    return stop;
  }, [open, close]);
  const key = (e: ReactKeyboardEvent) => {
    if (!open) return;
    const all = items();
    const at = all.indexOf(document.activeElement as HTMLElement);
    const to = { ArrowDown: at + 1, ArrowUp: at - 1, Home: 0, End: all.length - 1 }[e.key];
    if (e.key === "Escape") {
      e.stopPropagation();
      close();
    } else if (e.key === "Tab") close(false);
    else if (to !== undefined) {
      e.preventDefault();
      all[(to + all.length) % all.length]?.focus();
    }
  };
  return (
    <div ref={box} onKeyDown={key}>
      <button type="button" className={className} aria-label={label} aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
        {trigger ?? (
          <>
            More <Icon name="down" className="h-3.5 w-3.5" />
          </>
        )}
      </button>
      {open && (
        <div ref={list} popover="manual" role="menu" aria-label={label} className={`${POPOVER} p-1 ${width}`}>
          <MenuCtx.Provider value={close}>{children}</MenuCtx.Provider>
        </div>
      )}
    </div>
  );
}

export function MenuItem({ children, hint, bad, disabled, onClick, href }: { children: ReactNode; hint?: string; bad?: boolean; disabled?: boolean; onClick?: () => void; href?: string }) {
  const close = useContext(MenuCtx);
  const look = "block w-full rounded-md px-2.5 py-2 text-left hover:bg-surface-sunken focus:bg-surface-sunken focus:outline-none disabled:opacity-50";
  const words = (
    <>
      <span className={`block text-sm font-medium ${bad ? "text-status-bad" : ""}`}>{children}</span>
      {hint && <span className="block text-xs text-fg-muted">{hint}</span>}
    </>
  );
  if (href)
    return (
      <a role="menuitem" className={look} href={href} onClick={() => close()}>
        {words}
      </a>
    );
  return (
    <button type="button" role="menuitem" disabled={disabled} className={look} onClick={() => (close(), onClick?.())}>
      {words}
    </button>
  );
}

/** On or off, and it takes effect at once. A choice that waits for a Save button is a checkbox. */
export function Switch({ on, onChange, label, disabled }: { on: boolean; onChange: (v: boolean) => void; label: string; disabled?: boolean }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      aria-label={label}
      disabled={disabled}
      onClick={() => onChange(!on)}
      className={`relative h-6 w-10 shrink-0 rounded-full transition-colors disabled:cursor-not-allowed disabled:opacity-50 ${on ? "bg-accent-teal" : "bg-edge-strong"}`}
    >
      <span className={`absolute top-1 h-4 w-4 rounded-full bg-white shadow transition-[left] ${on ? "left-5" : "left-1"}`} />
    </button>
  );
}

/** A checkbox with its words beside it, and what it means under them. */
export function Check({ checked, onChange, label, hint, disabled, className = "", hideLabel }: { checked: boolean; onChange: (v: boolean) => void; label: ReactNode; hint?: ReactNode; disabled?: boolean; className?: string; hideLabel?: boolean }) {
  return (
    <label className={`flex items-start gap-2.5 text-sm ${disabled ? "cursor-not-allowed text-fg-muted" : "cursor-pointer"} ${className}`}>
      <input type="checkbox" className="mt-px" checked={checked} disabled={disabled} onChange={(e) => onChange(e.target.checked)} />
      <span className={hideLabel ? "sr-only" : "min-w-0"}>
        {label}
        {hint && <span className="block text-xs text-fg-muted">{hint}</span>}
      </span>
    </label>
  );
}
