import { Link } from "react-router-dom";
import { Empty, Loading } from "../components/bits.tsx";
import { useProjects } from "../components/Layout.tsx";
import { DropOffLinks } from "../components/DropOffLinks.tsx";
import { PageHead, ProjectDot } from "../components/ui.tsx";

/** Drop-off links for every project you own, in one place (PARSEC-REQ-032, PARSEC-T-16.7). /s/:token is unchanged. */
export function DropOffs() {
  const projects = useProjects();
  if (!projects.data) return <Loading q={projects} what="your projects" />;
  const owned = projects.data.filter((p) => p.role === "owner" && !p.archivedAt && p.kind !== "falcon");
  return (
    <div className="space-y-6">
      <PageHead title="Drop-offs" sub="Links for people without an account: they send .stl and .3mf files, pick a colour and how many, and the parts go into that project's queue under a step with their name. The same link shows them what has printed." />
      {owned.length === 0 ? (
        <Empty title="No project to drop off into" action={<Link className="btn-primary" to="/projects">Projects</Link>}>
          Drop-off links belong to a project you own. Start one, and make its links here.
        </Empty>
      ) : (
        owned.map((p) => (
          <section key={p.id} id={p.slug} className="card scroll-mt-20 overflow-hidden">
            <div className="flex items-center gap-3 border-b border-edge px-5 py-3.5">
              <ProjectDot id={p.id} />
              <Link to={`/p/${p.slug}`} className="min-w-0 flex-1 truncate font-semibold hover:underline">
                {p.name}
              </Link>
              <span className="text-xs text-fg-muted">{p.public ? "public" : "private"}</span>
            </div>
            <DropOffLinks base={`/api/p/${p.slug}`} bare />
          </section>
        ))
      )}
      <p className="text-xs text-fg-muted">Anyone with a link can send files into that project, so send it only to the person it's for. Turn it off any time; what they sent stays.</p>
    </div>
  );
}
