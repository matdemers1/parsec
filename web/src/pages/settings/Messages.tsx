import { useState } from "react";
import { Loading } from "../../components/bits.tsx";
import { Dialog, DialogActions, Field, Menu, MenuItem, Switch, useAsk } from "../../components/dialog.tsx";
import { Icon } from "../../components/icons.tsx";
import { DataTable, FilterSelect, PageHead, Panel, Pill, SettingRow, SettingsCard } from "../../components/ui.tsx";
import { BRAND } from "../../lib/brand.ts";
import { ago } from "../../lib/format.ts";
import { deviceTz, fromField, toField, tzName } from "../../lib/hours.ts";
import { useMessageActions, useMessages, useThisBrowser, type Channels, type Kind, type MessagesView, type Quiet } from "../../lib/messages.ts";
import { useSaveHours } from "./Hours.tsx";
import { useHours } from "./You.tsx";

/** Which printer news reaches you, and where (PARSEC-T-17.6, T-46.1): a row for each place, a switch for each kind. */

const KINDS: { id: Kind; head: string; title: string }[] = [
  { id: "errors", head: "Needs you", title: "A printer error, or a pause that waits for you: the filament ran out, a clog" },
  { id: "failed", head: "Stopped or failed", title: "A print failed, or ended before it finished" },
  { id: "finished", head: "Finished", title: "A plate is done: clear the bed for the next one" },
];
interface Place {
  id: "bark" | number;
  name: string;
  note: string;
  here?: boolean;
  on: Channels;
}
const only = (c: Channels): Channels => ({ errors: c.errors, failed: c.failed, finished: c.finished });

export default function Messages() {
  const q = useMessages();
  const { save, change, remove, test } = useMessageActions();
  const { confirm, prompt } = useAsk();
  const here = useThisBrowser(q.data);
  const [bark, setBark] = useState(false);
  const m = q.data;
  const places: Place[] = m
    ? [
        ...(m.bark.set ? [{ id: "bark" as const, name: "Bark", note: `Through ${new URL(m.bark.server!).host}`, on: only(m.bark) }] : []),
        ...m.devices.map((d) => ({ id: d.id, name: d.label || "A browser", note: d.lastOkAt ? `Last message ${ago(d.lastOkAt)}` : `Added ${ago(d.createdAt)}`, here: d.mark === here.mark, on: d.channels })),
      ]
    : [];
  const set = (p: Place, k: Kind, v: boolean) => (p.id === "bark" ? save.mutate({ bark: { ...p.on, [k]: v } }) : change.mutate({ id: p.id, channels: { ...p.on, [k]: v } }));
  return (
    <div className="space-y-5">
      <PageHead title="Messages" sub="What your own printers tell you about, and where." back={{ to: "/account", label: "Settings" }} />
      {!m ? (
        <Loading q={q} what="your messages" />
      ) : (
        <>
          <Panel className="pt-2">
            <DataTable
              label="Where messages go"
              rows={places}
              rowKey={(p) => p.id}
              empty="Nowhere yet. Add this browser or your phone below, and you'll hear when a print stops or needs you."
              columns={[
                {
                  head: "Where",
                  cell: (p) => (
                    <span>
                      <span className="flex flex-wrap items-center gap-2 text-[15px] font-medium">
                        {p.name}
                        {p.here && <Pill tone="good">This browser</Pill>}
                      </span>
                      <span className="block text-[13px] font-normal text-fg-secondary">{p.note}</span>
                    </span>
                  ),
                },
                ...KINDS.map((k) => ({ head: k.head, title: k.title, cell: (p: Place) => <Switch on={p.on[k.id]} label={`${p.name}: ${k.head}`} onChange={(v) => set(p, k.id, v)} /> })),
                {
                  head: "",
                  right: true,
                  cell: (p) => (
                    <span className="flex items-center justify-end gap-1.5 max-sm:justify-start">
                      <button className="btn-ghost" disabled={test.isPending} onClick={() => test.mutate(p.id === "bark" ? { channel: "bark" } : { channel: "web", device: p.id })}>
                        Send a test
                      </button>
                      <Menu label={`More for ${p.name}`} trigger={<Icon name="more" className="h-5 w-5" />} className="icon-btn">
                        {p.id === "bark" ? (
                          <MenuItem onClick={() => setBark(true)}>Change the address</MenuItem>
                        ) : (
                          <MenuItem
                            onClick={async () => {
                              const label = await prompt({ title: "What is it?", label: "Name", value: p.name, action: "Rename" });
                              if (label?.trim()) change.mutate({ id: p.id as number, label: label.trim() });
                            }}
                          >
                            Rename
                          </MenuItem>
                        )}
                        <MenuItem
                          bad
                          onClick={async () => {
                            if (await confirm({ title: `Stop sending to ${p.name}?`, body: p.id === "bark" ? "The address is deleted here. You can add it again later." : "You can turn it on again from that browser.", action: "Stop sending", bad: true }))
                              if (p.id === "bark") save.mutate({ barkUrl: null });
                              else remove.mutate(p.id);
                          }}
                        >
                          Remove
                        </MenuItem>
                      </Menu>
                    </span>
                  ),
                },
              ]}
            />
          </Panel>
          <div className="mt-4 grid grid-cols-1 items-start gap-4 lg:grid-cols-2">
            <QuietHours m={m} onSave={(quiet) => save.mutate({ quiet })} />
            {(here.state !== "on" || !m.bark.set) && (
              <SettingsCard title="Add another">
                {here.state !== "on" && (
                  <SettingRow
                    title="This browser"
                    note={here.state === "no" ? "It can't take messages from websites" : here.state === "install" ? `Add ${BRAND.name} to your Home Screen first (Share, Add to Home Screen), then open it from there` : "Works while it's closed, too"}
                  >
                    {here.state === "off" && (
                      <button className="btn-ghost" disabled={here.asking} onClick={() => void here.turnOn()}>
                        <Icon name="bell" className="h-4 w-4" />
                        {here.asking ? "Asking…" : "Turn on"}
                      </button>
                    )}
                  </SettingRow>
                )}
                {!m.bark.set && (
                  <SettingRow title="Bark" note="A phone app for messages from your own server">
                    <button className="btn-ghost" onClick={() => setBark(true)}>
                      Set up
                    </button>
                  </SettingRow>
                )}
                <SettingRow title="Another phone or computer" note={`Open ${BRAND.name} on it and turn it on from here`} />
              </SettingsCard>
            )}
          </div>
          {bark && (
            <BarkAddress
              busy={save.isPending}
              onClose={() => setBark(false)}
              onSave={(barkUrl) => save.mutate({ barkUrl }, { onSuccess: () => setBark(false) })}
            />
          )}
        </>
      )}
    </div>
  );
}

const THROUGH = [
  { id: "failed", label: "Stopped or failed prints" },
  { id: "errors,failed", label: "Those, and when a printer needs you" },
  { id: "", label: "Nothing" },
];

function QuietHours({ m, onSave }: { m: MessagesView; onSave: (q: Quiet | null) => void }) {
  const hours = useHours();
  const saveHours = useSaveHours();
  const q = m.quiet;
  const time = (which: "from" | "to") => (
    <input
      type="time"
      className="input w-32"
      aria-label={which === "from" ? "Quiet from" : "Quiet until"}
      value={toField(q![which])}
      onChange={(e) => {
        const v = e.target.value && fromField(e.target.value);
        if (v !== "" && v !== q![which === "from" ? "to" : "from"]) onSave({ ...q!, [which]: v });
      }}
    />
  );
  return (
    <SettingsCard id="quiet" title="Quiet hours" right={<Switch on={!!q} label="Quiet hours" onChange={(on) => onSave(on ? { from: 23 * 60, to: 7 * 60, through: ["failed"] } : null)} />}>
      {q ? (
        <>
          <SettingRow title="Quiet" note="What waited comes as one message when they end">
            {time("from")}
            <span className="text-sm text-fg-secondary">to</span>
            {time("to")}
          </SettingRow>
          <SettingRow title="Still comes through">
            <FilterSelect setting label="Still comes through" value={[...q.through].filter((k) => k !== "finished").sort().join(",")} onChange={(v) => onSave({ ...q, through: v.split(",").filter(Boolean) as Kind[] })} options={THROUGH} />
          </SettingRow>
          <SettingRow title="Time zone" note={tzName(m.tz)}>
            {hours.data && m.tz !== deviceTz() && (
              <button className="btn-ghost" onClick={() => saveHours.mutate({ ...hours.data, tz: deviceTz() })}>
                Use {tzName(deviceTz())}
              </button>
            )}
          </SettingRow>
        </>
      ) : (
        <p className="py-3 text-[13px] text-fg-secondary">Off: messages come at any hour. Turn it on to hold them overnight.</p>
      )}
    </SettingsCard>
  );
}

function BarkAddress({ busy, onSave, onClose }: { busy: boolean; onSave: (url: string) => void; onClose: () => void }) {
  const [url, setUrl] = useState("");
  return (
    <Dialog title="Bark's address" busy={busy} onClose={onClose}>
      <form
        className="space-y-4"
        onSubmit={(e) => {
          e.preventDefault();
          onSave(url);
        }}
      >
        <Field label="Push address" hint={`In the Bark app, copy your server's address. It ends in your device key. ${BRAND.name} keeps it sealed and never shows it again.`}>
          <input className="input" type="url" required autoFocus autoComplete="off" spellCheck={false} placeholder="https://bark.example.com/your-device-key" value={url} onChange={(e) => setUrl(e.target.value)} />
        </Field>
        <DialogActions>
          <button type="button" className="btn-ghost" onClick={onClose}>
            Cancel
          </button>
          <button className="btn-primary" disabled={busy || !url}>
            Save
          </button>
        </DialogActions>
      </form>
    </Dialog>
  );
}
