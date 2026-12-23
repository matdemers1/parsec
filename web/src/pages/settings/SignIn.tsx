import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Bar, Loading } from "../../components/bits.tsx";
import { Dialog, DialogActions, Field, useAsk } from "../../components/dialog.tsx";
import { Icon } from "../../components/icons.tsx";
import { TwoStep } from "../../components/TwoStep.tsx";
import { Pill, SettingRow, SettingsCard } from "../../components/ui.tsx";
import { api, PLAN_BLURBS, type AccountPlan } from "../../lib/api.ts";
import { BRAND, supportLine } from "../../lib/brand.ts";
import { ago, date } from "../../lib/format.ts";
import { deviceLabel } from "../../lib/messages.ts";
import { useSession } from "../../lib/session.tsx";
import { useToast } from "../../lib/toast.tsx";

/** How you sign in, where you are signed in, and what's yours (PARSEC-T-46.1). */
export function SignInSettings() {
  const { session } = useSession();
  return (
    <>
      <div className="space-y-4">
        <Account />
        {session?.plan && <PlanCard plan={session.plan} />}
        <YourData />
      </div>
      <Sessions />
    </>
  );
}

function Account() {
  const { session, hosted } = useSession();
  const s = session!;
  const qc = useQueryClient();
  const toast = useToast();
  const { prompt } = useAsk();
  const [open, setOpen] = useState<"password" | "two-step" | null>(null);
  const rename = async () => {
    const name = await prompt({ title: "Your name", body: "What others see instead of your email.", label: "Name", value: s.user?.displayName ?? "", action: "Save" });
    if (name === null || name.trim() === (s.user?.displayName ?? "")) return;
    await api("/api/me", { method: "PATCH", json: { displayName: name.trim() } }).then(
      () => toast({ text: "Name saved", tone: "good" }),
      (e: Error) => toast({ text: e.message, tone: "bad" }),
    );
    void qc.invalidateQueries({ queryKey: ["session"] });
  };
  return (
    <SettingsCard id="security" title="You">
      <SettingRow title={s.user?.displayName || s.user?.email} note={[s.user?.displayName && s.user.email, s.roleName ?? s.role].filter(Boolean).join(", ")}>
        <button className="btn-ghost" onClick={() => void rename()}>
          {s.user?.displayName ? "Change name" : "Add a name"}
        </button>
      </SettingRow>
      {s.hasPassword && (
        <>
          <SettingRow title="Password" note={s.passwordChangedAt ? `Set ${date(s.passwordChangedAt)}` : undefined}>
            <button className="btn-ghost" onClick={() => setOpen("password")}>
              Change password
            </button>
          </SettingRow>
          <SettingRow title="Two-step sign-in" note={s.totpEnrolled ? "On, with an authenticator app" : <span className="text-status-warn">Off: your password is all it takes</span>}>
            <button className="btn-ghost" onClick={() => setOpen("two-step")}>
              {s.totpEnrolled ? "Use another app" : "Set up"}
            </button>
          </SettingRow>
        </>
      )}
      {/* D3 Auth is this install's own sign-in: hosted shows it only once it's set up (PARSEC-T-24.2). */}
      {(!hosted || s.oidcAvailable || s.d3AuthLinked) && (
        <SettingRow title="D3 Auth" note={s.d3AuthLinked ? "Sign in with one press" : s.oidcAvailable ? "Sign in with one press instead of a password" : "Not set up on this server"}>
          {s.d3AuthLinked ? (
            <Pill tone="good" dot>
              Linked
            </Pill>
          ) : (
            s.oidcAvailable && (
              <a className="btn-ghost" href="/auth/oidc/start?link=1">
                Link it
              </a>
            )
          )}
        </SettingRow>
      )}
      {open === "password" && <ChangePassword onClose={() => setOpen(null)} />}
      {open === "two-step" && (
        <Dialog title={s.totpEnrolled ? "Use another app" : "Set up two-step sign-in"} onClose={() => setOpen(null)}>
          <TwoStep onDone={() => setOpen(null)} onCancel={() => setOpen(null)} />
        </Dialog>
      )}
    </SettingsCard>
  );
}

function ChangePassword({ onClose }: { onClose: () => void }) {
  const { session } = useSession();
  const qc = useQueryClient();
  const toast = useToast();
  const min = session?.passwordMin ?? 12;
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const save = useMutation({
    mutationFn: () => api("/api/auth/password", { method: "POST", json: { current, next } }),
    onSuccess: () => {
      toast({ text: "Password changed. Everywhere else is signed out.", tone: "good" });
      void qc.invalidateQueries();
      onClose();
    },
  });
  return (
    <Dialog title="Change password" sub="You stay signed in here, and get signed out everywhere else." busy={save.isPending} onClose={onClose}>
      <form
        className="space-y-4"
        onSubmit={(e) => {
          e.preventDefault();
          save.mutate();
        }}
      >
        {/* So a password manager saves the new one to the right account. */}
        <input type="text" autoComplete="username" value={session?.user?.email ?? ""} readOnly hidden />
        <Field label="Current password" error={save.error?.message}>
          <input className="input" type="password" autoComplete="current-password" autoFocus required value={current} onChange={(e) => setCurrent(e.target.value)} />
        </Field>
        <Field label="New password" hint={`At least ${min} characters`}>
          <input className="input" type="password" autoComplete="new-password" required minLength={min} value={next} onChange={(e) => setNext(e.target.value)} />
        </Field>
        <DialogActions>
          <button type="button" className="btn-ghost" onClick={onClose}>
            Cancel
          </button>
          <button className="btn-primary" disabled={save.isPending || !current || next.length < min}>
            Change it
          </button>
        </DialogActions>
      </form>
    </Dialog>
  );
}

interface MySession {
  id: string;
  method: "password" | "oidc";
  ip: string | null;
  userAgent: string | null;
  createdAt: string;
  lastSeenAt: string;
  current: boolean;
}

/** Where you're signed in, and ending any of it (PARSEC-T-34.3). */
function Sessions() {
  const q = useQuery({ queryKey: ["me", "sessions"], queryFn: () => api<{ sessions: MySession[] }>("/api/me/sessions") });
  const qc = useQueryClient();
  const toast = useToast();
  const { confirm } = useAsk();
  const [all, setAll] = useState(false);
  const run = (path: string, method: string, done: string) =>
    api(path, { method }).then(
      () => {
        toast({ text: done, tone: "good" });
        void qc.invalidateQueries({ queryKey: ["me", "sessions"] });
      },
      (e: Error) => toast({ text: e.message, tone: "bad" }),
    );
  const sorted = [...(q.data?.sessions ?? [])].sort((a, b) => Number(b.current) - Number(a.current) || b.lastSeenAt.localeCompare(a.lastSeenAt));
  const others = sorted.filter((x) => !x.current).length;
  const shown = all ? sorted : sorted.slice(0, 6);
  return (
    <SettingsCard
      id="sessions"
      title="Where you're signed in"
      right={
        others > 0 && (
          <button
            className="btn-bad"
            onClick={async () => {
              if (await confirm({ title: `Sign out of ${others} other ${others === 1 ? "place" : "places"}?`, body: "Every other browser and phone has to sign in again. This one stays.", action: "Sign them out", bad: true })) void run("/api/me/sessions/end-others", "POST", "Signed out everywhere else");
            }}
          >
            Sign out everywhere else
          </button>
        )
      }
    >
      {!q.data ? (
        <div className="py-3">
          <Loading inline q={q} what="where you're signed in" />
        </div>
      ) : (
        <>
          {shown.map((x) => (
            <SettingRow
              key={x.id}
              title={x.userAgent ? deviceLabel(x.userAgent) : "Unknown"}
              note={`${x.current ? `Here, since ${ago(x.createdAt)}` : `Last seen ${ago(x.lastSeenAt)}`}${x.ip ? `, from ${x.ip}` : ""}${x.method === "oidc" ? ", with D3 Auth" : ""}`}
            >
              {x.current ? (
                <Pill tone="good">This one</Pill>
              ) : (
                <button className="btn-ghost" onClick={() => void run(`/api/me/sessions/${x.id}`, "DELETE", "Signed out there")}>
                  Sign out
                </button>
              )}
            </SettingRow>
          ))}
          {sorted.length > shown.length && (
            <div className="py-2">
              <button className="btn-quiet -ml-3" onClick={() => setAll(true)}>
                Show all {sorted.length}
              </button>
            </div>
          )}
        </>
      )}
    </SettingsCard>
  );
}

const gb = (b: number) => (b >= 2 ** 30 ? `${(b / 2 ** 30).toFixed(1)} GB` : `${(b / 2 ** 20).toFixed(0)} MB`);

/** Everything of yours, to keep or take to another install (PARSEC-T-36.5), and the room your files take. */
function YourData() {
  const q = useQuery({ queryKey: ["storage"], queryFn: () => api<{ quota: number; used: number }>("/api/me/storage") });
  return (
    <SettingsCard id="data" title="Your data">
      <SettingRow title="Take a copy" note={`One zip with your account, printers, filament and projects. Another ${BRAND.name} can open each project in it.`}>
        <a className="btn-ghost" href="/api/me/export" download>
          <Icon name="download" className="h-4 w-4" />
          Download
        </a>
      </SettingRow>
      {q.data && (
        <SettingRow
          title="Room used"
          note={
            <>
              {gb(q.data.used)} of {gb(q.data.quota)}, the files you've added to your projects
              <span className="mt-2 block">
                <Bar value={q.data.used} of={q.data.quota} />
              </span>
            </>
          }
        />
      )}
    </SettingsCard>
  );
}

/** Your plan on hosted (PARSEC-T-23.2). Changed by whoever runs the server, until billing. */
function PlanCard({ plan }: { plan: AccountPlan }) {
  return (
    <SettingsCard id="plan" title="Plan" right={<Pill tone={plan.plan === "farm" ? "good" : "muted"}>{plan.name}</Pill>}>
      <SettingRow title={plan.plan === "farm" ? `${plan.live} of ${plan.printers} printers live` : PLAN_BLURBS[plan.plan]} note={plan.plan === "farm" ? PLAN_BLURBS[plan.plan] : `Farm adds live printers through a relay: status, sending plates, controls and history.`} />
      <SettingRow title="Change it" note={`To change your plan, ${supportLine()}.`} />
    </SettingsCard>
  );
}
