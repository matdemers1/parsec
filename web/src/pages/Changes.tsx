import { Fragment, useEffect, useState, type ReactNode } from "react";
import { isNewTo, markSeen, RELEASES, VERSION } from "../lib/whatsNew.ts";
import { PageHead, Segmented } from "../components/ui.tsx";

/** `code` and **bold**, the only inline marks CHANGELOG.md uses. */
function inline(text: string): ReactNode[] {
  return text.split(/(`[^`]+`|\*\*[^*]+\*\*)/).map((part, i) =>
    part.startsWith("`") && part.endsWith("`") ? (
      <code key={i} className="rounded bg-surface-sunken px-1 py-0.5 font-mono text-[0.85em]">
        {part.slice(1, -1)}
      </code>
    ) : part.startsWith("**") && part.endsWith("**") ? (
      <strong key={i} className="font-semibold text-fg">
        {part.slice(2, -2)}
      </strong>
    ) : (
      <Fragment key={i}>{part}</Fragment>
    ),
  );
}

const day = (d: string) => new Date(`${d}T12:00:00`).toLocaleDateString(undefined, { day: "numeric", month: "long", year: "numeric" });

const KINDS = { New: "text-status-good", Better: "text-fg", Fixed: "text-status-warn", "Behind the scenes": "text-fg-muted" } as const;
type Kind = "All" | "New" | "Better" | "Fixed";

/** What changed in each version, newest first (PARSEC-T-46.1), from CHANGELOG.md. */
export default function Changes() {
  // What this browser had seen before opening the page: those versions get a "New to you", this visit only.
  const [seenBefore] = useState(() => {
    try {
      return localStorage.getItem("parsec.seenVersion");
    } catch {
      return VERSION;
    }
  });
  useEffect(() => markSeen(), []);
  const [kind, setKind] = useState<Kind>("All");
  const [all, setAll] = useState(false);
  const fits = RELEASES.map((r) => ({ ...r, sections: r.sections.filter((s) => kind === "All" || s.title === kind) })).filter((r) => r.sections.length || (kind === "All" && r.note));
  const shown = all ? fits : fits.slice(0, 5);
  return (
    <div className="space-y-5">
      <PageHead title="What's new" sub={`You're on ${VERSION}.`} />
      <Segmented label="Show" value={kind} onChange={setKind} options={(["All", "New", "Better", "Fixed"] as const).map((id) => ({ id, label: id }))} />
      <div className="card divide-y divide-edge">
        {shown.map((r) => (
          <section key={r.version} aria-labelledby={`v${r.version}`} className="grid grid-cols-1 gap-x-8 gap-y-4 px-6 py-6 md:grid-cols-[9rem_minmax(0,1fr)]">
            <div className="space-y-0.5">
              <h2 id={`v${r.version}`} className="text-lg font-semibold tabular">
                {r.version}
              </h2>
              <p className="text-[13px] text-fg-secondary">{day(r.date)}</p>
              {seenBefore && isNewTo(r.version, seenBefore) && <p className="text-[13px] font-semibold text-status-good">New to you</p>}
            </div>
            <div className="max-w-3xl space-y-4">
              {r.note && kind === "All" && <p className="text-[15px] text-fg-secondary">{inline(r.note)}</p>}
              {r.sections.map((s) => (
                <div key={s.title} className="grid grid-cols-1 gap-x-4 gap-y-1.5 sm:grid-cols-[4.5rem_minmax(0,1fr)]">
                  <h3 className={`text-[13px] font-semibold leading-6 ${KINDS[s.title as keyof typeof KINDS] ?? ""}`}>{s.title === "Behind the scenes" ? "Behind" : s.title}</h3>
                  <ul className="space-y-2 text-[15px] leading-6">
                    {s.items.map((item, i) => (
                      <li key={i}>{inline(item)}</li>
                    ))}
                  </ul>
                </div>
              ))}
            </div>
          </section>
        ))}
      </div>
      {fits.length > shown.length && (
        <button className="btn-quiet" onClick={() => setAll(true)}>
          Older versions
        </button>
      )}
    </div>
  );
}
