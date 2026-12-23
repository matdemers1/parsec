import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { Dialog, DialogActions, Menu, MenuItem } from "../../components/dialog.tsx";
import { Icon } from "../../components/icons.tsx";
import { Spool } from "../../components/Spool.tsx";
import { SettingRow, SettingsCard, Stepper } from "../../components/ui.tsx";
import { api, type Filament, type ProjectListItem } from "../../lib/api.ts";
import { kg } from "../../lib/format.ts";
import { count, partWords, printersFor, roleName, ROLES, useKitActs, useKitColours, type Hardware, type LibFile, type LibraryData, type RecipeItem, type Role } from "../../lib/library.ts";
import { useSession } from "../../lib/session.tsx";
import { useShelf } from "../../lib/shelf.ts";
import { soft } from "../../lib/today.ts";
import { useToast } from "../../lib/toast.tsx";
import { PickWord } from "../filament/pick.tsx";
import { Fact, Facts, Thumb } from "./bits.tsx";
import { ModelWindow } from "./ModelWindow.tsx";

/** What a kit's pages share (PARSEC-T-44.3): its parts by color, what it comes to, and the window that puts it in a project. */

const GRAY: Filament = { code: "", name: "", hex: "#8e9089" };
export const useRoleFilaments = (lib: LibraryData): Record<Role, Filament> => {
  const list = useKitColours().data ?? [];
  const of = (r: Role) => list.find((f) => f.code === lib.colours[r]) ?? GRAY;
  return { body: of("body"), dark: of("dark"), accent: of("accent") };
};

/** The color a part of every kit prints in: only the set's owner changes it, for all of them at once. */
function RoleColour({ lib, role }: { lib: LibraryData; role: Role }) {
  const list = useKitColours().data ?? [];
  const now = useRoleFilaments(lib)[role];
  const acts = useKitActs(lib.slug);
  const toast = useToast();
  if (!lib.mine) return <span className="text-sm font-semibold">{now.name}</span>;
  return (
    <span className="text-sm">
      <PickWord
        label={`${roleName(role, lib.recipes)} color`}
        value={now.code}
        choices={list.map((f) => ({ id: f.code, label: f.name, hex: f.hex }))}
        onPick={(code) => code !== now.code && acts.colours.mutate({ ...lib.colours, [role]: code }, { onSuccess: () => toast({ text: `Every kit from ${lib.name} prints it in ${soft(list.find((f) => f.code === code)?.name ?? "")} now`, tone: "good" }) })}
      />
    </span>
  );
}

/** The three colors of a set's kits, as settings. */
export function KitColours({ lib }: { lib: LibraryData }) {
  return (
    <SettingsCard title="Kit colors" note="In PLA Basic. A PETG HF project prints the same ones in PETG HF.">
      {ROLES.map((r) => (
        <SettingRow key={r} title={roleName(r, lib.recipes)}>
          <RoleColour lib={lib} role={r} />
        </SettingRow>
      ))}
    </SettingsCard>
  );
}

export interface Edit {
  qty: (at: number, n: number) => void;
  role?: (at: number, r: Role) => void;
  remove?: (at: number) => void;
}

/** A kit's parts in a column for each filament they print in. */
export function RoleColumns({ lib, items, files, edit }: { lib: LibraryData; items: RecipeItem[]; files: Map<number, LibFile>; edit?: Edit }) {
  const { signedIn } = useSession();
  const shelf = useShelf(signedIn);
  const colours = useRoleFilaments(lib);
  const [view, setView] = useState<{ f: LibFile; role: Role } | null>(null);
  const roles = ROLES.filter((r) => items.some((i) => i.role === r));
  return (
    <div className={`grid grid-cols-1 items-start gap-4 ${roles.length > 1 ? "md:grid-cols-2" : ""} ${roles.length > 2 ? "xl:grid-cols-3" : ""}`}>
      {roles.map((role) => {
        const mine = items.map((i, at) => ({ i, at })).filter((x) => x.i.role === role);
        const c = colours[role], grams = mine.reduce((a, { i }) => a + (files.get(i.fileId)?.grams ?? 0) * i.qty, 0);
        const has = shelf.data?.started ? (shelf.data.filaments.find((f) => f.code === c.code)?.onHand ?? 0) : null;
        return (
          <section key={role} className="card min-w-0 px-4 py-4" aria-label={roleName(role, lib.recipes)}>
            <div className="mb-2 flex items-center gap-3 px-1">
              <Spool hex={c.hex} size={44} left={1} />
              <div className="min-w-0 flex-1">
                <h2 className="text-[17px] font-semibold">{roleName(role, lib.recipes)}</h2>
                <p className="text-[13px] text-fg-secondary tabular">
                  About {kg(grams)}
                  {has !== null && (has >= grams ? `, you have ${kg(has)}` : <span className="text-status-warn">, you have {has ? kg(has) : "none"}</span>)}
                </p>
              </div>
              <RoleColour lib={lib} role={role} />
            </div>
            <ul>
              {mine.map(({ i, at }) => {
                const f = files.get(i.fileId), words = f?.part && !lib.generated ? partWords(f.part) : null;
                const big = !!f?.size && lib.printers.length > 0 && !printersFor(f, lib.printers).length;
                return (
                  <li key={`${i.fileId}/${i.role}`} className="flex items-center gap-3 rounded-[14px] px-1 py-1.5">
                    <button type="button" className="flex min-w-0 flex-1 items-center gap-3 text-left" aria-label={`See ${i.title} in 3D`} disabled={!f} onClick={() => f && setView({ f, role })}>
                      <Thumb slug={lib.slug} id={i.fileId} className="h-11 w-11 rounded-[11px]" />
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-[15px] font-semibold">{words?.name ?? i.title}</span>
                        <span className="line-clamp-2 text-[13px] leading-snug text-fg-secondary">
                          {words ? (i.title === words.name ? "" : i.title) : (i.why ?? "")}
                          {f?.supports && <span className="text-status-warn">{(words ? i.title !== words.name : i.why) ? ", needs supports" : "Needs supports"}</span>}
                          {f?.tpu && <span className="text-status-warn">, print it in TPU</span>}
                          {big && <span className="text-status-bad">, too big for your printers</span>}
                        </span>
                      </span>
                    </button>
                    {edit ? <Stepper value={i.qty} min={1} max={999} label={i.title} onChange={(n) => edit.qty(at, n)} /> : <span className="pr-2 text-sm font-semibold tabular">{i.qty}</span>}
                    {edit?.role && (
                      <Menu label={`More for ${i.title}`} className="icon-btn -ml-1 -mr-2" trigger={<Icon name="more" className="h-4 w-4" />}>
                        {ROLES.filter((r) => r !== role && !items.some((x) => x.fileId === i.fileId && x.role === r)).map((r) => (
                          <MenuItem key={r} hint={`in ${soft(colours[r].name)}`} onClick={() => edit.role!(at, r)}>
                            Move to {roleName(r, lib.recipes).toLowerCase()}
                          </MenuItem>
                        ))}
                        <MenuItem bad onClick={() => edit.remove?.(at)}>
                          Take it out
                        </MenuItem>
                      </Menu>
                    )}
                  </li>
                );
              })}
            </ul>
          </section>
        );
      })}
      {view && <ModelWindow slug={lib.slug} f={view.f} printers={lib.printers} kits={lib.uses[view.f.id]} colour={colours[view.role].hex} onClose={() => setView(null)} />}
    </div>
  );
}

export const hardwareText = (h: Hardware[], n = 1) => h.map((x) => `${x.qty * n} × ${x.item}`).join(", ");

/** What a kit comes to: how much there is to print, to buy, and to worry about. */
export function KitFacts({ lib, items, files, hardware }: { lib: LibraryData; items: RecipeItem[]; files: Map<number, LibFile>; hardware: Hardware[] }) {
  const of = items.map((i) => ({ i, f: files.get(i.fileId) }));
  const sum = (k: "grams" | "hours") => of.reduce((a, { i, f }) => a + (f?.[k] ?? 0) * i.qty, 0);
  const big = lib.printers.length ? of.filter(({ f }) => f?.size && !printersFor(f, lib.printers).length).length : 0;
  const some = of.filter(({ f }) => f?.size && printersFor(f, lib.printers).length < lib.printers.length);
  const least = some.map(({ f }) => printersFor(f!, lib.printers)).sort((a, b) => a.length - b.length)[0];
  return (
    <Facts>
      <Fact label="Pieces">
        {items.reduce((a, i) => a + i.qty, 0)}, from {count(new Set(items.map((i) => i.fileId)).size, "file")}
      </Fact>
      <Fact label="Filament">About {kg(sum("grams"))}</Fact>
      <Fact label="Printing">About {Math.max(1, Math.round(sum("hours")))}h</Fact>
      <Fact label="To buy">{hardware.length ? hardwareText(hardware) : "Nothing"}</Fact>
      {lib.printers.length > 0 && (
        <Fact label="Fits" tone={big ? "text-status-bad" : ""}>
          {big ? `${count(big, "part")} too big` : !some.length ? "Every printer" : `Some only on ${least.map((p) => p.name).join(" and ")}`}
        </Fact>
      )}
    </Facts>
  );
}

/** What the manuals don't settle: look before printing. */
export function KitChecks({ checks, onDone }: { checks: string[]; onDone?: (at: number) => void }) {
  if (!checks.length) return null;
  return (
    <section className="rounded-[18px] bg-status-warn/10 px-5 py-3" aria-label="Worth checking before you print">
      <h2 className="flex items-center gap-2.5 text-[15px] font-semibold">
        <Icon name="alert" className="h-4 w-4 text-status-warn" />
        Worth checking before you print
      </h2>
      <ul className="divide-y divide-edge">
        {checks.map((c, i) => (
          <li key={c + i} className="flex flex-wrap items-center gap-3 py-2 text-sm">
            <span className="min-w-0 flex-1 basis-64 text-fg-secondary">{c}</span>
            {onDone && (
              <button type="button" className="btn-ghost btn-sm" onClick={() => onDone(i)}>
                <Icon name="check" className="h-3.5 w-3.5" />I checked
              </button>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}

/** Puts a number of a kit into a project, as a group of its own (PARSEC-T-10.6): each one is finished before the next starts. */
export function PutInProject({ lib, kit, files, onClose }: { lib: LibraryData; kit: { id: number; name: string; items: RecipeItem[]; hardware: Hardware[] }; files: Map<number, LibFile>; onClose: () => void }) {
  const { can } = useSession();
  const qc = useQueryClient();
  const nav = useNavigate();
  const toast = useToast();
  const shelf = useShelf();
  const colours = useRoleFilaments(lib);
  const projects = useQuery({ queryKey: ["projects", true], queryFn: () => api<ProjectListItem[]>("/api/projects") });
  const mine = (projects.data ?? []).filter((p) => (p.role === "owner" || p.role === "edit") && p.kind !== "falcon" && !p.archivedAt);
  // It has to use this model set; you attach it by putting a kit in, when both are yours.
  const usable = (p: ProjectListItem) => p.libraries.includes(lib.slug) || (lib.mine && p.role === "owner");
  const mayMake = lib.mine && can("projects.create");
  const [to, setTo] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [n, setN] = useState(1);
  const [start, setStart] = useState(true);
  const target = to ?? mine.find((p) => p.libraries.includes(lib.slug))?.slug ?? mine.find(usable)?.slug ?? (mayMake ? "+" : "");
  const chosen = mine.find((p) => p.slug === target);
  const add = useMutation({
    mutationFn: () =>
      target === "+"
        ? api<{ project: { slug: string; name: string } }>(`/api/libraries/${lib.slug}/kits/${kit.id}/new-project`, { method: "POST", json: { name: name.trim(), count: n, start } }).then((r) => r.project)
        : api(`/api/p/${target}/kits/print`, { method: "POST", json: { library: lib.slug, kitId: kit.id, count: n, start } }).then(() => chosen!),
    onSuccess: (p) => {
      toast({ text: `${n} × ${kit.name} added to ${p.name}${start ? "" : ", waiting for you to start"}`, tone: "good" });
      void qc.invalidateQueries();
      nav(`/p/${p.slug}/steps`);
    },
    onError: (e) => toast({ text: (e as Error).message, tone: "bad" }),
  });
  const pieces = kit.items.reduce((a, i) => a + i.qty, 0) * n;
  const grams = (r?: Role) => kit.items.reduce((a, i) => a + (!r || i.role === r ? (files.get(i.fileId)?.grams ?? 0) * i.qty : 0), 0) * n;
  // What the shelf is short once everything already planned has had its share.
  const material = chosen?.material ?? "pla-basic";
  const short = shelf.data?.started
    ? ROLES.flatMap((r) => {
        const need = grams(r), c = colours[r];
        if (!need || !c.name) return [];
        const f = shelf.data.filaments.find((x) => (material === "pla-basic" ? x.code === c.code : x.material === material && x.name === c.name));
        const gap = need - Math.max(0, (f?.onHand ?? 0) - (f?.needAll ?? 0));
        return gap > 20 ? [{ name: soft(c.name), gap }] : [];
      })
    : [];
  const choice = (on: boolean, title: string, sub: string) => (
    <button type="button" role="radio" aria-checked={start === on} onClick={() => setStart(on)} className={`flex flex-1 basis-48 items-center gap-3 rounded-2xl px-4 py-3 text-left ${start === on ? "bg-surface-selected" : "bg-surface-sunken hover:bg-surface-control"}`}>
      <span className={`grid h-[18px] w-[18px] shrink-0 place-items-center rounded-full border-2 ${start === on ? "border-fg" : "border-fg-muted"}`}>{start === on && <span className="h-2 w-2 rounded-full bg-fg" />}</span>
      <span>
        <span className="block text-[15px] font-semibold">{title}</span>
        <span className="block text-[13px] text-fg-secondary">{sub}</span>
      </span>
    </button>
  );
  const ready = target === "+" ? !!name.trim() : !!chosen && usable(chosen);
  return (
    <Dialog title="Put it in a project" sub={kit.name} busy={add.isPending} onClose={onClose}>
      {projects.data && !target ? (
        <p className="text-sm text-fg-secondary">Kits go in a project that uses {lib.name}. Ask whoever keeps the set to add it to one of yours.</p>
      ) : (
        <>
          <div className="divide-y divide-edge">
            <SettingRow title="How many">
              <Stepper value={n} min={1} max={50} label={`of ${kit.name}`} onChange={setN} />
            </SettingRow>
            <SettingRow title="Project">
              <select className="input input-sm w-56 max-w-full" aria-label="Project" value={target} onChange={(e) => setTo(e.target.value)}>
                {mine.map((p) => (
                  <option key={p.slug} value={p.slug} disabled={!usable(p)}>
                    {p.name}
                    {usable(p) ? "" : ", doesn't use this set"}
                  </option>
                ))}
                {mayMake && <option value="+">A new project</option>}
              </select>
            </SettingRow>
            {target === "+" && (
              <SettingRow title="Its name">
                <input className="input input-sm w-56 max-w-full" autoFocus maxLength={80} aria-label="New project's name" placeholder="Office storage" value={name} onChange={(e) => setName(e.target.value)} />
              </SettingRow>
            )}
          </div>
          <div className="flex flex-wrap gap-2.5" role="radiogroup" aria-label="When to print">
            {choice(true, n > 1 ? "Start printing them" : "Start printing it", "After what's already planned")}
            {choice(false, n > 1 ? "Just add them" : "Just add it", "It waits until you say so")}
          </div>
          <p className="text-sm text-fg-secondary">
            {count(pieces, "piece")} and about {kg(grams())}.{n > 1 && " One is finished before the next starts."}
            {kit.hardware.length > 0 && ` You'll need ${hardwareText(kit.hardware, n)}.`}
          </p>
          {short.length > 0 && (
            <p className="flex items-start gap-2.5 rounded-xl bg-status-warn/10 px-3.5 py-2.5 text-sm">
              <Icon name="alert" className="mt-0.5 h-4 w-4 shrink-0 text-status-warn" />
              You're {short.map((s) => `${kg(s.gap)} of ${s.name}`).join(" and ")} short. It goes on your buying list.
            </p>
          )}
        </>
      )}
      <DialogActions>
        <button type="button" className="btn-ghost" onClick={onClose}>
          {target ? "Cancel" : "Close"}
        </button>
        {!!target && (
          <button type="button" className="btn-primary" disabled={!ready || add.isPending} onClick={() => add.mutate()}>
            {add.isPending ? "Adding…" : n > 1 ? `Add ${n} of them` : "Add it"}
          </button>
        )}
      </DialogActions>
    </Dialog>
  );
}
