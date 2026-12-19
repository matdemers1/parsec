import { Fragment, useEffect, useState, type ReactNode } from "react";
import { isNewTo, markSeen, RELEASES, VERSION } from "../lib/whatsNew.ts";
import { BRAND } from "../lib/brand.ts";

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

export default function Changes() {
  // What this browser had seen before opening the page: those versions get a "New" mark, this visit only.
  const [seenBefore] = useState(() => {
    try {
      return localStorage.getItem("parsec.seenVersion");
    } catch {
      return VERSION;
    }
  });
  useEffect(() => markSeen(), []);
  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <header className="space-y-1">
        <h1 className="text-2xl font-semibold tracking-tight">What's new</h1>
        <p className="text-sm text-fg-muted">
          You're on {BRAND.name} <span className="font-mono text-fg">{VERSION}</span>. Newest changes first.
        </p>
      </header>
      {RELEASES.map((r) => (
        <section key={r.version} className="card space-y-4 p-5" aria-labelledby={`v${r.version}`}>
          <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
            <h2 id={`v${r.version}`} className="font-mono text-lg font-semibold">
              {r.version}
            </h2>
            <span className="text-sm text-fg-muted">{day(r.date)}</span>
            {r.version === VERSION && <span className="chip border-accent-teal/50 text-accent-teal">This version</span>}
            {seenBefore && isNewTo(r.version, seenBefore) && <span className="chip border-accent-ginger/50 text-accent-ginger">New to you</span>}
          </div>
          {r.note && <p className="text-sm text-fg-secondary">{inline(r.note)}</p>}
          {r.sections.map((s) => (
            <div key={s.title} className="space-y-1.5">
              <h3 className="label">{s.title}</h3>
              <ul className="list-disc space-y-1.5 pl-5 text-sm text-fg-secondary marker:text-fg-muted">
                {s.items.map((item, i) => (
                  <li key={i}>{inline(item)}</li>
                ))}
              </ul>
            </div>
          ))}
        </section>
      ))}
    </div>
  );
}
