import { useState } from "react";
import { Link, Navigate, Outlet } from "react-router-dom";
import type { WorkspaceProject } from "../lib/api.ts";
import { int } from "../lib/format.ts";
import { useProject } from "../lib/project.tsx";
import { projectColour, projectTint } from "../lib/projectColour.ts";
import { useSession } from "../lib/session.tsx";
import { useSchedule, useWorkspace } from "../lib/workspace.ts";
import { Icon } from "./Layout.tsx";
import { DueDateInput, usePatchProject } from "./projectFields.tsx";
import { dayMonth, LinkTabs, StatusPill } from "./ui.tsx";
import { materialLabel } from "../lib/materials.ts";

/**
 * One project's pages: its header, its properties, its tabs, then the page (PARSEC-T-16.2, T-16.6). Members see the
 * portfolio properties (status, due, finish, place in the list…) from the workspace; visitors to a public project see the name.
 * On a phone it's the name, the status and the next plate: the rest is under Details, so every tab starts on the first screen.
 */
export function ProjectFrame() {
  const { info, to, falcon, canEdit, isOwner, missing } = useProject();
  const { signedIn } = useSession();
  const [details, setDetails] = useState(false);
  const member = !!info?.role;
  const ws = useWorkspace(signedIn && member);
  const sched = useSchedule(7, signedIn && member);
  const card = ws.data?.projects.find((p) => p.id === info?.id);
  // Its place in the owner's ranked list (the Projects page order), which is its priority. Done projects have left it.
  const owned = ws.data?.projects.filter((p) => p.role === "owner" && p.status !== "done") ?? [];
  const at = owned.findIndex((p) => p.id === info?.id);
  const place = at >= 0 ? { n: at + 1, of: owned.length } : null;
  const nextPlate = info ? sched.data?.printers.flatMap((pr) => pr.slots.filter((s) => s.projectId === info.id).slice(0, 1)).sort((a, b) => a.start.localeCompare(b.start))[0] : undefined;
  const tabs: { to: string; label: string; end?: boolean }[] = [
    { to: to("/"), label: "Overview", end: true },
    { to: to("/queues"), label: "Plates" },
    falcon ? { to: to("/build"), label: "Build" } : { to: to("/steps"), label: "Steps" },
    { to: to("/parts"), label: "Parts" },
    falcon ? { to: to("/colours"), label: "Colours" } : { to: to("/materials"), label: "Materials" },
    { to: to("/stock"), label: "Filament" },
    { to: to("/log"), label: "Activity" },
    ...(isOwner ? [{ to: to("/settings"), label: "Settings" }] : []),
  ];
  // Still in the guided New project flow (PARSEC-T-6.7): finish it first.
  if (info?.setup) return <Navigate to={`/p/${info.slug}/setup`} replace />;
  // A missing or private project: no header, and the page's own ProjectGate says so. The wrapper and <Outlet> stay in
  // the same place either way; remounting them restarts the project query's watchers, which refetch, which loops.
  return (
    <div className="space-y-6">
      {!missing && (
        <div className="space-y-3 border-b border-edge sm:space-y-4">
          {signedIn && (
            <div className="flex items-center gap-1.5 text-sm text-fg-muted">
              <Link to="/projects" className="hover:text-fg">
                Projects
              </Link>
              <Icon name="chevron" className="h-3.5 w-3.5" />
              <span className="truncate text-fg-secondary">{info?.name ?? "…"}</span>
            </div>
          )}
          <div className="flex flex-wrap items-start gap-x-4 gap-y-3">
            <span className="hidden h-12 w-12 shrink-0 place-items-center rounded-xl sm:grid" style={info ? { background: projectTint(info.id, 0.16) } : undefined}>
              {info && <span className="h-3 w-3 rounded-full" style={{ background: projectColour(info.id) }} />}
            </span>
            <div className="min-w-0 flex-1 space-y-1 sm:min-w-[14rem]">
              <h1 className="break-words text-2xl font-semibold sm:truncate">{info?.name ?? " "}</h1>
              {card && (
                <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-fg-muted sm:hidden">
                  <StatusPill project={card} />
                  {card.eta && <span className={card.late ? "text-status-warn" : ""}>Finish {dayMonth(card.eta)}</span>}
                </div>
              )}
              {card ? (
                <p className="hidden text-sm text-fg-muted sm:block">
                  {card.progress.of ? `${int(card.progress.of)} pieces · ${int(card.progress.pieces)} printed` : "No parts yet"} · {info?.materialName}
                </p>
              ) : (
                info && (
                  <div className="flex flex-wrap gap-1.5">
                    <span className="chip">{info.materialName}</span>
                    <span className="chip">{info.public ? "Public progress page" : "Private"}</span>
                  </div>
                )
              )}
            </div>
            {card && (
              <button className="btn-ghost min-h-[36px] shrink-0 px-3 sm:hidden" aria-expanded={details} aria-controls="project-details" onClick={() => setDetails((v) => !v)}>
                {details ? "Less" : "Details"}
              </button>
            )}
            {canEdit && (
              <div className="flex w-full flex-wrap gap-2 empty:hidden sm:w-auto">
                {/* On a phone these wait under Details. The wrapper hides them: .btn's own display beats `hidden`. */}
                <div className={details || !card ? "contents" : "hidden sm:contents"}>
                  {isOwner && (
                    <Link className="btn-ghost" to={`${to("/settings")}#people`} title="Who can see and work on this project">
                      <Icon name="share" className="h-4 w-4" />
                      Share
                    </Link>
                  )}
                  {!falcon && (
                    <Link className="btn-ghost" to={to("/import")}>
                      <Icon name="import" className="h-4 w-4" />
                      Import files
                    </Link>
                  )}
                </div>
                {nextPlate && (
                  <Link className="btn-primary order-first grow basis-full sm:order-none sm:grow-0 sm:basis-auto" to={to(`/plates/${nextPlate.id}`)} title={`#${nextPlate.seq} in ${nextPlate.filament}, ${new Date(nextPlate.start).toLocaleString(undefined, { weekday: "short", hour: "numeric", minute: "2-digit" })}`}>
                    <Icon name="play" className="h-4 w-4" />
                    Print next plate
                  </Link>
                )}
              </div>
            )}
          </div>
          {card && info && (
            <div id="project-details" className={details ? "" : "hidden sm:block"}>
              <Properties card={card} slug={info.slug} owner={isOwner} place={place} />
            </div>
          )}
          <LinkTabs tabs={tabs} label="Project pages" />
        </div>
      )}
      <Outlet />
      {falcon && <p className="pt-4 text-xs text-fg-muted">A personal build log. Part renders are made from the STL files; no logos or booklet pages are shown publicly. Not affiliated with any toy company or film studio.</p>}
    </div>
  );
}

function Properties({ card, slug, owner, place }: { card: WorkspaceProject; slug: string; owner: boolean; place: { n: number; of: number } | null }) {
  const patch = usePatchProject();
  const prop = (label: string, value: React.ReactNode) => (
    <div className="min-w-0 space-y-1">
      <div className="text-xs text-fg-muted">{label}</div>
      <div className="text-sm font-medium">{value}</div>
    </div>
  );
  return (
    // An even grid, so a narrower window wraps to tidy rows (2, then 4 a row) instead of leaving one fact on its own;
    // from xl it's always one line, a long printer list wrapping inside its own cell.
    <div className="grid grid-cols-2 gap-x-6 gap-y-3 sm:grid-cols-4 xl:grid-cols-[repeat(7,minmax(0,auto))] xl:justify-between xl:gap-x-8">
      {prop("Status", <StatusPill project={card} />)}
      {prop("Due", owner ? <div className="-ml-1 w-full max-w-32"><DueDateInput value={card.dueDate} late={card.late} label="Due date" onChange={(v) => patch.mutate({ slug, body: { dueDate: v } })} /></div> : card.dueDate ? dayMonth(card.dueDate) : "—")}
      {prop("Est. finish", <span className={card.late ? "text-status-warn" : ""}>{card.eta ? dayMonth(card.eta) : card.status === "done" ? "Done" : "—"}</span>)}
      {prop(
        "Priority",
        card.status === "done" ? (
          "Done"
        ) : owner && place ? (
          <Link to="/projects" className="hover:underline" title="Drag it up or down on Projects: the top project prints first">
            {place.n} of {place.of}
          </Link>
        ) : (
          "Set by the owner"
        ),
      )}
      {prop("Material", materialLabel(card.material))}
      {prop(
        "Printers",
        card.printers.length ? (
          <span>
            {card.printers.map((p, i) => (
              <span key={p.id} className={p.paused ? "text-status-warn" : ""} title={p.paused ? "Paused for this project" : undefined}>
                {i > 0 && ", "}
                {p.name}
                {p.paused && " (paused)"}
              </span>
            ))}
          </span>
        ) : (
          "None yet"
        ),
      )}
      {prop("Visibility", card.public ? "Public page" : "Private")}
    </div>
  );
}
