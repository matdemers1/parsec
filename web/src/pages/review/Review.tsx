import { useState, type ReactNode } from "react";
import { useSearchParams } from "react-router-dom";
import { Loading } from "../../components/bits.tsx";
import { FilesFailed, PickFiles } from "../../components/FileDrop.tsx";
import { Icon } from "../../components/icons.tsx";
import { Menu, MenuItem } from "../../components/dialog.tsx";
import { PageHead, Tabs } from "../../components/ui.tsx";
import { useDraft, useDraftPlan, useFilaments, useFileColours, type Draft, type DraftPlan } from "../../lib/draft.ts";
import { hours, int, kg, pieces } from "../../lib/format.ts";
import { useProject } from "../../lib/project.tsx";
import { daysUntil, shortWhen, useWide } from "../../lib/road.ts";
import type { PickedFile } from "../../lib/upload.ts";
import { FilamentTab } from "./FilamentTab.tsx";
import { PiecesTab } from "./PiecesTab.tsx";
import { PlatesTab } from "./PlatesTab.tsx";
import { AddSentence, NewSentence } from "./Sentence.tsx";

type Tab = "filament" | "pieces" | "plates";

/**
 * Looking over files before they go in (PARSEC-T-42.2, PARSEC-T-42.3): a new project's, or more for one that exists
 * (`adding`). What's in the file, what it prints as and when it would be done, with everything changeable. Nothing here
 * prints, or touches another plate, until the button at the top.
 */
export function Review({ importId, back, adding, failed, busy, onThrowAway, onOtherFile, onDone }: { importId: number; back: ReactNode; adding?: boolean; failed: string[]; busy: boolean; onThrowAway: () => void; onOtherFile: (files: PickedFile[]) => void; onDone: () => void }) {
  const { info } = useProject();
  const wide = useWide();
  const draft = useDraft(importId);
  const plan = useDraftPlan(importId);
  const filaments = useFilaments();
  const colours = useFileColours(draft.data, filaments);
  const [params, setParams] = useSearchParams();
  const at = params.get("tab");
  const tab: Tab = at === "pieces" || at === "plates" ? at : "filament";
  const go = (t: Tab, more: Record<string, string> = {}) => setParams({ ...(t === "filament" ? {} : { tab: t }), ...more }, { replace: true });
  if (!draft.data || !info) return <Loading q={draft} what="the file" />;
  const d = draft.data;
  const p = plan.data;
  const count = d.parts.reduce((a, x) => a + x.qty, 0);
  const plates = p?.plates.filter((x) => x.added) ?? [];
  const label = (name: string, n: number | null) => (wide && n !== null ? `${name} ${int(n)}` : name);
  const other = (
    <PickFiles className={wide ? "btn-ghost" : "btn-ghost w-full"} onFiles={onOtherFile} disabled={busy}>
      <Icon name="import" className="h-4 w-4" />
      Use another file
    </PickFiles>
  );
  return (
    <div className="space-y-5">
      {back}
      <PageHead title={!adding ? info.name : count ? `Add ${pieces(count)} to ${info.name}` : `Nothing to add to ${info.name}`} sub={adding ? "Nothing changes until you add them." : "Not created yet. Only you can see it, and nothing prints."}>
        {wide ? (
          <>
            <button className="btn-quiet" disabled={busy} onClick={onThrowAway}>
              Throw away
            </button>
            {other}
          </>
        ) : (
          <Menu label="More" className="btn-ghost" trigger={<Icon name="more" className="h-5 w-5" />}>
            <MenuItem onClick={onThrowAway}>Throw away</MenuItem>
          </Menu>
        )}
        <button className="btn-primary" disabled={busy || !d.parts.length} onClick={onDone}>
          {busy ? "One moment" : adding ? "Add to project" : "Create project"}
        </button>
      </PageHead>
      <FilesFailed failed={failed} />
      <section className={`card !rounded-[28px] px-5 py-5 sm:px-7 ${adding && !count ? "hidden" : ""}`}>
        {adding ? <AddSentence draft={d} /> : <NewSentence draft={d} />}
        <Facts draft={d} plan={p} adding={adding} />
      </section>
      <Notices draft={d} plan={p} onSeeBig={() => go("pieces", { show: "big" })} />
      {d.parts.length === 0 ? (
        <>
          <p className="pt-2 text-sm text-fg-secondary">{d.warnings.length ? "There's nothing in these files to print." : "You left every piece out."} Use another file, or throw this away.</p>
          <FileNotes draft={d} />
        </>
      ) : (
        <>
          <Tabs
            label="What to look over"
            value={tab}
            onChange={(t) => go(t)}
            tabs={[
              { id: "filament", label: label("Filament", new Set(d.parts.flatMap((x) => x.palette?.map((f) => f.code) ?? [x.filament])).size) },
              { id: "pieces", label: label("Pieces", count) },
              { id: "plates", label: label("Plates", p ? plates.length : null) },
            ]}
          />
          {tab === "filament" && <FilamentTab draft={d} plan={p} colours={colours} filaments={filaments} onPieces={(colour) => go("pieces", { colour })} />}
          {tab === "pieces" && <PiecesTab draft={d} plan={p} colours={colours} filaments={filaments} />}
          {tab === "plates" && (p ? <PlatesTab draft={d} plan={p} adding={adding} /> : <Loading q={plan} what="the plates" />)}
          <FileNotes draft={d} />
        </>
      )}
      {!wide && <div>{other}</div>}
    </div>
  );
}

// ---------- the facts ----------

const Fact = ({ label, children, tone }: { label: string; children: ReactNode; tone?: string }) => (
  <div>
    <dt className="text-[13px] text-fg-muted sm:text-sm">{label}</dt>
    <dd className={`mt-0.5 text-lg font-semibold tabular sm:text-[22px] ${tone ?? ""}`}>{children}</dd>
  </div>
);

/** "Tue 10:30 PM", "in about 7 weeks". */
function doneBy(at: string) {
  const n = daysUntil(at);
  if (n < 7) return shortWhen(at);
  if (n < 21) return `in about ${n} days`;
  if (n < 100) return `in about ${Math.round(n / 7)} weeks`;
  return `in about ${Math.round(n / 30.4)} months`;
}

function later(from: string, to: string): string {
  const h = (Date.parse(to) - Date.parse(from)) / 3600_000;
  if (h < 0.1) return "No later";
  return h < 48 ? hours(h) : `${Math.round(h / 24)} days`;
}

function Facts({ draft, plan: p, adding }: { draft: Draft; plan?: DraftPlan; adding?: boolean }) {
  const { info } = useProject();
  if (!draft.parts.length) return null;
  if (!p)
    return (
      <p data-panel="" className="wait mt-4 border-t border-edge pt-4 text-sm text-fg-secondary" role="status">
        Working out its plates and when it would be done
      </p>
    );
  const mine = p.plates.filter((x) => x.added);
  const big = p.tooBig.length;
  const grams = p.filaments.reduce((a, f) => a + f.grams, 0);
  const late = p.finish && info?.dueDate ? daysUntil(p.finish) > daysUntil(info.dueDate) : false;
  const none = !mine.length;
  return (
    <div className="mt-4 border-t border-edge pt-4">
      <dl className="flex flex-wrap gap-x-9 gap-y-4 sm:gap-x-11">
        <Fact label={adding ? `${info!.name} would be done` : "Would be done"} tone={late ? "text-status-warn" : undefined}>
          {none || !p.finish ? "Not planned" : doneBy(p.finish)}
        </Fact>
        {adding && p.now && p.finish && <Fact label="Later than now">{later(p.now.finish, p.finish)}</Fact>}
        <Fact label={adding ? "New plates" : "Plates"}>{int(adding && p.now ? Math.max(0, p.platesLeft - p.now.plates) : mine.length)}</Fact>
        {!adding && <Fact label="Printing">{hours(mine.reduce((a, x) => a + x.hours, 0))}</Fact>}
        <Fact label="Filament">{kg(grams)}</Fact>
        {(!adding || big > 0) && (
          <Fact label="Too big to print" tone={big ? "text-status-warn" : undefined}>
            {big ? `${int(big)} ${big === 1 ? "kind" : "kinds"}` : "Nothing"}
          </Fact>
        )}
      </dl>
      {(p.slicing > 0 || late || p.needsFilament) && (
        <p className="mt-3 text-sm text-fg-muted">
          {[
            late && "That's after it's due.",
            p.needsFilament && "It counts on the filament you're missing coming in on time.",
            p.slicing > 0 && `${p.slicing === 1 ? "1 kind is" : `${int(p.slicing)} kinds are`} still being sliced, so hours and grams may move a little.`,
          ]
            .filter(Boolean)
            .join(" ")}
        </p>
      )}
    </div>
  );
}

// ---------- what needs saying ----------

const Notice = ({ title, children, action }: { title: string; children: ReactNode; action?: ReactNode }) => (
  <div className="flex flex-wrap items-center gap-x-3.5 gap-y-2 rounded-[18px] bg-status-warn/10 py-3 pl-[18px] pr-3.5">
    <Icon name="alert" className="h-5 w-5 text-status-warn" />
    <div className="min-w-0 flex-1 basis-52">
      <div className="text-[15px] font-semibold">{title}</div>
      <div className="text-sm text-fg-secondary">{children}</div>
    </div>
    {action}
  </div>
);

function Notices({ draft, plan, onSeeBig }: { draft: Draft; plan?: DraftPlan; onSeeBig: () => void }) {
  const failed = draft.parts.filter((x) => x.slicing === "failed").length;
  const big = plan?.tooBig ?? [];
  const n = big.reduce((a, x) => a + x.qty, 0);
  return (
    <>
      {plan && !plan.printers.length && <Notice title="It has no printers to print on">Pick at least one, and its plates and dates show up here.</Notice>}
      {plan && plan.printers.length > 0 && big.length > 0 && (
        <Notice
          title={`${int(big.length)} ${big.length === 1 ? "kind is" : "kinds are"} too big for your printers`}
          action={
            <button className="btn-ghost" onClick={onSeeBig}>
              See {big.length === 1 ? "it" : "them"}
            </button>
          }
        >
          {pieces(n)}, up to {int(Math.max(...big.map((x) => x.longest)))} mm long. {n === 1 ? "It stays" : "They stay"} off the plates. Split {n === 1 ? "it" : "them"} in Bambu Studio, or add a bigger printer.
        </Notice>
      )}
      {plan && plan.waiting.length > 0 && (
        <Notice title={`${int(plan.waiting.length)} ${plan.waiting.length === 1 ? "kind waits" : "kinds wait"} for a paused printer`}>No other printer takes {plan.waiting.length === 1 ? "it" : "them"}, so {plan.waiting.length === 1 ? "it's" : "they're"} planned once that printer is back.</Notice>
      )}
      {failed > 0 && <Notice title={`${int(failed)} ${failed === 1 ? "kind" : "kinds"} couldn't be sliced`}>{failed === 1 ? "Its" : "Their"} hours and grams are worked out from the size instead. Look at the model in Bambu Studio before you print it.</Notice>}
    </>
  );
}

/** What reading the files turned up; colours that had to be guessed are on the Filament tab. */
function FileNotes({ draft }: { draft: Draft }) {
  const [all, setAll] = useState(false);
  const notes = draft.warnings.filter((w) => !/^#[0-9A-Fa-f]{6}\w* has no close /.test(w));
  if (!notes.length) return null;
  const shown = all ? notes : notes.slice(0, 3);
  return (
    <section aria-label="Notes from reading the files" className="space-y-1.5 px-1 pt-1 text-sm text-fg-secondary">
      {shown.map((w, i) => (
        <p key={i} className="flex gap-2.5">
          <Icon name="info" className="mt-0.5 h-4 w-4 text-fg-muted" />
          <span className="min-w-0 break-words">{w}</span>
        </p>
      ))}
      {notes.length > 3 && (
        <button className="btn-quiet btn-sm" onClick={() => setAll((v) => !v)}>
          {all ? "Show fewer" : `${int(notes.length - 3)} more notes from reading the ${draft.importer === "3mf" ? "file" : "files"}`}
        </button>
      )}
    </section>
  );
}
