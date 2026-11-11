import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { Spinner } from "../components/bits.tsx";
import { api, MATERIALS, type Material, type MyPrinter, type ProjectListItem } from "../lib/api.ts";
import { int } from "../lib/format.ts";
import { useSession } from "../lib/session.tsx";
import { useToast } from "../lib/toast.tsx";

/** Every project you belong to, the public ones, and a new one (PARSEC-REQ-019). */
export default function Projects() {
  const { session, signedIn } = useSession();
  const list = useQuery({ queryKey: ["projects", signedIn], queryFn: () => api<ProjectListItem[]>("/api/projects") });
  if (!list.data) return <Spinner />;
  const mine = list.data.filter((p) => p.role);
  const others = list.data.filter((p) => !p.role);
  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <h1 className="font-display text-3xl font-bold">Projects</h1>
      {mine.length > 0 && <Grid title="Yours" items={mine} />}
      {others.length > 0 && <Grid title="Public" items={others} />}
      {session?.canCreateProjects ? (
        <NewProject />
      ) : (
        signedIn && <p className="text-sm text-muted">Starting your own project needs an invite from the admin.</p>
      )}
    </div>
  );
}

function Grid({ title, items }: { title: string; items: ProjectListItem[] }) {
  return (
    <section className="space-y-2">
      <h2 className="label">{title}</h2>
      <ul className="grid gap-3 sm:grid-cols-2">
        {items.map((p) => (
          <li key={p.id}>
            <Link to={`/p/${p.slug}`} className="card block space-y-1 p-4 hover:border-ginger/60">
              <div className="flex items-center justify-between gap-2">
                <span className="truncate font-display text-lg font-bold">{p.name}</span>
                {p.role && <span className="chip">{p.role}</span>}
              </div>
              <div className="text-xs text-muted tabular">
                {p.parts ? `${int(p.parts)} part types · ${int(p.pieces)} pieces` : "no parts yet"} · {p.public ? "public" : "private"}
              </div>
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}

function NewProject() {
  const nav = useNavigate();
  const qc = useQueryClient();
  const toast = useToast();
  const printers = useQuery({ queryKey: ["printers"], queryFn: () => api<MyPrinter[]>("/api/printers") });
  const [name, setName] = useState("");
  const [isPublic, setPublic] = useState(false);
  const [material, setMaterial] = useState<Material>("pla-basic");
  const [picked, setPicked] = useState<number[] | null>(null);
  const ids = picked ?? (printers.data ?? []).map((p) => p.id);
  const create = useMutation({
    mutationFn: () => api<{ slug: string }>("/api/projects", { method: "POST", json: { name, public: isPublic, printerIds: ids, material } }),
    onSuccess: (r) => {
      void qc.invalidateQueries({ queryKey: ["projects"] });
      nav(`/p/${r.slug}`);
    },
    onError: (e) => toast({ text: (e as Error).message, tone: "bad" }),
  });
  return (
    <section className="card space-y-3 p-4">
      <h2 className="font-display text-lg font-bold">New project</h2>
      <input className="input" placeholder="Name, e.g. Trench run board" value={name} maxLength={80} onChange={(e) => setName(e.target.value)} />
      <div>
        <div className="label mb-1">Prints on</div>
        {printers.data?.length === 0 ? (
          <p className="text-sm text-muted">
            You have no printers yet: <Link className="text-teal" to="/account#printers">add one</Link> first, or add them to the project later.
          </p>
        ) : (
          <div className="flex flex-wrap gap-2">
            {(printers.data ?? []).map((p) => (
              <label key={p.id} className="chip cursor-pointer gap-2 py-1.5">
                <input type="checkbox" checked={ids.includes(p.id)} onChange={(e) => setPicked(e.target.checked ? [...ids, p.id] : ids.filter((x) => x !== p.id))} />
                {p.name}
              </label>
            ))}
          </div>
        )}
      </div>
      <div>
        <div className="label mb-1">Material</div>
        <div className="flex flex-wrap gap-2">
          {MATERIALS.map((m) => (
            <label key={m.id} className="chip cursor-pointer gap-2 py-1.5" title={m.note}>
              <input type="radio" name="material" checked={material === m.id} onChange={() => setMaterial(m.id)} />
              {m.name}
            </label>
          ))}
        </div>
      </div>
      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" className="h-5 w-5" checked={isPublic} onChange={(e) => setPublic(e.target.checked)} />
        Public progress page
      </label>
      <button className="btn-primary" disabled={!name.trim() || create.isPending} onClick={() => create.mutate()}>
        Create
      </button>
    </section>
  );
}
