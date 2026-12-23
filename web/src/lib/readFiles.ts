import { useQueryClient } from "@tanstack/react-query";
import { useRef, useState } from "react";
import { api } from "./api.ts";
import { useToast } from "./toast.tsx";
import { uploadFile, type PickedFile } from "./upload.ts";

export interface Reading {
  phase: "upload" | "read";
  /** What's coming in, for the title. */
  name: string;
  files: number;
  sent: number;
  total: number;
}

/**
 * Sends files into a project and has them read into a draft (PARSEC-T-42.2). A file that stopped halfway carries on
 * when it's given again. `replacing`: a draft these take the place of.
 */
export function useReadFiles(base: string, onRead: (importId: number) => void) {
  const qc = useQueryClient();
  const toast = useToast();
  const [reading, setReading] = useState<Reading | null>(null);
  const [failed, setFailed] = useState<string[]>([]);
  const busy = useRef(false);

  const start = async (picked: PickedFile[], replacing: number | null = null) => {
    if (busy.current) return;
    if (!picked.length) return toast({ text: "There's no 3MF, STL, zip or CSV in that.", tone: "bad" });
    busy.current = true;
    setFailed([]);
    const total = picked.reduce((a, p) => a + p.file.size, 0);
    const sent = new Map<string, number>();
    const name = picked.length === 1 ? (picked[0].path.split("/").pop() ?? picked[0].path) : `${picked.length} files`;
    const show = (phase: Reading["phase"]) => setReading({ phase, name, files: picked.length, sent: [...sent.values()].reduce((a, b) => a + b, 0), total });
    show("upload");
    const stored: string[] = [];
    const bad: string[] = [];
    const queue = [...picked];
    // Three at a time: enough to fill the line without hashing everything at once.
    await Promise.all(
      Array.from({ length: 3 }, async () => {
        for (let f = queue.shift(); f; f = queue.shift()) {
          try {
            const r = await uploadFile(base, f, (n) => (sent.set(f!.path, n), show("upload")));
            stored.push(r.path);
          } catch (e) {
            bad.push(`${f.path}: ${(e as Error).message}`);
          }
        }
      }),
    );
    try {
      if (bad.length) return setFailed(bad);
      show("read");
      const d = await api<{ id: number }>(`${base}/imports`, { method: "POST", json: { paths: [...new Set(stored)] } });
      await qc.invalidateQueries({ queryKey: [base, "imports"] });
      onRead(d.id);
      // Only once the new ones are read: a file that can't be leaves you with what you had.
      if (replacing) {
        await api(`${base}/imports/${replacing}/discard`, { method: "POST" });
        await qc.invalidateQueries({ queryKey: [base, "imports"] });
      }
    } catch (e) {
      setFailed([(e as Error).message]);
    } finally {
      busy.current = false;
      setReading(null);
    }
  };
  return { reading, failed, start };
}
