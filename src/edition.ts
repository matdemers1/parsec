import { BRAND } from "./brand.ts";

/**
 * Which edition this install is (PARSEC-T-23.1), from `PARSEC_EDITION`.
 * - `self` (the default): everything. Printers over the LAN, through Bambu's cloud, the camera, every control.
 * - `hosted` (parsecprint.com): Parsec never talks to printers directly and never signs in to Bambu or holds Bambu
 *   tokens. Printers connect through a Parsec relay on the customer's own network (PARSEC-T-23.4).
 * The server enforces this, not just the web app: routes refuse, and the watcher and syncs don't start what's off.
 */

export type Edition = "self" | "hosted";

export interface Capabilities {
  /** Printers watched and controlled over the LAN, from this server. */
  lan: boolean;
  /** Signing in to Bambu and watching printers through Bambu's cloud. */
  bambuCloud: boolean;
  /** Printers connected through a Parsec relay on the customer's network (PARSEC-T-23.4), on both editions. */
  relay: boolean;
  /** The live camera (go2rtc, which reaches printers over the LAN). */
  camera: boolean;
}

export function parseEdition(v: string | undefined): Edition {
  const s = (v ?? "").trim().toLowerCase();
  if (s === "" || s === "self") return "self";
  if (s === "hosted") return "hosted";
  throw new Error(`PARSEC_EDITION must be "self" or "hosted", not "${v}"`);
}

let current: Edition = parseEdition(process.env.PARSEC_EDITION);

export const edition = (): Edition => current;

/** Tests only: switch the edition for the next requests. */
export function setEdition(e: Edition) {
  current = e;
}

export function capabilities(e: Edition = current): Capabilities {
  const self = e === "self";
  return { lan: self, bambuCloud: self, relay: true, camera: self };
}

/** What a refused printer connection says on hosted Parsec. */
export const HOSTED_PRINTERS =
  `On hosted ${BRAND.name}, printers connect through a ${BRAND.name} relay on your own network, not directly or through Bambu's cloud. Pair one in Settings → Connections, or download a plate and print it from Bambu Studio or Handy, then tick it off here.`;
