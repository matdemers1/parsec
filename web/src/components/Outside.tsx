import { useRef, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { BRAND } from "../lib/brand.ts";
import { useSession } from "../lib/session.tsx";
import { Logo } from "./Layout.tsx";

/**
 * The pages before the app: signing in, asking for an account, an invite, a new password, two-step sign-in. The form on
 * one side, a wall of pieces on the other (GL-007's split layout, PARSEC-T-46.2).
 */
export function Outside({ title, note, children, status }: { title: string; note?: ReactNode; children?: ReactNode; status?: boolean }) {
  const { session, hosted } = useSession();
  const show = session?.showcase;
  const following = show && (
    <Link to={`/p/${show.slug}`} className="link">
      Following {show.name}? See how far it is
    </Link>
  );
  return (
    <div className="flex min-h-screen bg-surface-canvas">
      <main className="flex min-w-0 flex-1 flex-col justify-center px-6 py-10 lg:flex-none lg:basis-[43%] lg:px-16 xl:px-24">
        <div className="mx-auto w-full max-w-[420px] space-y-5" role={status ? "status" : undefined}>
          <div className="flex items-center gap-3 pb-2">
            <Logo className="h-9 w-9" />
            <span className="text-xl font-bold">{BRAND.name}</span>
          </div>
          <div className="space-y-2">
            <h1 className="text-[34px] font-semibold leading-[1.15] tracking-tight lg:text-[40px]">{title}</h1>
            {note && <p className="leading-relaxed text-fg-secondary">{note}</p>}
          </div>
          {children}
          {following && <p className="text-sm lg:hidden">{following}</p>}
        </div>
      </main>
      <aside aria-label="What it does" className="m-5 hidden flex-1 flex-col items-center justify-center gap-6 rounded-[36px] bg-surface-raised p-10 lg:flex">
        <div className="relative aspect-square w-full max-w-[min(616px,64vh)]" aria-hidden>
          <div className="absolute inset-0 grid grid-cols-5 grid-rows-5 gap-[2.3%]">
            {TODO.map((toCome, i) => (
              <div key={i} className={`rounded-[18%] ${toCome ? "border border-dashed border-surface-selected bg-surface-canvas" : "picture"}`} />
            ))}
          </div>
          <img src="/pieces.webp" alt="" loading="lazy" className="absolute inset-0 h-full w-full" />
        </div>
        <p className="text-[15px] text-fg-secondary">Every piece, on every plate, until it's built.</p>
        <p className="flex flex-wrap justify-center gap-x-6 gap-y-1 text-[13px] text-fg-muted">
          {following}
          <span>{hosted ? BRAND.domain : "A dormice.ai resident"}</span>
        </p>
      </aside>
    </div>
  );
}

/** Which tiles of the wall are pieces still to print, matching web/public/pieces.webp. */
const TODO = Array.from({ length: 25 }, (_, i) => [3, 7, 11, 14, 17, 20, 21, 23].includes(i));

export const Problem = ({ children }: { children: ReactNode }) =>
  children ? (
    <p role="alert" className="rounded-xl bg-status-bad/[0.14] px-4 py-3 text-sm text-status-bad">
      {children}
    </p>
  ) : null;

/** A big labeled field, as these pages use them. */
export function BigField({ label, note, ...input }: { label: string; note?: string } & React.InputHTMLAttributes<HTMLInputElement>) {
  return (
    <label className="block space-y-1.5">
      <span className="label block">{label}</span>
      <input {...input} className="input h-12" />
      {note && <span className="block text-[13px] text-fg-muted">{note}</span>}
    </label>
  );
}

/** Two quiet links under the button. */
export const Under = ({ children }: { children: ReactNode }) => <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-2 text-sm font-medium">{children}</div>;

/**
 * Six digits in six boxes. One real field under them, so a password manager or a phone can fill it, it can be pasted
 * into, and a screen reader hears one thing. Sends itself once the sixth digit is in.
 */
export function CodeField({ value, onChange, onFull, label = "The code from your authenticator app" }: { value: string; onChange: (v: string) => void; onFull?: (v: string) => void; label?: string }) {
  const sent = useRef("");
  const digits = value.replace(/\D/g, "").slice(0, 6);
  return (
    <div className="group relative">
      <input
        aria-label={label}
        className="absolute inset-0 z-10 h-full w-full cursor-text bg-transparent text-transparent caret-transparent outline-none"
        inputMode="numeric"
        autoComplete="one-time-code"
        autoFocus
        required
        value={digits}
        onChange={(e) => {
          const next = e.target.value.replace(/\D/g, "").slice(0, 6);
          onChange(next);
          if (next.length === 6 && next !== sent.current) {
            sent.current = next;
            onFull?.(next);
          } else if (next.length < 6) sent.current = "";
        }}
      />
      <div className="grid grid-cols-6 gap-2.5" aria-hidden>
        {Array.from({ length: 6 }, (_, i) => (
          <span
            key={i}
            className={`grid h-16 place-items-center rounded-2xl bg-surface-sunken text-3xl font-semibold tabular ${i === Math.min(digits.length, 5) ? "group-focus-within:ring-2 group-focus-within:ring-fg" : ""}`}
          >
            {digits[i] ?? ""}
          </span>
        ))}
      </div>
    </div>
  );
}
