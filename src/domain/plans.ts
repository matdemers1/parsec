import type { Sql } from "../db/index.ts";
import { audit } from "../auth/rbac.ts";
import { edition } from "../edition.ts";
import { NotFound } from "./projects.ts";
import { BRAND } from "../brand.ts";
import { registerWorkError } from "../work/jobs.ts";

/**
 * Plans on hosted Parsec (PARSEC-T-23.2). Self-hosted Parsec has no plans: every check here passes there.
 * - Basic: plan, slice and track prints. Printers are set up by hand; plates are printed from Bambu Studio or Handy.
 * - Farm: Basic, plus live printers (through a Parsec relay, PARSEC-T-23.4): status, sending plates, controls, the
 *   printer's storage and camera, up to an allowance of printers live at once.
 * A printer goes by its owner's plan, whoever is using it: someone it's shared with at Control uses the owner's Farm.
 */

export type Plan = "basic" | "farm";
export const PLANS = ["basic", "farm"] as const;

export const PLAN_INFO: Record<Plan, { name: string; live: boolean; printers: number; blurb: string }> = {
  basic: {
    name: "Basic",
    live: false,
    printers: 0,
    blurb: "Plan, slice and track prints. Printers are set up by hand, and plates are printed from Bambu Studio or Handy.",
  },
  farm: {
    name: "Farm",
    live: true,
    printers: 10,
    blurb: `Everything in Basic, plus live printers through a ${BRAND.name} relay: status, sending plates, controls and history.`,
  },
};

/** A printer feature the owner's plan doesn't include: 402, with the plan that would. */
export class PlanRequired extends Error {
  constructor(
    message: string,
    readonly needs: Plan = "farm",
  ) {
    super(message);
  }
}
registerWorkError("PlanRequired", PlanRequired, (m, x) => new PlanRequired(m, (x.needs as Plan) ?? "farm"));

export interface AccountPlan {
  plan: Plan;
  name: string;
  /** Printers that may be live at once. */
  printers: number;
  /** Printers live now (watched any way but "not watched"). */
  live: number;
}

const hosted = () => edition() === "hosted";

async function row(sql: Sql, userId: string) {
  const [u] = await sql<{ plan: Plan; plan_printers: number | null; live: number }[]>`
    select u.plan, u.plan_printers, (select count(*)::int from printers p where p.owner_id = u.id and p.connection <> 'none') as live
    from users u where u.id = ${userId}`;
  return u ?? null;
}

const allowance = (u: { plan: Plan; plan_printers: number | null }) => (PLAN_INFO[u.plan].live ? (u.plan_printers ?? PLAN_INFO[u.plan].printers) : 0);

/** Someone's plan on hosted Parsec; null on self-hosted, where there are none. */
export async function accountPlan(sql: Sql, userId: string): Promise<AccountPlan | null> {
  if (!hosted()) return null;
  const u = await row(sql, userId);
  if (!u) return null;
  return { plan: u.plan, name: PLAN_INFO[u.plan].name, printers: allowance(u), live: u.live };
}

/**
 * Before anything reaches a printer (a command, a send, its storage, its camera): its owner's plan must have live
 * printers. Passes on self-hosted.
 */
export async function requireLivePrinter(sql: Sql, printerId: number): Promise<void> {
  if (!hosted()) return;
  const [p] = await sql<{ plan: Plan }[]>`select u.plan from printers p join users u on u.id = p.owner_id where p.id = ${printerId}`;
  if (!p) throw new NotFound("no such printer");
  if (!PLAN_INFO[p.plan].live) throw new PlanRequired("Live printers are part of the Farm plan. On Basic, download plates and print them from Bambu Studio or Handy.");
}

/**
 * Before a printer is switched to a live connection: the owner's plan must have live printers, with room for one more
 * (the printer itself doesn't count if it's already live). Passes on self-hosted.
 */
export async function requireLiveRoom(sql: Sql, ownerId: string, printerId: number): Promise<void> {
  if (!hosted()) return;
  const u = await row(sql, ownerId);
  if (!u) throw new NotFound("no such account");
  const room = allowance(u);
  if (!room) throw new PlanRequired("Live printers are part of the Farm plan. On Basic, download plates and print them from Bambu Studio or Handy.");
  const [{ n }] = await sql<{ n: number }[]>`select count(*)::int as n from printers where owner_id = ${ownerId} and connection <> 'none' and id <> ${printerId}`;
  if (n >= room) throw new PlanRequired(`Your plan has room for ${room} live printer${room === 1 ? "" : "s"}, and ${n} ${n === 1 ? "is" : "are"} live. Switch one off first, or ask for more.`);
}

/**
 * Set someone's plan and allowance (an admin, until billing: PARSEC-T-23.6). Printers over the new allowance are
 * switched to not watched, newest first, so a downgrade never leaves more live than the plan allows. Says which.
 */
export async function setPlan(sql: Sql, who: { actorId: string; ip?: string }, userId: string, input: { plan?: Plan; printers?: number | null }) {
  const before = await row(sql, userId);
  if (!before) throw new NotFound("no such account");
  const plan = input.plan ?? before.plan;
  const printers = input.printers === undefined ? before.plan_printers : input.printers;
  const room = allowance({ plan, plan_printers: printers });
  const switchedOff = await sql.begin(async (tx) => {
    await tx`update users set plan = ${plan}, plan_printers = ${printers} where id = ${userId}`;
    const over = await tx<{ id: number; name: string }[]>`
      select id, name from printers where owner_id = ${userId} and connection <> 'none' order by id offset ${room}`;
    if (over.length) {
      const ids = over.map((p) => p.id);
      await tx`update printers set connection = 'none' where id = any(${ids}::int[])`;
      await tx`update printer_lan set enabled = false where printer_id = any(${ids}::int[])`;
      await tx`update printer_status set connected = false, error = null, updated_at = now() where printer_id = any(${ids}::int[])`;
    }
    return over.map((p) => p.name);
  });
  await audit(sql, {
    actorId: who.actorId,
    ip: who.ip,
    action: "user.plan_changed",
    targetUserId: userId,
    detail: { from: before.plan, to: plan, printersFrom: before.plan_printers, printersTo: printers, switchedOff },
  });
  return { plan, printers: room, switchedOff };
}
