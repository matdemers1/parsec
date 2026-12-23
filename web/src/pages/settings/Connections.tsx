import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { BambuCard } from "../../components/BambuAccount.tsx";
import { Dialog, DialogActions, useAsk } from "../../components/dialog.tsx";
import { Icon } from "../../components/icons.tsx";
import { Relays } from "../../components/Relays.tsx";
import { FilterSelect, Pill, SettingRow, SettingsCard } from "../../components/ui.tsx";
import { api } from "../../lib/api.ts";
import { BRAND } from "../../lib/brand.ts";
import { ago, date } from "../../lib/format.ts";
import { useSession } from "../../lib/session.tsx";
import { useToast } from "../../lib/toast.tsx";

/** What's connected to you here: Bambu, relays, Home Assistant, Claude and anything else with a token (PARSEC-T-46.1). */
export function Connections() {
  const { can, caps } = useSession();
  const [make, setMake] = useState<{ name: string; scope: Scope } | null>(null);
  return (
    <>
      <div className="space-y-4">
        {can("printers.manage") && caps.bambuCloud && <BambuCard />}
        {can("printers.manage") && caps.relay && <Relays />}
        <HomeAssistant onMake={() => setMake({ name: "Home Assistant", scope: "write" })} />
      </div>
      <Tokens onMake={() => setMake({ name: "Claude", scope: "write" })} />
      {make && <NewToken first={make} onClose={() => setMake(null)} />}
    </>
  );
}

type Scope = "read" | "write";
interface Token {
  id: number;
  name: string;
  prefix: string;
  scope: Scope;
  createdAt: string;
  lastUsedAt: string | null;
  lastAgent?: string | null;
  expiresAt: string | null;
}
const useTokens = () => useQuery({ queryKey: ["tokens"], queryFn: () => api<Token[]>("/api/me/tokens") });
const does = (s: Scope) => (s === "write" ? "read and change" : "read only");
const fromHA = (t: Token) => /^HomeAssistant/i.test(t.lastAgent ?? "");
const used = (t: Token) => (t.lastUsedAt ? `last used ${ago(t.lastUsedAt)}` : "never used");

/** Home Assistant asks every 5 minutes: longer than that without a word and it has stopped. */
const QUIET = 12 * 60_000;

function HomeAssistant({ onMake }: { onMake: () => void }) {
  const q = useTokens();
  const { can } = useSession();
  const t = q.data?.filter(fromHA).sort((a, b) => (b.lastUsedAt ?? "").localeCompare(a.lastUsedAt ?? ""))[0];
  const live = t?.lastUsedAt && Date.now() - Date.parse(t.lastUsedAt) < QUIET;
  return (
    <SettingsCard id="home-assistant" title="Home Assistant" right={t && <Pill tone={live ? "good" : "warn"} dot>{live ? "Connected" : "Quiet"}</Pill>}>
      {t ? (
        <SettingRow title={`Uses the “${t.name}” token`} note={`${t.scope === "write" ? "Read and change" : "Read only"}, ${used(t)}`}>
          <a className="btn-ghost" href={`#token-${t.id}`}>
            See it
          </a>
        </SettingRow>
      ) : (
        <SettingRow title="Not connected" note={`Your printers as sensors and buttons, for lights and automations. Add the ${BRAND.name} integration there, then give it this address and a token.`}>
          {can("tokens.create") && (
            <button className="btn-ghost" onClick={onMake}>
              Make its token
            </button>
          )}
        </SettingRow>
      )}
    </SettingsCard>
  );
}

function Tokens({ onMake }: { onMake: () => void }) {
  const q = useTokens();
  const { can } = useSession();
  const { confirm } = useAsk();
  const qc = useQueryClient();
  const toast = useToast();
  const revoke = useMutation({
    mutationFn: (id: number) => api(`/api/me/tokens/${id}`, { method: "DELETE" }),
    onSuccess: () => (toast({ text: "It stopped working", tone: "good" }), qc.invalidateQueries({ queryKey: ["tokens"] })),
    onError: (e) => toast({ text: (e as Error).message, tone: "bad" }),
  });
  return (
    <SettingsCard
      id="api"
      title="Claude and API tokens"
      note="A token lets Claude or a script work here as you: add models, print, read queues and filament. It can't touch passwords, people, other tokens or printer access codes."
      right={
        can("tokens.create") && (
          <button className="btn-ghost" onClick={onMake}>
            <Icon name="plus" className="h-4 w-4" />
            New token
          </button>
        )
      }
    >
      {!can("tokens.create") && <p className="py-3 text-[13px] text-fg-secondary">Your role can't make tokens. Ask an admin if you need one.</p>}
      {q.data?.map((t) => (
        <SettingRow key={t.id} id={`token-${t.id}`} title={t.name} note={`${t.prefix}…, ${does(t.scope)}, ${used(t)}${t.expiresAt ? `, ends ${date(t.expiresAt)}` : ""}`}>
          <button
            className="btn-bad"
            disabled={revoke.isPending}
            onClick={async () => {
              if (await confirm({ title: `Stop ${t.name}?`, body: `Whatever uses this token can't reach ${BRAND.name} from now on. It can't be turned back on, only replaced.`, action: "Stop it", bad: true })) revoke.mutate(t.id);
            }}
          >
            Stop
          </button>
        </SettingRow>
      ))}
      <SettingRow title="For scripts" note={<>Send <code className="font-mono text-xs">Authorization: Bearer …</code> to any <code className="font-mono text-xs">/api</code> address. The list is in docs/API.md.</>} />
    </SettingsCard>
  );
}

function CopyField({ value, label }: { value: string; label: string }) {
  const [done, setDone] = useState(false);
  return (
    <div className="space-y-1.5">
      <span className="label block">{label}</span>
      <div className="flex gap-2">
        <input className="input min-w-0 flex-1 font-mono text-xs" readOnly value={value} aria-label={label} onFocus={(e) => e.target.select()} />
        <button type="button" className="btn-ghost shrink-0" onClick={() => void navigator.clipboard.writeText(value).then(() => (setDone(true), setTimeout(() => setDone(false), 1500)), () => undefined)}>
          <Icon name={done ? "check" : "copy"} className="h-4 w-4" />
          {done ? "Copied" : "Copy"}
        </button>
      </div>
    </div>
  );
}

const ENDS = [
  { id: "30", label: "In 30 days" },
  { id: "90", label: "In 90 days" },
  { id: "365", label: "In a year" },
  { id: "", label: "Never" },
];

/** Made here, shown once: the server keeps only a fingerprint. */
function NewToken({ first, onClose }: { first: { name: string; scope: Scope }; onClose: () => void }) {
  const qc = useQueryClient();
  const [name, setName] = useState(first.name);
  const [scope, setScope] = useState<Scope>(first.scope);
  const [days, setDays] = useState("");
  const make = useMutation({
    mutationFn: () => api<Token & { token: string }>("/api/me/tokens", { method: "POST", json: { name: name.trim(), scope, days: days ? Number(days) : null } }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["tokens"] }),
  });
  if (make.data) {
    const ha = first.name === "Home Assistant";
    return (
      <Dialog title={`${make.data.name}'s token`} sub={`Copy it now: ${BRAND.name} can't show it again.`} must onClose={onClose}>
        <div className="space-y-4">
          <CopyField label="Token" value={make.data.token} />
          {ha ? (
            <CopyField label="Address" value={location.origin} />
          ) : (
            <>
              <CopyField label="Or add it to Claude Code: run this in a terminal" value={`claude mcp add --transport http parsec ${location.origin}/mcp --header "Authorization: Bearer ${make.data.token}"`} />
              <p className="text-[13px] text-fg-secondary">Then ask Claude to add a model to a project. It shows you the plan before anything is queued.</p>
            </>
          )}
          <DialogActions>
            <button className="btn-primary" onClick={onClose}>
              I've copied it
            </button>
          </DialogActions>
        </div>
      </Dialog>
    );
  }
  return (
    <Dialog title="New token" sub="It works as you, in your own projects and printers." busy={make.isPending} onClose={onClose}>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (name.trim()) make.mutate();
        }}
      >
        <div className="mb-4 divide-y divide-edge">
          <SettingRow title="What it's for">
            <input className="input w-full sm:w-56" aria-label="What it's for" autoFocus maxLength={60} value={name} onChange={(e) => setName(e.target.value)} />
          </SettingRow>
          <SettingRow title="It can">
            <FilterSelect setting label="It can" value={scope} onChange={(v) => setScope(v as Scope)} options={[{ id: "write", label: "Read and change" }, { id: "read", label: "Read only" }]} />
          </SettingRow>
          <SettingRow title="Ends">
            <FilterSelect setting label="Ends" value={days} onChange={setDays} options={ENDS} />
          </SettingRow>
        </div>
        {make.error && <p className="mb-3 text-sm text-status-bad" role="alert">{make.error.message}</p>}
        <DialogActions>
          <button type="button" className="btn-ghost" onClick={onClose}>
            Cancel
          </button>
          <button className="btn-primary" disabled={!name.trim() || make.isPending}>
            Make the token
          </button>
        </DialogActions>
      </form>
    </Dialog>
  );
}
