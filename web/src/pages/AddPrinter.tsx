import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { BambuAccount } from "../components/BambuAccount.tsx";
import { Empty } from "../components/bits.tsx";
import { Icon } from "../components/icons.tsx";
import { HostedPrintersNote } from "../components/printerConnection.tsx";
import { SettingRow, SettingsCard } from "../components/ui.tsx";
import { api, NOZZLE_TYPES, type LibraryPrinter, type MyPrinter, type NozzleType } from "../lib/api.ts";
import { BRAND } from "../lib/brand.ts";
import { useSession } from "../lib/session.tsx";
import { useToast } from "../lib/toast.tsx";

/** Adding a printer (PARSEC-T-40.5): from the Bambu account, or by hand, then how it's watched. */
export function AddPrinter() {
  const { can, caps } = useSession();
  const live = caps.lan || caps.relay;
  return (
    <div>
      <Link to="/printers" className="-ml-1 inline-flex items-center gap-1.5 text-[15px] text-fg-secondary hover:text-fg">
        <Icon name="back" className="h-4 w-4" />
        Printers
      </Link>
      <h1 className="title mt-1">Add a printer</h1>
      <p className="mb-6 mt-1 text-[15px] text-fg-secondary">{caps.bambuCloud ? "Pick it from your Bambu account, or say what it is." : "Say what it is, then set how it's watched."}</p>
      {!can("printers.manage") ? (
        <Empty title="Your role can't add printers">Ask an admin, or ask someone to share theirs with you.</Empty>
      ) : (
        <div className={`grid items-start gap-4 ${caps.bambuCloud ? "xl:grid-cols-[minmax(0,1.38fr)_minmax(0,1fr)]" : "max-w-2xl"}`}>
          {caps.bambuCloud && (
            <section className="card p-6">
              <BambuAccount embedded />
            </section>
          )}
          <div className="space-y-4">
            <ByHand live={live} />
            {caps.lan && (
              <section className="card p-6">
                <h2 className="section mb-3">To watch it over your network</h2>
                <ol className="space-y-3 text-[15px] text-fg-secondary">
                  {["On the printer, open Settings, then Network", "Turn on LAN Only, then Developer Mode", `Type the address and access code it shows into ${BRAND.name}`].map((s, i) => (
                    <li key={s} className="flex items-center gap-3">
                      <span className="grid h-6 w-6 shrink-0 place-items-center rounded-full bg-surface-control text-[13px] font-semibold text-fg">{i + 1}</span>
                      {s}
                    </li>
                  ))}
                </ol>
                <p className="mt-4 text-sm text-fg-secondary">This gives you everything: progress, controls, sending plates and the camera. It also takes the printer off Bambu's cloud and the Handy app.</p>
              </section>
            )}
            {!caps.lan && <HostedPrintersNote />}
          </div>
        </div>
      )}
    </div>
  );
}

function ByHand({ live }: { live: boolean }) {
  const qc = useQueryClient();
  const toast = useToast();
  const go = useNavigate();
  const { caps } = useSession();
  const lib = useQuery({ queryKey: ["printer-library"], queryFn: () => api<(LibraryPrinter & { nozzles: number[] })[]>("/api/printer-library"), staleTime: 10 * 60_000 });
  const [model, setModel] = useState("");
  const [name, setName] = useState("");
  const [nozzle, setNozzle] = useState<number | null>(null);
  const [type, setType] = useState<NozzleType | "">("");
  const [watch, setWatch] = useState(false);
  const chosen = lib.data?.find((p) => p.key === model);
  const standard = chosen ? (chosen.nozzles.includes(0.4) ? 0.4 : chosen.nozzles[0]) : null;
  const add = useMutation({
    mutationFn: async () => {
      const p = await api<MyPrinter>("/api/printers", { method: "POST", json: { model, name: name.trim() || undefined } });
      if ((nozzle !== null && nozzle !== standard) || type) await api(`/api/printers/${p.id}`, { method: "PATCH", json: { nozzle: nozzle ?? undefined, nozzleType: type || undefined } });
      return p;
    },
    onSuccess: async (p) => {
      await qc.invalidateQueries();
      toast({ text: `${p.name} is added. Turn it on in a project's settings to print on it.`, tone: "good" });
      go(watch ? `/printers/${p.code}?tab=setup#connection` : `/printers/${p.code}`);
    },
    onError: (e) => toast({ text: (e as Error).message, tone: "bad" }),
  });
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        if (model) add.mutate();
      }}
    >
      <SettingsCard title={caps.bambuCloud ? "Or by hand" : "The printer"}>
        <SettingRow title="Model" note={chosen ? `Prints up to ${chosen.bed.x} × ${chosen.bed.y} × ${chosen.bed.z} mm` : undefined}>
          <select
            className="input w-56"
            aria-label="Model"
            required
            value={model}
            onChange={(e) => {
              setModel(e.target.value);
              setNozzle(null);
            }}
          >
            <option value="">Pick one</option>
            {(lib.data ?? []).map((p) => (
              <option key={p.key} value={p.key}>
                {p.name}
              </option>
            ))}
          </select>
        </SettingRow>
        <SettingRow title="Name" note="What you call it">
          <input className="input w-56" aria-label="Name" maxLength={60} placeholder={chosen?.name ?? "Workshop printer"} value={name} onChange={(e) => setName(e.target.value)} />
        </SettingRow>
        <SettingRow title="Nozzle size">
          <select className="input w-56" aria-label="Nozzle size" disabled={!chosen} value={nozzle ?? standard ?? ""} onChange={(e) => setNozzle(Number(e.target.value))}>
            {(chosen?.nozzles ?? [0.4]).map((n) => (
              <option key={n} value={n}>
                {n} mm
              </option>
            ))}
          </select>
        </SettingRow>
        <SettingRow title="Nozzle material">
          <select className="input w-56" aria-label="Nozzle material" value={type} onChange={(e) => setType(e.target.value as NozzleType | "")}>
            <option value="">Stainless steel (default)</option>
            {NOZZLE_TYPES.filter((n) => n.id !== "stainless_steel").map((n) => (
              <option key={n.id} value={n.id}>
                {n.name}
              </option>
            ))}
          </select>
        </SettingRow>
        {live && (
          <SettingRow title="Live status" note={watch ? "You'll set the connection next" : `${BRAND.name} plans for it without watching. Connect it later from its Setup tab.`}>
            <select className="input w-56" aria-label="Live status" value={watch ? "yes" : "no"} onChange={(e) => setWatch(e.target.value === "yes")}>
              <option value="no">Not yet</option>
              <option value="yes">{caps.lan ? "Over your network" : "Through a relay"}</option>
            </select>
          </SettingRow>
        )}
        <div className="pt-4">
          <button className={caps.bambuCloud ? "btn-ghost" : "btn-primary"} disabled={!model || add.isPending}>
            <Icon name="plus" className="h-4 w-4" />
            {add.isPending ? "Adding…" : "Add this printer"}
          </button>
        </div>
      </SettingsCard>
    </form>
  );
}
