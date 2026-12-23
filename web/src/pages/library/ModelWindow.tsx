import { Dialog } from "../../components/dialog.tsx";
import { Icon } from "../../components/icons.tsx";
import { ModelView } from "../../components/ModelView.tsx";
import { hours, kg } from "../../lib/format.ts";
import { rawOf, sizeMm, whereFits, type LibFile, type LibPrinter } from "../../lib/library.ts";
import { Line } from "./bits.tsx";

/** A model in 3D with what it takes to print one (PARSEC-T-44.2). */
export function ModelWindow({ slug, f, printers, kits, colour, sub, picked, onPick, onClose }: { slug: string; f: Pick<LibFile, "id" | "title" | "size" | "supports" | "tpu" | "bodies" | "grams" | "hours" | "sliced">; printers?: LibPrinter[]; kits?: { id: number; name: string }[]; colour?: string; sub?: string; picked?: boolean; onPick?: () => void; onClose: () => void }) {
  const where = printers && whereFits([f], printers);
  const about = f.sliced ? "" : "about ";
  return (
    <Dialog title={f.title} label={f.title} width="xl" bare onClose={onClose}>
      <div className="grid grid-cols-1 gap-5 p-4 sm:p-5 lg:grid-cols-[minmax(0,1fr)_17rem]">
        <ModelView url={`/api/libraries/${slug}/files/${f.id}/preview.bin`} colour={colour} label={f.title} className="h-[42vh] min-h-[240px] rounded-[20px] bg-surface-viewer lg:h-[60vh] lg:max-h-[620px]" />
        <div className="flex min-w-0 flex-col">
          <div className="pr-9">
            <h2 className="break-words text-xl font-semibold leading-snug">{f.title}</h2>
            {sub && <p className="text-sm text-fg-secondary">{sub}</p>}
          </div>
          <div className="mt-3 border-t border-edge pt-2">
            <Line label="Size">{sizeMm(f.size) || "Not measured"}</Line>
            {f.grams !== undefined && <Line label="Filament">{`${about}${kg(f.grams)}`}</Line>}
            {f.hours !== undefined && <Line label="Printing">{`${about}${hours(f.hours)}`}</Line>}
            <Line label="Supports" tone={f.supports ? "text-status-warn" : ""}>{f.supports ? "Needs them" : "None"}</Line>
            {f.tpu && <Line label="Filament kind">TPU</Line>}
            {(f.bodies ?? 1) > 1 && <Line label="Pieces in the file">{f.bodies}</Line>}
            {where?.text && <Line label="Fits" tone={where.all ? "" : "text-status-warn"}>{where.text}</Line>}
            {!!kits?.length && <Line label="In kits">{kits.map((k) => k.name).join(", ")}</Line>}
          </div>
          <div className="mt-auto space-y-2.5 pt-5">
            <p className="text-[13px] text-fg-muted">Drag to turn it, scroll to zoom. The squares are 10 mm.</p>
            {onPick && (
              <button type="button" className="btn-primary w-full" onClick={onPick}>
                <Icon name="check" className="h-4 w-4" />
                {picked ? "Unpick it" : "Pick it"}
              </button>
            )}
            <a className="btn-ghost w-full" href={rawOf(slug, f.id)} download>
              <Icon name="download" className="h-4 w-4" />
              Download the STL
            </a>
          </div>
        </div>
      </div>
    </Dialog>
  );
}
