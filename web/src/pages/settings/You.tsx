import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { Look } from "../../components/Account.tsx";
import { ReportProblemDialog } from "../../components/ReportProblem.tsx";
import { FilterSelect, SettingRow, SettingsCard } from "../../components/ui.tsx";
import { api, type Session } from "../../lib/api.ts";
import { BRAND } from "../../lib/brand.ts";
import { weekText, type HandsOn } from "../../lib/hours.ts";
import { quietText, useMessages, type MessagesView } from "../../lib/messages.ts";
import { useSession } from "../../lib/session.tsx";
import { useToast } from "../../lib/toast.tsx";
import { useUnseen, VERSION } from "../../lib/whatsNew.ts";

export function YouSettings() {
  return (
    <>
      <div className="space-y-4">
        <Printing />
        <Costs />
      </div>
      <div className="space-y-4">
        <Messages />
        <SettingsCard title="This browser">
          <SettingRow title="Look" note="Auto follows your computer or phone">
            <Look />
          </SettingRow>
        </SettingsCard>
        <About />
      </div>
    </>
  );
}

/** What a plate's main button does, for you only (PARSEC-T-39.3). The other way stays in every plate's menu. */
const WAYS = [
  { id: "studio", label: "From Bambu Studio", note: `Buttons give you the plate's 3MF. Check it and print it, and ${BRAND.name} sees it start and finish.` },
  { id: "app", label: `Straight from ${BRAND.name}`, note: "Buttons check the bed is clear, then start the print." },
];

export const useHours = () => useQuery({ queryKey: ["me", "hands-on"], queryFn: () => api<HandsOn>("/api/me/hands-on") });

function Printing() {
  const { session } = useSession();
  const qc = useQueryClient();
  const toast = useToast();
  const hours = useHours();
  const save = useMutation({
    mutationFn: (printFrom: string) => api("/api/me", { method: "PATCH", json: { printFrom } }),
    onMutate: (printFrom) => qc.setQueryData<Session>(["session"], (s) => s && { ...s, printFrom: printFrom as Session["printFrom"] }),
    onError: (e) => toast({ text: (e as Error).message, tone: "bad" }),
    onSettled: () => qc.invalidateQueries({ queryKey: ["session"] }),
  });
  const now = WAYS.find((w) => w.id === session?.printFrom) ?? WAYS[0];
  return (
    <SettingsCard title="Printing">
      <SettingRow title="How you print" note={`${now.note} The other way stays in every plate's menu.`}>
        <FilterSelect setting label="How you print" value={now.id} onChange={(v) => save.mutate(v)} options={WAYS} />
      </SettingRow>
      <SettingRow title="When you're around" note={hours.data ? weekText(hours.data) : " "}>
        <Link className="btn-ghost" to="/account/hours">
          Change
        </Link>
      </SettingRow>
    </SettingsCard>
  );
}

interface Rate {
  rate: number;
  set: boolean;
}

/** What a kWh costs you (PARSEC-P-20), so Stats can add power to each print's filament. Empty is the US average. */
function Costs() {
  const qc = useQueryClient();
  const toast = useToast();
  const q = useQuery({ queryKey: ["me", "power-rate"], queryFn: () => api<Rate>("/api/me/power-rate") });
  const [draft, setDraft] = useState("");
  useEffect(() => {
    if (q.data) setDraft(q.data.set ? String(q.data.rate) : "");
  }, [q.data]);
  const save = useMutation({
    mutationFn: (rate: number | null) => api<Rate>("/api/me/power-rate", { method: "PUT", json: { rate } }),
    onSuccess: (r) => {
      qc.setQueryData(["me", "power-rate"], r);
      void qc.invalidateQueries({ queryKey: ["stats"] });
      toast({ text: r.set ? `Electricity is $${r.rate} per kWh now.` : "Back to the US average.", tone: "good" });
    },
    onError: (e) => toast({ text: (e as Error).message, tone: "bad" }),
  });
  if (!q.data) return null;
  const value = draft.trim() === "" ? null : Number(draft.replace(",", "."));
  const bad = value !== null && (!Number.isFinite(value) || value < 0 || value >= 10);
  const dirty = value !== (q.data.set ? q.data.rate : null);
  return (
    <SettingsCard title="Costs">
      <SettingRow
        id="electricity"
        title="Electricity"
        note={bad ? <span className="text-status-bad">A price between $0 and $10</span> : q.data.set || dirty ? "Your power bill's total divided by the kWh on it" : `The US average, $${q.data.rate.toFixed(2)}, until you set yours`}
      >
        <form
          className="flex items-center gap-2 text-sm"
          onSubmit={(e) => {
            e.preventDefault();
            if (dirty && !bad) save.mutate(value);
          }}
        >
          <span className="text-fg-secondary">$</span>
          <input className="input w-20 text-right tabular" inputMode="decimal" placeholder={q.data.rate.toFixed(2)} value={draft} aria-label="Dollars per kWh" aria-invalid={bad} onChange={(e) => setDraft(e.target.value)} />
          <span className="text-fg-secondary">per kWh</span>
          {dirty && (
            <button className="btn-ghost" disabled={bad || save.isPending}>
              Save
            </button>
          )}
        </form>
      </SettingRow>
      <SettingRow title="Filament" note="Each color keeps its own price">
        <Link className="btn-ghost" to="/filament">
          Filament
        </Link>
      </SettingRow>
    </SettingsCard>
  );
}

const places = (m: MessagesView) => [...(m.bark.set ? ["Bark"] : []), ...m.devices.map((d) => d.label || "a browser")];

function Messages() {
  const q = useMessages();
  const to = q.data && places(q.data);
  return (
    <SettingsCard title="Messages">
      <SettingRow title="Where they go" note={!to ? " " : to.length === 0 ? <span className="text-status-warn">Nowhere yet, so a stopped print waits until you look</span> : to.length > 2 ? `${to.slice(0, 2).join(", ")} and ${to.length - 2} more` : to.join(" and ")}>
        <Link className="btn-ghost" to="/account/messages">
          {to?.length === 0 ? "Set up" : "Change"}
        </Link>
      </SettingRow>
      <SettingRow title="Quiet hours" note={q.data ? quietText(q.data.quiet) : " "}>
        <Link className="btn-ghost" to="/account/messages#quiet">
          Change
        </Link>
      </SettingRow>
    </SettingsCard>
  );
}

function About() {
  const unseen = useUnseen();
  const [reporting, setReporting] = useState(false);
  return (
    <SettingsCard title={`About ${BRAND.name}`}>
      <SettingRow title="What's new" note={`You're on ${VERSION}${unseen ? ", with changes you haven't seen" : ""}`}>
        <Link className="btn-ghost" to="/changes">
          Read
        </Link>
      </SettingRow>
      <SettingRow title="Report a problem" note="Your admin gets it, with what went wrong on the page">
        <button className="btn-ghost" onClick={() => setReporting(true)}>
          Report
        </button>
      </SettingRow>
      {reporting && <ReportProblemDialog onClose={() => setReporting(false)} />}
    </SettingsCard>
  );
}
