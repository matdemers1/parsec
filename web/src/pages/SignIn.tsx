import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState, type FormEvent } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { Icon, Logo, type IconName } from "../components/Layout.tsx";
import { api, ApiError, type ProjectInfo } from "../lib/api.ts";
import { useSession } from "../lib/session.tsx";
import { BRAND } from "../lib/brand.ts";

/** GL-007: form in one column, a product panel in the other. */
export default function SignIn() {
  const [params] = useSearchParams();
  const next = params.get("next") || "/";
  const nav = useNavigate();
  const qc = useQueryClient();
  const { session, hosted } = useSession();
  const def = useDefaultProject();
  const [email, setEmail] = useState(params.get("email") ?? "");
  const [password, setPassword] = useState("");
  const [code, setCode] = useState("");
  const [needCode, setNeedCode] = useState(false);
  const [error, setError] = useState(params.get("error") ?? "");
  const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      const r = await api<{ status: string }>("/api/auth/login", { method: "POST", json: { email, password, ...(needCode ? { totpCode: code } : {}) } });
      if (r.status === "totp_required") setNeedCode(true);
      else {
        await qc.invalidateQueries();
        nav(next.startsWith("/") ? next : "/");
      }
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Something went wrong");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="grid min-h-screen lg:grid-cols-2">
      <ProductPanel />
      <div className="flex items-center justify-center bg-surface-canvas px-5 py-10">
        <form onSubmit={submit} className="w-full max-w-sm space-y-4">
          <div className="mb-8 flex items-center gap-2 lg:hidden">
            <Logo className="h-8 w-8" />
            <span className="text-xl font-semibold tracking-tight">{BRAND.name}</span>
          </div>
          <div>
            <h1 className="text-[28px] font-semibold leading-tight">Sign in</h1>
            <p className="mt-1 text-sm text-fg-muted">Your projects, printers and schedule.</p>
          </div>
          {/* A fixed message, not text from the URL, so a crafted link can't put words on the sign-in page. */}
          {params.get("reset") === "done" && !error && (
            <p role="status" className="rounded-lg border border-status-good/40 bg-status-good/10 px-3 py-2 text-sm text-status-good">
              Your password is changed. Sign in with the new one.
            </p>
          )}
          {!needCode ? (
            <>
              <label className="block space-y-1">
                <span className="label">Email</span>
                <input className="input" type="email" autoComplete="username" required value={email} onChange={(e) => setEmail(e.target.value)} />
              </label>
              <label className="block space-y-1">
                <span className="label">Password</span>
                <input className="input" type="password" autoComplete="current-password" required value={password} onChange={(e) => setPassword(e.target.value)} />
              </label>
            </>
          ) : (
            <label className="block space-y-1">
              <span className="label">Code from your authenticator</span>
              <input className="input text-center font-mono text-2xl tracking-[0.4em]" inputMode="numeric" autoComplete="one-time-code" pattern="[0-9 ]*" maxLength={8} autoFocus required value={code} onChange={(e) => setCode(e.target.value)} />
            </label>
          )}
          {error && (
            <p role="alert" className="rounded-lg border border-status-bad/40 bg-status-bad/10 px-3 py-2 text-sm text-status-bad">
              {error}
            </p>
          )}
          <button className="btn-primary w-full" disabled={busy}>
            {busy ? "Checking…" : needCode ? "Verify" : "Sign in"}
          </button>
          {/* D3 Auth is this install's own sign-in; hosted shows it only once it's set up (PARSEC-T-24.2). */}
          {(!hosted || session?.oidcAvailable) && (
            <div className="flex items-center gap-3 text-xs text-fg-muted">
              <span className="h-px flex-1 bg-edge" /> or <span className="h-px flex-1 bg-edge" />
            </div>
          )}
          {session?.oidcAvailable ? (
            <a className="btn-ghost w-full" href="/auth/oidc/start">
              Sign in with D3 Auth
            </a>
          ) : hosted ? null : (
            <button type="button" className="btn-ghost w-full" disabled title="Not set up yet: the D3 Auth client still has to be registered">
              Sign in with D3 Auth
            </button>
          )}
          <p className="text-center text-xs text-fg-muted">
            {session?.signupMode === "closed" ? (
              "New here? Accounts come from an invite link."
            ) : (
              <>
                New here?{" "}
                <Link to="/signup" className="text-accent-teal">
                  Ask for an account
                </Link>
              </>
            )}
          </p>
          {def.data?.public && (
            <p className="text-center text-xs lg:hidden">
              <Link to={`/p/${def.data.slug}`} className="text-accent-teal">
                Following {def.data.name}? See how far it has come →
              </Link>
            </p>
          )}
        </form>
      </div>
    </div>
  );
}

/** A few made-up plates on two printers: what the Schedule looks like, without anyone's data. */
const DEMO: { printer: string; plates: { w: number; c: string; swap?: boolean }[] }[] = [
  { printer: "H2S", plates: [{ w: 22, c: "--project-1" }, { w: 16, c: "--project-1" }, { w: 26, c: "--project-3", swap: true }, { w: 18, c: "--project-3" }] },
  { printer: "X1C", plates: [{ w: 14, c: "--project-2" }, { w: 30, c: "--project-1", swap: true }, { w: 20, c: "--project-2", swap: true }, { w: 12, c: "--project-2" }] },
];

const POINTS: { icon: IconName; title: string; body: string }[] = [
  { icon: "inbox", title: "See what needs you next", body: "Plates to clear, spools to swap and projects running late, in one list." },
  { icon: "schedule", title: "One schedule for both printers", body: "Every project's plates on shared queues, in priority order, with the swaps marked." },
  { icon: "filament", title: "Know what filament to buy", body: "What the next plates need against what's on the shelf, before a print stalls." },
];

/** The site's default project, which signed-out visitors used to land on; linked when it's public. */
const useDefaultProject = () => useQuery({ queryKey: ["/api", "project"], queryFn: () => api<ProjectInfo>("/api/project"), staleTime: 60_000, retry: false });

/** GL-007: the product side of the sign-in and invite pages. */
export function ProductPanel() {
  const def = useDefaultProject();
  const { hosted } = useSession();
  return (
    <div className="hidden border-l border-edge bg-surface-sunken lg:order-last lg:flex lg:flex-col lg:justify-between lg:gap-10 lg:p-12">
      <Link to="/signin" className="flex items-center gap-3">
        <Logo className="h-9 w-9" />
        <span className="text-xl font-semibold tracking-tight">{BRAND.name}</span>
      </Link>
      <div className="max-w-lg space-y-8">
        <div className="space-y-3">
          <h2 className="text-[32px] font-semibold leading-tight">Plan every print across every project.</h2>
          <p className="text-fg-secondary">{BRAND.name} lays your parts out on plates for your Bambu printers, slices them, and keeps one schedule across everything you're building.</p>
        </div>
        <div className="rounded-xl border border-edge bg-surface-raised p-4 shadow-sm" aria-hidden>
          <div className="mb-3 flex items-center justify-between text-xs text-fg-muted">
            <span className="font-medium text-fg-secondary">Schedule</span>
            <span className="font-mono">Today → Thu</span>
          </div>
          <div className="relative space-y-2.5">
            {DEMO.map((row) => (
              <div key={row.printer} className="flex items-center gap-3">
                <span className="w-9 shrink-0 font-mono text-[11px] text-fg-muted">{row.printer}</span>
                <div className="flex h-7 flex-1 gap-1">
                  {row.plates.map((pl, i) => (
                    <span key={i} className="relative rounded" style={{ width: `${pl.w}%`, background: `rgb(var(${pl.c}) / 0.85)` }}>
                      {pl.swap && <span className="absolute -left-[3px] top-1/2 h-1.5 w-1.5 -translate-y-1/2 rounded-full bg-fg" />}
                    </span>
                  ))}
                </div>
              </div>
            ))}
            <span className="absolute bottom-[-4px] top-[-4px] w-px bg-accent-ginger" style={{ left: "calc(3rem + 18%)" }} />
          </div>
        </div>
        <ul className="space-y-4">
          {POINTS.map((p) => (
            <li key={p.title} className="flex gap-3">
              <span className="grid h-8 w-8 shrink-0 place-items-center rounded-lg bg-accent-teal/15 text-accent-teal">
                <Icon name={p.icon} className="h-4 w-4" />
              </span>
              <div>
                <div className="text-sm font-semibold">{p.title}</div>
                <p className="text-sm text-fg-muted">{p.body}</p>
              </div>
            </li>
          ))}
        </ul>
      </div>
      <div className="flex items-center justify-between gap-4 text-xs text-fg-muted">
        <span>{hosted ? BRAND.domain : "A dormice.ai resident."}</span>
        {def.data?.public && (
          <Link to={`/p/${def.data.slug}`} className="hover:text-fg">
            Following {def.data.name}? See how far it has come →
          </Link>
        )}
      </div>
    </div>
  );
}
