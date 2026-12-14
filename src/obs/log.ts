import { format } from "node:util";
import pino from "pino";
import { obsContext } from "./context.ts";
import { scrub, scrubString } from "./redact.ts";

/**
 * Parsec's server log (PARSEC-T-21.2): one JSON object per line on stdout, which `docker compose logs app` shows and
 * a log shipper can read as is. Every line carries the request id and user when there is one, and everything is
 * scrubbed of secrets (src/obs/redact.ts) on the way out.
 *
 * LOG_LEVEL picks the level (default info; tests default to silent). LOG_FORMAT=text prints `HH:MM:SS level
 * [component] message` instead, for a dev terminal.
 */
const level = process.env.LOG_LEVEL ?? (process.env.VITEST ? "silent" : "info");
const text = process.env.LOG_FORMAT === "text";

/** A logger with Parsec's fields and scrubbing; `stream` and `lvl` are for tests. */
export function createLog(stream?: pino.DestinationStream, lvl = level): pino.Logger {
  return pino(
    {
      level: lvl,
      base: { service: "parsec" },
      timestamp: pino.stdTimeFunctions.isoTime,
      messageKey: "msg",
      mixin() {
        const ctx = obsContext();
        return ctx
          ? {
              requestId: ctx.requestId,
              ...(ctx.userId ? { userId: ctx.userId } : {}),
            }
          : {};
      },
      formatters: {
        level: (label) => ({ level: label }),
        log: (obj) => scrub(obj) as Record<string, unknown>,
      },
      hooks: {
        // The message string itself (pino's formatters don't see it).
        logMethod(args, method) {
          const a = args.map((x) => (typeof x === "string" ? scrubString(x) : x)) as Parameters<typeof method>;
          return method.apply(this, a);
        },
      },
    },
    stream ?? (text ? textStream() : pino.destination(1)),
  );
}

export const log = createLog();

export type Logger = pino.Logger;
export const logger = (component: string): Logger => log.child({ component });

function textStream() {
  return {
    write(line: string) {
      try {
        const o = JSON.parse(line) as Record<string, unknown>;
        const { time, level: lv, msg, component, service: _s, requestId, err, ...rest } = o;
        const t = String(time ?? "").slice(11, 19);
        const extra = Object.keys(rest).length ? ` ${JSON.stringify(rest)}` : "";
        const req = requestId ? ` (${requestId})` : "";
        const e = err ? `\n  ${(err as { stack?: string; message?: string }).stack ?? (err as { message?: string }).message}` : "";
        process.stdout.write(`${t} ${String(lv).padEnd(5)} ${component ? `[${component}] ` : ""}${msg ?? ""}${req}${extra}${e}\n`);
      } catch {
        process.stdout.write(line);
      }
    },
  };
}

/**
 * Route the server's existing `console.*` calls into the structured log. They follow a `[tag] message` habit, so the
 * tag becomes the component; an Error argument becomes `err`, other objects go under `args`. Server only: the CLI
 * keeps printing to the terminal.
 */
export function bridgeConsole() {
  const emit =
    (lv: "debug" | "info" | "warn" | "error") =>
    (...args: unknown[]) => {
      let component: string | undefined;
      let first = args[0];
      if (typeof first === "string") {
        const m = /^\[([\w.-]+)\]\s*(.*)$/s.exec(first);
        if (m) {
          component = m[1];
          first = m[2];
        }
      }
      const rest = args.slice(1);
      const err = rest.find((x): x is Error => x instanceof Error);
      const objs = rest.filter((x) => x !== err && x !== null && typeof x === "object");
      const words = [first, ...rest.filter((x) => x === null || typeof x !== "object")].filter((x) => x !== "" && x !== undefined);
      const msg = format(...(words as unknown[])).trim() || err?.message || "";
      const fields: Record<string, unknown> = {};
      if (component) fields.component = component;
      if (err) fields.err = err;
      if (objs.length) fields.args = objs.length === 1 ? objs[0] : objs;
      log[lv](fields, msg);
    };
  console.log = emit("info");
  console.info = emit("info");
  console.warn = emit("warn");
  console.error = emit("error");
  console.debug = emit("debug");
}
