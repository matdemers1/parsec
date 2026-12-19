import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { Loading, Spinner } from "../components/bits.tsx";
import { PauseButton, ReplanButton } from "../components/plates.tsx";
import { api, type Material, type Member, type MyPrinter, type Role, type Settings as S } from "../lib/api.ts";
import { MaterialPicker } from "../components/MaterialPicker.tsx";
import { ago, date, plateNo } from "../lib/format.ts";
import { useProject } from "../lib/project.tsx";
import { useSession } from "../lib/session.tsx";
import { useToast } from "../lib/toast.tsx";
import { BRAND } from "../lib/brand.ts";
import { EmailPicker, GroupShares, QuickPicks } from "../components/sharing.tsx";
import { SourceLine, type ModelSource } from "./ImportReview.tsx";
import { Switch, useAsk } from "../components/dialog.tsx";

/** A project's settings, for its owners: the project, its printers, its people, and the planner. */
export default function Settings() {
  const { isOwner, info } = useProject();
  if (!info) return <Spinner />;
  if (!isOwner) return <p className="text-sm text-fg-muted">Only the project's owners change its settings.</p>;
  return (
    <div className="max-w-3xl space-y-6">
      <h2 className="title-tab">Settings</h2>
      <ProjectCard />
      <PrintersCard />
      <LibrariesCard />
      <People />
      {info.kind !== "falcon" && (
        <section id="dropoffs" className="card scroll-mt-20 flex flex-wrap items-center gap-3 p-4">
          <div className="min-w-0 flex-1">
            <h2 className="text-base font-semibold">Drop-off links</h2>
            <p className="text-sm text-fg-muted">Links for people without an account to send files into this project now live on the Drop-offs page, with every project's links together.</p>
          </div>
          <Link className="btn-ghost" to={`/dropoffs#${info.slug}`}>
            Open Drop-offs
          </Link>
        </section>
      )}
      <Build />
      <AfterPrint />
      {info.kind === "falcon" && <Files />}
      <Sources />
      <Activity />
      {info.kind !== "falcon" && <KeepOrDelete />}
      <p className="text-sm text-fg-muted">
        Your sign-in, your printers and your storage are on <Link className="text-accent-teal" to="/account">Account</Link>.
      </p>
    </div>
  );
}

/** Export the project as a zip, or delete it for good (PARSEC-T-36.5). */
function KeepOrDelete() {
  const { base, info } = useProject();
  const { prompt } = useAsk();
  const toast = useToast();
  const qc = useQueryClient();
  const navigate = useNavigate();
  return (
    <section id="export" className="card scroll-mt-20 space-y-3 p-4">
      <h2 className="text-base font-semibold">Export or delete</h2>
      <div className="flex flex-wrap items-center gap-3">
        <p className="min-w-0 flex-1 text-sm text-fg-muted">A zip of the whole project: parts, plates, steps, posts, files. Import it from Projects, here or on another {BRAND.name}, as a new project.</p>
        <a className="btn-ghost" href={`${base}/project/export`} download>
          Export project
        </a>
      </div>
      <div className="flex flex-wrap items-center gap-3 border-t border-edge pt-3">
        <p className="min-w-0 flex-1 text-sm text-fg-muted">Deleting takes every part, plate and file with it, for everyone on it. It can't be undone: export it first if it might be wanted.</p>
        <button
          className="btn-bad"
          onClick={async () => {
            const typed = await prompt({ title: `Delete ${info!.name}?`, label: `Type ${info!.name} to confirm`, action: "Delete project", bad: true, check: (v) => v.trim() !== info!.name.trim() && "That isn't its name" });
            if (typed === null) return;
            try {
              await api(`${base}/project`, { method: "DELETE", json: { confirm: typed } });
              toast({ text: `${info!.name} is deleted`, tone: "good" });
              await qc.invalidateQueries();
              navigate("/projects");
            } catch (e) {
              toast({ text: (e as Error).message, tone: "bad" });
            }
          }}
        >
          Delete project
        </button>
      </div>
    </section>
  );
}

function useRefresh() {
  const qc = useQueryClient();
  return () => void qc.invalidateQueries();
}

function ProjectCard() {
  const { confirm } = useAsk();
  const { base, info } = useProject();
  const toast = useToast();
  const refresh = useRefresh();
  const [name, setName] = useState(info!.name);
  const save = useMutation({
    mutationFn: (patch: { name?: string; public?: boolean; material?: Material }) => api<{ plates?: number }>(`${base}/project`, { method: "PATCH", json: patch }),
    onSuccess: (r) => {
      toast({ text: r.plates !== undefined ? `Saved; re-slicing, re-planned into ${r.plates} plates` : "Saved", tone: "good" }, 3000);
      refresh();
    },
    onError: (e) => toast({ text: (e as Error).message, tone: "bad" }),
  });
  return (
    <section className="card space-y-4 p-4">
      <h2 className="text-base font-semibold">Project</h2>
      <form
        className="flex gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          save.mutate({ name });
        }}
      >
        <input className="input min-w-0 flex-1" aria-label="Project name" value={name} maxLength={80} onChange={(e) => setName(e.target.value)} />
        <button className="btn-ghost" disabled={!name.trim() || name === info!.name}>
          Rename
        </button>
      </form>
      <div className="flex items-start gap-3 text-sm">
        <Switch on={info!.public} label="Public progress page" disabled={save.isPending} onChange={(v) => save.mutate({ public: v })} />
        <span>
          <b>Public progress page.</b> Anyone with the link can follow progress, the queues and the build log. Off: members only.
          {info!.public && (
            <span className="block text-xs text-fg-muted">
              Link: {location.origin}
              /p/{info!.slug}
            </span>
          )}
        </span>
      </div>
      <label className="flex flex-wrap items-center gap-3 text-sm">
        <b>Material</b>
        <MaterialPicker
          value={info!.material}
          disabled={info!.kind === "falcon" || save.isPending}
          onChange={async (id, m) => {
            const name = m?.name ?? id;
            const colours = m?.seeded || m?.bambuColours
              ? `Every part takes the same colour in ${name}`
              : `${name} has no colour list of Bambu's, so every colour carries across as a colour of yours`;
            if (await confirm({ title: `Print this project in ${name}?`, body: `${colours}, is sliced again with its profiles, and the queue re-plans. Printed plates stay as they were.`, action: "Change material" })) save.mutate({ material: id });
          }}
        />
        <span className="text-xs text-fg-muted">
          {info!.kind === "falcon" ? "The v1 build maps LEGO colours to PLA Basic." : "Colours, slicer profiles and the 3MFs' filament settings follow it."}
        </span>
      </label>
    </section>
  );
}

/** Which printers this project prints on (PARSEC-REQ-021). Changing them re-plans. */
function PrintersCard() {
  const { base, info } = useProject();
  const toast = useToast();
  const refresh = useRefresh();
  const mine = useQuery({ queryKey: ["printers"], queryFn: () => api<MyPrinter[]>("/api/printers") });
  const current = info!.printers.map((p) => p.id);
  const set = useMutation({
    // Paused printers stay paused while others are turned on or off (PARSEC-T-13.2).
    mutationFn: (printerIds: number[]) =>
      api<{ plates: number; needsSplit: string[] }>(`${base}/project/printers`, { method: "PUT", json: { printerIds, paused: info!.printers.filter((p) => p.paused && printerIds.includes(p.id)).map((p) => p.id) } }),
    onSuccess: (r) => {
      toast({ text: `Re-planned: ${r.plates} plates${r.needsSplit.length ? `, ${r.needsSplit.length} part types fit no printer` : ""}`, tone: "good" });
      refresh();
    },
    onError: (e) => toast({ text: (e as Error).message, tone: "bad" }),
  });
  // Your printers and ones shared with you to print on (PARSEC-P-19), plus any already on the project that belong to someone else.
  const usable = (mine.data ?? []).filter((p) => p.access !== "watch");
  const options = [...usable, ...info!.printers.filter((p) => !usable.some((m) => m.id === p.id))];
  const sharedBy = (id: number) => usable.find((m) => m.id === id && m.access !== "owner")?.owner;
  return (
    <section className="card space-y-3 p-4">
      <h2 className="text-base font-semibold">Printers</h2>
      <p className="text-sm text-fg-muted">
        Plates are planned onto these, balancing hours; a part only some of them take goes to those. Pause a printer to keep it on another project for a while: it keeps
        what it has printed here, and new plates go to the others until you resume it.
      </p>
      <ul className="space-y-2">
        {options.map((p) => {
          const on = current.includes(p.id);
          const paused = info!.printers.find((x) => x.id === p.id)?.paused;
          return (
            <li key={p.id} className="flex items-center gap-3 rounded-xl bg-surface-sunken pr-3 text-sm">
              <label className="flex flex-1 items-center gap-3 px-3 py-2">
                <input type="checkbox" checked={on} disabled={set.isPending} onChange={() => set.mutate(on ? current.filter((id) => id !== p.id) : [...current, p.id])} />
                <span className="flex-1">
                  <b>{p.name}</b> <span className="font-mono text-xs text-fg-muted">{p.code.toUpperCase()}</span>
                  <span className="block text-xs text-fg-muted tabular">
                    {p.bed.x}×{p.bed.y}×{p.bed.z} mm{paused && " · paused here"}
                    {sharedBy(p.id) && ` · ${sharedBy(p.id)}'s: plates here go after their own projects`}
                  </span>
                </span>
              </label>
              {on && <PauseButton printerId={p.id} />}
            </li>
          );
        })}
      </ul>
      <p className="text-xs text-fg-muted">
        Add a printer on <Link className="text-accent-teal" to="/printers">Printers</Link>; it shows up here.
      </p>
    </section>
  );
}

/** Which of your model libraries this project uses: its members can then browse and download them (PARSEC-REQ-030). */
function LibrariesCard() {
  const { base, info } = useProject();
  const toast = useToast();
  const refresh = useRefresh();
  const libs = useQuery({ queryKey: ["libraries"], queryFn: () => api<{ slug: string; name: string; mine: boolean; files: number }[]>("/api/libraries") });
  const mine = (libs.data ?? []).filter((l) => l.mine);
  const current = info!.libraries.map((l) => l.slug);
  const set = useMutation({
    mutationFn: (slugs: string[]) => api(`${base}/project/libraries`, { method: "PUT", json: { slugs } }),
    onSuccess: refresh,
    onError: (e) => toast({ text: (e as Error).message, tone: "bad" }),
  });
  if (mine.length === 0 && current.length === 0) return null;
  return (
    <section className="card space-y-3 p-4">
      <h2 className="text-base font-semibold">Model libraries</h2>
      <p className="text-sm text-fg-muted">Everyone in this project can browse and download a library you attach here. Check its license allows that first.</p>
      <ul className="space-y-2">
        {mine.map((l) => {
          const on = current.includes(l.slug);
          return (
            <li key={l.slug}>
              <label className="flex items-center gap-3 rounded-xl bg-surface-sunken px-3 py-2 text-sm">
                <input type="checkbox" checked={on} disabled={set.isPending} onChange={() => set.mutate(on ? current.filter((s) => s !== l.slug) : [...current, l.slug])} />
                <span className="flex-1">
                  <b>{l.name}</b> <span className="text-xs text-fg-muted">{l.files} files</span>
                </span>
              </label>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

const ROLE_HELP: Record<Role, string> = { owner: "everything, including settings and people", edit: "runs the build: plates, parts, steps, posts", view: "reads, even if the project is private" };

function People() {
  const { confirm } = useAsk();
  const { base } = useProject();
  const { session } = useSession();
  const toast = useToast();
  const qc = useQueryClient();
  const q = useQuery({
    queryKey: [base, "members"],
    queryFn: () => api<{ members: Member[]; invites: { id: string; role: string; note: string; createdAt: string; expiresAt: string }[]; groups?: { id: number; name: string; role: "view" | "edit"; members: number }[] }>(`${base}/members`),
  });
  const [role, setRole] = useState<"view" | "edit">("view");
  const [note, setNote] = useState("");
  const [link, setLink] = useState<string | null>(null);
  const refresh = () => void qc.invalidateQueries({ queryKey: [base, "members"] });
  const onError = (e: unknown) => toast({ text: (e as Error).message, tone: "bad" });
  const setMember = useMutation({ mutationFn: ({ userId, role }: { userId: string; role: Role | null }) => api(`${base}/members/${userId}`, { method: "PATCH", json: { role } }), onSuccess: refresh, onError });
  const invite = useMutation({
    mutationFn: () => api<{ url: string }>(`${base}/invites`, { method: "POST", json: { role, note } }),
    onSuccess: (r) => {
      setLink(r.url);
      setNote("");
      refresh();
    },
    onError,
  });
  const revoke = useMutation({ mutationFn: (id: string) => api(`${base}/invites/${id}`, { method: "DELETE" }), onSuccess: refresh, onError });
  // Someone who already has an account, by their exact email (PARSEC-P-19).
  const [email, setEmail] = useState("");
  const [addRole, setAddRole] = useState<"view" | "edit">("edit");
  const add = useMutation({
    mutationFn: () => api<{ email: string }>(`${base}/members`, { method: "POST", json: { email: email.trim(), role: addRole } }),
    onSuccess: (m) => {
      toast({ text: `Added ${m.email}. They'll find it in their projects.`, tone: "good" });
      setEmail("");
      refresh();
      void qc.invalidateQueries({ queryKey: ["people"] });
    },
    onError,
  });
  if (!q.data) return <Loading inline q={q} what="the people on this project" />;
  const memberEmails = q.data.members.map((m) => m.email);
  return (
    <section id="people" className="card scroll-mt-20 space-y-4 p-4">
      <h2 className="text-base font-semibold">People</h2>
      <ul className="divide-y divide-edge text-sm">
        {q.data.members.map((m) => (
          <li key={m.userId} className="flex flex-wrap items-center gap-2 py-2">
            <span className="min-w-0 flex-1 truncate">
              {m.displayName || m.email}
              {m.displayName && <span className="ml-1 text-xs text-fg-muted">{m.email}</span>}
              {m.userId === session?.user?.id && <span className="ml-1 text-xs text-fg-muted">(you)</span>}
            </span>
            <select className="input input-sm w-28 shrink-0" aria-label={`Role for ${m.email}`} value={m.role} onChange={(e) => setMember.mutate({ userId: m.userId, role: e.target.value as Role })}>
              <option value="owner">owner</option>
              <option value="edit">edit</option>
              <option value="view">view</option>
            </select>
            {m.userId !== session?.user?.id && (
              <button className="btn-quiet btn-sm text-status-bad" onClick={async () => (await confirm({ title: `Remove ${m.displayName || m.email} from this project?`, body: "They can't open it any more unless its progress page is public. You can invite them again.", action: "Remove", bad: true })) && setMember.mutate({ userId: m.userId, role: null })}>
                Remove
              </button>
            )}
          </li>
        ))}
      </ul>
      <GroupShares
          className="space-y-2 rounded-xl bg-surface-sunken p-3"
          what="this project"
          current={(q.data.groups ?? []).map((g) => ({ ...g, level: g.role }))}
          levels={[
            { id: "view", name: "can view" },
            { id: "edit", name: "can edit" },
          ]}
          onSet={async (groupId, level) => {
            await api(`${base}/groups/${groupId}`, level ? { method: "PUT", json: { role: level } } : { method: "DELETE" });
            refresh();
          }}
        />
      <form
        className="space-y-2 rounded-xl bg-surface-sunken p-3"
        onSubmit={(e) => {
          e.preventDefault();
          if (email.trim()) add.mutate();
        }}
      >
        <div className="label">Add someone with an account</div>
        <div className="flex flex-col gap-2 sm:flex-row">
          <EmailPicker value={email} onChange={setEmail} exclude={memberEmails} />
          <select className="input sm:w-40" aria-label="Their role" value={addRole} onChange={(e) => setAddRole(e.target.value as "view" | "edit")}>
            <option value="view">can view</option>
            <option value="edit">can edit</option>
          </select>
          <button className="btn-primary" disabled={!email.trim() || add.isPending}>
            Add
          </button>
        </div>
        <QuickPicks onPick={setEmail} exclude={memberEmails} />
        <p className="text-xs text-fg-muted">
          {addRole}: {ROLE_HELP[addRole]}. Type their exact email; nobody can browse who has an account. No account yet? Make them an invite link below.
        </p>
      </form>
      <div className="space-y-2 rounded-xl bg-surface-sunken p-3">
        <div className="label">Invite someone new</div>
        <div className="flex flex-col gap-2 sm:flex-row">
          <select className="input sm:w-40" aria-label="Role" value={role} onChange={(e) => setRole(e.target.value as "view" | "edit")}>
            <option value="view">can view</option>
            <option value="edit">can edit</option>
          </select>
          <input className="input min-w-0 flex-1" placeholder="Note to yourself (who it's for)" value={note} maxLength={200} onChange={(e) => setNote(e.target.value)} />
          <button className="btn-primary" disabled={invite.isPending} onClick={() => invite.mutate()}>
            Make link
          </button>
        </div>
        <p className="text-xs text-fg-muted">
          {role}: {ROLE_HELP[role]}. The link works once, for 14 days. They sign up with a password and authenticator{session?.oidcAvailable ? ", or with D3 Auth" : ""}.
        </p>
        {link && (
          <div className="space-y-1">
            <div className="flex gap-2">
              <input className="input min-w-0 flex-1 font-mono text-xs" readOnly value={link} onFocus={(e) => e.target.select()} />
              <button className="btn-ghost" onClick={() => void navigator.clipboard?.writeText(link).then(() => toast({ text: "Copied", tone: "good" }, 2000))}>
                Copy
              </button>
            </div>
            <p className="text-xs text-status-warn">Shown once. Send it to them yourself.</p>
          </div>
        )}
      </div>
      {q.data.invites.length > 0 && (
        <div>
          <div className="label mb-1">Open invites</div>
          <ul className="space-y-1 text-sm">
            {q.data.invites.map((i) => (
              <li key={i.id} className="flex items-center justify-between gap-2">
                <span className="min-w-0 truncate">
                  {i.role}
                  {i.note && ` · ${i.note}`} <span className="text-xs text-fg-muted">· until {date(i.expiresAt)}</span>
                </span>
                <button className="btn-quiet btn-sm text-status-bad" onClick={() => revoke.mutate(i.id)}>
                  Revoke
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}

interface ShareLinkRow {
  id: number;
  name: string;
  url: string;
  createdAt: string;
  lastUsedAt: string | null;
  sends: number;
  bytes: number;
}

/**
 * Drop-off links (PARSEC-REQ-032): someone without an account sends files into this project's queue and follows them.
 * Shown on the Drop-offs page for every project you own (PARSEC-T-16.7); `base` names the project.
 */
export function DropOffLinks({ base, bare = false }: { base: string; bare?: boolean }) {
  const { confirm } = useAsk();
  const toast = useToast();
  const qc = useQueryClient();
  const q = useQuery({ queryKey: [base, "share-links"], queryFn: () => api<ShareLinkRow[]>(`${base}/share-links`) });
  const [name, setName] = useState("");
  const refresh = () => void qc.invalidateQueries({ queryKey: [base, "share-links"] });
  const onError = (e: unknown) => toast({ text: (e as Error).message, tone: "bad" });
  const copy = (url: string) => void navigator.clipboard?.writeText(url).then(() => toast({ text: "Link copied", tone: "good" }, 2000));
  const make = useMutation({
    mutationFn: () => api<{ url: string }>(`${base}/share-links`, { method: "POST", json: { name } }),
    onSuccess: (r) => {
      setName("");
      refresh();
      copy(r.url);
    },
    onError,
  });
  const revoke = useMutation({ mutationFn: (id: number) => api(`${base}/share-links/${id}`, { method: "DELETE" }), onSuccess: refresh, onError });
  if (!q.data) return <Loading inline q={q} what="the drop-off links" />;
  return (
    <section className={bare ? "space-y-4 p-4" : "card space-y-4 p-4"}>
      {!bare && (
        <div>
          <h2 className="text-base font-semibold">Drop-off links</h2>
          <p className="text-sm text-fg-muted">
            A link for someone without an account: they send .stl and .3mf files, pick a colour and how many, and the parts go straight into this project's queue
            under a step with their name. The same link shows them what has printed. You can change or remove their parts like any others.
          </p>
        </div>
      )}
      {q.data.length > 0 && (
        <ul className="divide-y divide-edge text-sm">
          {q.data.map((l) => (
            <li key={l.id} className="space-y-1 py-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-semibold">{l.name}</span>
                <span className="flex gap-1">
                  <a className="btn-quiet btn-sm" href={l.url} target="_blank" rel="noreferrer">
                    Open
                  </a>
                  <button className="btn-quiet btn-sm" onClick={() => copy(l.url)}>
                    Copy link
                  </button>
                  <button className="btn-quiet btn-sm text-status-bad" onClick={async () => (await confirm({ title: `Turn off ${l.name}'s link?`, body: "It stops working at once. What they sent stays in the project.", action: "Turn off link", bad: true })) && revoke.mutate(l.id)}>
                    Turn off
                  </button>
                </span>
              </div>
              <div className="text-xs text-fg-muted">
                {l.sends} {l.sends === 1 ? "send" : "sends"} · {l.bytes >= 2 ** 20 ? `${(l.bytes / 2 ** 20).toFixed(1)} MB` : `${Math.round(l.bytes / 1024)} KB`} · {l.lastUsedAt ? `last used ${ago(l.lastUsedAt)}` : `made ${date(l.createdAt)}, not used yet`}
              </div>
            </li>
          ))}
        </ul>
      )}
      <form
        className="flex gap-2 rounded-xl bg-surface-sunken p-3"
        onSubmit={(e) => {
          e.preventDefault();
          if (name.trim()) make.mutate();
        }}
      >
        <input className="input min-w-0 flex-1" placeholder="Who it's for, e.g. Dad" value={name} maxLength={40} onChange={(e) => setName(e.target.value)} />
        <button className="btn-primary" disabled={make.isPending || !name.trim()}>
          Make link
        </button>
      </form>
      {!bare && <p className="text-xs text-fg-muted">Anyone with the link can send files here, so send it only to them. Turn it off any time.</p>}
    </section>
  );
}

function Build() {
  const { base, falcon } = useProject();
  const toast = useToast();
  const refresh = useRefresh();
  const q = useQuery({ queryKey: [base, "settings"], queryFn: () => api<{ settings: S; defaults: S }>(`${base}/settings`) });
  const [draft, setDraft] = useState<S | null>(null);
  useEffect(() => {
    if (q.data && !draft) setDraft(q.data.settings);
  }, [q.data, draft]);
  const save = useMutation({
    // The check-in switch saves on its own (AfterPrint): this draft's copy of it may be stale.
    mutationFn: ({ checkIn: _checkIn, ...s }: S) => api<{ plates: number; needsSplit: string[] }>(`${base}/settings`, { method: "PATCH", json: s }),
    onSuccess: (r) => {
      toast({ text: `Saved and re-planned: ${r.plates} plates, ${r.needsSplit.length} parts need splitting`, tone: "good" });
      refresh();
    },
    onError: (e) => toast({ text: (e as Error).message, tone: "bad" }),
  });
  if (!draft) return <Loading q={q} what="the settings" />;
  const num = (k: { [K in keyof S]: S[K] extends number ? K : never }[keyof S], label: string, step = 1, help?: string) => (
    <label className="block space-y-1">
      <span className="label">{label}</span>
      <input className="input" type="number" step={step} value={draft[k]} onChange={(e) => setDraft({ ...draft, [k]: Number(e.target.value) })} />
      {help && <span className="block text-xs text-fg-muted">{help}</span>}
    </label>
  );
  return (
    <section className="card space-y-4 p-4">
      <h2 className="text-base font-semibold">Planner</h2>
      <div className="grid gap-4 sm:grid-cols-2">
        {num("scale", "Scale (1 = 100%)", 0.05, "Changes fit, splits, weight and time everywhere.")}
        {num("nozzle", "Nozzle (mm)", 0.1)}
        {num("lookaheadPages", falcon ? "Look-ahead (booklet pages)" : "Look-ahead (steps)", 1, "How far ahead a plate may pull same-colour pieces.")}
        {num("targetPlateHours", "Target plate length (hours)", 0.5)}
        {num("spacingMm", "Gap between pieces (mm)", 0.5)}
        {num("utilisation", "Printer busy share for the ETA", 0.05, "Only for printers that aren't yours: finish dates on your own printers follow your hands-on hours (Settings).")}
        <label className="block space-y-1">
          <span className="label">Packing</span>
          <select className="input" value={draft.nesting ?? "box"} onChange={(e) => setDraft({ ...draft, nesting: e.target.value as "box" | "outline" })}>
            <option value="box">Bounding boxes (fast)</option>
            <option value="outline">Part outlines (nests odd shapes closer; slower)</option>
          </select>
          <span className="block text-xs text-fg-muted">Outlines help round, angled and L-shaped parts. Mostly-rectangular parts gain little.</span>
        </label>
        <label className="block space-y-1">
          <span className="label">Plate order</span>
          <select className="input" value={draft.colourRuns ? "runs" : "build"} onChange={(e) => setDraft({ ...draft, colourRuns: e.target.value === "runs" })}>
            <option value="runs">Colour runs: fewer filament swaps</option>
            <option value="build">Build order: as the steps go</option>
          </select>
          <span className="block text-xs text-fg-muted">
            Colour runs keep each printer on one filament for about a spool, pulling that colour from anywhere in the build, then move to whatever is needed soonest.
          </span>
        </label>
        {draft.colourRuns && num("spoolGrams", "Spool size (grams)", 50, "How long a colour run lasts before the next colour: 1000 for a Bambu 1 kg spool.")}
        <label className="block space-y-1">
          <span className="label">Plate contents</span>
          <select
            className="input"
            value={!draft.likeParts ? "mixed" : (draft.soloMin ?? 0) === 1 ? "single" : (draft.soloMin ?? 0) > 1 ? "big" : "parts"}
            onChange={(e) => {
              const v = e.target.value;
              setDraft({ ...draft, likeParts: v !== "mixed", soloMin: v === "single" ? 1 : v === "big" ? Math.max(2, draft.soloMin > 1 ? draft.soloMin : 10) : 0 });
            }}
          >
            <option value="mixed">Mixed: whatever the next {falcon ? "pages" : "steps"} need</option>
            <option value="parts">Like parts together: all of a part at once</option>
            <option value="big">Own plates for big runs, small parts share</option>
            <option value="single">One part per plate, always</option>
          </select>
          <span className="block text-xs text-fg-muted">
            {!draft.likeParts
              ? "Each plate takes whatever pieces of its filament the next pages need."
              : draft.soloMin === 1
                ? "Every plate holds one part only. A part with few pieces gets a small plate of its own."
                : draft.soloMin > 1
                  ? `A part with ${draft.soloMin} or more pieces to print gets plates to itself; parts with fewer share plates, each part still printed in one go.`
                  : "Every piece of a part prints in one go, starting when the build first needs it; spare room on its last plate goes to the next parts of that filament."}{" "}
            {draft.likeParts && "Parts come ready ahead of their steps, so assemble when you like; the look-ahead doesn't apply."}
          </span>
        </label>
        {draft.likeParts && draft.soloMin > 1 && (
          <label className="block space-y-1">
            <span className="label">Own plates from (pieces)</span>
            <input className="input" type="number" min={2} step={1} value={draft.soloMin} onChange={(e) => setDraft({ ...draft, soloMin: Math.max(2, Math.round(Number(e.target.value) || 2)) })} />
            <span className="block text-xs text-fg-muted">A part with at least this many pieces left to print keeps its plates to itself.</span>
          </label>
        )}
      </div>
      <div className="flex flex-wrap gap-2">
        <button className="btn-primary" disabled={save.isPending} onClick={() => save.mutate(draft)}>
          {save.isPending ? "Re-planning…" : "Save and re-plan"}
        </button>
        <ReplanButton />
      </div>
      <p className="text-xs text-fg-muted">Re-planning only touches plates that haven't started. Printing and done plates stay as they are.</p>
    </section>
  );
}

/** The print check-in: ask how each plate went when it comes off the bed. Saved at once; nothing re-plans. */
function AfterPrint() {
  const { base } = useProject();
  const qc = useQueryClient();
  const toast = useToast();
  const q = useQuery({ queryKey: [base, "settings"], queryFn: () => api<{ settings: S; defaults: S }>(`${base}/settings`) });
  const save = useMutation({
    mutationFn: (checkIn: boolean) => api(`${base}/settings`, { method: "PATCH", json: { checkIn } }),
    onSuccess: (_r, on) => toast({ text: on ? "Finished plates will ask how they went." : "Finished plates won't ask any more.", tone: "good" }),
    onError: (e) => toast({ text: (e as Error).message, tone: "bad" }),
    onSettled: () => qc.invalidateQueries({ queryKey: [base] }),
  });
  if (!q.data) return null;
  const on = save.isPending ? save.variables : (q.data.settings.checkIn ?? true);
  return (
    <section className="card space-y-2 p-4">
      <h2 className="text-base font-semibold">After each print</h2>
      <label className="flex items-start gap-3 text-sm">
        <Switch on={on} disabled={save.isPending} label="Ask how each print went" onChange={(v) => save.mutate(v)} />
        <span>
          <span className="font-medium">Ask how each print went</span>
          <span className="block text-xs text-fg-muted">
            When a plate comes off the bed, a window asks whether every piece came out right, and keeps asking until someone answers. Say which pieces failed
            and they print again.
          </span>
        </span>
      </label>
    </section>
  );
}

function Files() {
  const { files } = useProject();
  return (
    <section className="card space-y-2 p-4 text-sm">
      <h2 className="text-base font-semibold">Source files</h2>
      <p className="text-fg-muted">Editors only. STLs download from each part's card.</p>
      <div className="flex flex-wrap gap-2">
        <a className="btn-ghost" href={`${files}/booklet`} target="_blank" rel="noreferrer">
          Instruction booklet (PDF)
        </a>
        <a className="btn-ghost" href={`${files}/print-order`} target="_blank" rel="noreferrer">
          Print Order.md
        </a>
      </div>
    </section>
  );
}

/** Where the project's imported models came from (PARSEC-T-12.2): page, designer, license. */
function Sources() {
  const { base } = useProject();
  const q = useQuery({ queryKey: [base, "sources"], queryFn: () => api<{ id: number; source: ModelSource; committedAt: string; parts: number }[]>(`${base}/sources`) });
  if (!q.data?.length) return null;
  return (
    <section className="card space-y-2 p-4">
      <h2 className="text-base font-semibold">Model sources</h2>
      <ul className="divide-y divide-edge">
        {q.data.map((s) => (
          <li key={s.id} className="flex flex-wrap items-baseline justify-between gap-x-3 py-2">
            <SourceLine source={s.source} />
            <span className="text-xs text-fg-muted tabular">
              {s.parts} part{s.parts === 1 ? "" : "s"} · {date(s.committedAt)}
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}

function Activity() {
  const { base } = useProject();
  const q = useQuery({ queryKey: [base, "events"], queryFn: () => api<{ id: number; at: string; action: string; printer: string | null; seq: number | null; by: string | null; undone_at: string | null }[]>(`${base}/events`) });
  return (
    <section className="card p-4">
      <h2 className="text-base font-semibold">Activity</h2>
      <ul className="mt-2 divide-y divide-edge text-sm">
        {(q.data ?? []).slice(0, 20).map((e) => (
          <li key={e.id} className={`flex justify-between gap-2 py-2 ${e.undone_at ? "line-through opacity-50" : ""}`}>
            <span className="min-w-0 truncate">
              {e.action.replace(/_/g, " ")}
              {e.seq !== null && ` · ${e.printer?.toUpperCase()} ${plateNo(e.seq)}`}
              {e.by && <span className="text-xs text-fg-muted"> · {e.by}</span>}
            </span>
            <span className="shrink-0 text-fg-muted">{ago(e.at)}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}
