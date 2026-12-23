import { useQuery } from "@tanstack/react-query";
import { useEffect, useState, type ReactNode } from "react";
import { Loading } from "../../components/bits.tsx";
import { useAsk } from "../../components/dialog.tsx";
import { Icon } from "../../components/Layout.tsx";
import { api } from "../../lib/api.ts";
import { date } from "../../lib/format.ts";
import { useSession } from "../../lib/session.tsx";
import { Block, holdsAdmin, list, Pick, plural, useAdminAction, useRoles } from "./shared.tsx";

/**
 * Admin › Rules (PARSEC-T-34.4, T-46.4): who can join, two-step sign-in, passwords and how long a sign-in lasts. Changes
 * wait for Save, and one that would stop people getting in says who before it's saved.
 */
interface Site {
  signupMode: "approval" | "closed";
  defaultRole: string;
  turnstile: boolean;
  baseUrl: string;
}
interface Security {
  require2fa: "off" | "admins" | "everyone";
  require2faFrom: string | null;
  passwordMin: number;
  idleMinutes: number;
  sessionMaxDays: number | null;
  tokenMaxDays: number | null;
  lockoutAfter: number | null;
  lockoutMinutes: number;
  /** People who sign in with a password and have no two-step sign-in. */
  without: { name: string; admin: boolean }[];
  people: number;
  endlessTokens: number;
}
type Draft = Of<Security, "require2fa" | "passwordMin" | "idleMinutes" | "sessionMaxDays" | "tokenMaxDays" | "lockoutAfter" | "lockoutMinutes"> & Of<Site, "signupMode" | "defaultRole">;
type Of<T, K extends keyof T> = { [P in K]: T[P] };

const SITE_KEYS = ["signupMode", "defaultRole"] as const;
const IDLE: [string, string][] = [
  ["15", "15 minutes"],
  ["60", "1 hour"],
  ["480", "8 hours"],
  ["1440", "1 day"],
  ["10080", "7 days"],
  ["43200", "30 days"],
  ["129600", "90 days"],
];
const minutes = (v: string) => {
  const m = Number(v);
  return m % 1440 === 0 ? plural(m / 1440, "day") : m % 60 === 0 ? plural(m / 60, "hour") : `${m} minutes`;
};
const days = (v: string) => plural(Number(v), "day");
const some = (n: number[], unit: (v: string) => string): [string, string][] => n.map((x) => [String(x), unit(String(x))]);
const num = (v: string) => (v === "" ? null : Number(v));

function Row({ title, sub, children }: { title: string; sub: ReactNode; children: ReactNode }) {
  return (
    <div className="flex min-h-[50px] items-center justify-between gap-4 px-3.5 py-2">
      <div className="min-w-0">
        <div className="text-[13px] font-medium">{title}</div>
        <div className="text-xs leading-snug text-fg-muted">{sub}</div>
      </div>
      <div className="shrink-0">{children}</div>
    </div>
  );
}
const Card = ({ title, children }: { title: string; children: ReactNode }) => (
  <Block title={title}>
    <div className="divide-y divide-edge">{children}</div>
  </Block>
);
const names = (xs: { name: string }[]) => (xs.length > 4 ? `${xs.slice(0, 3).map((x) => x.name).join(", ")} and ${xs.length - 3} more` : list(xs.map((x) => x.name)));

export function RulesPage() {
  const { can } = useSession();
  const { confirm } = useAsk();
  const act = useAdminAction();
  const roles = useRoles();
  const site = useQuery({ queryKey: ["admin", "settings"], queryFn: () => api<Site>("/api/admin/settings"), enabled: can("admin.settings") });
  const sec = useQuery({ queryKey: ["admin", "security"], queryFn: () => api<Security>("/api/admin/security"), enabled: can("admin.security") });
  const [d, setD] = useState<Partial<Draft>>({});
  const [grace, setGrace] = useState(7);
  const [saving, setSaving] = useState(false);
  const was: Partial<Draft> = {
    ...(site.data && { signupMode: site.data.signupMode, defaultRole: site.data.defaultRole }),
    ...(sec.data && { require2fa: sec.data.require2fa, passwordMin: sec.data.passwordMin, idleMinutes: sec.data.idleMinutes, sessionMaxDays: sec.data.sessionMaxDays, tokenMaxDays: sec.data.tokenMaxDays, lockoutAfter: sec.data.lockoutAfter, lockoutMinutes: sec.data.lockoutMinutes }),
  };
  const changed = (Object.keys(d) as (keyof Draft)[]).filter((k) => d[k] !== was[k]);
  // Leaving with a change not saved asks first.
  useEffect(() => {
    if (!changed.length) return;
    const stay = (e: BeforeUnloadEvent) => e.preventDefault();
    addEventListener("beforeunload", stay);
    return () => removeEventListener("beforeunload", stay);
  }, [changed.length]);
  if (can("admin.settings") && !site.data) return <Loading q={site} what="the rules" />;
  if (can("admin.security") && !sec.data) return <Loading q={sec} what="the rules" />;
  const v = { ...was, ...d } as Draft;
  const set = <K extends keyof Draft>(k: K, x: Draft[K]) => setD({ ...d, [k]: x });
  const s = sec.data;
  const turningOn = !!s && s.require2fa === "off" && v.require2fa !== "off";
  const asked = s ? s.without.filter((p) => v.require2fa !== "admins" || p.admin) : [];
  const due = s?.require2faFrom ? new Date(s.require2faFrom) : null;
  const starts = new Date(Date.now() + grace * 86_400_000).toISOString();

  const save = async () => {
    // A rule that shuts people out says so first.
    const wider = s && s.require2fa === "admins" && v.require2fa === "everyone" && due && due.getTime() < Date.now();
    if (asked.length && ((turningOn && grace === 0) || wider)) {
      const ok = await confirm({
        title: "Require two-step sign-in now?",
        body: `${names(asked)} ${asked.length === 1 ? "doesn't" : "don't"} have it yet. They can't do anything else until they set it up, starting with their next page.`,
        action: "Require it now",
      });
      if (!ok) return;
    }
    if (s && v.tokenMaxDays !== null && s.tokenMaxDays === null && s.endlessTokens > 0) {
      const ok = await confirm({ title: `End tokens after ${v.tokenMaxDays} days?`, body: `${plural(s.endlessTokens, "token has", "tokens have")} no end now. Any older than ${v.tokenMaxDays} days stop working at once, with whatever uses them: scripts, Home Assistant, Claude.`, action: "End them", bad: true });
      if (!ok) return;
    }
    setSaving(true);
    const part = (site: boolean) => Object.fromEntries(changed.filter((k) => (SITE_KEYS as readonly string[]).includes(k) === site).map((k) => [k, v[k]]));
    await act(async () => {
      const a = part(true), b = part(false);
      if (Object.keys(a).length) await api("/api/admin/settings", { method: "PUT", json: a });
      if (Object.keys(b).length) await api("/api/admin/security", { method: "PUT", json: { ...b, ...(turningOn && { graceDays: grace }) } });
      setD({});
    }, "Rules saved");
    setSaving(false);
  };

  // A new account never starts with admin permissions: those are given by hand.
  const starters = (roles.data?.roles ?? []).filter((r) => !holdsAdmin(r)).map((r) => [r.id, r.name] as [string, string]);
  return (
    <div className="space-y-3">
      <div className="sticky top-0 z-10 -mx-1 flex min-h-[36px] flex-wrap items-center gap-2 bg-surface px-1 py-1">
        {changed.length ? (
          <span className="flex items-center gap-1.5 text-[13px]" role="status">
            <Icon name="notice" className="h-4 w-4 text-status-warn" /> {plural(changed.length, "change")} not saved
          </span>
        ) : (
          <span className="text-[13px] text-fg-muted">These apply to everyone. Each change is in Activity.</span>
        )}
        <div className="ml-auto flex gap-1.5">
          {changed.length > 0 && (
            <button className="btn-ghost btn-sm" disabled={saving} onClick={() => setD({})}>
              Undo
            </button>
          )}
          <button className="btn-primary btn-sm" disabled={!changed.length || saving} onClick={() => void save()}>
            <Icon name="check" className="h-3.5 w-3.5" /> {saving ? "Saving…" : "Save rules"}
          </button>
        </div>
      </div>
      <div className="grid grid-cols-1 items-start gap-3 lg:grid-cols-2">
        <div className="space-y-3">
          {site.data && (
            <Card title="Joining">
              <Row title="Who can ask for an account" sub="Invite links always work, whichever you pick">
                <Pick
                  label="Who can ask for an account"
                  value={v.signupMode}
                  onChange={(x) => set("signupMode", x as Site["signupMode"])}
                  options={[
                    ["approval", "Anyone, you approve"],
                    ["closed", "Nobody, invites only"],
                  ]}
                />
              </Row>
              <Row title="New accounts start as" sub="Unless you pick another when you let them in. Roles that get into Admin aren't offered">
                <Pick label="New accounts start as" value={v.defaultRole} onChange={(x) => set("defaultRole", x)} options={starters} />
              </Row>
              <Row title="Check they're human" sub={site.data.turnstile ? "Cloudflare Turnstile, on sign-up, invites and drop-off links" : "Until TURNSTILE_SITE_KEY and TURNSTILE_SECRET_KEY are set on the server, sign-up and drop-off links refuse everyone"}>
                <span className={`text-[13px] font-semibold ${site.data.turnstile ? "text-status-good" : "text-status-warn"}`}>{site.data.turnstile ? "Set up" : "Not set up"}</span>
              </Row>
            </Card>
          )}
          {s && (
            <Card title="Two-step sign-in">
              <Row title="Who needs it" sub={asked.length ? `${asked.length} of ${s.people} ${asked.length === 1 ? "doesn't" : "don't"} have it: ${names(asked)}` : v.require2fa === "admins" ? "Every admin with a password has it" : "Everyone with a password has it"}>
                <Pick
                  label="Who needs two-step sign-in"
                  value={v.require2fa}
                  onChange={(x) => set("require2fa", x as Security["require2fa"])}
                  options={[
                    ["off", "Nobody has to"],
                    ["admins", "Admins"],
                    ["everyone", "Everyone"],
                  ]}
                />
              </Row>
              {turningOn ? (
                <Row title="Time to set it up" sub={grace ? `They're asked from now, and it's required on ${date(starts)}` : "They set it up before they can do anything else"}>
                  <Pick label="Time to set it up" value={String(grace)} onChange={(x) => setGrace(Number(x))} options={[["0", "None"], ...some([1, 3, 7, 14, 30], days)]} />
                </Row>
              ) : (
                v.require2fa !== "off" && due && <Row title={due.getTime() > Date.now() ? "Required from" : "Required since"} sub="People who sign in with D3 Auth aren't asked: that has its own"><span className="text-[13px] font-medium">{date(due.toISOString())}</span></Row>
              )}
            </Card>
          )}
        </div>
        {s && (
          <div className="space-y-3">
            <Card title="Passwords and lockouts">
              <Row title="Shortest password" sub="For new ones. A password set before keeps working until it's changed">
                <span className="flex items-center gap-1.5 text-[13px] text-fg-muted">
                  <input type="number" className="input input-sm w-[64px]" min={12} max={64} value={v.passwordMin} aria-label="Shortest password, in characters" onChange={(e) => set("passwordMin", Number(e.target.value))} onBlur={(e) => set("passwordMin", Math.max(12, Math.min(64, Number(e.target.value) || 12)))} /> characters
                </span>
              </Row>
              <Row title="Lock an account after" sub={v.lockoutAfter ? "Wrong passwords in a row" : "Wrong passwords only slow sign-in down, more with each one"}>
                <Pick label="Lock an account after" value={String(v.lockoutAfter ?? "")} onChange={(x) => set("lockoutAfter", num(x))} options={[["", "Never"], ...some([5, 10, 20, 50], (n) => `${n} tries`)]} other={(n) => `${n} tries`} />
              </Row>
              {v.lockoutAfter !== null && (
                <Row title="Keep it locked for" sub="You can unlock it sooner, from People">
                  <Pick label="Keep it locked for" value={String(v.lockoutMinutes)} onChange={(x) => set("lockoutMinutes", Number(x))} options={some([5, 15, 30, 60, 240, 1440], minutes)} other={minutes} />
                </Row>
              )}
            </Card>
            <Card title="Staying signed in">
              <Row title="Sign out when unused for" sub="Counts from the last thing they did in that browser">
                <Pick label="Sign out when unused for" value={String(v.idleMinutes)} onChange={(x) => set("idleMinutes", Number(x))} options={IDLE} other={minutes} />
              </Row>
              <Row title="Longest anyone stays signed in" sub="Then they sign in again, even if they use it every day">
                <Pick label="Longest anyone stays signed in" value={String(v.sessionMaxDays ?? "")} onChange={(x) => set("sessionMaxDays", num(x))} options={[["", "No limit"], ...some([1, 7, 14, 30, 90, 365], days)]} other={days} />
              </Row>
              <Row title="Longest an API token lasts" sub={s.endlessTokens ? `${plural(s.endlessTokens, "token has", "tokens have")} no end now. A limit counts from when each was made` : "Counts from when each was made"}>
                <Pick label="Longest an API token lasts" value={String(v.tokenMaxDays ?? "")} onChange={(x) => set("tokenMaxDays", num(x))} options={[["", "Until revoked"], ...some([30, 90, 180, 365, 730], days)]} other={days} />
              </Row>
            </Card>
          </div>
        )}
      </div>
    </div>
  );
}
