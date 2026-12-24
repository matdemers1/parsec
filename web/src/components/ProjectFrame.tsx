import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Suspense, useState } from "react";
import { Link, Navigate, Outlet, useLocation, useNavigate } from "react-router-dom";
import { api } from "../lib/api.ts";
import { int, pct } from "../lib/format.ts";
import { useProject } from "../lib/project.tsx";
import type { Road as Plan } from "../../../src/shared/road.ts";
import { daysUntil, finishLine, LitContext, inShort, useRoad, type Lit } from "../lib/road.ts";
import { useSession } from "../lib/session.tsx";
import { useToast } from "../lib/toast.tsx";
import { useWorkspace } from "../lib/workspace.ts";
import { Bar, Spinner } from "./bits.tsx";
import { Dialog, DialogActions, Menu, MenuItem, Switch } from "./dialog.tsx";
import { Hold } from "./Hold.tsx";
import { Icon } from "./icons.tsx";
import { Road } from "./Road.tsx";
import { ReplanDialog, useNextPlate } from "./plates.tsx";
import { usePatchProject } from "./projectFields.tsx";
import { LinkTabs, SettingRow } from "./ui.tsx";

/** A project's pages with their own heading and no bar: they're about one thing, with a way back. */
const OWN = /\/(settings|import(\/[^/]+)?|plates\/[^/]+(\/arrange)?)$/;

/**
 * One project's pages (PARSEC-T-41.1): its name and when it's done, the bar, its tabs, then the tab. Visitors to a
 * public project get the same without anything that changes it.
 */
export function ProjectFrame() {
  const { info, to, falcon, canEdit, isOwner, missing, slug } = useProject();
  const { signedIn } = useSession();
  const { pathname } = useLocation();
  const nav = useNavigate();
  const member = !!info?.role;
  const road = useRoad();
  const r = road.data;
  const ws = useWorkspace(signedIn && member);
  const card = ws.data?.projects.find((p) => p.id === info?.id);
  const filaments = useQuery({ queryKey: ["filaments"], queryFn: () => api<{ code: string; name: string }[]>("/api/filaments"), staleTime: 10 * 60_000, enabled: !!r?.needsFilament && signedIn });
  const [lit, setLit] = useState<Lit | null>(null);
  const [sharing, setSharing] = useState(false);
  const [planning, setPlanning] = useState(false);
  const next = useNextPlate();
  // Still in the guided New project flow (PARSEC-T-6.7): finish it first.
  if (info?.setup) return <Navigate to={`/p/${info.slug}/setup`} replace />;
  if (OWN.test(pathname)) return <Outlet />;

  const names = new Map((filaments.data ?? []).map((f) => [f.code, f.name]));
  const codes = new Map((info?.printers ?? []).map((p) => [p.id, p.code.toUpperCase()]));
  const nf = r ? new Set(r.plates.flatMap((p) => p.filaments)).size : 0;
  const n = (word: string, x: number | undefined) => (x ? `${word} ${int(x)}` : word);
  const tabs = [
    { to: to("/"), label: n("Plates", r?.plates.length), end: true, also: to("/queues") },
    { to: to("/parts"), label: n("Pieces", r?.of) },
    { to: to("/stock"), label: n("Filament", nf) },
    { to: to(falcon ? "/build" : "/steps"), label: "Build steps" },
    { to: to("/log"), label: "Activity" },
  ];
  const line = r && info ? finishLine(r, info.dueDate, { paused: card?.status === "paused" }) : null;
  const archived = !!info?.archivedAt;
  const first = r?.plates.filter((p) => p.end && p.status === "queued").sort((a, b) => a.start!.localeCompare(b.start!))[0];
  const out = r?.runsOut[0];
  if (info && !member)
    return (
      <div>
        <VisitorHead road={r} />
        <Hold name={`tab ${pathname}`}>
          <Suspense fallback={<Spinner />}>
            <Outlet />
          </Suspense>
        </Hold>
        {falcon && <p className="pt-8 text-xs text-fg-secondary">A personal build log. Part renders are made from the STL files; no logos or booklet pages are shown publicly. Not affiliated with any toy company or film studio.</p>}
      </div>
    );
  // A missing or private project: no header, and the page's own ProjectGate says so. The wrapper and <Outlet> stay in
  // the same place either way; remounting them restarts the project query's watchers, which refetch, which loops.
  return (
    <div>
      {!missing && (
        <div className="mb-4 sm:mb-5">
          {signedIn && (
            <Link to="/projects" className="-ml-1 mb-2 inline-flex items-center gap-1 text-sm text-fg-secondary hover:text-fg">
              <Icon name="left" className="h-4 w-4" />
              Projects
            </Link>
          )}
          <div className="flex items-start gap-x-4 gap-y-3 sm:flex-wrap">
            <div className="min-w-0 flex-1 space-y-1 sm:min-w-[16rem]">
              <h1 className="title break-words">{info?.name ?? " "}</h1>
              <p className={`text-[15px] ${line?.late ? "text-status-warn" : "text-fg-secondary"}`}>{archived ? "Put away. Bring it back to print more of it." : (line?.text ?? " ")}</p>
            </div>
            {canEdit && (
              <div className="flex shrink-0 flex-wrap items-center gap-2">
                <Menu label="More for this project" className="btn-ghost px-3" trigger={<Icon name="more" className="h-5 w-5" />}>
                  <div className="sm:hidden">
                    <MenuItem onClick={() => setSharing(true)}>Share progress</MenuItem>
                    {!falcon && <MenuItem onClick={() => nav(to("/import"))}>Add files</MenuItem>}
                  </div>
                  <MenuItem hint="Printed, printing and kept plates stay as they are" onClick={() => setPlanning(true)}>
                    Plan the plates again…
                  </MenuItem>
                  {isOwner && <MenuItem onClick={() => nav(to("/settings"))}>Project settings</MenuItem>}
                </Menu>
                <button className="btn-ghost hidden sm:inline-flex" onClick={() => setSharing(true)}>
                  <Icon name="share" className="h-4 w-4" />
                  Share progress
                </button>
                {!falcon && (
                  <Link className="btn-ghost hidden sm:inline-flex" to={to("/import")}>
                    <Icon name="import" className="h-4 w-4" />
                    Add files
                  </Link>
                )}
                {next && (
                  <button className="btn-primary hidden sm:inline-flex" title={next.title} onClick={next.go}>
                    <Icon name={next.starts ? "play" : "download"} className="h-4 w-4" />
                    {next.label}
                  </button>
                )}
              </div>
            )}
          </div>
          <section className="card overflow-x-clip mt-4 rounded-[26px] px-4 pb-4 pt-4 sm:px-7 sm:pb-4 sm:pt-5" aria-label="Progress">
            {r && r.of > 0 ? (
              <>
                <div className="mb-3 flex items-baseline gap-3">
                  <span className="title tabular">{pct((100 * r.pieces) / r.of, 0)}</span>
                  <span className="min-w-0 flex-1 text-sm text-fg-secondary sm:text-[15px]">
                    {int(r.pieces)} of {int(r.of)} pieces printed
                  </span>
                  <span className="hidden text-[13px] text-fg-muted md:block">{r.plates.length > 12 ? (r.runsOut.length ? "Spools show when a filament runs out" : "") : r.plates.length ? "Each marker is when that plate is done" : ""}</span>
                </div>
                <Road road={r} slug={slug!} lit={lit} filaments={names} printers={codes} />
                {/* A phone's bar has no words under it: what comes next, and its button. */}
                {member && first && (
                  <div className="mt-2 flex items-center gap-3 sm:hidden">
                    <div className="min-w-0 flex-1">
                      <div className="truncate text-sm font-semibold">Plate {next?.plate.seq ?? first.seq} is next</div>
                      <div className="truncate text-[13px] text-fg-muted">{out ? `${out.name} runs out ${inShort(out.at, true)}` : `Done ${inShort((r.plates.find((p) => p.id === next?.plate.id) ?? first).end!)}`}</div>
                    </div>
                    {next && (
                      <button className="btn-primary" onClick={next.go}>
                        <Icon name={next.starts ? "play" : "download"} className="h-4 w-4" />
                        {next.starts ? "Start it" : "Get the 3MF"}
                      </button>
                    )}
                  </div>
                )}
              </>
            ) : (
              <div className={`flex min-h-[64px] flex-wrap items-center gap-3 ${r || road.isError ? "" : "wait"}`}>
                <p className="min-w-0 flex-1 text-[15px] text-fg-secondary">{r ? "Nothing to print yet." : road.isError ? "Couldn't load the progress." : " "}</p>
                {r && canEdit && !falcon && (
                  <Link className="btn-primary" to={to("/import")}>
                    <Icon name="import" className="h-4 w-4" />
                    Add files
                  </Link>
                )}
              </div>
            )}
          </section>
          <div className="mt-5">
            <LinkTabs tabs={tabs} label="Project" />
          </div>
        </div>
      )}
      <LitContext.Provider value={setLit}>
        <Hold name={`tab ${pathname}`}>
          <Suspense fallback={<Spinner />}>
            <Outlet />
          </Suspense>
        </Hold>
      </LitContext.Provider>
      {falcon && <p className="pt-8 text-xs text-fg-muted">A personal build log. Part renders are made from the STL files; no logos or booklet pages are shown publicly. Not affiliated with any toy company or film studio.</p>}
      {sharing && <ShareProgress onClose={() => setSharing(false)} />}
      {planning && <ReplanDialog onClose={() => setPlanning(false)} />}
    </div>
  );
}

/** "Done Tuesday, 10:30 PM", or further off, "Done around February 21". */
function doneOn(at: string) {
  const d = new Date(at), n = daysUntil(at), time = d.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" });
  return n < 1 ? `Done today, ${time}` : n === 1 ? `Done tomorrow, ${time}` : n < 7 ? `Done ${d.toLocaleDateString("en-US", { weekday: "long" })}, ${time}` : `Done around ${d.toLocaleDateString("en-US", { month: "long", day: "numeric" })}`;
}

/**
 * The top of a public project for a visitor (PARSEC-T-45.2): its name, when it's done and how far it has come. No
 * spools running out or plates to start; those are for whoever prints it.
 */
function VisitorHead({ road: r }: { road: Plan | undefined }) {
  const { info, to, falcon } = useProject();
  const { signedIn } = useSession();
  const done = !!r && r.of > 0 && r.pieces >= r.of;
  const slack = r?.finish && info?.dueDate ? daysUntil(info.dueDate) - daysUntil(r.finish) : null;
  const days = (n: number) => `${n} ${n === 1 ? "day" : "days"}`;
  const tabs = [
    { to: to("/"), label: "Progress", end: true },
    { to: to("/queues"), label: "Plates" },
    { to: to("/parts"), label: "Pieces" },
    { to: to("/stock"), label: "Filament" },
    { to: to(falcon ? "/build" : "/steps"), label: "Steps" },
    { to: to("/log"), label: "Activity" },
  ];
  return (
    <div className="mb-5">
      {signedIn && (
        <Link to="/projects" className="-ml-1 mb-3 inline-flex items-center gap-1 text-sm text-fg-secondary hover:text-fg">
          <Icon name="left" className="h-4 w-4" />
          Projects
        </Link>
      )}
      <div className="flex flex-wrap items-end justify-between gap-x-8 gap-y-3">
        <div className="min-w-0">
          {info!.by && <p className="text-base text-fg-secondary">{info!.by} is {done ? "done with" : "building"}</p>}
          <h1 className="break-words text-[40px] font-semibold leading-[1.1] tracking-tight sm:text-[56px]">{info!.name}</h1>
        </div>
        {r && (
          <div className="sm:pb-1.5 sm:text-right">
            <p className="text-lg font-semibold">{done ? "Every piece is printed" : !r.of ? "Waiting for its first files" : r.finish ? doneOn(r.finish) : "Not planned yet"}</p>
            {!done && slack !== null && <p className="text-sm text-fg-secondary">{slack === 0 ? "On the day it's due" : slack > 0 ? `${days(slack)} before it's due` : `${days(-slack)} after it's due`}</p>}
          </div>
        )}
      </div>
      {!!r?.of && (
        <div className="mt-5 flex items-center gap-4">
          <span className="text-xl font-semibold tabular">{pct((100 * r.pieces) / r.of, 0)}</span>
          <Bar className="h-2.5 flex-1" value={r.pieces} of={r.of} colour="rgb(var(--status-good))" />
          <span className="text-sm tabular text-fg-secondary">
            {int(r.pieces)} of {int(r.of)}
            <span className="max-sm:hidden"> pieces</span>
          </span>
        </div>
      )}
      <div className="mt-6">
        <LinkTabs tabs={tabs} label="Project" />
      </div>
    </div>
  );
}

/** The progress page anyone can open, and who can work on the project. */
function ShareProgress({ onClose }: { onClose: () => void }) {
  const { info, base, isOwner, to } = useProject();
  const patch = usePatchProject();
  const [copied, setCopied] = useState(false);
  const { session } = useSession();
  const qc = useQueryClient();
  const toast = useToast();
  const name = useMutation({
    mutationFn: (showName: boolean) => api(`${base}/settings`, { method: "PATCH", json: { showName } }),
    onSettled: () => qc.invalidateQueries({ queryKey: [base, "project"] }),
    onError: (e) => toast({ text: (e as Error).message, tone: "bad" }),
  });
  const first = session?.user?.displayName?.trim().split(/\s+/)[0];
  const url = `${location.origin}/p/${info!.slug}`;
  return (
    <Dialog title={`Share ${info!.name}`} width="md" onClose={onClose}>
      <div className="divide-y divide-edge">
        <SettingRow title="Progress page" note={info!.public ? "Anyone with the link can see how it's going. They can't change anything." : "Only people on this project can open it."}>
          {isOwner ? <Switch on={info!.public} disabled={patch.isPending} label="Progress page" onChange={(on) => patch.mutate({ slug: info!.slug, body: { public: on } })} /> : <span className="text-sm text-fg-secondary">{info!.public ? "On" : "Off"}</span>}
        </SettingRow>
        {info!.public && (
          <div className="flex items-center gap-2 py-3">
            <input className="input" readOnly value={url} aria-label="Link to the progress page" onFocus={(e) => e.target.select()} />
            <button className="btn-white shrink-0" onClick={() => void navigator.clipboard.writeText(url).then(() => setCopied(true))}>
              <Icon name={copied ? "check" : "copy"} className="h-4 w-4" />
              {copied ? "Copied" : "Copy link"}
            </button>
          </div>
        )}
        {isOwner && info!.public && first && !first.includes("@") && (
          <SettingRow title="Your name on it" note={`“${first} is building” over the project's name.`}>
            <Switch on={name.isPending ? name.variables : !!info!.by} disabled={name.isPending} label="Your name on it" onChange={(on) => name.mutate(on)} />
          </SettingRow>
        )}
        {isOwner && (
          <SettingRow title="People" note="Someone who should print, or change plates, needs to be on the project.">
            <Link className="btn-ghost" to={`${to("/settings")}#people`} onClick={onClose}>
              Add someone
            </Link>
          </SettingRow>
        )}
      </div>
      <DialogActions>
        <button className="btn-ghost" onClick={onClose}>
          Done
        </button>
      </DialogActions>
    </Dialog>
  );
}
