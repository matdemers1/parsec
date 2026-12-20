import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useId, useState } from "react";
import { api, type Person, type PrinterAccess, type PrinterShare } from "../lib/api.ts";
import { useSession } from "../lib/session.tsx";
import { useToast } from "../lib/toast.tsx";
import { BRAND } from "../lib/brand.ts";
import { useAsk } from "./dialog.tsx";

/** Sharing with people who have an account (PARSEC-P-19). */

type Level = Exclude<PrinterAccess, "owner">;

export const ACCESS_INFO: Record<PrinterAccess, { name: string; blurb: string }> = {
  owner: { name: "Yours", blurb: "everything" },
  watch: { name: "Watch", blurb: "live status and the camera" },
  use: { name: "Use", blurb: "Watch, plus putting it on their own projects so their plates queue on it, after all of yours" },
  control: { name: "Control", blurb: "Use, plus pause, stop, temperatures and sending plates" },
};

/** What a level lets you do, said to the person it's shared with. */
export const YOUR_ACCESS: Record<PrinterAccess, string> = {
  owner: "it's yours",
  watch: "you can see its live status and camera",
  use: "you can put it on your projects; your plates queue after theirs",
  control: "you can print on it and run it: pause, stop, temperatures and sending plates",
};

/** Someone's name as the lists show it. */
export const personName = (p: { displayName: string; email: string }) => p.displayName || p.email;

/**
 * An email box with quick picks: people you already share something with, and for an admin, anyone whose name or
 * email matches. Nobody else can browse the list of accounts.
 */
export function EmailPicker({ value, onChange, exclude = [], label = "Their email" }: { value: string; onChange: (v: string) => void; exclude?: string[]; label?: string }) {
  const { can } = useSession();
  const everyone = can("admin.users");
  const q = value.trim();
  const people = useQuery({
    queryKey: ["people", everyone && q.length >= 2 ? q : ""],
    queryFn: () => api<Person[]>(`/api/people${everyone && q.length >= 2 ? `?q=${encodeURIComponent(q)}` : ""}`),
    staleTime: 30_000,
  });
  const listId = useId();
  const skip = new Set(exclude.map((e) => e.toLowerCase()));
  const picks = (people.data ?? []).filter((p) => !skip.has(p.email.toLowerCase()));
  return (
    <>
      <input
        className="input min-w-0 flex-1"
        type="email"
        inputMode="email"
        autoComplete="off"
        aria-label={label}
        placeholder={everyone ? "Their email, or search by name" : `Their email (they need a ${BRAND.name} account)`}
        list={listId}
        value={value}
        onChange={(e) => onChange(e.target.value)}
      />
      <datalist id={listId}>
        {picks.map((p) => (
          <option key={p.id} value={p.email}>
            {p.displayName || undefined}
          </option>
        ))}
      </datalist>
    </>
  );
}

/** Quick picks as buttons, for phones where a datalist is easy to miss. */
export function QuickPicks({ onPick, exclude = [] }: { onPick: (email: string) => void; exclude?: string[] }) {
  const people = useQuery({ queryKey: ["people", ""], queryFn: () => api<Person[]>("/api/people"), staleTime: 30_000 });
  const skip = new Set(exclude.map((e) => e.toLowerCase()));
  const picks = (people.data ?? []).filter((p) => !skip.has(p.email.toLowerCase())).slice(0, 6);
  if (!picks.length) return null;
  return (
    <div className="flex flex-wrap items-center gap-1.5 text-xs">
      <span className="text-fg-muted">People you share with:</span>
      {picks.map((p) => (
        <button key={p.id} type="button" className="rounded-full border border-edge px-2.5 py-1 hover:bg-surface-sunken" onClick={() => onPick(p.email)}>
          {personName(p)}
        </button>
      ))}
    </div>
  );
}

/** Who one of your printers is shared with, at which level, and sharing it with someone else. */
export function PrinterSharePanel({ printerId, name }: { printerId: number; name: string }) {
  const { confirm } = useAsk();
  const qc = useQueryClient();
  const toast = useToast();
  const key = ["printers", printerId, "shares"];
  const q = useQuery({ queryKey: key, queryFn: () => api<{ shares: PrinterShare[]; groups?: (GroupShare & { access: Level })[] }>(`/api/printers/${printerId}/shares`) });
  const [email, setEmail] = useState("");
  const [level, setLevel] = useState<Level>("watch");
  const done = (r: { shares: PrinterShare[]; replanned: string[] }) => {
    void qc.invalidateQueries({ queryKey: key });
    void qc.invalidateQueries({ queryKey: ["printers"] });
    void qc.invalidateQueries({ queryKey: ["people"] });
    if (r.replanned.length) toast({ text: `Re-planned ${r.replanned.join(", ")} without ${name}.`, tone: "good" });
  };
  const onError = (e: unknown) => toast({ text: (e as Error).message, tone: "bad" });
  const share = useMutation({
    mutationFn: () => api<{ shares: PrinterShare[]; replanned: string[] }>(`/api/printers/${printerId}/shares`, { method: "PUT", json: { email: email.trim(), access: level } }),
    onSuccess: (r) => {
      done(r);
      toast({ text: `Shared ${name} with ${email.trim()}.`, tone: "good" });
      setEmail("");
    },
    onError,
  });
  const change = useMutation({
    mutationFn: ({ userId, access }: { userId: string; access: Level | null }) =>
      api<{ shares: PrinterShare[]; replanned: string[] }>(`/api/printers/${printerId}/shares`, { method: "PUT", json: { userId, access } }),
    onSuccess: done,
    onError,
  });
  const shares = q.data?.shares ?? [];
  return (
    <div className="mt-1 basis-full space-y-3 rounded-xl border border-edge bg-surface p-3">
      {shares.length > 0 && (
        <ul className="divide-y divide-edge">
          {shares.map((s) => (
            <li key={s.id} className="flex flex-wrap items-center gap-2 py-2">
              <span className="min-w-0 flex-1">
                <span className="block truncate">{personName(s)}</span>
                <span className="block truncate text-xs text-fg-muted">
                  {s.displayName && `${s.email} · `}
                  {s.projects.length ? `prints ${s.projects.join(", ")} on it` : "no projects on it"}
                </span>
              </span>
              <select
                className="input input-sm w-28 shrink-0"
                aria-label={`Access for ${s.email}`}
                value={s.access}
                onChange={async (e) => {
                  const next = e.target.value as Level;
                  if (next === "watch" && s.projects.length && !(await confirm({ title: `Let ${personName(s)} only watch ${name}?`, body: `${s.projects.join(", ")} can't print on it any more. Their plates move to their other printers.`, action: "Watch only" }))) return;
                  change.mutate({ userId: s.id, access: next });
                }}
              >
                {(["watch", "use", "control"] as const).map((l) => (
                  <option key={l} value={l}>
                    {ACCESS_INFO[l].name}
                  </option>
                ))}
              </select>
              <button
                className="btn-quiet btn-sm text-status-bad"
                onClick={async () =>
                  (await confirm({ title: `Stop sharing ${name} with ${personName(s)}?`, body: s.projects.length ? `${s.projects.join(", ")} can't print on it any more.` : "They won't see it any more.", action: "Stop sharing", bad: true })) && change.mutate({ userId: s.id, access: null })
                }
              >
                Stop
              </button>
            </li>
          ))}
        </ul>
      )}
      <div className="label">Share {name}</div>
      <form
        className="flex flex-col gap-2 sm:flex-row"
        onSubmit={(e) => {
          e.preventDefault();
          if (email.trim()) share.mutate();
        }}
      >
        <EmailPicker value={email} onChange={setEmail} exclude={shares.map((s) => s.email)} />
        <select className="input sm:w-32" aria-label="Access" value={level} onChange={(e) => setLevel(e.target.value as Level)}>
          {(["watch", "use", "control"] as const).map((l) => (
            <option key={l} value={l}>
              {ACCESS_INFO[l].name}
            </option>
          ))}
        </select>
        <button className="btn-primary" disabled={!email.trim() || share.isPending}>
          Share
        </button>
      </form>
      <QuickPicks onPick={setEmail} exclude={shares.map((s) => s.email)} />
      <p className="text-xs text-fg-muted">
        {ACCESS_INFO[level].name}: {ACCESS_INFO[level].blurb}. Its access code, LAN settings and alerts stay yours.
      </p>
      <GroupShares
        what={name}
        current={(q.data?.groups ?? []).map((g) => ({ ...g, level: g.access }))}
        levels={(["watch", "use", "control"] as const).map((l) => ({ id: l, name: ACCESS_INFO[l].name }))}
        onSet={async (groupId, access) => {
          await api(`/api/printers/${printerId}/groups/${groupId}`, { method: "PUT", json: { access } });
          void qc.invalidateQueries({ queryKey: key });
          void qc.invalidateQueries({ queryKey: ["printers"] });
        }}
      />
    </div>
  );
}

interface GroupShare {
  id: number;
  name: string;
  members: number;
}

/**
 * Sharing with a group (PARSEC-T-35.3): everyone in it gets the level, and people who join later get it too.
 * Groups are made in Admin; anyone sharing sees their names and sizes, never who's in them.
 */
export function GroupShares<L extends string>({ what, current, levels, onSet, className = "space-y-2" }: { what: string; current: (GroupShare & { level: L })[]; levels: { id: L; name: string }[]; onSet: (groupId: number, level: L | null) => Promise<unknown>; className?: string }) {
  const { confirm } = useAsk();
  const toast = useToast();
  const all = useQuery({ queryKey: ["groups"], queryFn: () => api<{ groups: GroupShare[] }>("/api/groups"), staleTime: 60_000 });
  const [pick, setPick] = useState("");
  const [level, setLevel] = useState<L>(levels[0].id);
  const run = (groupId: number, l: L | null, done: string) => onSet(groupId, l).then(() => toast({ text: done, tone: "good" }), (e: Error) => toast({ text: e.message, tone: "bad" }));
  const open = (all.data?.groups ?? []).filter((g) => !current.some((c) => c.id === g.id));
  if (!all.data?.groups.length && !current.length) return null;
  return (
    <div className={className}>
      <div className="label">Groups</div>
      {current.length > 0 && (
        <ul className="divide-y divide-edge text-sm">
          {current.map((g) => (
            <li key={g.id} className="flex flex-wrap items-center gap-2 py-2">
              <span className="min-w-0 flex-1 truncate">
                {g.name} <span className="text-xs text-fg-muted">· {g.members} {g.members === 1 ? "person" : "people"}</span>
              </span>
              <select className="input input-sm w-28 shrink-0" aria-label={`Access for the ${g.name} group`} value={g.level} onChange={(e) => void run(g.id, e.target.value as L, `${g.name} changed`)}>
                {levels.map((l) => (
                  <option key={l.id} value={l.id}>
                    {l.name}
                  </option>
                ))}
              </select>
              <button
                className="btn-quiet btn-sm text-status-bad"
                onClick={async () => (await confirm({ title: `Stop sharing ${what} with ${g.name}?`, body: "People who only had it through the group lose it.", action: "Stop sharing", bad: true })) && void run(g.id, null, `Stopped sharing with ${g.name}`)}
              >
                Stop
              </button>
            </li>
          ))}
        </ul>
      )}
      {open.length > 0 && (
        <div className="flex flex-col gap-2 sm:flex-row">
          <select className="input min-w-0 flex-1" aria-label="Group" value={pick} onChange={(e) => setPick(e.target.value)}>
            <option value="">Share with a group…</option>
            {open.map((g) => (
              <option key={g.id} value={g.id}>
                {g.name} ({g.members})
              </option>
            ))}
          </select>
          <select className="input sm:w-32" aria-label="Access" value={level} onChange={(e) => setLevel(e.target.value as L)}>
            {levels.map((l) => (
              <option key={l.id} value={l.id}>
                {l.name}
              </option>
            ))}
          </select>
          <button
            className="btn-primary"
            disabled={!pick}
            onClick={() => {
              const g = open.find((x) => String(x.id) === pick);
              if (g) void run(g.id, level, `Shared with ${g.name}`).then(() => setPick(""));
            }}
          >
            Share
          </button>
        </div>
      )}
    </div>
  );
}
