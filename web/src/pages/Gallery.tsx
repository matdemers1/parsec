import { useState, type ReactNode } from "react";
import { Bar, Empty, FilamentTag, LoadError, Spinner, Stat, Swatch } from "../components/bits.tsx";
import { Check, Dialog, DialogActions, Field, Menu, MenuItem, Switch } from "../components/dialog.tsx";
import { Icon, ICON_NAMES } from "../components/icons.tsx";
import { Spool } from "../components/Spool.tsx";
import { Chips, Count, DataTable, FilterSelect, PageHead, Panel, Pill, Ring, SearchField, Segmented, SettingRow, SettingsCard, Tabs } from "../components/ui.tsx";

/**
 * Every shared piece in every state, dark and light side by side (PARSEC-T-37.4). Only in development, at /gallery:
 * look here before drawing something new, and after changing one of these.
 */
export function Gallery() {
  return (
    <div className="grid grid-cols-1 min-h-screen lg:grid-cols-2">
      {(["dark", "light"] as const).map((t) => (
        <div key={t} className={`space-y-8 bg-surface-canvas p-8 text-fg`} data-theme={t}>
          <PageHead title={t === "dark" ? "Dark" : "Light"} sub="The shared pieces, in every state." />
          <Pieces />
        </div>
      ))}
    </div>
  );
}

function Group({ name, children }: { name: string; children: ReactNode }) {
  return (
    <section>
      <h2 className="mb-3 text-[13px] font-semibold text-fg-muted">{name}</h2>
      <div className="flex flex-wrap items-center gap-3">{children}</div>
    </section>
  );
}

function Pieces() {
  const [seg, setSeg] = useState("now");
  const [tab, setTab] = useState("plates");
  const [chip, setChip] = useState("all");
  const [on, setOn] = useState(true);
  const [q, setQ] = useState("");
  const [kind, setKind] = useState("");
  const [open, setOpen] = useState(false);
  return (
    <>
      <Group name="Buttons">
        <button className="btn-primary btn-lg">Get the 3MF</button>
        <button className="btn-primary">Save</button>
        <button className="btn-white">Clear it</button>
        <button className="btn-ghost">Pause</button>
        <button className="btn-quiet">Not now</button>
        <button className="btn-bad">Stop</button>
        <button className="btn-danger">Delete it</button>
        <button className="btn-primary" disabled>
          Off
        </button>
        <button className="btn-ghost btn-sm">Small</button>
        <button className="icon-btn" aria-label="More">
          <Icon name="more" className="h-4 w-4" />
        </button>
        <Menu label="More">
          <MenuItem onClick={() => {}}>Rename</MenuItem>
          <MenuItem bad onClick={() => {}}>
            Delete
          </MenuItem>
        </Menu>
      </Group>
      <Group name="Pills, counts and rings">
        <Pill tone="good" dot>
          Printing
        </Pill>
        <Pill tone="warn" dot>
          Clear bed
        </Pill>
        <Pill tone="bad" dot>
          Stopped
        </Pill>
        <Pill dot>Offline</Pill>
        <Count n={3} />
        <Ring value={62} />
        <Ring value={100} colour="rgb(var(--status-warn))" size={16} width={2.5} />
      </Group>
      <Group name="Choosing">
        <Segmented options={[{ id: "now", label: "Now" }, { id: "later", label: "Schedule" }]} value={seg} onChange={setSeg} label="View" />
        <Tabs tabs={[{ id: "plates", label: "Plates" }, { id: "pieces", label: "Pieces" }]} value={tab} onChange={setTab} label="Tabs" />
        <Chips options={[{ id: "all", label: "All", n: 24 }, { id: "due", label: "Due", n: 3 }]} value={chip} onChange={setChip} label="Filter" />
        <Switch on={on} onChange={setOn} label="A switch" />
        <Switch on={!on} onChange={(v) => setOn(!v)} label="Its opposite" />
        <Check checked={on} onChange={setOn} label="A check" />
      </Group>
      <Group name="Searching and typing">
        <SearchField value={q} onChange={setQ} placeholder="Search" />
        <FilterSelect value={kind} onChange={setKind} label="Kind" options={[{ id: "", label: "Any kind" }, { id: "pla", label: "PLA" }]} />
        <Field label="Name" hint="As it's shown to people">
          <input className="input" defaultValue="Big H2S" />
        </Field>
        <Field label="Email" error="That's not an email address">
          <input className="input" defaultValue="alex" />
        </Field>
      </Group>
      <Group name="Bars and filament">
        <Bar value={62} of={100} className="h-1.5 w-40" />
        <Bar value={40} of={100} colour="rgb(var(--status-warn))" className="h-1.5 w-40" />
        <Swatch hex="#f4f4f0" />
        <FilamentTag name="Jade White" hex="#ffffff" />
        <FilamentTag name="Black" hex="#111111" />
        {["#ffffff", "#e8601c", "#1f6f43", "#161616"].map((h, i) => (
          <Spool key={h} hex={h} left={[1, 0.6, 0.25, 0][i]} size={64} />
        ))}
        <Stat label="Printed" value="312" sub="of 7,505 pieces" />
      </Group>
      <Panel title="A panel" right={<button className="btn-quiet btn-sm">See all</button>}>
        <DataTable
          label="Example"
          columns={[
            { head: "Name", cell: (r: { n: string; v: number }) => r.n },
            { head: "Pieces", cell: (r: { n: string; v: number }) => r.v },
          ]}
          rows={[
            { n: "Drawer bin", v: 24 },
            { n: "Pen cup", v: 2 },
          ]}
          rowKey={(r) => r.n}
        />
      </Panel>
      <SettingsCard title="Settings" note="Labeled rows: what it is on the left, the choice on the right.">
        <SettingRow title="Alerts" note="Only what needs your hands">
          <Switch on={on} onChange={setOn} label="Alerts" />
        </SettingRow>
        <SettingRow title="Quiet hours">
          <button className="btn-ghost btn-sm">11 PM to 8 AM</button>
        </SettingRow>
      </SettingsCard>
      <Group name="Empty, loading and broken">
        <Empty title="No spools yet" action={<button className="btn-primary">Add a spool</button>}>
          Scan a box or pick a color.
        </Empty>
        <Spinner inline />
        <LoadError inline what="the plates" error={new Error("The server didn't answer")} retry={() => {}} />
        <button className="btn-ghost" onClick={() => setOpen(true)}>
          Open a window
        </button>
      </Group>
      {open && (
        <Dialog title="Move plate 4?" sub="It prints after plate 6 instead." onClose={() => setOpen(false)}>
          <p className="text-sm text-fg-secondary">Nothing else changes.</p>
          <DialogActions>
            <button className="btn-quiet" onClick={() => setOpen(false)}>
              Leave it
            </button>
            <button className="btn-primary" onClick={() => setOpen(false)}>
              Move it
            </button>
          </DialogActions>
        </Dialog>
      )}
      <Group name="Icons">
        {ICON_NAMES.map((n) => (
          <span key={n} title={n} className="grid w-16 justify-items-center gap-1 text-[10px] text-fg-muted">
            <Icon name={n} className="h-5 w-5 text-fg" />
            {n}
          </span>
        ))}
      </Group>
    </>
  );
}
