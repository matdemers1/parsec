import { api, ApiError } from "./api.ts";

/**
 * Resumable uploads (PARSEC-T-6.2). Each file is hashed in the browser so the server can say "already have it", then
 * sent in chunks at explicit offsets; after a reload, picking the same files again resumes each from where the
 * server says it stopped.
 */

export interface PickedFile {
  file: File;
  /** Path inside the dropped or chosen folder, e.g. "Segment 3/wall_x4.stl". */
  path: string;
}

export const ACCEPT = /\.(stl|3mf|zip|csv)$/i;
const HASH_LIMIT = 512 * 1024 * 1024;

async function sha256(file: File): Promise<string | undefined> {
  if (file.size > HASH_LIMIT || !crypto.subtle) return undefined;
  const d = await crypto.subtle.digest("SHA-256", await file.arrayBuffer());
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

export async function uploadFile(
  base: string,
  f: PickedFile,
  onProgress: (sent: number) => void,
  signal?: AbortSignal,
  /** Extra headers on starting the upload: a drop-off link's human pass (PARSEC-P-18). */
  headers?: Record<string, string>,
): Promise<{ path: string; duplicate: boolean }> {
  const hash = await sha256(f.file);
  const s = await api<{ id?: string; received?: number; duplicate?: { path: string }; chunk: number }>(`${base}/uploads`, {
    method: "POST",
    json: { name: f.path, size: f.file.size, ...(hash ? { sha256: hash } : {}) },
    headers,
  });
  if (s.duplicate) {
    onProgress(f.file.size);
    return { path: s.duplicate.path, duplicate: true };
  }
  let at = s.received ?? 0;
  onProgress(at);
  while (at < f.file.size) {
    if (signal?.aborted) throw new DOMException("stopped", "AbortError");
    const chunk = f.file.slice(at, Math.min(at + s.chunk, f.file.size));
    const res = await fetch(`${base}/uploads/${s.id}?offset=${at}`, { method: "PUT", body: chunk, credentials: "same-origin", headers: { "Content-Type": "application/octet-stream" }, signal });
    const body = (await res.json().catch(() => ({}))) as { received?: number; error?: string; requestId?: string };
    if (res.status === 409 && typeof body.received === "number") at = body.received;
    else if (!res.ok) throw new ApiError(res.status, body.error ?? res.statusText, body.requestId ?? res.headers.get("x-request-id") ?? undefined);
    else at = body.received!;
    onProgress(at);
  }
  const done = await api<{ path: string; duplicate: boolean }>(`${base}/uploads/${s.id}/complete`, { method: "POST" });
  return done;
}

/** Files from a drop, walking folders (Chrome, Safari and Firefox all support webkitGetAsEntry). */
export async function filesFromDrop(dt: DataTransfer): Promise<PickedFile[]> {
  const out: PickedFile[] = [];
  const walk = async (entry: FileSystemEntry, prefix: string): Promise<void> => {
    if (entry.isFile) {
      const file = await new Promise<File>((res, rej) => (entry as FileSystemFileEntry).file(res, rej));
      out.push({ file, path: prefix + file.name });
    } else if (entry.isDirectory) {
      const reader = (entry as FileSystemDirectoryEntry).createReader();
      for (;;) {
        const batch = await new Promise<FileSystemEntry[]>((res, rej) => reader.readEntries(res, rej));
        if (!batch.length) break;
        for (const e of batch) await walk(e, `${prefix}${entry.name}/`);
      }
    }
  };
  const entries = [...dt.items].map((i) => i.webkitGetAsEntry?.()).filter((e): e is FileSystemEntry => !!e);
  if (entries.length) for (const e of entries) await walk(e, "");
  else for (const file of [...dt.files]) out.push({ file, path: file.name });
  return out.filter((f) => ACCEPT.test(f.path) && !f.path.split("/").some((p) => p.startsWith(".") || p === "__MACOSX"));
}

/** Files from an <input>, keeping folder paths when it's a folder picker. */
export function filesFromInput(list: FileList): PickedFile[] {
  return [...list]
    .map((file) => ({ file, path: (file as File & { webkitRelativePath?: string }).webkitRelativePath || file.name }))
    .filter((f) => ACCEPT.test(f.path) && !f.path.split("/").some((p) => p.startsWith(".")));
}
