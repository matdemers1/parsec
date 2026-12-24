import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useMemo, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { Swatch } from "../../components/bits.tsx";
import { useAsk } from "../../components/dialog.tsx";
import { Icon } from "../../components/icons.tsx";
import { OwnColour } from "../../components/OwnColour.tsx";
import { Scanner, type Read } from "../../components/Scanner.tsx";
import { Line } from "../../components/sentence.tsx";
import { Spool } from "../../components/Spool.tsx";
import { PageHead } from "../../components/ui.tsx";
import { api, type KnownBarcode, type Shelf } from "../../lib/api.ts";
import { BRAND } from "../../lib/brand.ts";
import { useFilamentColours, type FilamentColour } from "../../lib/filaments.ts";
import { kg } from "../../lib/format.ts";
import { spoolsOf, useShelfActs } from "../../lib/shelf.ts";
import { useToast } from "../../lib/toast.tsx";
import { FilamentWords, PickWord, SizeWord } from "./pick.tsx";

const CARD = "min-w-0 rounded-[22px] bg-surface-raised p-6 max-sm:p-5";
interface Scan {
  text: string;
  format: string;
  known: KnownBarcode | null;
  spoolId: number | null;
  /** A gradient or multi-color filament on the built-in list, by name: the shelf has no color for it. */
  blend?: string;
  grams?: number;
  /** What the built-in list said, when that was wrong. */
  wrong?: KnownBarcode;
}

/** Add spools (PARSEC-T-43.4): scan the box, or say what it is. A new barcode asks once what's in the box. */
export function AddSpools({ shelf }: { shelf: Shelf }) {
  const [params] = useSearchParams();
  const colours = useFilamentColours();
  const have = useMemo(() => new Set(shelf.filaments.filter((f) => f.spools > 0).map((f) => f.code)), [shelf.filaments]);
  const [scan, setScan] = useState<Scan | null>(null);
  const [round, setRound] = useState(0);
  const again = () => (setScan(null), setRound(round + 1));
  const list = colours.data;
  if (scan && !scan.known && list) return <UnknownBox scan={scan} list={list} have={have} onDone={again} />;
  return (
    <div className="space-y-6">
      <PageHead title="Add spools" sub="Scan the box, or say what it is." back={{ to: "/filament", label: "Filament" }} />
      <div className="grid grid-cols-1 items-start gap-5 lg:grid-cols-2">
        <section className={CARD} aria-labelledby="scan-h">
          <h2 id="scan-h" className="text-xl font-semibold">
            Scan the barcode
          </h2>
          <p className="mb-5 mt-1 text-sm text-fg-secondary coarse:hidden">Use a scanner plugged into this computer, type the number, or pick a photo.</p>
          <p className="mb-5 mt-1 hidden text-sm text-fg-secondary coarse:block">Point the camera at the one on the box.</p>
          {scan?.known && scan.spoolId !== null && <Added scan={scan} list={list ?? []} onUndo={again} onWrong={() => setScan({ ...scan, known: null, spoolId: null, wrong: scan.known! })} />}
          <ScanField key={round} start={params.has("scan") && !scan && matchMedia("(pointer: coarse)").matches} onScan={(s) => (setScan(s), s.known && setRound(round + 1))} />
          <p className="mt-6 text-sm text-fg-muted coarse:hidden">Easier on your phone: open Filament there and point the camera at the box.</p>
        </section>
        {list && list.length > 0 ? <ByHand key={params.get("code") ?? ""} list={list} have={have} first={params.get("code")} /> : <section className={`${CARD} min-h-60`} aria-busy />}
        <Barcodes barcodes={shelf.barcodes} />
        <Own list={(list ?? []).filter((c) => c.mine)} />
      </div>
    </div>
  );
}

function ScanField({ onScan, start }: { onScan: (s: Scan) => void; start: boolean }) {
  const qc = useQueryClient();
  const toast = useToast();
  const [n, setN] = useState(0);
  const look = useMutation({
    mutationFn: async (r: Read) => ({ ...(await api<Omit<Scan, "format">>("/api/shelf/scan", { method: "POST", json: { text: r.text } })), format: r.format }),
    onSuccess: (s) => {
      if (s.known) void qc.invalidateQueries();
      navigator.vibrate?.(60);
      onScan(s);
    },
    onError: (e) => (toast({ text: (e as Error).message, tone: "bad" }), setN(n + 1)),
  });
  return <Scanner key={n} start={start} onRead={(r) => look.mutate(r)} />;
}

/** "Bambu ABS Blue, 1.0 kg": the line as well as the color, or a wrong one on the list is easy to miss. */
const boxOf = (k: KnownBarcode, list: FilamentColour[]) => [list.find((c) => c.code === k.code)?.line, `${k.name}, ${kg(k.grams)}`].filter(Boolean).join(" ");

/** The spool a known barcode just added. */
function Added({ scan, list, onUndo, onWrong }: { scan: Scan; list: FilamentColour[]; onUndo: () => void; onWrong: () => void }) {
  const a = useShelfActs();
  const k = scan.known!;
  return (
    <div className="mb-4 flex items-center gap-3.5 rounded-2xl bg-surface-sunken p-3.5 max-sm:flex-wrap" role="status">
      <Spool hex={k.hex} size={56} left={1} />
      <div className="min-w-0 flex-1">
        <div className="text-[13px] font-medium text-status-good">Added to your shelf</div>
        <div className="text-[15px] font-semibold">{boxOf(k, list)}</div>
        <div className="text-[13px] text-fg-secondary">Spool {scan.spoolId}. Scan the next one when you're ready.</div>
      </div>
      <div className="flex shrink-0 gap-2 max-sm:w-full sm:flex-col">
        <button type="button" className="btn-ghost btn-sm" disabled={a.remove.isPending} onClick={() => a.remove.mutate(scan.spoolId!, { onSuccess: onUndo })}>
          Undo
        </button>
        {k.builtIn && (
          <button type="button" className="btn-ghost btn-sm" disabled={a.remove.isPending} onClick={() => a.remove.mutate(scan.spoolId!, { onSuccess: onWrong })}>
            Wrong filament
          </button>
        )}
      </div>
    </div>
  );
}

/** Where the words start: something you have, a plain PLA if you can. */
const usual = (list: FilamentColour[], have: Set<string>) => list.find((c) => c.material === "pla-basic" && have.has(c.code)) ?? list.find((c) => have.has(c.code)) ?? list.find((c) => c.material === "pla-basic") ?? list[0];

function ByHand({ list, have, first }: { list: FilamentColour[]; have: Set<string>; first: string | null }) {
  const a = useShelfActs();
  const [code, setCode] = useState(() => (list.find((c) => c.code === first) ?? usual(list, have)).code);
  const [n, setN] = useState(1);
  const [grams, setGrams] = useState(1000);
  const [open, setOpen] = useState(false);
  const [own, setOwn] = useState(false);
  const now = list.find((c) => c.code === code) ?? list[0];
  return (
    <section className={CARD} aria-labelledby="hand-h">
      <h2 id="hand-h" className="text-xl font-semibold">
        Or say what it is
      </h2>
      <p className="mt-1 text-sm text-fg-secondary">Press any word to change it.</p>
      <div className="mb-6 mt-4">
        <Line>
          Add <PickWord label="How many" value={String(n)} choices={Array.from({ length: 20 }, (_, i) => ({ id: String(i + 1), label: String(i + 1) }))} onPick={(v) => setN(Number(v))} /> {n === 1 ? "spool" : "spools"} of{" "}
          <FilamentWords list={list} value={code} have={have} onChange={setCode} onOwn={() => setOwn(true)} />{" "}
          <span className="whitespace-nowrap">
            <SizeWord value={grams} onChange={setGrams} />
            {n > 1 && " each"},
          </span>{" "}
          <PickWord
            label="Sealed or open"
            value={open ? "open" : "sealed"}
            choices={[
              { id: "sealed", label: "still sealed" },
              { id: "open", label: "already open" },
            ]}
            onPick={(v) => setOpen(v === "open")}
          />
          .
        </Line>
      </div>
      <div className="flex flex-wrap gap-2.5">
        <button type="button" className="btn-primary" disabled={a.add.isPending} onClick={() => a.add.mutate({ code: now.code, grams, count: n, open, name: `${now.name} ${now.line}` })}>
          <Icon name="plus" className="h-4 w-4" />
          Add to the shelf
        </button>
        <button type="button" className="btn-ghost" onClick={() => setOwn(true)}>
          It's not in the list
        </button>
      </div>
      {own && <OwnColour onClose={() => setOwn(false)} onDone={(c) => setCode(c.code)} />}
    </section>
  );
}

const asks = (s: Scan, list: FilamentColour[]) =>
  s.wrong
    ? `${BRAND.name}'s list says ${boxOf(s.wrong, list)}. Say what it really is and it goes by you from now on.`
    : s.blend
      ? `It's ${s.blend}. The shelf has no color for blends, so say which one to count it as, or add your own.`
      : `${BRAND.name} hasn't seen this barcode before. Tell it once and it remembers.`;

/** A barcode nobody has said anything about yet, or one the built-in list got wrong. */
function UnknownBox({ scan, list, have, onDone }: { scan: Scan; list: FilamentColour[]; have: Set<string>; onDone: () => void }) {
  const qc = useQueryClient();
  const toast = useToast();
  const [code, setCode] = useState(() => (list.find((c) => c.code === scan.wrong?.code) ?? usual(list, have)).code);
  const [grams, setGrams] = useState(scan.wrong?.grams ?? scan.grams ?? 1000);
  const [own, setOwn] = useState(false);
  const learn = useMutation({
    mutationFn: () => api("/api/shelf/barcodes", { method: "POST", json: { text: scan.text, format: scan.format === "typed" ? "" : scan.format, code, grams } }),
    onSuccess: () => {
      void qc.invalidateQueries();
      toast({ text: "Spool added. The next box like it is one scan.", tone: "good" }, 4000);
      onDone();
    },
    onError: (e) => toast({ text: (e as Error).message, tone: "bad" }),
  });
  return (
    <div className="max-w-2xl space-y-6">
      <PageHead title="What's in this box?" sub={asks(scan, list)} back={{ to: "/filament", label: "Filament" }} />
      <section className={CARD}>
        <Line>
          It's <FilamentWords list={list} value={code} have={have} onChange={setCode} onOwn={() => setOwn(true)} />{" "}
          <span className="whitespace-nowrap">
            <SizeWord value={grams} onChange={setGrams} />.
          </span>
        </Line>
        <p className="mt-4 break-all text-sm text-fg-muted">
          Barcode {scan.text}
          {scan.format && scan.format !== "typed" && `, ${scan.format}`}
        </p>
      </section>
      <div className="flex flex-wrap gap-2.5 max-sm:flex-col">
        <button type="button" className="btn-primary btn-lg" disabled={learn.isPending} onClick={() => learn.mutate()}>
          Remember it and add the spool
        </button>
        <button type="button" className="btn-ghost btn-lg" onClick={onDone}>
          Skip this one
        </button>
      </div>
      {own && <OwnColour onClose={() => setOwn(false)} onDone={(c) => setCode(c.code)} />}
    </div>
  );
}

function List({ title, empty, n, children }: { title: string; empty: string; n: number; children: React.ReactNode }) {
  return (
    <section aria-label={title}>
      <h2 className="px-1 pb-3 text-[17px] font-semibold">{title}</h2>
      <div className="rounded-[20px] bg-surface-raised px-5 py-3">
        {n === 0 && <p className="py-2 text-sm text-fg-secondary">{empty}</p>}
        {children}
      </div>
    </section>
  );
}

const SMALL = "shrink-0 text-[13px] font-semibold text-fg-secondary hover:text-fg disabled:opacity-50";

function Barcodes({ barcodes }: { barcodes: KnownBarcode[] }) {
  const a = useShelfActs();
  const { confirm } = useAsk();
  return (
    <List title="Barcodes you've named" n={barcodes.length} empty={`${BRAND.name} already knows most Bambu boxes. When it doesn't know one, you say what it is once, and after that one scan adds the spool.`}>
      <ul>
        {barcodes.map((b) => (
          <li key={b.text} className="flex items-center gap-3.5 py-2.5">
            <Spool hex={b.hex} size={34} left={1} />
            <div className="min-w-0 flex-1">
              <div className="truncate text-[15px] font-semibold">
                {b.name}, {kg(b.grams)}
              </div>
              <div className="truncate text-[13px] text-fg-secondary">
                {b.text}, {b.spools ? `${spoolsOf(b.spools)} added with it` : "none added yet"}
              </div>
            </div>
            <button type="button" className={SMALL} disabled={a.forget.isPending} onClick={async () => (await confirm({ title: "Forget this barcode?", body: `${BRAND.name} goes back to its own list for ${b.text}, and asks if it isn't there. The spools it added stay.`, action: "Forget it", bad: true })) && a.forget.mutate(b.text)}>
              Forget
            </button>
          </li>
        ))}
      </ul>
    </List>
  );
}

function Own({ list }: { list: FilamentColour[] }) {
  const qc = useQueryClient();
  const toast = useToast();
  const { confirm } = useAsk();
  const [edit, setEdit] = useState<FilamentColour | "new" | null>(null);
  const [all, setAll] = useState(false);
  const remove = useMutation({
    mutationFn: (c: FilamentColour) => api(`/api/filament-colours/${encodeURIComponent(c.code)}`, { method: "DELETE" }),
    onSuccess: (_r, c) => (void qc.invalidateQueries(), toast({ text: `${c.name} removed`, tone: "good" }, 3000)),
    onError: (e) => toast({ text: (e as Error).message, tone: "bad" }),
  });
  const shown = all ? list : list.slice(0, 8);
  return (
    <List title="Colors you added yourself" n={list.length} empty="For filament that isn't in the list, from any maker.">
      <ul>
        {shown.map((c) => (
          <li key={c.code} className="flex items-center gap-3.5 py-2.5">
            <Swatch hex={c.hex} size="h-[30px] w-[30px] !rounded-lg" />
            <div className="min-w-0 flex-1">
              <div className="truncate text-[15px] font-semibold">
                {c.name} {c.line}
              </div>
              <div className="truncate text-[13px] text-fg-secondary">
                {c.maker}, {c.costPerKg !== null ? `$${c.costPerKg.toFixed(2)} a kilogram` : "no price yet"}
              </div>
            </div>
            <button type="button" className={SMALL} onClick={() => setEdit(c)}>
              Edit
            </button>
            <button type="button" className={SMALL} disabled={remove.isPending} onClick={async () => (await confirm({ title: `Remove ${c.name}?`, body: "Only a color nothing uses can go: no spools, no parts and no barcodes.", action: "Remove it", bad: true })) && remove.mutate(c)}>
              Remove
            </button>
          </li>
        ))}
      </ul>
      {shown.length < list.length && (
        <button type="button" className="btn-quiet btn-sm" onClick={() => setAll(true)}>
          All {list.length}
        </button>
      )}
      <button type="button" className="btn-ghost btn-sm my-2" onClick={() => setEdit("new")}>
        <Icon name="plus" className="h-4 w-4" />
        Add a color
      </button>
      {edit && <OwnColour colour={edit === "new" ? undefined : edit} onClose={() => setEdit(null)} />}
    </List>
  );
}
