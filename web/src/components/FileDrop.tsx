import { useRef, useState, type DragEvent, type ReactNode } from "react";
import type { Reading } from "../lib/readFiles.ts";
import { filesFromDrop, filesFromInput, type PickedFile } from "../lib/upload.ts";
import { Bar } from "./bits.tsx";
import { Icon } from "./icons.tsx";

const ACCEPT = ".3mf,.stl,.zip,.csv";

/** The big place to drop files, with buttons for people who'd rather pick them (PARSEC-T-42.2). */
export function FileDrop({ title, children, onFiles }: { title: string; children: ReactNode; onFiles: (files: PickedFile[]) => void }) {
  const [over, setOver] = useState(false);
  const files = useRef<HTMLInputElement>(null);
  const folder = useRef<HTMLInputElement>(null);
  const picked = (el: HTMLInputElement) => {
    if (el.files?.length) onFiles(filesFromInput(el.files));
    el.value = "";
  };
  return (
    <div
      onDragOver={(e) => (e.preventDefault(), setOver(true))}
      onDragLeave={(e) => !e.currentTarget.contains(e.relatedTarget as Node | null) && setOver(false)}
      onDrop={async (e: DragEvent) => {
        e.preventDefault();
        setOver(false);
        onFiles(await filesFromDrop(e.dataTransfer));
      }}
      className={`flex min-h-[300px] flex-col items-center justify-center rounded-[28px] border-2 border-dashed px-5 py-10 text-center lg:min-h-[350px] ${over ? "border-accent-teal bg-accent-teal/5" : "border-edge-strong bg-surface-raised"}`}
    >
      <span className="grid h-[72px] w-[72px] place-items-center rounded-[20px] bg-surface-control">
        <Icon name="import" className="h-8 w-8" />
      </span>
      <h2 className="mt-5 text-2xl font-semibold sm:text-[30px]">{title}</h2>
      <p className="mt-2.5 max-w-xl text-[15px] text-fg-secondary sm:text-base">{children}</p>
      <div className="mt-6 flex flex-wrap justify-center gap-2.5">
        <button type="button" className="btn-primary" onClick={() => files.current?.click()}>
          Choose files
        </button>
        <button type="button" className="btn-ghost" onClick={() => folder.current?.click()}>
          Choose a folder
        </button>
      </div>
      <input ref={files} type="file" className="hidden" aria-label="Files to add" multiple accept={ACCEPT} onChange={(e) => picked(e.target)} />
      <input ref={folder} type="file" className="hidden" aria-label="A folder to add" multiple {...({ webkitdirectory: "" } as object)} onChange={(e) => picked(e.target)} />
    </div>
  );
}

/** A button that picks other files instead. */
export function PickFiles({ children, className = "btn-ghost", onFiles, disabled }: { children: ReactNode; className?: string; onFiles: (files: PickedFile[]) => void; disabled?: boolean }) {
  const files = useRef<HTMLInputElement>(null);
  return (
    <>
      <button type="button" className={className} disabled={disabled} onClick={() => files.current?.click()}>
        {children}
      </button>
      <input
        ref={files}
        type="file"
        className="hidden"
        aria-label="Files to use instead"
        multiple
        accept={ACCEPT}
        onChange={(e) => {
          if (e.target.files?.length) onFiles(filesFromInput(e.target.files));
          e.target.value = "";
        }}
      />
    </>
  );
}

const size = (bytes: number) => (bytes < 1e6 ? `${Math.max(1, Math.round(bytes / 1000))} KB` : `${(bytes / 1e6).toFixed(bytes < 1e7 ? 1 : 0)} MB`);

/** While files go up and are read. */
export function ReadingCard({ reading: r }: { reading: Reading }) {
  const up = r.phase === "upload";
  return (
    <div className="space-y-4" role="status">
      <div className="flex min-h-[300px] flex-col justify-center rounded-[28px] bg-surface-raised px-6 py-10 sm:px-14 lg:min-h-[430px] lg:px-28">
        <h2 className="break-words text-2xl font-semibold sm:text-[30px]">
          {up ? "Uploading" : "Reading"} {r.name}
        </h2>
        <p className="mt-2.5 text-base text-fg-secondary">{up ? "Then its pieces are found, with their colours and which plate each one was on." : "Finding the pieces, their colours and which plate each one was on."}</p>
        <Bar value={up ? r.sent : 1} of={up ? Math.max(1, r.total) : 1} className={`mt-7 h-2.5 ${up ? "" : "animate-pulse"}`} />
        <div className="mt-3 flex flex-wrap justify-between gap-x-6 gap-y-1 text-sm text-fg-secondary">
          {up ? (
            <span className="tabular">
              {size(r.sent)} of {size(r.total)}
            </span>
          ) : (
            <span className="flex items-center gap-2">
              <Icon name="check" className="h-4 w-4 text-status-good" />
              Uploaded, {size(r.total)}
            </span>
          )}
          {!up && <span>A big file takes up to a minute</span>}
        </div>
      </div>
      <p className="px-1 text-sm text-fg-muted">Keep this page open. If it reloads while uploading, drop the same file again and it carries on where it stopped.</p>
    </div>
  );
}

/** What went wrong with files that didn't make it. */
export function FilesFailed({ failed }: { failed: string[] }) {
  if (!failed.length) return null;
  return (
    <div role="alert" className="flex gap-3.5 rounded-[18px] bg-status-bad/10 px-5 py-4">
      <Icon name="alert" className="mt-0.5 h-5 w-5 shrink-0 text-status-bad" />
      <div className="min-w-0 text-sm">
        <div className="text-[15px] font-semibold">{failed.length === 1 ? "That didn't work" : `${failed.length} files didn't make it`}</div>
        <ul className="mt-1 max-h-40 space-y-1 overflow-y-auto text-fg-secondary">
          {failed.map((f) => (
            <li key={f} className="break-words">
              {f}
            </li>
          ))}
        </ul>
        <p className="mt-1.5 text-fg-secondary">Drop them again to have another go. What was sent isn't sent twice.</p>
      </div>
    </div>
  );
}

/** One of the other ways to begin: a picture or an icon, a name and a line about it. */
export const OTHER_WAY = "flex w-full items-center gap-3.5 rounded-[20px] bg-surface-raised px-4 py-3.5 text-left hover:bg-surface-control";
export function OtherWay({ icon, title, sub }: { icon: Parameters<typeof Icon>[0]["name"]; title: string; sub: string }) {
  return (
    <>
      <span className="grid h-12 w-12 shrink-0 place-items-center rounded-[13px] bg-surface-control">
        <Icon name={icon} className="h-5 w-5 text-fg-secondary" />
      </span>
      <span className="min-w-0">
        <span className="block truncate text-[15px] font-semibold">{title}</span>
        <span className="block text-[13px] text-fg-secondary">{sub}</span>
      </span>
    </>
  );
}
