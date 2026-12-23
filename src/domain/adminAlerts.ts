import type { Sql } from "../db/index.ts";
import { onAudit, type AuditInput } from "../auth/rbac.ts";
import { ADMIN_ALERT_KINDS, type AdminAlertKind } from "../shared/alertKinds.ts";
import { notifyUser } from "./alerts.ts";
import { BRAND } from "../brand.ts";

/**
 * Alerts for admins (PARSEC-T-34.5), raised from audit entries: shown on their Home and under Admin → Alerts, and
 * pushed to the phones and browsers they set up for printer alerts. Who gets them: everyone who can read the audit
 * log, since each alert opens its entry. Each kind can be turned off per admin.
 */
export { ADMIN_ALERT_KINDS, type AdminAlertKind };
export const isAlertKind = (k: string): k is AdminAlertKind => k in ADMIN_ALERT_KINDS;

/** Failed sign-ins for one email or from one address in 15 minutes before it's worth telling anyone. */
export const FAILED_SIGNINS = 5;

interface Deps {
  sql: Sql;
  secretKey: string;
  baseUrl: string;
}

/** What an audit entry means for admins, if anything. */
async function alertFor(sql: Sql, e: AuditInput & { id: number }): Promise<{ kind: AdminAlertKind; title: string; body: string; key: string } | null> {
  const d = e.detail ?? {};
  const name = async (id: string | null | undefined) => {
    if (!id) return "someone";
    const [u] = await sql<{ n: string }[]>`select coalesce(nullif(display_name, ''), email) as n from users where id = ${id}`;
    return u?.n ?? "someone";
  };
  switch (e.action) {
    case "signup.requested":
      return { kind: "signup", title: `Someone wants a ${BRAND.name} account`, body: `${String(d.name || d.email)}${d.note ? `: ${String(d.note)}` : ""}`, key: `signup:${e.targetUserId}` };
    case "signin.help_asked":
      return {
        kind: "signin_help",
        title: d.kind === "phone" ? "Someone lost their authenticator" : "Someone forgot their password",
        body: `${await name(e.targetUserId)} can't sign in. Check it's really them first.`,
        key: `help:${e.targetUserId}`,
      };
    case "auth.locked":
      return { kind: "failed_signins", title: "An account was locked", body: `${String(d.email)}: too many wrong passwords in a row`, key: `locked:${String(d.email)}` };
    case "auth.failed": {
      const [r] = await sql<{ by_email: number; by_ip: number; told: boolean }[]>`
        select count(*) filter (where detail ->> 'email' = ${String(d.email ?? "")})::int as by_email,
          count(*) filter (where ip = ${e.ip ?? null} or (ip is not distinct from (select ip from audit_log where id = ${e.id})))::int as by_ip,
          exists (select 1 from admin_alerts where kind = 'failed_signins' and at > now() - interval '1 hour' and body like ${`%${String(d.email ?? "")}%`}) as told
        from audit_log where action = 'auth.failed' and at > now() - interval '15 minutes'`;
      if (!r || r.told || (r.by_email < FAILED_SIGNINS && r.by_ip < FAILED_SIGNINS)) return null;
      return { kind: "failed_signins", title: "Repeated failed sign-ins", body: `${r.by_email} for ${String(d.email)} in 15 minutes`, key: `failed:${String(d.email)}` };
    }
    case "user.role_changed":
    case "signup.approved": {
      const role = String(d.to ?? d.role ?? "");
      const [r] = await sql<{ admin: boolean; name: string }[]>`select exists (select 1 from unnest(permissions) p where p like 'admin.%') as admin, name from roles where id = ${role}`;
      if (!r?.admin) return null;
      return { kind: "new_admin", title: "Someone was given admin permissions", body: `${await name(e.targetUserId)} is now ${r.name}, by ${await name(e.actorId)}`, key: `admin:${e.targetUserId}` };
    }
    case "group.member_added": {
      const [g] = await sql<{ admin: boolean; name: string }[]>`
        select exists (select 1 from unnest(r.permissions) p where p like 'admin.%') as admin, g.name from groups g join roles r on r.id = g.role_id where g.id = ${Number(d.groupId)}`;
      if (!g?.admin) return null;
      return { kind: "new_admin", title: "Someone was given admin permissions", body: `${await name(e.targetUserId)} joined ${g.name}, which carries admin permissions`, key: `admin:${e.targetUserId}` };
    }
    case "token.created": {
      if (d.scope !== "write") return null;
      const [u] = await sql<{ ok: boolean }[]>`select user_can(${e.actorId ?? null}, 'printers.control') as ok`;
      if (!u?.ok) return null;
      return { kind: "printer_token", title: "An API token that can run printers", body: `${await name(e.actorId)} made the write token “${String(d.name)}”`, key: `token:${e.id}` };
    }
    case "printer.added":
      return { kind: "printer_added", title: "A printer was added", body: `${await name(e.actorId)} added ${String(d.name ?? e.object ?? "a printer")}`, key: `printer:${e.id}` };
  }
  return null;
}

/** Raise alerts as audit entries are written. Errors are logged and dropped: an alert never fails the change. */
export function startAdminAlerts(deps: Deps) {
  onAudit((e) => {
    void (async () => {
      const a = await alertFor(deps.sql, e);
      if (!a) return;
      await deps.sql`insert into admin_alerts (kind, title, body, audit_id) values (${a.kind}, ${a.title}, ${a.body}, ${e.id})`;
      const admins = await deps.sql<{ id: string }[]>`
        select u.id from users u where u.status = 'active' and user_can(u.id, 'admin.audit')
          and not exists (select 1 from admin_alert_mutes m where m.user_id = u.id and m.kind = ${a.kind})`;
      for (const { id } of admins) await notifyUser(deps.sql, deps, id, { title: a.title, body: a.body, key: a.key }, `/admin/audit?entry=${e.id}`);
    })().catch((err) => console.error("[admin alerts]", err));
  });
}

export async function listAlerts(sql: Sql, userId: string, limit = 50) {
  const alerts = await sql<{ id: number; at: Date; kind: AdminAlertKind; title: string; body: string; auditId: number | null; seen: boolean }[]>`
    select a.id, a.at, a.kind, a.title, a.body, a.audit_id as "auditId", exists (select 1 from admin_alert_seen s where s.alert_id = a.id and s.user_id = ${userId}) as seen
    from admin_alerts a where not exists (select 1 from admin_alert_mutes m where m.user_id = ${userId} and m.kind = a.kind)
    order by a.id desc limit ${Math.min(Math.max(limit, 1), 200)}`;
  const muted = (await sql<{ kind: AdminAlertKind }[]>`select kind from admin_alert_mutes where user_id = ${userId}`).map((m) => m.kind);
  return { alerts, muted, unseen: alerts.filter((a) => !a.seen).length };
}

export async function unseenAlertCount(sql: Sql, userId: string): Promise<number> {
  const [r] = await sql<{ n: number }[]>`
    select count(*)::int as n from admin_alerts a where a.at > now() - interval '30 days'
      and not exists (select 1 from admin_alert_seen s where s.alert_id = a.id and s.user_id = ${userId})
      and not exists (select 1 from admin_alert_mutes m where m.user_id = ${userId} and m.kind = a.kind)`;
  return r.n;
}

export async function markAlertsSeen(sql: Sql, userId: string, ids: number[] | "all") {
  if (ids === "all") await sql`insert into admin_alert_seen (alert_id, user_id) select id, ${userId} from admin_alerts on conflict do nothing`;
  else if (ids.length) await sql`insert into admin_alert_seen (alert_id, user_id) select id, ${userId} from admin_alerts where id = any(${ids}::bigint[]) on conflict do nothing`;
}

export async function setAlertMutes(sql: Sql, userId: string, muted: AdminAlertKind[]) {
  await sql.begin(async (tx) => {
    await tx`delete from admin_alert_mutes where user_id = ${userId}`;
    for (const k of new Set(muted)) await tx`insert into admin_alert_mutes (user_id, kind) values (${userId}, ${k})`;
  });
}
