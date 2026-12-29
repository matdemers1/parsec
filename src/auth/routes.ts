import type { Permission } from "../shared/access.ts";

/**
 * Every route, what it takes to use it, and what it writes in the audit log (PARSEC-T-34.1, PARSEC-T-35.1). The guard in
 * src/auth/guard.ts enforces `need` before the route runs and writes `log` after it succeeds, so a route left out of
 * this table doesn't work: test/routes.test.ts walks the app and fails when one is missing, or when one that changes
 * something says neither what it logs nor why it doesn't.
 *
 * `need` is a permission, "signed-in", or "anyone". It's on top of the route's own checks: a project's role, a
 * printer's sharing level, the secret in a link. Project routes are listed once, without /p/:slug.
 */
export interface RouteRule {
  need: Permission | "signed-in" | "anyone";
  /** The audit action (src/shared/auditActions.ts). A route that writes its own entry keeps that one instead. */
  log?: string;
  /** Why a route that changes something isn't logged. */
  quiet?: string;
}

const open: RouteRule = { need: "anyone" };
const on = (need: RouteRule["need"], log: string): RouteRule => ({ need, log });
const quiet = (need: RouteRule["need"], why: string): RouteRule => ({ need, quiet: why });
const reads = (need: RouteRule["need"], ...paths: string[]) => Object.fromEntries(paths.map((p) => [`GET ${p}`, { need }])) as Record<string, RouteRule>;

const PIECE = "a piece of an upload; starting and finishing it are what count";

export const ROUTES: Record<string, RouteRule> = {
  // ---------- pages, health ----------
  ...reads("anyone", "/", "/*", "/p/:slug", "/index.html", "/manifest.webmanifest", "/healthz", "/brand/logo", "/mcp", "/auth/oidc/start", "/auth/oidc/callback"),
  "POST /mcp": quiet("anyone", "each tool it runs calls the API, which logs it"),
  "DELETE /mcp": quiet("anyone", "does nothing"),

  // ---------- signing in ----------
  ...reads("anyone", "/api/auth/session", "/api/auth/reset/:token"),
  "POST /api/auth/login": on("anyone", "auth.signed_in"),
  "POST /api/auth/logout": on("anyone", "auth.signed_out"),
  "POST /api/auth/signup": on("anyone", "signup.requested"),
  "POST /api/auth/help": on("anyone", "signin.help_asked"),
  "POST /api/auth/reset/:token": on("anyone", "user.password_reset"),
  "POST /api/auth/password": on("signed-in", "user.password_changed"),
  "POST /api/auth/totp/enrol": on("signed-in", "user.totp_started"),
  "POST /api/auth/totp/confirm": on("signed-in", "user.totp_enrolled"),

  // ---------- projects: what a project's own role allows is checked by the route ----------
  ...reads(
    "anyone",
    "/api/project", "/api/overview", "/api/road", "/api/parts", "/api/queues", "/api/plates/:id", "/api/plates/:id/preview.bin", "/api/plates/:id/picture.png", "/api/plates/:id/spots", "/api/colours", "/api/progress/pages", "/api/activity", "/api/settings", "/api/renders/:file",
    "/api/stock", "/api/posts", "/api/timeline", "/api/photos/:file", "/api/steps", "/api/slicing", "/api/kits", "/api/hardware", "/api/sources", "/api/board", "/api/stages",
    "/api/projects", "/api/public/stats", "/api/materials", "/api/printer-library", "/api/filaments", "/api/invites/:token",
  ),
  // Needs edit in the project, which a role without projects.edit never has.
  ...reads("signed-in", "/api/events", "/api/plates/:id/3mf", "/api/uploads/:id", "/api/source-files", "/api/imports", "/api/imports/:id", "/api/imports/:id/plan", "/api/members", "/api/share-links"),
  ...reads("signed-in", "/files/stl/:name", "/files/thumbs/:name", "/files/booklet", "/files/booklet/page/:file", "/files/print-order"),
  ...reads("signed-in", "/api/projects/setup", "/api/workspace", "/api/today", "/api/check-ins", "/api/dropoffs", "/api/jobs/:id", "/api/people"),
  ...reads("schedule.view", "/api/schedule"),
  "POST /api/projects": on("projects.create", "project.created"),
  "PUT /api/projects/order": on("projects.edit", "project.ordered"),
  "PATCH /api/project": on("projects.edit", "project.changed"),
  "DELETE /api/project": on("projects.edit", "project.deleted"),
  "GET /api/project/export": on("projects.edit", "project.exported"),
  "PATCH /api/settings": on("projects.edit", "project.settings_changed"),
  "PUT /api/project/printers": on("projects.edit", "project.printers_changed"),
  "PUT /api/project/libraries": on("projects.edit", "project.libraries_changed"),
  "PUT /api/materials": on("projects.edit", "project.material_changed"),
  "PUT /api/stages": on("projects.edit", "project.stages_changed"),
  "POST /api/setup/finish": on("projects.edit", "project.setup_done"),
  "DELETE /api/setup": on("projects.edit", "project.setup_cancelled"),
  "POST /api/members": on("projects.share", "project.member_added"),
  "PATCH /api/members/:userId": on("projects.share", "project.member_role"),
  "PUT /api/groups/:groupId": on("projects.share", "project.group_shared"),
  "DELETE /api/groups/:groupId": on("projects.share", "project.group_unshared"),
  "POST /api/p/:slug/invites": on("projects.share", "invite.created"),
  "DELETE /api/invites/:id": on("projects.share", "invite.revoked"),
  "POST /api/share-links": on("projects.share", "project.dropoff_created"),
  "PATCH /api/share-links/:id": on("projects.share", "project.dropoff_changed"),
  "DELETE /api/share-links/:id": on("projects.share", "project.dropoff_revoked"),
  "POST /api/plan": on("projects.edit", "project.replanned"),
  "POST /api/slicing/retry": on("projects.edit", "project.replanned"),
  // The owner of a printer marks and sends plates on it in a project they're not in (PARSEC-P-19): no projects.edit.
  "POST /api/plates/:id/:action{start|done|failed}": on("printers.use", "plate.marked"),
  "POST /api/plates/:id/send": on("printers.control", "plate.sent"),
  "POST /api/plates/:id/reprint": on("projects.edit", "plate.reprint"),
  "POST /api/plates/:id/check-in": on("projects.edit", "plate.checked_in"),
  "POST /api/runs/:id/answer": on("projects.edit", "plate.printed_again"),
  "POST /api/plates/:id/hold": on("projects.edit", "plate.changed"),
  "POST /api/plates/:id/dismiss": on("projects.edit", "plate.changed"),
  "PUT /api/plates/:id/layout": on("projects.edit", "plate.changed"),
  "POST /api/plates/:id/move": on("projects.edit", "plate.changed"),
  "POST /api/plates/:id/printer": on("projects.edit", "plate.changed"),
  "POST /api/plates/:id/pin": on("projects.edit", "plate.changed"),
  "POST /api/events/:id/undo": on("projects.edit", "plate.undone"),
  "POST /api/parts/:elem/pin": on("projects.edit", "part.changed"),
  "POST /api/parts/:elem/common": on("common.print", "common.changed"),
  "PATCH /api/parts/:elem": on("projects.edit", "part.changed"),
  "PUT /api/parts/:elem/palette": on("projects.edit", "part.changed"),
  "DELETE /api/parts/:elem": on("projects.edit", "part.deleted"),
  "PUT /api/colours/:lego": on("projects.edit", "project.settings_changed"),
  "POST /api/colours/confirm": on("projects.edit", "project.settings_changed"),
  "POST /api/posts": on("projects.edit", "post.created"),
  "DELETE /api/posts/:id": on("projects.edit", "post.deleted"),
  "POST /api/steps/:n/:action{dryfit|glued|clear}": on("projects.edit", "board.progress"),
  "POST /api/stock": quiet("projects.edit", "gone: always answers 410"),
  "POST /api/uploads": on("projects.edit", "import.started"),
  "PUT /api/uploads/:id": quiet("projects.edit", PIECE),
  "POST /api/uploads/:id/complete": on("projects.edit", "import.started"),
  "POST /api/source-files": on("projects.edit", "import.started"),
  "POST /api/imports": on("projects.edit", "import.started"),
  "PATCH /api/imports/:id": on("projects.edit", "import.changed"),
  "POST /api/imports/:id/picture": quiet("projects.edit", "draws a picture, changes nothing"),
  "PATCH /api/imports/:id/parts/:elem": on("projects.edit", "import.changed"),
  "POST /api/imports/:id/drop": on("projects.edit", "import.changed"),
  "POST /api/imports/:id/commit": on("projects.edit", "import.committed"),
  "POST /api/imports/:id/discard": on("projects.edit", "import.discarded"),
  "POST /api/kits/print": on("projects.edit", "kit.printed"),
  "POST /api/kits/:id/start": on("projects.edit", "kit.printed"),
  "POST /api/kits/:id/pause": on("projects.edit", "kit.printed"),
  "DELETE /api/kits/:id": on("projects.edit", "kit.printed"),
  "POST /api/board/sections": on("projects.edit", "board.changed"),
  "PATCH /api/board/sections/:id": on("projects.edit", "board.changed"),
  "DELETE /api/board/sections/:id": on("projects.edit", "board.changed"),
  "POST /api/board/sections/:id/steps": on("projects.edit", "board.changed"),
  "PATCH /api/board/steps/:id": on("projects.edit", "board.changed"),
  "DELETE /api/board/steps/:id": on("projects.edit", "board.changed"),
  "PUT /api/board/arrange": on("projects.edit", "board.changed"),
  "POST /api/board/move": on("projects.edit", "board.changed"),
  "DELETE /api/board/unassigned/:elem": on("projects.edit", "board.changed"),
  "POST /api/board/steps/:id/mark": on("projects.edit", "board.progress"),
  "POST /api/progress/advance": on("projects.edit", "board.progress"),
  "PUT /api/progress": on("projects.edit", "board.progress"),
  "POST /api/invites/:token/accept": on("signed-in", "invite.accepted"),

  // ---------- common prints, filament ----------
  ...reads("signed-in", "/api/common", "/api/common/items/:id/download", "/api/common/items/:id/picture.png", "/api/common/items/:id/when", "/api/library/kits", "/api/shelf", "/api/filament-colours"),
  "POST /api/common/items": on("common.print", "common.changed"),
  "POST /api/common/items/:id/files": on("common.print", "common.changed"),
  "PATCH /api/common/items/:id": on("common.print", "common.changed"),
  "DELETE /api/common/items/:id": on("common.print", "common.changed"),
  "POST /api/common/print": on("common.print", "common.printed"),
  "POST /api/common/items/:id/project": on("projects.edit", "import.started"),
  "DELETE /api/common/plates/:id": on("common.print", "common.printed"),
  "POST /api/shelf/start": on("filament.edit", "shelf.changed"),
  "POST /api/shelf/spools": on("filament.edit", "shelf.changed"),
  "PATCH /api/shelf/spools/:id": on("filament.edit", "shelf.changed"),
  "DELETE /api/shelf/spools/:id": on("filament.edit", "shelf.changed"),
  "POST /api/shelf/orders": on("filament.edit", "shelf.changed"),
  "PUT /api/shelf/orders/:code": on("filament.edit", "shelf.changed"),
  "POST /api/shelf/orders/arrived": on("filament.edit", "shelf.changed"),
  "POST /api/shelf/scan": quiet("filament.edit", "looks a barcode up; adding the spool is logged"),
  "POST /api/shelf/barcodes": on("filament.edit", "shelf.changed"),
  "DELETE /api/shelf/barcodes": on("filament.edit", "shelf.changed"),
  "POST /api/filament-colours": on("filament.edit", "filament.changed"),
  "PATCH /api/filament-colours/:code": on("filament.edit", "filament.changed"),
  "DELETE /api/filament-colours/:code": on("filament.edit", "filament.changed"),

  // ---------- libraries and kits ----------
  ...reads("signed-in", "/api/libraries", "/api/libraries/:lib", "/api/libraries/:lib/files/:id/thumb.png", "/api/libraries/:lib/files/:id/preview.bin", "/api/libraries/:lib/files/:id/raw", "/api/libraries/:lib/zip", "/api/libraries/:lib/kits", "/api/libraries/:lib/kits/:id"),
  "POST /api/libraries/:lib/generate": on("library.edit", "library.changed"),
  "POST /api/libraries/:lib/fill": quiet("library.edit", "works out an answer; changes nothing"),
  "POST /api/libraries/:lib/plan": on("library.edit", "library.changed"),
  "POST /api/libraries/:lib/addons": on("library.edit", "library.changed"),
  "PATCH /api/libraries/:lib/addons/:id": on("library.edit", "library.changed"),
  "DELETE /api/libraries/:lib/addons/:id": on("library.edit", "library.changed"),
  "PUT /api/libraries/:lib/colours": on("library.edit", "library.changed"),
  "POST /api/libraries/:lib/recipe": quiet("kits.edit", "works out an answer; changes nothing"),
  "POST /api/libraries/:lib/kits": on("kits.edit", "kit.changed"),
  "PUT /api/libraries/:lib/kits/:id": on("kits.edit", "kit.changed"),
  "DELETE /api/libraries/:lib/kits/:id": on("kits.edit", "kit.changed"),
  "POST /api/libraries/:lib/kits/:id/new-project": on("kits.edit", "project.created"),

  // ---------- printers ----------
  ...reads(
    "printers.watch",
    "/api/printers", "/api/printers/live", "/api/printers/live/stream", "/api/printers/:id/camera/frame.jpg", "/api/printers/:id/camera/stream.mjpeg", "/api/printers/:id/sends/:sendId", "/api/printers/:id/jobs",
    "/api/printers/:id/timelapses", "/api/printers/:id/timelapses/:name", "/api/printers/:id/timelapses/:name/thumbnail", "/api/printers/:id/commands", "/api/printers/:id/report", "/api/printers/:id/lan",
  ),
  ...reads("printers.manage", "/api/printers/:id/connection/history", "/api/relays", "/api/bambu", "/api/bambu/devices"),
  ...reads("printers.share", "/api/printers/:id/shares"),
  "POST /api/printers/:id/command": on("printers.control", "printer.command"),
  "POST /api/printers": on("printers.manage", "printer.added"),
  "PATCH /api/printers/:id": on("printers.manage", "printer.renamed"),
  "DELETE /api/printers/:id": on("printers.manage", "printer.removed"),
  "PUT /api/printers/:id/shares": on("printers.share", "printer.shared"),
  "PUT /api/printers/:id/groups/:groupId": on("printers.share", "printer.group_shared"),
  "POST /api/printer-blocks": on("printers.manage", "printer.blocked"),
  "DELETE /api/printers/:id/blocks/:blockId": on("printers.manage", "printer.unblocked"),
  "POST /api/printers/:id/cleans": on("printers.manage", "printer.cleaned"),
  "DELETE /api/printers/:id/cleans/:cleanId": on("printers.manage", "printer.clean_undone"),
  "PUT /api/printers/:id/lan": on("printers.manage", "printer.lan_saved"),
  "DELETE /api/printers/:id/lan": on("printers.manage", "printer.lan_removed"),
  "PUT /api/printers/:id/connection": on("printers.manage", "printer.connection"),
  "PUT /api/printers/:id/relay": on("printers.manage", "printer.relay_saved"),
  "DELETE /api/printers/:id/relay": on("printers.manage", "printer.relay_removed"),
  "POST /api/relays/pairing": on("printers.manage", "relay.pairing"),
  "PATCH /api/relays/:id": on("printers.manage", "relay.renamed"),
  "DELETE /api/relays/:id": on("printers.manage", "relay.removed"),
  "POST /api/bambu/signin": on("printers.manage", "bambu.signin"),
  "POST /api/bambu/signin/code": on("printers.manage", "bambu.signin"),
  "POST /api/bambu/signin/token": on("printers.manage", "bambu.signin"),
  "POST /api/bambu/signin/resend": quiet("printers.manage", "part of signing in to Bambu"),
  "POST /api/bambu/signin/cancel": quiet("printers.manage", "part of signing in to Bambu"),
  "POST /api/bambu/check": on("printers.manage", "bambu.checked"),
  "POST /api/bambu/devices/:serial/attach": on("printers.manage", "printer.cloud_attached"),
  "POST /api/bambu/devices/:serial/add": on("printers.manage", "printer.added"),
  "DELETE /api/bambu/printers/:id": on("printers.manage", "printer.cloud_detached"),
  "DELETE /api/bambu": on("printers.manage", "bambu.unlinked"),
  // A relay carries its own secret, not a person.
  "GET /api/relay/files/:key": open,
  "POST /api/relay/pair": on("anyone", "relay.paired"),

  // ---------- stats ----------
  ...reads("stats.view", "/api/stats", "/api/stats/jobs/:id", "/api/stats/printers/:id/series", "/api/stats/files/:id/thumb", "/api/stats/files/:id/download", "/api/stats/printers/:id/raw", "/api/stats/printers/:id/raw/:file"),
  "POST /api/stats/printers/:id/sync": on("printers.manage", "printer.history_synced"),

  // ---------- your own account ----------
  ...reads("signed-in", "/api/me/storage", "/api/me/alerts", "/api/me/hands-on", "/api/me/away", "/api/me/power-rate", "/api/me/tokens", "/api/me/sessions", "/api/groups"),
  "PATCH /api/me": on("signed-in", "me.settings_changed"),
  "DELETE /api/me/sessions/:id": on("signed-in", "session.revoked"),
  "POST /api/me/sessions/end-others": on("signed-in", "session.others_revoked"),
  "PUT /api/me/alerts": on("signed-in", "me.settings_changed"),
  "POST /api/me/alerts/devices": on("signed-in", "me.settings_changed"),
  "PATCH /api/me/alerts/devices/:id": on("signed-in", "me.settings_changed"),
  "DELETE /api/me/alerts/devices/:id": on("signed-in", "me.settings_changed"),
  "POST /api/me/alerts/test": quiet("signed-in", "sends a test alert to yourself"),
  "PUT /api/me/hands-on": on("signed-in", "me.settings_changed"),
  "POST /api/me/away": on("signed-in", "me.settings_changed"),
  "DELETE /api/me/away/:id": on("signed-in", "me.settings_changed"),
  "PUT /api/me/power-rate": on("signed-in", "me.settings_changed"),
  "POST /api/me/tokens": on("tokens.create", "token.created"),
  "DELETE /api/me/tokens/:id": on("signed-in", "token.revoked"),
  "GET /api/me/export": on("signed-in", "user.exported"),
  "POST /api/projects/import": on("projects.create", "project.imported"),
  "POST /api/diag/client": quiet("anyone", "the app reporting its own errors, to Diagnostics"),
  "POST /api/diag/report": on("signed-in", "report.sent"),

  // ---------- drop-off links: the link is the key ----------
  ...reads("anyone", "/api/share/:token", "/api/share/:token/pieces/:file", "/api/share/:token/uploads/:id"),
  "POST /api/share/:token/human": quiet("anyone", "the human check"),
  "POST /api/share/:token/uploads": quiet("anyone", PIECE),
  "PUT /api/share/:token/uploads/:id": quiet("anyone", PIECE),
  "POST /api/share/:token/uploads/:id/complete": quiet("anyone", PIECE),
  "POST /api/share/:token/sends": on("anyone", "dropoff.received"),

  // ---------- admin ----------
  ...reads("admin.users", "/api/admin/users", "/api/admin/invites", "/api/admin/signin-help", "/api/admin/users/:id/holdings"),
  ...reads("signed-in", "/api/admin/roles"),
  ...reads("admin.roles", "/api/admin/groups", "/api/admin/access", "/api/admin/directory"),
  ...reads("admin.security", "/api/admin/security", "/api/admin/sessions", "/api/admin/tokens"),
  ...reads("admin.settings", "/api/admin/settings"),
  ...reads("admin.audit", "/api/admin/audit", "/api/admin/audit/filters", "/api/admin/alerts"),
  ...reads("admin.diagnostics", "/api/admin/diag/events", "/api/admin/diag/health", "/api/admin/diag/reports", "/api/admin/diag/reports/:id", "/api/admin/diag/summary"),
  ...reads("admin.system", "/api/admin/health", "/api/admin/storage", "/api/admin/backups"),
  // A role change needs admin.roles too, checked inside. Each change writes its own entry; nothing changed, nothing logged.
  "PATCH /api/admin/users/:id": quiet("admin.users", "each change it makes writes its own entry"),
  "POST /api/admin/users/:id/approve": on("admin.users", "signup.approved"),
  "POST /api/admin/users/:id/decline": on("admin.users", "signup.declined"),
  "POST /api/admin/users/:id/sign-out": on("admin.users", "user.signed_out"),
  "POST /api/admin/users/:id/reset-link": on("admin.users", "user.reset_link_made"),
  "DELETE /api/admin/users/:id/totp": on("admin.users", "user.totp_reset"),
  "POST /api/admin/users/:id/unlock": on("admin.users", "auth.unlocked"),
  "DELETE /api/admin/users/:id/bambu": on("admin.users", "bambu.unlinked"),
  "POST /api/admin/users/:id/hand-over": on("admin.users", "user.handed_over"),
  "DELETE /api/admin/users/:id": on("admin.users", "user.deleted"),
  "GET /api/admin/users/:id/export": on("admin.users", "user.exported"),
  "GET /api/admin/users/export": on("admin.users", "people.exported"),
  "DELETE /api/admin/signin-help/:id": on("admin.users", "signin.help_closed"),
  "POST /api/invites": on("admin.users", "invite.created"),
  "DELETE /api/admin/invites/:id": on("admin.users", "invite.revoked"),
  "POST /api/admin/roles": on("admin.roles", "role.created"),
  "PUT /api/admin/roles/:id": on("admin.roles", "role.changed"),
  "DELETE /api/admin/roles/:id": on("admin.roles", "role.deleted"),
  "POST /api/admin/groups": on("admin.roles", "group.created"),
  "PATCH /api/admin/groups/:id": on("admin.roles", "group.changed"),
  "DELETE /api/admin/groups/:id": on("admin.roles", "group.deleted"),
  "PUT /api/admin/groups/:id/members/:userId": on("admin.roles", "group.member_added"),
  "DELETE /api/admin/groups/:id/members/:userId": on("admin.roles", "group.member_removed"),
  "PUT /api/admin/settings": on("admin.settings", "settings.changed"),
  "PUT /api/admin/security": on("admin.security", "security.changed"),
  "DELETE /api/admin/sessions/:id": on("admin.security", "session.revoked"),
  "POST /api/admin/sessions/end-all": on("admin.security", "session.all_revoked"),
  "DELETE /api/admin/tokens/:id": on("admin.security", "token.revoked"),
  "POST /api/admin/tokens/revoke-all": on("admin.security", "token.all_revoked"),
  "GET /api/admin/audit/export": on("admin.audit", "audit.exported"),
  "PUT /api/admin/audit/settings": on("admin.security", "audit.settings_changed"),
  "POST /api/admin/alerts/seen": quiet("admin.audit", "hides an alert for yourself"),
  "PUT /api/admin/alerts/settings": quiet("admin.audit", "picks which alerts you see yourself"),
  "PATCH /api/admin/diag/reports/:id": on("admin.diagnostics", "report.closed"),
  "PUT /api/admin/maintenance": on("admin.system", "maintenance.on"),
  "POST /api/admin/backups": on("admin.system", "backup.requested"),
  "PUT /api/admin/backups/settings": on("admin.system", "backup.settings_changed"),
};

/**
 * A route's key in ROUTES. Project routes are mounted twice, at /p/:slug and for the default project, so they're listed
 * once without /p/:slug; where an account route has the same path (POST /api/invites), the project one keeps it.
 */
export function routeKey(method: string, path: string) {
  const m = method === "HEAD" ? "GET" : method;
  if (path.includes("/p/:slug") && ROUTES[`${m} ${path}`]) return `${m} ${path}`;
  return `${m} ${path.replace("/p/:slug", "")}`;
}
/** Routes that only answer: nothing is logged for them unless the table says so. */
export const changes = (method: string) => !["GET", "HEAD", "OPTIONS"].includes(method);
