import { useState } from "react";
import { Link, Navigate, useParams, useSearchParams } from "react-router-dom";
import { Empty, Loading } from "../../components/bits.tsx";
import { Icon } from "../../components/icons.tsx";
import { LinkTabs, PageHead, Segmented } from "../../components/ui.tsx";
import { BRAND } from "../../lib/brand.ts";
import { usePrintersLive } from "../../lib/printers.ts";
import { useSession } from "../../lib/session.tsx";
import { loadedTrays } from "../../lib/today.ts";
import { inAmount, SPANS, shelfLine, useShelf, type Span } from "../../lib/shelf.ts";
import { AddSpools } from "./AddSpools.tsx";
import { buyHead, buyList, BuyTab } from "./BuyTab.tsx";
import { PrintersTab } from "./PrintersTab.tsx";
import { GROUPS, ShelfTab, type Group } from "./ShelfTab.tsx";
import { StartShelf } from "./StartShelf.tsx";

const SPAN_KEY = "parsec.filament.span";
const GROUP_KEY = "parsec.filament.group";

/** Filament (PARSEC-P-43): your shelf, what to buy, what's in the printers, and adding spools. */
export function FilamentPage() {
  const { tab } = useParams();
  const [params] = useSearchParams();
  const { signedIn, can } = useSession();
  const q = useShelf(signedIn);
  const live = usePrintersLive();
  const [span, setSpan] = useState<Span>(() => SPANS.find((s) => s.id === localStorage.getItem(SPAN_KEY))?.id ?? "weeks");
  const [group, setGroup] = useState<Group>(() => GROUPS.find((g) => g.id === localStorage.getItem(GROUP_KEY))?.id ?? "kind");
  if (!signedIn) return <Empty title="Filament">Sign in to see your filament.</Empty>;
  if (!q.data) return <Loading q={q} what="your filament" />;
  const s = q.data;
  const canEdit = can("printers.manage");
  // Links from before the pages were split.
  const add = params.get("add");
  if (add) return <Navigate to={`/filament/add?code=${encodeURIComponent(add)}`} replace />;
  if (tab === "add") return canEdit ? <AddSpools shelf={s} /> : <Navigate to="/filament" replace />;
  if (tab && tab !== "buy" && tab !== "printers") return <Navigate to="/filament" replace />;
  if (!s.started && !tab && canEdit) return <StartShelf shelf={s} />;
  const n = buyList(s, span).buy.reduce((a, r) => a + r.by.length, 0);
  const loaded = (live.data ?? []).reduce((a, p) => a + loadedTrays(p).length, 0);
  const head = tab === "buy" ? buyHead(s, span) : { title: "Filament", sub: tab === "printers" ? "What's loaded now, and what each printer wants next." : shelfLine(s) };
  return (
    <div className="space-y-5">
      <PageHead {...head}>
        {canEdit && (
          <>
            <Link to="/filament/add?scan=1" className="btn-ghost">
              <Icon name="scan" className="h-4 w-4" />
              Scan a box
            </Link>
            <Link to="/filament/add" className="btn-ghost">
              <Icon name="plus" className="h-4 w-4" />
              Add spools
            </Link>
          </>
        )}
      </PageHead>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <LinkTabs
          label="Filament"
          tabs={[
            { to: "/filament", label: "Your shelf", n: s.filaments.filter((f) => inAmount(f, "")).length, end: true },
            { to: "/filament/buy", label: "To buy", n: n },
            { to: "/filament/printers", label: "In the printers", n: loaded },
          ]}
        />
        {!tab && !["q", "amount", "colour", "sort"].some((k) => params.has(k)) && (
          <div className="flex items-center gap-3">
            <span className="text-sm text-fg-muted max-sm:hidden">Group by</span>
            <Segmented label="Group by" options={GROUPS} value={group} onChange={(g) => (setGroup(g), localStorage.setItem(GROUP_KEY, g))} />
          </div>
        )}
        {tab === "buy" && (
          <div className="flex items-center gap-3">
            <span className="text-sm text-fg-muted max-sm:hidden">Buy enough for</span>
            <Segmented label="Buy enough for" options={SPANS} value={span} onChange={(v) => (setSpan(v), localStorage.setItem(SPAN_KEY, v))} />
          </div>
        )}
      </div>
      {tab === "buy" && !s.started && (
        <p className="rounded-[20px] bg-status-warn/[0.12] px-5 py-3.5 text-sm">
          {BRAND.name} doesn't know what you have yet, so this is everything your plates need. <Link to="/filament" className="font-semibold underline-offset-2 hover:underline">Count your filament</Link>
        </p>
      )}
      {tab === "buy" ? <BuyTab shelf={s} span={span} canEdit={canEdit} /> : tab === "printers" ? <PrintersTab shelf={s} canEdit={canEdit} /> : <ShelfTab shelf={s} canEdit={canEdit} group={group} />}
    </div>
  );
}
