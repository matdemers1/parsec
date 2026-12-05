import { useQueries, useQuery } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import { Bar, Empty, Spinner } from "../components/bits.tsx";
import { Icon, useProjects } from "../components/Layout.tsx";
import { api, type MyPrinter, type Overview, type ProjectListItem } from "../lib/api.ts";
import { date, hours, int } from "../lib/format.ts";
import { projectColour, projectTint } from "../lib/projectColour.ts";
import { useSession } from "../lib/session.tsx";

/*
 * The workshop-wide pages of the new sidebar (PARSEC-T-16.2). These are first versions built on today's API:
 * Home and the Projects table grow up in R4, the Schedule in R5, Printers and Drop-offs in R7.
 */

function greeting() {
  const h = new Date().getHours();
  return h < 5 ? "Good evening" : h < 12 ? "Good morning" : h < 18 ? "Good afternoon" : "Good evening";
}

function PageHead({ title, sub, children }: { title: string; sub?: string; children?: React.ReactNode }) {
  return (
    <div className="flex flex-wrap items-end gap-3">
      <div className="min-w-0 flex-1 space-y-1">
        <h1 className="text-[28px] font-semibold leading-tight">{title}</h1>
        {sub && <p className="text-fg-secondary">{sub}</p>}
      </div>
      {children}
    </div>
  );
}

function useMine() {
  const q = useProjects();
  return { ...q, mine: (q.data ?? []).filter((p) => p.role) };
}

function useOverviews(projects: ProjectListItem[]) {
  return useQueries({
    queries: projects.map((p) => ({ queryKey: [`/api/p/${p.slug}`, "overview"], queryFn: () => api<Overview>(`/api/p/${p.slug}/overview`), staleTime: 60_000 })),
  });
}

function ProjectTile({ p, size = "h-8 w-8" }: { p: { id: number }; size?: string }) {
  return (
    <span className={`grid shrink-0 place-items-center rounded-lg ${size}`} style={{ background: projectTint(p.id, 0.16) }}>
      <span className="h-2 w-2 rounded-full" style={{ background: projectColour(p.id) }} />
    </span>
  );
}

export function WorkspaceHome() {
  const { session } = useSession();
  const { mine, isLoading } = useMine();
  const overviews = useOverviews(mine);
  const printers = useQuery({ queryKey: ["printers"], queryFn: () => api<MyPrinter[]>("/api/printers") });
  if (isLoading) return <Spinner />;
  const first = session?.user?.displayName?.split(/\s+/)[0];
  return (
    <div className="space-y-6">
      <PageHead title={first ? `${greeting()}, ${first}` : greeting()} sub={`${mine.length} ${mine.length === 1 ? "project" : "projects"} in your workshop.`}>
        <Link className="btn-primary" to="/projects">
          New project
        </Link>
      </PageHead>
      {mine.length === 0 ? (
        <Empty>No projects yet. Start one from Projects.</Empty>
      ) : (
        <ul className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
          {mine.map((p, i) => {
            const o = overviews[i]?.data;
            const pc = o ? o.progress.percent : 0;
            return (
              <li key={p.id}>
                <Link to={`/p/${p.slug}`} className="card flex h-full flex-col gap-3 p-4 hover:border-edge-strong">
                  <div className="flex items-center justify-between gap-2">
                    <ProjectTile p={p} />
                    <span className="chip">{p.public ? "Public" : "Private"}</span>
                  </div>
                  <div className="font-semibold">{p.name}</div>
                  <div className="space-y-1.5">
                    <div className="flex items-baseline justify-between gap-2">
                      <span className="text-xl font-semibold tabular">{o ? `${pc.toFixed(pc > 0 && pc < 10 ? 1 : 0)}%` : "…"}</span>
                      <span className="text-xs text-fg-muted tabular">{o ? `${int(o.progress.pieces)} of ${int(o.progress.of)} pieces` : ""}</span>
                    </div>
                    <Bar value={pc} of={100} colour={projectColour(p.id)} className="h-1.5" />
                  </div>
                  {o && o.progress.of > 0 && o.progress.pieces < o.progress.of && <div className="text-xs text-fg-muted">Estimated finish {date(o.eta.date)}</div>}
                </Link>
              </li>
            );
          })}
        </ul>
      )}
      <section className="card">
        <div className="flex items-center justify-between border-b border-edge px-5 py-3.5">
          <h2 className="font-semibold">Printers</h2>
          <Link to="/printers" className="text-sm text-accent-teal">
            All printers
          </Link>
        </div>
        <ul className="divide-y divide-edge">
          {(printers.data ?? []).map((pr) => (
            <li key={pr.id} className="flex items-center gap-3 px-5 py-3 text-sm">
              <Icon name="printer" className="h-4 w-4 text-fg-muted" />
              <span className="font-medium">{pr.name}</span>
              <span className="min-w-0 flex-1 truncate text-fg-muted">{pr.projects.join(" · ") || "no projects"}</span>
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}

/** Until the cross-project timeline (R5): each project's queue, side by side. */
export function Schedule() {
  const { mine, isLoading } = useMine();
  const overviews = useOverviews(mine);
  if (isLoading) return <Spinner />;
  return (
    <div className="space-y-6">
      <PageHead title="Schedule" sub="Every project's plates on your printers." />
      <ul className="grid gap-4 sm:grid-cols-2">
        {mine.map((p, i) => {
          const o = overviews[i]?.data;
          return (
            <li key={p.id} className="card space-y-3 p-4">
              <div className="flex items-center gap-3">
                <ProjectTile p={p} />
                <span className="min-w-0 flex-1 truncate font-semibold">{p.name}</span>
                <Link to={`/p/${p.slug}/queues`} className="text-sm text-accent-teal">
                  Plates
                </Link>
              </div>
              {o?.printers.map((pr) => (
                <div key={pr.id} className="flex items-center justify-between gap-2 text-sm">
                  <span className="text-fg-secondary">{pr.name}</span>
                  <span className="text-fg-muted tabular">{pr.paused ? "paused" : `${pr.queued.n} queued · ${hours((pr.queued.seconds + pr.printing.seconds) / 3600)}`}</span>
                </div>
              ))}
            </li>
          );
        })}
      </ul>
    </div>
  );
}

export function Printers() {
  const printers = useQuery({ queryKey: ["printers"], queryFn: () => api<MyPrinter[]>("/api/printers") });
  if (!printers.data) return <Spinner />;
  return (
    <div className="space-y-6">
      <PageHead title="Printers" sub={`${printers.data.length} ${printers.data.length === 1 ? "printer" : "printers"}.`}>
        <Link className="btn-ghost" to="/account#printers">
          Add or change printers
        </Link>
      </PageHead>
      <ul className="grid gap-4 sm:grid-cols-2">
        {printers.data.map((p) => (
          <li key={p.id} className="card space-y-3 p-5">
            <div className="flex items-center gap-3">
              <span className="grid h-10 w-10 place-items-center rounded-lg bg-surface-sunken text-fg-secondary">
                <Icon name="printer" />
              </span>
              <div>
                <div className="font-semibold">{p.name}</div>
                <div className="text-xs text-fg-muted">
                  Bed {p.bed.x} × {p.bed.y} × {p.bed.z} mm · {p.nozzle} mm nozzle
                </div>
              </div>
            </div>
            <div className="text-sm text-fg-secondary">{p.projects.length ? `Prints for ${p.projects.join(", ")}` : "Not in any project yet"}</div>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** Drop-off links live in each project's Settings for now; this page lists where. */
export function DropOffs() {
  const { mine, isLoading } = useMine();
  if (isLoading) return <Spinner />;
  const owned = mine.filter((p) => p.role === "owner");
  return (
    <div className="space-y-6">
      <PageHead title="Drop-offs" sub="Links people use to send you files for a project. You review what arrives before it prints." />
      <ul className="card divide-y divide-edge">
        {owned.map((p) => (
          <li key={p.id}>
            <Link to={`/p/${p.slug}/settings#dropoffs`} className="flex items-center gap-3 px-5 py-3.5 hover:bg-surface-sunken/50">
              <ProjectTile p={p} size="h-7 w-7" />
              <span className="min-w-0 flex-1 truncate">{p.name}</span>
              <span className="text-sm text-fg-muted">Drop-off links</span>
              <Icon name="chevron" className="h-4 w-4 text-fg-muted" />
            </Link>
          </li>
        ))}
      </ul>
    </div>
  );
}
