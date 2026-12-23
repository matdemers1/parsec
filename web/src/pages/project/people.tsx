import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Avatar } from "../../components/Account.tsx";
import { Loading } from "../../components/bits.tsx";
import { Dialog, DialogActions, Field, Menu, MenuItem, useAsk } from "../../components/dialog.tsx";
import { Icon } from "../../components/icons.tsx";
import { EmailPicker, personName, QuickPicks } from "../../components/sharing.tsx";
import { FilterSelect, SettingRow, SettingsCard } from "../../components/ui.tsx";
import { api, type Member, type Role } from "../../lib/api.ts";
import { date } from "../../lib/format.ts";
import { useProject } from "../../lib/project.tsx";
import { useSession } from "../../lib/session.tsx";
import { useToast } from "../../lib/toast.tsx";

/** Who's on a project and what each of them can do (PARSEC-T-41.5). */

type Shared = "view" | "edit";
interface People {
  members: Member[];
  invites: { id: string; role: string; note: string; createdAt: string; expiresAt: string }[];
  groups?: { id: number; name: string; role: Shared; members: number }[];
}
const CAN: Record<Role, { name: string; does: string }> = {
  owner: { name: "Owner", does: "Can do everything" },
  edit: { name: "Can edit", does: "Can print and change plates" },
  view: { name: "Can view", does: "Can look, even when it's private" },
};
const roles = (["view", "edit"] as const).map((id) => ({ id, label: CAN[id].name }));

function usePeople() {
  const { base } = useProject();
  const qc = useQueryClient();
  const toast = useToast();
  return {
    q: useQuery({ queryKey: [base, "members"], queryFn: () => api<People>(`${base}/members`) }),
    refresh: () => {
      void qc.invalidateQueries({ queryKey: [base, "members"] });
      void qc.invalidateQueries({ queryKey: ["people"] });
    },
    onError: (e: unknown) => toast({ text: (e as Error).message, tone: "bad" }),
  };
}

export function PeopleCard() {
  const { confirm } = useAsk();
  const { base } = useProject();
  const { session } = useSession();
  const { q, refresh, onError } = usePeople();
  const [open, setOpen] = useState<"add" | "invite" | null>(null);
  const run = useMutation({ mutationFn: (v: { path: string; method: string; json?: unknown }) => api(`${base}${v.path}`, { method: v.method, json: v.json }), onSuccess: refresh, onError });
  if (!q.data) return <SettingsCard id="people" title="People"><Loading inline q={q} what="the people on this project" /></SettingsCard>;
  const { members, invites, groups = [] } = q.data;
  return (
    <SettingsCard id="people" title="People">
      {members.map((m) => {
        const you = m.userId === session?.user?.id;
        const name = personName(m);
        return (
          <div key={m.userId} className="flex items-center gap-3 py-2.5">
            <Avatar name={name} className="h-9 w-9 text-xs" />
            <div className="min-w-0 flex-1">
              <div className="truncate text-[15px] font-medium">
                {name}
                {you && <span className="font-normal text-fg-secondary"> (you)</span>}
              </div>
              <div className="truncate text-[13px] text-fg-secondary" title={m.email}>
                {CAN[m.role].does}
              </div>
            </div>
            <FilterSelect setting label={`What ${name} can do`} value={m.role} onChange={(role) => run.mutate({ path: `/members/${m.userId}`, method: "PATCH", json: { role } })} options={[{ id: "owner", label: CAN.owner.name }, ...roles]} />
            {!you && (
              <Remove
                name={name}
                onRemove={async () =>
                  (await confirm({ title: `Take ${name} off this project?`, body: "They can't open it any more, unless its progress page is public. You can add them again.", action: "Take them off", bad: true })) && run.mutate({ path: `/members/${m.userId}`, method: "PATCH", json: { role: null } })
                }
              />
            )}
          </div>
        );
      })}
      {groups.map((g) => (
        <div key={g.id} className="flex items-center gap-3 py-2.5">
          <Avatar name={g.name} className="h-9 w-9 !rounded-xl text-xs" />
          <div className="min-w-0 flex-1">
            <div className="truncate text-[15px] font-medium">{g.name}</div>
            <div className="text-[13px] text-fg-secondary">
              Group, {g.members} {g.members === 1 ? "person" : "people"}
            </div>
          </div>
          <FilterSelect setting label={`What the ${g.name} group can do`} value={g.role} onChange={(role) => run.mutate({ path: `/groups/${g.id}`, method: "PUT", json: { role } })} options={roles} />
          <Remove
            name={g.name}
            onRemove={async () =>
              (await confirm({ title: `Take the ${g.name} group off this project?`, body: "Anyone who was only here through the group can't open it any more.", action: "Take it off", bad: true })) && run.mutate({ path: `/groups/${g.id}`, method: "DELETE" })
            }
          />
        </div>
      ))}
      {invites.map((i) => (
        <SettingRow key={i.id} title={i.note ? `Invite for ${i.note}` : "Invite link"} note={`${CAN[i.role as Role]?.name ?? i.role}. Works until ${date(i.expiresAt)}.`}>
          <button className="btn-quiet btn-sm" onClick={() => run.mutate({ path: `/invites/${i.id}`, method: "DELETE" })}>
            Cancel it
          </button>
        </SettingRow>
      ))}
      <div className="flex flex-wrap gap-2.5 pb-2 pt-4">
        <button className="btn-ghost" onClick={() => setOpen("add")}>
          <Icon name="plus" className="h-4 w-4" />
          Add a person or group
        </button>
        <button className="btn-ghost" onClick={() => setOpen("invite")}>
          <Icon name="link" className="h-4 w-4" />
          Make an invite link
        </button>
      </div>
      {open === "add" && <AddPerson people={q.data} onClose={() => setOpen(null)} />}
      {open === "invite" && <Invite onClose={() => setOpen(null)} />}
    </SettingsCard>
  );
}

function Remove({ name, onRemove }: { name: string; onRemove: () => void }) {
  return (
    <Menu label={`More for ${name}`} className="icon-btn -mr-2" trigger={<Icon name="more" className="h-[18px] w-[18px]" />}>
      <MenuItem bad onClick={onRemove}>
        Take off the project
      </MenuItem>
    </Menu>
  );
}

/** Someone who already has an account, by their exact email, or a whole group (PARSEC-P-19, PARSEC-T-35.3). */
function AddPerson({ people, onClose }: { people: People; onClose: () => void }) {
  const { base } = useProject();
  const { refresh, onError } = usePeople();
  const toast = useToast();
  const all = useQuery({ queryKey: ["groups"], queryFn: () => api<{ groups: { id: number; name: string; members: number }[] }>("/api/groups"), staleTime: 60_000 });
  const groups = (all.data?.groups ?? []).filter((g) => !people.groups?.some((x) => x.id === g.id));
  const [email, setEmail] = useState("");
  const [group, setGroup] = useState("");
  const [role, setRole] = useState<Shared>("edit");
  const taken = people.members.map((m) => m.email);
  const add = useMutation({
    mutationFn: () => (group ? api(`${base}/groups/${group}`, { method: "PUT", json: { role } }) : api(`${base}/members`, { method: "POST", json: { email: email.trim(), role } })),
    onSuccess: () => {
      toast({ text: group ? `${groups.find((g) => String(g.id) === group)?.name} can open it now.` : `Added ${email.trim()}. It's in their projects now.`, tone: "good" });
      refresh();
      onClose();
    },
    onError,
  });
  return (
    <Dialog title="Add a person or group" width="sm" busy={add.isPending} onClose={onClose}>
      <form
        className="space-y-4"
        onSubmit={(e) => {
          e.preventDefault();
          if (group || email.trim()) add.mutate();
        }}
      >
        <Field label="Person" hint="Their exact email. They need an account; for anyone else, make an invite link.">
          <EmailPicker
            value={email}
            onChange={(v) => {
              setEmail(v);
              setGroup("");
            }}
            exclude={taken}
          />
        </Field>
        <QuickPicks
          onPick={(v) => {
            setEmail(v);
            setGroup("");
          }}
          exclude={taken}
        />
        {groups.length > 0 && (
          <Field label="Or a group">
            <select
              className="input"
              value={group}
              onChange={(e) => {
                setGroup(e.target.value);
                setEmail("");
              }}
            >
              <option value="">Pick one</option>
              {groups.map((g) => (
                <option key={g.id} value={g.id}>
                  {g.name} ({g.members})
                </option>
              ))}
            </select>
          </Field>
        )}
        <RoleField role={role} setRole={setRole} />
        <DialogActions>
          <button type="button" className="btn-ghost" onClick={onClose}>
            Cancel
          </button>
          <button className="btn-primary" disabled={(!group && !email.trim()) || add.isPending}>
            Add
          </button>
        </DialogActions>
      </form>
    </Dialog>
  );
}

function RoleField({ role, setRole }: { role: Shared; setRole: (r: Shared) => void }) {
  return (
    <Field label="What they can do" hint={`${CAN[role].does}.`}>
      <select className="input" value={role} onChange={(e) => setRole(e.target.value as Shared)}>
        {roles.map((r) => (
          <option key={r.id} value={r.id}>
            {r.label}
          </option>
        ))}
      </select>
    </Field>
  );
}

/** A link for someone without an account. It works once and shows once. */
function Invite({ onClose }: { onClose: () => void }) {
  const { base } = useProject();
  const { session } = useSession();
  const { refresh, onError } = usePeople();
  const toast = useToast();
  const [role, setRole] = useState<Shared>("view");
  const [note, setNote] = useState("");
  const make = useMutation({ mutationFn: () => api<{ url: string }>(`${base}/invites`, { method: "POST", json: { role, note: note.trim() } }), onSuccess: refresh, onError });
  const url = make.data?.url;
  return (
    <Dialog title={url ? "Send them this link" : "Make an invite link"} sub={url ? "You won't see it again." : "It works once, for 14 days."} width="sm" busy={make.isPending} onClose={onClose}>
      {url ? (
        <>
          <input className="input font-mono text-xs" readOnly aria-label="Invite link" value={url} onFocus={(e) => e.target.select()} />
          <DialogActions>
            <button className="btn-ghost" onClick={onClose}>
              Done
            </button>
            <button className="btn-primary" onClick={() => void navigator.clipboard?.writeText(url).then(() => toast({ text: "Link copied.", tone: "good" }, 2000))}>
              <Icon name="copy" className="h-4 w-4" />
              Copy link
            </button>
          </DialogActions>
        </>
      ) : (
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            make.mutate();
          }}
        >
          <Field label="Who it's for" hint="Only you see this.">
            <input className="input" value={note} maxLength={200} onChange={(e) => setNote(e.target.value)} />
          </Field>
          <RoleField role={role} setRole={setRole} />
          <p className="text-[13px] text-fg-secondary">They sign up with a password and an authenticator app{session?.oidcAvailable ? ", or with D3 Auth" : ""}.</p>
          <DialogActions>
            <button type="button" className="btn-ghost" onClick={onClose}>
              Cancel
            </button>
            <button className="btn-primary" disabled={make.isPending}>
              Make the link
            </button>
          </DialogActions>
        </form>
      )}
    </Dialog>
  );
}
