import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { Empty, Loading } from "../components/bits.tsx";
import { Dialog, DialogActions, Menu, MenuItem, useAsk } from "../components/dialog.tsx";
import { Icon } from "../components/icons.tsx";
import { useProjects } from "../components/Layout.tsx";
import { FilterSelect, PageHead, SettingRow } from "../components/ui.tsx";
import { api, takes, type DropOffLink } from "../lib/api.ts";
import { ago, int } from "../lib/format.ts";
import { useToast } from "../lib/toast.tsx";

/**
 * Drop-off links for every project you own, in one table (PARSEC-REQ-032, PARSEC-T-45.3): who each is for, what came
 * through it and when it ends. `?project=slug` shows one project's.
 */

const ENDS = [
  { id: "7", label: "In a week" },
  { id: "30", label: "In 30 days" },
  { id: "90", label: "In 90 days" },
  { id: "", label: "When I turn it off" },
];
const long = (at: string) => new Date(at).toLocaleDateString("en-US", { month: "long", day: "numeric", ...(new Date(at).getFullYear() === new Date().getFullYear() || Math.abs(Date.parse(at) - Date.now()) < 180 * 86400_000 ? {} : { year: "numeric" }) });
const files = (l: DropOffLink) => (!l.sends ? "Nothing yet" : `${int(l.sends)} ${l.sends === 1 ? "file" : "files"}, ${l.pieces && l.printed >= l.pieces ? "printed" : l.printed ? `${int(l.printed)} of ${int(l.pieces)} pieces printed` : l.pieces ? "in the queue" : "taken out"}`);

export function DropOffs() {
  const [params, setParams] = useSearchParams();
  const projects = useProjects();
  const q = useQuery({ queryKey: ["dropoffs"], queryFn: () => api<{ links: DropOffLink[] }>("/api/dropoffs") });
  const [making, setMaking] = useState(false);
  const [off, setOff] = useState(false);
  if (!projects.data || !q.data) return <Loading q={[projects, q]} what="your drop-off links" />;
  const owned = projects.data.filter((p) => p.role === "owner" && !p.archivedAt && p.kind !== "falcon");
  const only = owned.find((p) => p.slug === params.get("project"));
  const links = q.data.links.filter((l) => !only || l.slug === only.slug);
  const on = links.filter(takes), ended = links.filter((l) => !takes(l));
  const withLinks = owned.filter((p) => p === only || q.data.links.some((l) => l.slug === p.slug));
  return (
    <div className="space-y-5">
      <PageHead title="Drop-offs" sub="Links that let someone send you files to print, without an account.">
        {withLinks.length > 1 && <FilterSelect label="Project" value={only?.slug ?? ""} onChange={(slug) => setParams(slug ? { project: slug } : {}, { replace: true })} options={[{ id: "", label: "Every project" }, ...withLinks.map((p) => ({ id: p.slug, label: p.name }))]} />}
        {owned.length > 0 && (
          <button className="btn-primary" onClick={() => setMaking(true)}>
            <Icon name="plus" className="h-4 w-4" />
            New link
          </button>
        )}
      </PageHead>
      {!owned.length ? (
        <Empty title="No project to drop off into" action={<Link className="btn-ghost" to="/projects">Projects</Link>}>
          A drop-off link sends files into a project you own. Start one first.
        </Empty>
      ) : (
        <>
          {on.length ? (
            <List links={on} />
          ) : (
            <Empty title={only ? `No links into ${only.name}` : "No links yet"}>Make one for a friend: they send .stl or .3mf files, pick a color and how many, and see when it's printed. They see nothing else of yours.</Empty>
          )}
          {ended.length > 0 && (
            <section aria-label="Ended">
              <button type="button" aria-expanded={off} className="mb-2 flex items-center gap-2 rounded-xl px-2 py-1.5 text-sm font-semibold text-fg-secondary hover:text-fg" onClick={() => setOff(!off)}>
                <Icon name="chevron" className={`h-4 w-4 transition-transform ${off ? "rotate-90" : ""}`} />
                {ended.length} ended or turned off
              </button>
              {off && <List links={ended} />}
            </section>
          )}
        </>
      )}
      {making && <NewLink projects={owned} first={only?.slug} onClose={() => setMaking(false)} />}
    </div>
  );
}

function useLinks() {
  const qc = useQueryClient();
  const toast = useToast();
  const refresh = () => qc.invalidateQueries({ predicate: (x) => x.queryKey.includes("dropoffs") || x.queryKey.includes("share-links") });
  const onError = (e: unknown) => toast({ text: (e as Error).message, tone: "bad" });
  const copy = async (url: string, say = "Link copied") => {
    try {
      await navigator.clipboard.writeText(url);
      toast({ text: say, tone: "good" });
    } catch {
      toast({ text: `Couldn't copy it. The link is ${url}`, tone: "bad" });
    }
  };
  const change = useMutation({
    mutationFn: ({ l, json }: { l: DropOffLink; json: { days?: number | null; on?: true }; say: string }) => api(`/api/p/${l.slug}/share-links/${l.id}`, { method: "PATCH", json }),
    onSuccess: (_r, v) => toast({ text: v.say, tone: "good" }),
    onError,
    onSettled: refresh,
  });
  const revoke = useMutation({
    mutationFn: (l: DropOffLink) => api(`/api/p/${l.slug}/share-links/${l.id}`, { method: "DELETE" }),
    onSuccess: (_r, l) => toast({ text: `${l.name}'s link is off.`, tone: "good", action: { label: "Turn back on", run: () => change.mutate({ l, json: { on: true }, say: `${l.name}'s link works again.` }) } }),
    onError,
    onSettled: refresh,
  });
  return { copy, change, revoke, refresh, onError };
}

function List({ links }: { links: DropOffLink[] }) {
  const { confirm } = useAsk();
  const { copy, change, revoke } = useLinks();
  const [ending, setEnding] = useState<DropOffLink | null>(null);
  return (
    <>
      <ul className="card divide-y divide-edge rounded-3xl px-2">
        {links.map((l) => {
          const live = takes(l);
          return (
            <li key={l.id} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-1 px-3 py-3.5 md:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)_minmax(0,1.2fr)_9rem_12rem]">
              <div className="min-w-0">
                <div className={`truncate text-[15px] font-semibold ${live ? "" : "text-fg-secondary"}`}>{l.name}</div>
                <div className="truncate text-[13px] text-fg-secondary">{l.sends && l.lastUsedAt ? `Last sent ${ago(l.lastUsedAt)}` : `Made ${ago(l.createdAt)}`}</div>
              </div>
              <Link to={`/p/${l.slug}`} className="truncate text-sm text-fg-secondary hover:text-fg hover:underline max-md:col-start-1 max-md:row-start-2">
                {l.project}
              </Link>
              <span className="text-sm max-md:col-start-1 max-md:row-start-3">{files(l)}</span>
              <span className="text-sm text-fg-secondary max-md:col-start-1 max-md:row-start-4">{l.revokedAt ? `Turned off ${long(l.revokedAt)}` : l.endsAt ? `${live ? "Ends" : "Ended"} ${long(l.endsAt)}` : "Doesn't end"}</span>
              <div className="flex items-center justify-end gap-1.5 max-md:col-start-2 max-md:row-span-4 max-md:row-start-1 max-md:self-start">
                {live ? (
                  <button className="btn-ghost" onClick={() => void copy(l.url)}>
                    <Icon name="copy" className="h-4 w-4" />
                    Copy link
                  </button>
                ) : (
                  <button className="btn-ghost" disabled={change.isPending} onClick={() => change.mutate({ l, json: { on: true, ...(l.endsAt ? { days: 30 } : {}) }, say: `${l.name}'s link works again.` })}>
                    Turn on
                  </button>
                )}
                <Menu label={`More for ${l.name}`} trigger={<Icon name="more" className="h-5 w-5" />} className="icon-btn">
                  {!l.revokedAt && <MenuItem onClick={() => window.open(l.url, "_blank", "noopener")}>See it as they do</MenuItem>}
                  {live && <MenuItem onClick={() => setEnding(l)}>Change when it ends</MenuItem>}
                  {!live && <MenuItem onClick={() => void copy(l.url)}>Copy link</MenuItem>}
                  {!l.revokedAt && (
                    <MenuItem bad onClick={async () => (await confirm({ title: `Turn off ${l.name}'s link?`, body: "It stops working at once, and they can't see how their pieces are doing any more. What they sent stays in the project.", action: "Turn off", bad: true })) && revoke.mutate(l)}>
                      Turn off
                    </MenuItem>
                  )}
                </Menu>
              </div>
            </li>
          );
        })}
      </ul>
      {ending && (
        <Dialog title={`When ${ending.name}'s link ends`} width="sm" onClose={() => setEnding(null)}>
          <div className="grid gap-2">
            {ENDS.map((e) => (
              <button
                key={e.id}
                className="btn-ghost justify-start"
                onClick={() => {
                  change.mutate({ l: ending, json: { days: e.id ? Number(e.id) : null }, say: e.id ? `It ends ${e.label.toLowerCase()}.` : "It works until you turn it off." });
                  setEnding(null);
                }}
              >
                {e.label}
              </button>
            ))}
          </div>
        </Dialog>
      )}
    </>
  );
}

function NewLink({ projects, first, onClose }: { projects: { slug: string; name: string }[]; first?: string; onClose: () => void }) {
  const { copy, refresh, onError } = useLinks();
  const [name, setName] = useState("");
  const [slug, setSlug] = useState(first ?? projects[0].slug);
  const [days, setDays] = useState("30");
  const make = useMutation({
    mutationFn: () => api<{ url: string }>(`/api/p/${slug}/share-links`, { method: "POST", json: { name: name.trim(), days: days ? Number(days) : null } }),
    onSuccess: refresh,
    onError,
  });
  if (make.data)
    return (
      <Dialog title={`${name.trim()}'s link is ready`} sub="Send it only to them: anyone who has it can send files." onClose={onClose}>
        <div className="flex gap-2">
          <input className="input min-w-0 flex-1" readOnly aria-label="The link" value={make.data.url} onFocus={(e) => e.target.select()} />
          <button className="btn-primary" autoFocus onClick={() => void copy(make.data.url).then(onClose)}>
            <Icon name="copy" className="h-4 w-4" />
            Copy link
          </button>
        </div>
      </Dialog>
    );
  return (
    <Dialog title="New drop-off link" sub="They see how their own pieces are getting on, and nothing else of yours." onClose={onClose}>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (name.trim()) make.mutate();
        }}
      >
        <div className="mb-4 divide-y divide-edge">
          <SettingRow title="Who it's for">
            <input className="input w-full sm:w-64" aria-label="Who it's for" autoFocus placeholder="A name" maxLength={40} value={name} onChange={(e) => setName(e.target.value)} />
          </SettingRow>
          <SettingRow title="Project" note="Where their files go">
            <FilterSelect setting label="Project" value={slug} onChange={setSlug} options={projects.map((p) => ({ id: p.slug, label: p.name }))} />
          </SettingRow>
          <SettingRow title="Ends">
            <FilterSelect setting label="Ends" value={days} onChange={setDays} options={ENDS} />
          </SettingRow>
        </div>
        <DialogActions>
          <button type="button" className="btn-ghost" onClick={onClose}>
            Cancel
          </button>
          <button className="btn-primary" disabled={make.isPending || !name.trim()}>
            Make link
          </button>
        </DialogActions>
      </form>
    </Dialog>
  );
}
