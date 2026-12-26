import type { BrowserContext } from "@playwright/test";

/** Every page, on the demo data: for the pictures (pictures.ts) and for the checks on all of them (every-page.spec.ts). */
export async function everyPage(me: BrowserContext): Promise<{ inside: Record<string, string>; outside: Record<string, string> }> {
  const got = (await (await me.request.get("/api/projects")).json()) as Row[] | { projects: Row[] };
  const desk = (Array.isArray(got) ? got : got.projects).find((p) => /^Desk/.test(p.name));
  if (!desk) throw new Error("the demo's desk project is gone: pick another one here");
  const P = `/p/${desk.slug}`;
  const inside = {
    today: "/",
    projects: "/projects",
    "project-new": "/projects/new",
    project: P,
    "project-plates": `${P}/queues`,
    "project-pieces": `${P}/parts`,
    "project-filament": `${P}/stock`,
    "project-filament-printed": `${P}/stock?show=printed`,
    "project-steps": `${P}/steps`,
    "project-activity": `${P}/log`,
    "project-settings": `${P}/settings`,
    "project-add-files": `${P}/import`,
    printers: "/printers",
    "printers-schedule": "/printers?view=schedule",
    printer: "/printers/x1c",
    "printer-setup": "/printers/x1c?tab=setup",
    "printer-new": "/printers/new",
    filament: "/filament",
    "filament-buy": "/filament/buy",
    library: "/library",
    stats: "/stats",
    dropoffs: "/dropoffs",
    settings: "/account",
    "settings-messages": "/account/messages",
    "settings-hours": "/account/hours",
    "settings-connections": "/account/connections",
    "settings-sign-in": "/account/security",
    changes: "/changes",
    "admin-todo": "/admin",
    "admin-people": "/admin/people",
    "admin-access": "/admin/access",
    "admin-activity": "/admin/activity",
    "admin-sign-ins": "/admin/signins",
    "admin-rules": "/admin/rules",
    "admin-server": "/admin/server",
    "admin-reports": "/admin/reports",
  };
  return { inside, outside: { "sign-in": "/signin", "sign-up": "/signup", public: P } };
}
type Row = { slug: string; name: string };
