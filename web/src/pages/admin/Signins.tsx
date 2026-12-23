import { useQuery } from "@tanstack/react-query";
import { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { Loading } from "../../components/bits.tsx";
import { useAsk } from "../../components/dialog.tsx";
import { api } from "../../lib/api.ts";
import { ago, date } from "../../lib/format.ts";
import { shortAgent } from "./entries.tsx";
import { Acts, Block, Find, OutcomeBar, Pick, plural, Rows, useAdminAction, useDo, useForEach, when, type Outcome } from "./shared.tsx";

/** Admin › Sign-ins (PARSEC-T-34.3, T-46.4): everywhere anyone is signed in, and every API token, each with its way out. */
interface Session {
  id: string;
  userId: string;
  method: "password" | "oidc";
  ip: string | null;
  userAgent: string | null;
  createdAt: string;
  lastSeenAt: string;
  expiresAt: string;
  email: string;
  name: string;
  current: boolean;
  totp: boolean;
}
interface Token {
  id: number;
  name: string;
  prefix: string;
  scope: "read" | "write";
  createdAt: string;
  lastUsedAt: string | null;
  expiresAt: string | null;
  userId: string;
  email: string;
  owner: string;
}
const SHOWN = 25;
const Muted = ({ children }: { children: React.ReactNode }) => <span className="text-fg-muted">{children}</span>;
const At = ({ at }: { at: string }) => (
  <time className="whitespace-nowrap" dateTime={at} title={new Date(at).toLocaleString()}>
    {ago(at)}
  </time>
);

export function SigninsPage() {
  const { confirm } = useAsk();
  const act = useAdminAction();
  const forEach = useForEach();
  const sessions = useQuery({ queryKey: ["admin", "sessions"], queryFn: () => api<{ sessions: Session[] }>("/api/admin/sessions") });
  const tokens = useQuery({ queryKey: ["admin", "tokens"], queryFn: () => api<{ tokens: Token[] }>("/api/admin/tokens") });
  const [q, setQ] = useState("");
  const [who, setWho] = useState("");
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [all, setAll] = useState(false);
  const [said, setSaid] = useState<Outcome | null>(null);
  const [busy, setBusy] = useState(false);
  const ss = sessions.data?.sessions ?? [];
  const ts = tokens.data?.tokens ?? [];
  const people = useMemo(() => [...new Map([...ss.map((s) => [s.userId, s.name] as const), ...ts.map((t) => [t.userId, t.owner] as const)])].sort((a, b) => a[1].localeCompare(b[1])), [sessions.data, tokens.data]);
  const has = (words: string) => words.toLowerCase().includes(q.trim().toLowerCase());
  const seen = ss.filter((s) => (!who || s.userId === who) && has(`${s.name} ${s.email} ${shortAgent(s.userAgent)} ${s.ip ?? ""}`));
  const mine = ts.filter((t) => (!who || t.userId === who) && has(`${t.owner} ${t.email} ${t.name} ${t.prefix}`));
  const pickedS = ss.filter((s) => picked.has(s.id));
  const pickedT = ts.filter((t) => picked.has(`t${t.id}`));
  const pick = (ks: string[], on: boolean) => setPicked((s) => (on ? new Set([...s, ...ks]) : new Set([...s].filter((x) => !ks.includes(x)))));

  const batch = async (run: () => Promise<Outcome>) => {
    setBusy(true);
    setSaid(await run());
    setPicked(new Set());
    setBusy(false);
  };
  const others = ss.filter((s) => !s.current);
  const endAll = async () => {
    const n = new Set(others.map((s) => s.userId)).size;
    if (await confirm({ title: "Sign everyone else out?", body: `${plural(others.length, "sign-in")} for ${plural(n, "person", "people")} ${others.length === 1 ? "ends" : "end"} now, and they'll need to sign in again. You stay signed in here. API tokens keep working.`, action: "Sign everyone out", bad: true }))
      await act(() => api("/api/admin/sessions/end-all", { method: "POST" }), "Everyone else is signed out");
  };
  const revokeAll = async () => {
    if (await confirm({ title: ts.length === 1 ? "Revoke the only API token?" : `Revoke all ${ts.length} API tokens?`, body: "Every script, MCP connection (Claude and others) and automation that signs in with a token stops working at once, for everyone. People can make new ones in Settings. This can't be undone.", action: "Revoke all tokens", bad: true }))
      await act(() => api("/api/admin/tokens/revoke-all", { method: "POST" }), "All API tokens revoked");
  };
  useDo(sessions.isSuccess && tokens.isSuccess, (d) => (d.do === "end-all" && others.length ? void endAll() : d.do === "revoke-all" && ts.length ? void revokeAll() : undefined));

  return (
    <div className="space-y-3">
      <div className="flex min-h-[32px] flex-wrap items-center gap-2">
        {picked.size ? (
          <>
            <span className="pr-1 text-[13px] font-semibold">{picked.size} picked</span>
            {pickedS.length > 0 && (
              <button className="btn-bad btn-sm" disabled={busy} onClick={() => void batch(() => forEach(pickedS, (s) => `${s.name} on ${shortAgent(s.userAgent)}`, (s) => api(`/api/admin/sessions/${s.id}`, { method: "DELETE" }), (n) => `${plural(n, "sign-in")} ended`))}>
                Sign out {pickedS.length}
              </button>
            )}
            {pickedT.length > 0 && (
              <button
                className="btn-bad btn-sm"
                disabled={busy}
                onClick={async () => {
                  if (await confirm({ title: `Revoke ${plural(pickedT.length, "token")}?`, body: "Anything using them stops working at once. This can't be undone: their owners would make new ones.", action: "Revoke", bad: true }))
                    void batch(() => forEach(pickedT, (t) => `${t.owner}'s ${t.name}`, (t) => api(`/api/admin/tokens/${t.id}`, { method: "DELETE" }), (n) => `${plural(n, "token")} revoked`));
                }}
              >
                Revoke {pickedT.length}
              </button>
            )}
            <button className="btn-quiet btn-sm" onClick={() => setPicked(new Set())}>
              Clear
            </button>
          </>
        ) : (
          <>
            <Find label="Find a sign-in or a token" placeholder="Person, device or token" value={q} onChange={setQ} />
            <Pick label="Whose" value={who} onChange={setWho} options={[["", "Anyone"], ...people]} />
            <div className="flex flex-wrap gap-2 sm:ml-auto">
              {others.length > 0 && (
                <button className="btn-bad btn-sm" onClick={() => void endAll()}>
                  Sign everyone else out
                </button>
              )}
              {ts.length > 0 && (
                <button className="btn-bad btn-sm" onClick={() => void revokeAll()}>
                  Revoke all tokens
                </button>
              )}
            </div>
          </>
        )}
      </div>
      {said && <OutcomeBar o={said} onClose={() => setSaid(null)} />}

      <Block title="Signed in now" n={sessions.data && (seen.length === ss.length ? ss.length : `${seen.length} of ${ss.length}`)}>
        {!sessions.data ? (
          <div className="p-3.5">
            <Loading q={sessions} what="who's signed in" inline />
          </div>
        ) : (
          <Rows
            label="Signed in now"
            rows={all ? seen : seen.slice(0, SHOWN)}
            rowKey={(s) => s.id}
            empty="Nobody matches."
            picked={picked}
            onPick={pick}
            canPick={(s) => !s.current}
            cols={[
              {
                head: "Person",
                phone: "title",
                cell: (s) => (
                  <span title={s.email}>
                    <span className="font-semibold text-fg">{s.name}</span>
                    {s.current && <Muted> (you, here)</Muted>}
                  </span>
                ),
              },
              { head: "Device", cell: (s) => <span title={s.userAgent ?? undefined}>{shortAgent(s.userAgent)}</span> },
              { head: "From", from: "md", cell: (s) => (s.ip ? <span className="font-mono text-xs">{s.ip}</span> : <Muted>Not known</Muted>) },
              { head: "How", cell: (s) => (s.method === "oidc" ? "D3 Auth" : s.totp ? "Password, two-step" : <span className="text-status-warn">Password only</span>) },
              { head: "Signed in", from: "lg", cell: (s) => <span className="whitespace-nowrap">{when(s.createdAt)}</span> },
              { head: "Last seen", cell: (s) => (Date.now() - Date.parse(s.lastSeenAt) < 5 * 60_000 ? <span className="text-status-good">Now</span> : <At at={s.lastSeenAt} />) },
              { head: "Ends", from: "lg", cell: (s) => <span className="whitespace-nowrap">{date(s.expiresAt)}</span> },
              {
                head: <span className="sr-only">Sign out</span>,
                phone: "actions",
                cell: (s) =>
                  s.current ? null : (
                    <Acts>
                      <button
                        className="btn-ghost btn-sm"
                        onClick={async () => {
                          if (await confirm({ title: `Sign ${s.name} out there?`, body: `${shortAgent(s.userAgent)}${s.ip ? ` from ${s.ip}` : ""}. They sign in again there; anywhere else they're signed in stays.`, action: "Sign out", bad: true })) await act(() => api(`/api/admin/sessions/${s.id}`, { method: "DELETE" }), `${s.name} is signed out there`);
                        }}
                      >
                        Sign out
                      </button>
                    </Acts>
                  ),
              },
            ]}
          />
        )}
        {!all && seen.length > SHOWN && (
          <div className="border-t border-edge px-3.5 py-2">
            <button className="btn-ghost btn-sm" onClick={() => setAll(true)}>
              Show all {seen.length}
            </button>
          </div>
        )}
      </Block>

      <Block title="API tokens" n={tokens.data && (mine.length === ts.length ? ts.length : `${mine.length} of ${ts.length}`)}>
        {!tokens.data ? (
          <div className="p-3.5">
            <Loading q={tokens} what="the API tokens" inline />
          </div>
        ) : (
          <Rows
            label="API tokens"
            rows={mine}
            rowKey={(t) => `t${t.id}`}
            empty={ts.length ? "None match." : "Nobody has one. People make them in Settings, for scripts, Home Assistant and Claude."}
            picked={picked}
            onPick={pick}
            cols={[
              { head: "Name", phone: "title", cell: (t) => <span className="font-semibold text-fg">{t.name}</span> },
              { head: "Whose", cell: (t) => <span title={t.email}>{t.owner}</span> },
              { head: "Can", cell: (t) => (t.scope === "write" ? "Read and change, runs printers" : "Read only") },
              { head: "Starts with", from: "md", cell: (t) => <span className="font-mono text-xs">{t.prefix}…</span> },
              { head: "Last used", cell: (t) => (t.lastUsedAt ? <At at={t.lastUsedAt} /> : <Muted>Never</Muted>) },
              { head: "Ends", cell: (t) => (t.expiresAt ? <span className="whitespace-nowrap">{date(t.expiresAt)}</span> : <span className="text-status-warn">Never</span>) },
              {
                head: <span className="sr-only">Do something</span>,
                phone: "actions",
                cell: (t) => (
                  <Acts>
                    <Link className="btn-ghost btn-sm" to={`/admin/activity?token=${t.id}`}>
                      Activity
                    </Link>
                    <button
                      className="btn-bad btn-sm"
                      onClick={async () => {
                        if (await confirm({ title: `Revoke ${t.owner}'s “${t.name}”?`, body: "Anything using it, such as a script or an MCP connection, stops working at once. This can't be undone: they'd make a new one.", action: "Revoke token", bad: true })) await act(() => api(`/api/admin/tokens/${t.id}`, { method: "DELETE" }), `Revoked “${t.name}”`);
                      }}
                    >
                      Revoke
                    </button>
                  </Acts>
                ),
              },
            ]}
          />
        )}
      </Block>
    </div>
  );
}
