import type { ModelSource } from "../lib/draft.ts";

/** Whose model it is, with a link to its page. */
export function SourceLine({ source }: { source: ModelSource }) {
  let host = source.url;
  try {
    host = new URL(source.url).hostname.replace(/^www\./, "");
  } catch {
    // Kept as given.
  }
  return (
    <p className="text-sm">
      <a className="link" href={source.url} target="_blank" rel="noreferrer noopener">
        {source.title || host}
      </a>
      <span className="text-fg-secondary">{[source.designer && ` by ${source.designer}`, source.license && `, ${source.license}`, source.title && `, ${host}`].filter(Boolean).join("")}</span>
    </p>
  );
}
