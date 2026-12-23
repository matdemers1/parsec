import type { Sql } from "../db/index.ts";
import { BRAND } from "../brand.ts";
import type { PrinterProfile } from "./settings.ts";
import { overview } from "./service.ts";

/*
 * What a visitor to a public project gets (PARSEC-T-45.2): how it's going, and nothing about whoever runs it. The routes
 * serve members and visitors alike, so each one that carries more than progress passes through here for a visitor.
 */

/** A printer to a visitor: its name and bed (the plate pictures need it), not how its owner set it up. */
export const visitorPrinter = (p: PrinterProfile): PrinterProfile => ({ ...p, nozzleType: null, focus: null });

/** A plate to a visitor: no notes on what went wrong, who took its file or when somebody will be there. */
export const visitorPlate = <T extends object>(p: T): T => ({ ...p, pinned: false, downloadedAt: null, holdUntil: null, failReason: null, failedAt: null, editedAt: null, checkIn: null, failCount: 0 });

/** What a filament has left to print, without what's on the shelf or what other projects need. */
export const visitorStock = <T extends { needAll: number }>(s: T): T => ({ ...s, tracked: false, onHand: 0, needAllProjects: s.needAll, needAhead: 0, short: false, low: false });

/** What to call someone to people outside: their first name. Someone who never set one may have an email address there. */
export function firstName(name: string | null | undefined): string | null {
  const first = name?.trim().split(/\s+/)[0];
  return first && !first.includes("@") ? first : null;
}

/** The owner's first name, when they chose to show it. */
export async function shownName(sql: Sql, projectId: number): Promise<string | null> {
  const [r] = await sql<{ name: string | null }[]>`
    select u.display_name as name from projects p join project_members m on m.project_id = p.id and m.role = 'owner' join users u on u.id = m.user_id
    where p.id = ${projectId} and (p.settings->>'showName')::boolean is true order by u.id limit 1`;
  return firstName(r?.name);
}

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);

/**
 * The head of a public project's page, for the preview a chat shows when its link is pasted: its name, how far it has
 * come and the newest plate. A project that isn't public looks like any other page, so a link never says it exists.
 */
export async function publicHead(sql: Sql, html: string, slug: string, baseUrl: string): Promise<string> {
  const [p] = await sql<{ id: number; name: string }[]>`select id, name from projects where slug = ${slug} and public and not setup`;
  if (!p) return html;
  const { progress } = await overview(sql, p.id);
  const done = progress.of > 0 && progress.pieces >= progress.of;
  const n = (x: number) => x.toLocaleString("en-US");
  const text = !progress.of ? "Nothing to print yet." : done ? `All ${n(progress.of)} pieces are printed.` : `${Math.min(99, Math.round(progress.percent))}% printed: ${n(progress.pieces)} of ${n(progress.of)} pieces.`;
  const [plate] = await sql<{ id: number }[]>`select id from plates where project_id = ${p.id} and status in ('done', 'printing') order by status = 'done' desc, done_at desc nulls last limit 1`;
  const url = `${baseUrl.replace(/\/$/, "")}/p/${slug}`;
  const tags = [
    ["og:type", "website"], ["og:site_name", BRAND.name], ["og:title", p.name], ["og:description", text], ["og:url", url],
    ...(plate ? [["og:image", `${baseUrl.replace(/\/$/, "")}/api/p/${slug}/plates/${plate.id}/picture.png?bed=1`]] : []),
  ];
  return html
    .replace(/<title>[^<]*<\/title>/, () => `<title>${esc(p.name)}</title>`)
    .replace(/<meta name="description"[^>]*>/, () => `<meta name="description" content="${esc(text)}" />`)
    .replace("</head>", () => `  ${tags.map(([k, v]) => `<meta property="${k}" content="${esc(v)}" />`).join("\n    ")}\n    <meta name="twitter:card" content="summary" />\n  </head>`);
}
