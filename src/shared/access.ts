/**
 * The permission catalogue (PARSEC-T-35.1), shared with the web app. A role is a named set of these; what someone may do
 * is their role's set plus the sets of any groups they're in. Inside a project, its own roles (owner, edit, view) still
 * decide, and a printer's sharing level (watch, use, control) still decides: a permission here is the ceiling on both.
 *
 * Adding one: put it here, give it to the built-in roles that should have it (BUILTIN_ROLES and a migration that updates
 * the `roles` table; a test compares the two), and name it on its routes in src/auth/routes.ts.
 */
export const PERMISSION_GROUPS = {
  Projects: {
    "projects.create": "Start projects of their own",
    "projects.edit": "Change projects they're a member of (otherwise view only)",
    "projects.share": "Add people to their projects, and make invite and drop-off links",
  },
  Printers: {
    "printers.watch": "See their printers and shared ones: live status, camera, jobs",
    "printers.use": "Print on printers that are shared with them",
    "printers.control": "Pause, stop, adjust and send plates to printers they may control",
    "printers.manage": "Add and set up printers of their own",
    "printers.share": "Share their printers with people and groups",
  },
  Workshop: {
    "filament.edit": "Keep a filament shelf, colours and barcodes",
    "common.print": "Keep and print common prints",
    "library.edit": "Add to model libraries and generate bins",
    "kits.edit": "Make, change and print kits",
    "schedule.view": "See the schedule",
    "stats.view": "See print history and stats",
    "tokens.create": "Make API tokens and connect Claude",
  },
  Admin: {
    "admin.users": "Approve requests, invite, turn accounts off, hand over and delete",
    "admin.roles": "Change people's roles; make roles and groups",
    "admin.security": "Set security rules; see and end sessions and API tokens",
    "admin.settings": "Change who can ask for an account",
    "admin.audit": "Read and export the audit log",
    "admin.diagnostics": "See diagnostics and problem reports",
    "admin.system": "See health, run backups, turn on maintenance mode",
  },
} as const;

type Groups = typeof PERMISSION_GROUPS;
export type Permission = { [G in keyof Groups]: keyof Groups[G] }[keyof Groups];
export const PERMISSIONS = Object.assign({}, ...Object.values(PERMISSION_GROUPS)) as Record<Permission, string>;
export const ALL_PERMISSIONS = Object.keys(PERMISSIONS) as Permission[];
export const isPermission = (p: unknown): p is Permission => typeof p === "string" && p in PERMISSIONS;
export const isAdminPermission = (p: string) => p.startsWith("admin.");

const viewer: Permission[] = ["printers.watch", "schedule.view", "stats.view"];
const member: Permission[] = [...viewer, "projects.edit", "projects.share", "printers.use", "printers.control", "library.edit", "kits.edit", "tokens.create"];
const maker: Permission[] = [...member, "projects.create", "printers.manage", "printers.share", "filament.edit", "common.print"];

/** The roles every install has. They can be copied, not changed. */
export const BUILTIN_ROLES: { id: string; name: string; blurb: string; permissions: Permission[] }[] = [
  { id: "admin", name: "Admin", blurb: "Everything, including people and settings.", permissions: ALL_PERMISSIONS },
  { id: "maker", name: "Maker", blurb: "Runs their own printers and projects.", permissions: maker },
  { id: "member", name: "Member", blurb: "Works in projects they're invited to.", permissions: member },
  { id: "viewer", name: "Viewer", blurb: "Looks, never changes anything.", permissions: viewer },
];
