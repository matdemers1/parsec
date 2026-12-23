import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Loading } from "../../components/bits.tsx";
import { Check, Dialog, DialogActions, Field, useAsk } from "../../components/dialog.tsx";
import { download } from "../../lib/adminUsers.ts";
import { api, type AdminUser } from "../../lib/api.ts";
import { date } from "../../lib/format.ts";
import { useSession } from "../../lib/session.tsx";
import { useToast } from "../../lib/toast.tsx";
import { holdsAdmin, nameOf, plural, useAdminAction, useRoles, type Role } from "./shared.tsx";

/** What an admin does to one account, in one place for the row's menu, the person's panel and the ⌘K box (PARSEC-T-46.3). */
export interface Action {
  do: string;
  label: string;
  hint: string;
  bad?: boolean;
}

export function usePersonActions(users: AdminUser[]) {
  const { confirm, prompt } = useAsk();
  const act = useAdminAction();
  const roles = useRoles();
  const { session } = useSession();
  const me = session?.user?.id ?? "";
  const [link, setLink] = useState<{ u: AdminUser; url: string; expiresAt: string } | null>(null);
  const [leaving, setLeaving] = useState<AdminUser | null>(null);

  const menu = (u: AdminUser): Action[] => {
    const self = u.id === me;
    const on = u.status !== "disabled";
    const all: (Action | false)[] = [
      !self && on && { do: "reset", label: "Reset password", hint: "A link to pick a new one. You send it." },
      !self && on && u.totp && { do: "totp", label: "Reset two-step", hint: "When they've lost their phone" },
      !self && !!u.lockedUntil && { do: "unlock", label: "Unlock", hint: "Locked after too many wrong passwords" },
      !self && on && { do: "sign-out", label: "Sign out everywhere", hint: "They sign in again" },
      { do: "rename", label: "Rename", hint: "What everyone sees them called" },
      { do: "export", label: "Export their data", hint: "A zip of their account and projects" },
      !self && !on && { do: "on", label: "Turn on account", hint: "They can sign in again" },
      !self && on && { do: "off", label: "Turn off account", hint: "They can't sign in until it's back on", bad: true },
      !self && { do: "remove", label: "Remove…", hint: "Hand over what's theirs, then delete the account", bad: true },
    ];
    return all.filter((a): a is Action => !!a);
  };

  const askRole = async (us: AdminUser[], r: Role) =>
    !holdsAdmin(r) || (await confirm({ title: `Give ${us.length === 1 ? nameOf(us[0]) : plural(us.length, "person", "people")} the ${r.name} role?`, body: "It carries admin permissions: they'll be able to change other people's accounts.", action: "Give the role" }));
  const changeRole = async (u: AdminUser, to: string) => {
    const r = roles.data?.roles.find((x) => x.id === to);
    if (r && (await askRole([u], r))) void act(() => api(`/api/admin/users/${u.id}`, { method: "PATCH", json: { role: to } }), `${nameOf(u)} is now ${r.name}`);
  };

  const run = async (u: AdminUser, what: string) => {
    const n = nameOf(u);
    switch (what) {
      case "reset":
        return act(async () => setLink({ u, ...(await api<{ url: string; expiresAt: string }>(`/api/admin/users/${u.id}/reset-link`, { method: "POST" })) }), `Link made for ${n}`);
      case "totp":
        if (await confirm({ title: `Take away ${n}'s two-step sign-in?`, body: "They sign in with just their password until they set it up again. Do this only once you're sure it's them asking.", action: "Take it away", bad: true }))
          await act(() => api(`/api/admin/users/${u.id}/totp`, { method: "DELETE" }), `${n}'s two-step sign-in is off`);
        return;
      case "unlock":
        return act(() => api(`/api/admin/users/${u.id}/unlock`, { method: "POST" }), `${n} is unlocked`);
      case "sign-out":
        return act(() => api(`/api/admin/users/${u.id}/sign-out`, { method: "POST" }), `${n} is signed out everywhere`);
      case "rename": {
        const v = await prompt({ title: `Rename ${n}`, label: "Name", value: u.displayName, hint: "Blank shows their email", check: (x) => x.length > 80 && "At most 80 characters" });
        if (v !== null) await act(() => api(`/api/admin/users/${u.id}`, { method: "PATCH", json: { displayName: v.trim() } }), "Name saved");
        return;
      }
      case "export":
        return download(`/api/admin/users/${u.id}/export`);
      case "on":
        return act(() => api(`/api/admin/users/${u.id}`, { method: "PATCH", json: { disabled: false } }), `${n} can sign in again`);
      case "off":
        if (await confirm({ title: `Turn off ${n}'s account?`, body: "They're signed out at once and their API tokens stop working for good. Their projects stay. You can turn the account back on.", action: "Turn off account", bad: true }))
          await act(() => api(`/api/admin/users/${u.id}`, { method: "PATCH", json: { disabled: true } }), `${n}'s account is off`);
        return;
      case "remove":
        return setLeaving(u);
    }
  };

  const dialogs = (
    <>
      {link && <ResetLink name={nameOf(link.u)} link={link} onClose={() => setLink(null)} />}
      {leaving && <Offboard u={leaving} people={users.filter((x) => x.status === "active" && x.id !== leaving.id)} onClose={() => setLeaving(null)} />}
    </>
  );
  return { menu, run, changeRole, askRole, ask: confirm, dialogs };
}

/** A link to show once: made here, sent by the admin (PARSEC-T-18.6). */
function ResetLink({ name, link, onClose }: { name: string; link: { url: string; expiresAt: string }; onClose: () => void }) {
  return (
    <Dialog title={`A new password for ${name}`} sub="Send this link yourself, once you're sure it's them asking." onClose={onClose}>
      <CopyLink label={`Password reset link for ${name}`} url={link.url} />
      <DialogActions note={`Shown once, works once, until ${date(link.expiresAt)}. A new password signs them out everywhere.`}>
        <button className="btn-ghost" onClick={onClose}>
          Done
        </button>
      </DialogActions>
    </Dialog>
  );
}

/** A link in a field, with Copy beside it. */
export function CopyLink({ url, label }: { url: string; label: string }) {
  const toast = useToast();
  return (
    <div className="flex items-center gap-2">
      <input className="input min-w-0 flex-1 font-mono text-xs" readOnly aria-label={label} value={url} onFocus={(e) => e.target.select()} />
      <button
        className="btn-primary"
        onClick={() =>
          void navigator.clipboard.writeText(url).then(
            () => toast({ text: "Link copied", tone: "good" }),
            () => toast({ text: "Couldn't copy; select the link and copy it", tone: "bad" }),
          )
        }
      >
        Copy
      </button>
    </div>
  );
}

interface Holdings {
  projects: { id: number; slug: string; name: string; others: number }[];
  printers: { id: number; name: string }[];
  counts: { printers: number; libraries: number; kits: number; spools: number; filaments: number; relays: number; tokens: number; sessions: number; common: number };
}

/**
 * Someone leaving (PARSEC-T-34.6): what they own, handed to someone who stays, then the account deleted. Deleting
 * keeps the audit log's entries about them, without their email.
 */
function Offboard({ u, people, onClose }: { u: AdminUser; people: AdminUser[]; onClose: () => void }) {
  const q = useQuery({ queryKey: ["admin", "holdings", u.id], queryFn: () => api<Holdings>(`/api/admin/users/${u.id}/holdings`) });
  const act = useAdminAction();
  const [to, setTo] = useState("");
  const [typed, setTyped] = useState("");
  const [alsoOwned, setAlsoOwned] = useState(false);
  const [busy, setBusy] = useState(false);
  const h = q.data;
  const owns = !!h && (h.projects.length > 0 || h.counts.printers > 0);
  const things = h
    ? [
        [h.projects.length, "project", "projects"],
        [h.counts.printers, "printer", "printers"],
        [h.counts.libraries, "library", "libraries"],
        [h.counts.kits, "kit", "kits"],
        [h.counts.spools, "spool on the shelf", "spools on the shelf"],
        [h.counts.filaments, "own color", "own colors"],
        [h.counts.relays, "relay", "relays"],
      ]
        .filter(([n]) => (n as number) > 0)
        .map(([n, one, many]) => `${n} ${n === 1 ? one : many}`)
    : [];
  const run = (fn: () => Promise<unknown>, done: string, close = false) => {
    setBusy(true);
    void act(fn, done).finally(() => {
      setBusy(false);
      void q.refetch();
      if (close) onClose();
    });
  };
  return (
    <Dialog title={`Remove ${nameOf(u)}`} sub={u.email} onClose={onClose} busy={busy}>
      {!h ? (
        <Loading q={q} what="what they own" />
      ) : (
        <div className="space-y-5">
          <section className="space-y-2">
            <h3 className="text-sm font-semibold">1. Hand over what they own</h3>
            {things.length ? (
              <>
                <p className="text-sm text-fg-secondary">They own {things.join(", ")}.</p>
                {h.projects.length > 0 && (
                  <ul className="space-y-0.5 text-sm text-fg-muted">
                    {h.projects.map((p) => (
                      <li key={p.id}>
                        {p.name}
                        {p.others > 0 && ` · shared with ${p.others}`}
                      </li>
                    ))}
                  </ul>
                )}
                <div className="flex flex-wrap items-end gap-2">
                  <Field label="Give it all to" className="min-w-0 flex-1">
                    <select className="input w-full" value={to} onChange={(e) => setTo(e.target.value)}>
                      <option value="">Choose someone…</option>
                      {people.map((p) => (
                        <option key={p.id} value={p.id}>
                          {nameOf(p)}
                        </option>
                      ))}
                    </select>
                  </Field>
                  <button className="btn-primary" disabled={!to || busy} onClick={() => run(() => api(`/api/admin/users/${u.id}/hand-over`, { method: "POST", json: { to } }), "Handed over")}>
                    Hand over
                  </button>
                </div>
                <p className="text-xs text-fg-muted">They stay on their old projects at edit until the account goes. Their saved prints aren't moved.</p>
              </>
            ) : (
              <p className="text-sm text-fg-muted">They don't own anything that needs a new owner.</p>
            )}
          </section>
          <section className="space-y-2">
            <h3 className="text-sm font-semibold">2. Delete the account</h3>
            <p className="text-sm text-fg-secondary">
              Their sessions, tokens{h.counts.common > 0 ? ", saved prints" : ""} and memberships go. The audit log keeps what happened, without their email.{" "}
              <a className="text-accent-teal" href={`/api/admin/users/${u.id}/export`} download>
                Export their data
              </a>{" "}
              first if it might be wanted.
            </p>
            {owns && <Check checked={alsoOwned} onChange={setAlsoOwned} label="Also delete what they still own" hint="Their projects and printers, with every file. This can't be undone." />}
            <Field label={`Type ${u.email} to confirm`}>
              <input className="input w-full" value={typed} autoComplete="off" onChange={(e) => setTyped(e.target.value)} />
            </Field>
          </section>
          <DialogActions note="Deleting can't be undone.">
            <button className="btn-ghost" onClick={onClose}>
              Close
            </button>
            <button
              className="btn-danger"
              disabled={busy || typed.trim().toLowerCase() !== u.email.toLowerCase() || (owns && !alsoOwned)}
              onClick={() => run(() => api(`/api/admin/users/${u.id}`, { method: "DELETE", json: { confirm: typed.trim(), deleteOwned: alsoOwned } }), `${nameOf(u)}'s account is deleted`, true)}
            >
              Delete account
            </button>
          </DialogActions>
        </div>
      )}
    </Dialog>
  );
}
