import type { AdminUser, Permission } from "./api.ts";

/**
 * Something asked for on another page (⌘K, a link on a row): the page it lands on runs it once (useDo in
 * pages/admin/shared.tsx). It travels in the history entry's state, which only this app can set, so an address alone
 * never does anything.
 */
export interface Do {
  do: string;
  id?: string;
}

/**
 * What Admin can do, for the ⌘K box (PARSEC-T-46.3). Each lands on the page it belongs to, which then asks or does it, so
 * the check, the question and the log entry are the ones the page's own button has.
 */
export interface Command {
  label: string;
  to: string;
  state?: Do;
}

const nameOf = (u: AdminUser) => u.displayName || u.email;

export function adminCommands(can: (p: Permission) => boolean, users: AdminUser[], me: string): Command[] {
  const all: Command[] = [];
  if (can("admin.users")) {
    for (const u of users) {
      const n = nameOf(u);
      if (u.status === "pending") {
        all.push({ label: `Let in ${n}`, to: "/admin", state: { do: "let-in", id: u.id } }, { label: `Decline ${n}`, to: "/admin", state: { do: "decline", id: u.id } });
        continue;
      }
      const at = `/admin/people?person=${u.id}`;
      const add = (label: string, what: string) => all.push({ label, to: at, state: { do: what, id: u.id } });
      all.push({ label: `${n}: account in Admin`, to: at });
      if (u.id !== me) {
        if (u.status === "disabled") add(`Turn on ${n}'s account`, "on");
        else {
          add(`Reset password for ${n}`, "reset");
          if (u.totp) add(`Reset two-step sign-in for ${n}`, "totp");
          if (u.lockedUntil) add(`Unlock ${n}`, "unlock");
          add(`Sign out ${n} everywhere`, "sign-out");
          add(`Turn off ${n}'s account`, "off");
        }
        add(`Remove ${n}`, "remove");
      }
      add(`Rename ${n}`, "rename");
      add(`Export ${n}'s data`, "export");
    }
    all.push({ label: "Invite someone", to: "/admin#invites" }, { label: "Export the list of people", to: "/admin/people", state: { do: "export-list" } });
  }
  if (can("admin.roles")) all.push({ label: "New role", to: "/admin/access", state: { do: "new" } }, { label: "New group", to: "/admin/access/groups", state: { do: "new" } }, { label: "Who can use a printer or project", to: "/admin/access/who" });
  if (can("admin.security")) all.push({ label: "Sign everyone else out", to: "/admin/signins", state: { do: "end-all" } }, { label: "Revoke all API tokens", to: "/admin/signins", state: { do: "revoke-all" } });
  if (can("admin.system")) all.push({ label: "Back up now", to: "/admin/server", state: { do: "backup" } }, { label: "Maintenance mode", to: "/admin/server#maintenance" });
  return all;
}

/** Admin's pages, by what they're called. */
export function adminPages(can: (p: Permission) => boolean): Command[] {
  const pages: [string, string, ...Permission[]][] = [
    ["Admin", "/admin", "admin.users", "admin.audit"],
    ["Admin: people", "/admin/people", "admin.users"],
    ["Admin: access, roles", "/admin/access", "admin.roles"],
    ["Admin: groups", "/admin/access/groups", "admin.roles"],
    ["Admin: activity log", "/admin/activity", "admin.audit"],
    ["Admin: sign-ins and tokens", "/admin/signins", "admin.security"],
    ["Admin: rules", "/admin/rules", "admin.settings", "admin.security"],
    ["Admin: server, backups", "/admin/server", "admin.system"],
    ["Admin: reports", "/admin/reports", "admin.diagnostics"],
  ];
  return pages.filter(([, , ...need]) => need.some(can)).map(([label, to]) => ({ label, to }));
}
