import { diag } from "../domain/diag.ts";
import { sql } from "../db/index.ts";
import { Hono } from "hono";
import { config } from "../config.ts";
import type { Env } from "./auth.ts";
import { BRAND } from "../brand.ts";

/**
 * The MCP endpoint (PARSEC-T-12.3): Streamable HTTP, stateless, plain JSON replies (no event stream). Each tool calls
 * Parsec's own routes with the caller's credentials, so project roles, the token guard and a read token's limits apply
 * exactly as they do over HTTP; tools only shape the answers down to what a model needs. Read tokens see read tools only.
 */

type Fetch = (req: Request) => Response | Promise<Response>;
type Json = Record<string, unknown>;

const VERSIONS = ["2025-06-18", "2025-03-26", "2024-11-05"];

const INSTRUCTIONS = `${BRAND.name} plans 3D prints: projects hold parts, ${BRAND.name} lays them out on plates per printer, slices them for grams and hours, and tracks what's printed.
To add a model (for example from MakerWorld, which the user downloads themselves while signed in):
1. Upload the file (.3mf, .zip or .stl) with the shell command upload_command gives: it sends the file in 8 MB pieces through the resumable upload (one request can't carry more than about 95 MB) and prints the path.
2. start_import with the uploaded path, and a source (the model page URL, title, designer, license) so the credit is kept.
3. review_import until slicing is done; fix quantities, filament or presets with edit_import_part; drop parts that aren't wanted.
4. commit_import only after the user agrees: it adds the parts to the print queue.
Projects are named by slug. Never commit an import or create a project the user didn't ask for.`;

/**
 * The upload as one shell line (PARSEC-T-25.4): start a resumable upload, send 8 MB pieces at their offsets, finish
 * it. Runs in a subshell, so a failure stops it without closing the caller's shell. Needs only sh, curl, wc, tail,
 * head and sed.
 */
export function uploadCommand(file: string, name: string, projectUrl: string): string {
  const q = (s: string) => `'${s.replace(/'/g, `'\\''`)}'`;
  const chunk = 8 * 1024 * 1024;
  return [
    `(f=${q(file)}; u=${q(projectUrl)}; a="Authorization: Bearer $PARSEC_TOKEN"`,
    `size=$(wc -c <"$f" | tr -d ' ')`,
    `r=$(curl -fsS -H "$a" -H 'Content-Type: application/json' -d ${q(`{"name":${JSON.stringify(name)},"size":`)}"$size"'}' "$u/uploads") || exit 1`,
    `case "$r" in *'"duplicate"'*) echo "$r"; exit 0;; esac`,
    `id=$(printf %s "$r" | sed 's/.*"id":"\\([^"]*\\)".*/\\1/'); off=$(printf %s "$r" | sed 's/.*"received":\\([0-9]*\\).*/\\1/')`,
    `while [ "$off" -lt "$size" ]; do tail -c +$((off+1)) "$f" | head -c ${chunk} | curl -fsS -X PUT -H "$a" --data-binary @- "$u/uploads/$id?offset=$off" >/dev/null || exit 1; off=$((off+${chunk})); [ "$off" -gt "$size" ] && off=$size; done`,
    `curl -fsS -X POST -H "$a" "$u/uploads/$id/complete")`,
  ].join("; ");
}

const P = { type: "string", description: "The project's slug (from list_projects)" };

interface Tool {
  name: string;
  description: string;
  write?: boolean;
  schema: Json;
  run: (a: Json, call: (method: string, path: string, body?: unknown) => Promise<unknown>) => Promise<unknown>;
}

const enc = encodeURIComponent;
const round = (n: number, d = 1) => Math.round(n * 10 ** d) / 10 ** d;

const TOOLS: Tool[] = [
  {
    name: "list_projects",
    description: "Projects you can see, with your role in each.",
    schema: { type: "object", properties: {} },
    run: async (_a, call) => {
      const ps = (await call("GET", "/api/projects")) as Json[];
      return ps.map((p) => ({ slug: p.slug, name: p.name, role: p.role ?? null, public: p.public, material: p.material }));
    },
  },
  {
    name: "create_project",
    description:
      "Make a new project. It gets all your printers unless you name printer ids (from list_printers). material is what it prints in: pla-basic (the default) or petg-hf (Bambu PETG HF); it picks the colours, slicer profiles and 3MF settings.",
    write: true,
    schema: {
      type: "object",
      properties: { name: { type: "string" }, public: { type: "boolean" }, printerIds: { type: "array", items: { type: "integer" } }, material: { type: "string", enum: ["pla-basic", "petg-hf"] } },
      required: ["name"],
    },
    run: (a, call) => call("POST", "/api/projects", { name: a.name, public: a.public ?? false, ...(a.printerIds ? { printerIds: a.printerIds } : {}), ...(a.material ? { material: a.material } : {}) }),
  },
  {
    name: "list_printers",
    description: "Your printers: id, code, model and bed size in mm.",
    schema: { type: "object", properties: {} },
    run: async (_a, call) => ((await call("GET", "/api/printers")) as Json[]).map((p) => ({ id: p.id, code: p.code, name: p.name, model: p.model, bed: p.bed })),
  },
  {
    name: "project_summary",
    description: "How a project stands: pieces printed, grams, hours left per printer, finish date, and filament needed against stock.",
    schema: { type: "object", properties: { project: P }, required: ["project"] },
    run: async (a, call) => {
      const base = `/api/p/${enc(String(a.project))}`;
      const o = (await call("GET", `${base}/overview`)) as Json & { material: Json; progress: Json; eta: Json; printers: Json[]; byColour: Json[]; needsSplit: Json[] };
      const stock = (await call("GET", `${base}/stock`)) as Json[];
      return {
        material: o.material,
        progress: { piecesPrinted: o.progress.pieces, pieces: o.progress.of, percent: round(Number(o.progress.percent)), kgPrinted: round(Number(o.progress.gramsDone) / 1000, 2), kgTotal: round(Number(o.progress.gramsTotal) / 1000, 2) },
        finish: { date: String(o.eta.date).slice(0, 10), printerHoursLeft: round(Number(o.eta.remainingPrinterHours)), utilisation: o.eta.utilisation },
        printers: o.printers.map((p) => {
          const q = p.queued as Json, pr = p.printing as Json;
          return { code: p.code, name: p.name, paused: p.paused, platesQueued: q.n, platesPrinting: pr.n, hoursLeft: round((Number(q.seconds) + Number(pr.seconds)) / 3600), kgLeft: round((Number(q.grams) + Number(pr.grams)) / 1000, 2) };
        }),
        byFilament: o.byColour.map((c) => ({ filament: (c.filament as Json | null)?.name ?? c.colour, code: (c.filament as Json | null)?.code ?? null, pieces: c.pieces, printed: c.done, kg: round(Number(c.grams) / 1000, 2) })),
        stock: stock.map((s) => ({ filament: s.name, code: s.code, tracked: s.tracked, onHandG: Math.round(Number(s.onHand)), needAllG: Math.round(Number(s.needAll)), short: s.short })),
        tooBigForAnyPrinter: o.needsSplit.length,
      };
    },
  },
  {
    name: "queue",
    description: "What each printer is printing and what's next: plate number, filament, pieces, hours, grams.",
    schema: { type: "object", properties: { project: P, limit: { type: "integer", description: "Plates per printer (default 8)" } }, required: ["project"] },
    run: async (a, call) => {
      const qs = ((await call("GET", `/api/p/${enc(String(a.project))}/queues?limit=${Number(a.limit ?? 8)}`)) as { printers: Json[] }).printers;
      const plate = (p: Json) => ({ seq: p.seq, filament: (p.filament as Json).name, pieces: p.pieces, hours: round(Number(p.hours)), grams: Math.round(Number(p.grams)), preset: p.preset, step: p.step });
      return qs.map((q) => ({ printer: q.code, name: q.name, paused: q.paused, printing: (q.printing as Json[]).map(plate), next: (q.queued as Json[]).map(plate) }));
    },
  },
  {
    name: "pause_printer",
    description:
      "Pause a printer for one project, or resume it (owner only). A paused printer keeps what it has printed or is printing there; the project's queued plates are re-planned onto its other printers. Use it to put one printer on one project and another on a second.",
    write: true,
    schema: { type: "object", properties: { project: P, printer: { type: "string", description: "Printer code, e.g. h2d or x1c" }, paused: { type: "boolean" } }, required: ["project", "printer", "paused"] },
    run: async (a, call) => {
      const base = `/api/p/${enc(String(a.project))}`;
      const ps = ((await call("GET", `${base}/project`)) as { printers: Json[] }).printers;
      const me = ps.find((p) => String(p.code).toLowerCase() === String(a.printer).toLowerCase());
      if (!me) throw new ToolFailed(`${a.printer} isn't on ${a.project}; its printers are ${ps.map((p) => p.code).join(", ") || "none"}`);
      const paused = ps.filter((p) => (p.id === me.id ? a.paused === true : p.paused === true)).map((p) => p.id);
      const r = (await call("PUT", `${base}/project/printers`, { printerIds: ps.map((p) => p.id), paused })) as Json;
      return { printer: me.code, paused: a.paused === true, plates: r.plates, needsSplit: r.needsSplit, waitingForPausedPrinter: r.waiting };
    },
  },
  {
    name: "reprint_pieces",
    description:
      "Print some of a plate's pieces again (editors). For pieces that came out unusable, e.g. printed before a part's clearance fit was set: they stay on the plate as printed and the re-plan queues that many more with the part's current fit. count 0 takes it back.",
    write: true,
    schema: {
      type: "object",
      properties: { project: P, plate: { type: "number", description: "Plate id" }, elem: { type: "string", description: "Part (element) on that plate" }, count: { type: "number", description: "How many of them to print again" } },
      required: ["project", "plate", "elem", "count"],
    },
    run: async (a, call) => {
      const r = (await call("POST", `/api/p/${enc(String(a.project))}/plates/${Number(a.plate)}/reprint`, { elem: String(a.elem), count: Number(a.count) })) as Json;
      return { reprinting: Number(a.count), plates: r.plates, needsSplit: r.needsSplit, waitingForPausedPrinter: r.waiting };
    },
  },
  {
    name: "check_in_plate",
    description:
      "Say how a finished plate went (editors): outcome 'good' if every piece is fine, or 'some' with the pieces that failed (part and how many of it), which are printed again in one re-plan. Answering again replaces the last answer.",
    write: true,
    schema: {
      type: "object",
      properties: {
        project: P,
        plate: { type: "number", description: "Plate id (a done plate)" },
        outcome: { type: "string", enum: ["good", "some"], description: "good: all fine; some: some pieces failed" },
        failed: {
          type: "array",
          description: "With 'some': each part that failed and how many of it to print again",
          items: { type: "object", properties: { elem: { type: "string" }, count: { type: "number" } }, required: ["elem", "count"] },
        },
      },
      required: ["project", "plate", "outcome"],
    },
    run: async (a, call) => {
      const failed = Array.isArray(a.failed) ? (a.failed as Json[]).map((f) => ({ elem: String(f.elem), count: Number(f.count) })) : [];
      const r = (await call("POST", `/api/p/${enc(String(a.project))}/plates/${Number(a.plate)}/check-in`, { outcome: String(a.outcome), failed })) as Json;
      const rp = r.replan as Json | null;
      return { outcome: r.outcome, reprinting: failed.reduce((n, f) => n + f.count, 0), plates: rp?.plates ?? null, needsSplit: rp?.needsSplit ?? [], waitingForPausedPrinter: rp?.waiting ?? [] };
    },
  },
  {
    name: "delete_part",
    description:
      "Delete a part from a project (editors; not the Falcon). Its pieces come out of its steps and the queue and the project re-plans. Pieces already printing or printed stay, so a part with some printed keeps just those. Ask the user first.",
    write: true,
    schema: { type: "object", properties: { project: P, elem: { type: "string", description: "The part's element id, as project_summary or the Parts page gives it" } }, required: ["project", "elem"] },
    run: async (a, call) => {
      const r = (await call("DELETE", `/api/p/${enc(String(a.project))}/parts/${enc(String(a.elem))}`)) as Json;
      return { removed: r.removed, keptPrinted: r.kept, plates: r.plates };
    },
  },
  {
    name: "list_files",
    description: "Files uploaded to a project (the paths start_import takes).",
    schema: { type: "object", properties: { project: P }, required: ["project"] },
    run: async (a, call) => ((await call("GET", `/api/p/${enc(String(a.project))}/source-files`)) as Json[]).map((f) => ({ path: f.path, mb: round(Number(f.size) / 2 ** 20, 2) })),
  },
  {
    name: "upload_command",
    description: "The shell command that uploads a local file into a project in 8 MB pieces, resumable, any size within the quota (the token comes from $PARSEC_TOKEN, never pasted). It prints the uploaded path.",
    schema: { type: "object", properties: { project: P, file: { type: "string", description: "Local path to the .3mf, .zip or .stl" }, name: { type: "string", description: "Name to keep it under (defaults to the file's)" } }, required: ["project", "file"] },
    run: async (a) => {
      const file = String(a.file);
      const name = String(a.name ?? file.split("/").pop());
      return { command: uploadCommand(file, name, `${config.baseUrl}/api/p/${enc(String(a.project))}`), then: "start_import with the path it prints" };
    },
  },
  {
    name: "start_import",
    description: "Read uploaded files into a draft import: every part measured, oriented and queued for slicing. Nothing is printed until commit_import. Give a source for models from a site such as MakerWorld.",
    write: true,
    schema: {
      type: "object",
      properties: {
        project: P,
        paths: { type: "array", items: { type: "string" }, description: "Paths from the upload or list_files" },
        source: { type: "object", properties: { url: { type: "string" }, title: { type: "string" }, designer: { type: "string" }, license: { type: "string" } }, required: ["url"] },
      },
      required: ["project", "paths"],
    },
    run: async (a, call) => {
      const d = (await call("POST", `/api/p/${enc(String(a.project))}/imports`, { paths: a.paths, source: a.source ?? null })) as Json;
      return { importId: d.id, parts: (d.elems as string[]).length, warnings: d.warnings, next: "review_import (slicing takes a minute or two)" };
    },
  },
  {
    name: "review_import",
    description: "A draft import as the planner sees it: each part's size, quantity, section, filament, preset, which printers fit it, and sliced grams and hours; totals per filament.",
    schema: { type: "object", properties: { project: P, importId: { type: "integer" } }, required: ["project", "importId"] },
    run: async (a, call) => {
      const d = (await call("GET", `/api/p/${enc(String(a.project))}/imports/${Number(a.importId)}`)) as Json & { parts: Json[] };
      const filaments = new Map(((await call("GET", "/api/filaments")) as Json[]).map((f) => [f.code, f.name]));
      const per = new Map<string, { grams: number; hours: number; pieces: number }>();
      let hours = 0, grams = 0, slicing = 0;
      for (const p of d.parts) {
        const f = String(filaments.get(p.filament) ?? p.filament);
        const t = per.get(f) ?? { grams: 0, hours: 0, pieces: 0 };
        t.grams += Number(p.grams) * Number(p.qty);
        t.hours += Number(p.hours) * Number(p.qty);
        t.pieces += Number(p.qty);
        per.set(f, t);
        grams += Number(p.grams) * Number(p.qty);
        hours += Number(p.hours) * Number(p.qty);
        if (p.slicing === "slicing") slicing++;
      }
      return {
        importId: d.id,
        status: d.status,
        source: d.source ?? null,
        warnings: d.warnings,
        stillSlicing: slicing,
        totals: { pieces: d.parts.reduce((s, p) => s + Number(p.qty), 0), grams: Math.round(grams), kg: round(grams / 1000, 2), printHours: round(hours) },
        byFilament: [...per].map(([filament, t]) => ({ filament, pieces: t.pieces, grams: Math.round(t.grams), hours: round(t.hours) })),
        parts: d.parts.map((p) => ({
          elem: p.elem, name: p.name, section: p.section, qty: p.qty, sizeMm: (p.size as number[]).map((v) => round(v)), filament: filaments.get(p.filament) ?? p.filament, filamentCode: p.filament,
          preset: p.preset, printers: p.printers, needsSplit: p.needsSplit, grams: round(Number(p.grams)), hours: round(Number(p.hours), 2), estimate: p.estSource, slicing: p.slicing,
        })),
      };
    },
  },
  {
    name: "edit_import_part",
    description: "Change a draft part: name, quantity, preset (strength or standard), filament code (from list_filaments) or section.",
    write: true,
    schema: {
      type: "object",
      properties: { project: P, importId: { type: "integer" }, elem: { type: "string" }, name: { type: "string" }, qty: { type: "integer" }, preset: { type: "string", enum: ["strength", "standard"] }, filament: { type: "string" }, section: { type: "string" } },
      required: ["project", "importId", "elem"],
    },
    run: async (a, call) => {
      const { project, importId, elem, ...edit } = a;
      return call("PATCH", `/api/p/${enc(String(project))}/imports/${Number(importId)}/parts/${enc(String(elem))}`, edit);
    },
  },
  {
    name: "drop_import_parts",
    description: "Take parts out of a draft import.",
    write: true,
    schema: { type: "object", properties: { project: P, importId: { type: "integer" }, elems: { type: "array", items: { type: "string" } } }, required: ["project", "importId", "elems"] },
    run: (a, call) => call("POST", `/api/p/${enc(String(a.project))}/imports/${Number(a.importId)}/drop`, { elems: a.elems }),
  },
  {
    name: "commit_import",
    description: "Add a reviewed draft's parts to the project and re-plan the plates. Only when the user has agreed.",
    write: true,
    schema: { type: "object", properties: { project: P, importId: { type: "integer" } }, required: ["project", "importId"] },
    run: async (a, call) => {
      await call("POST", `/api/p/${enc(String(a.project))}/imports/${Number(a.importId)}/commit`);
      return { committed: true, next: "project_summary or queue to see the new plates" };
    },
  },
  {
    name: "discard_import",
    description: "Throw away a draft import (its uploaded files stay).",
    write: true,
    schema: { type: "object", properties: { project: P, importId: { type: "integer" } }, required: ["project", "importId"] },
    run: (a, call) => call("POST", `/api/p/${enc(String(a.project))}/imports/${Number(a.importId)}/discard`),
  },
  {
    name: "list_filaments",
    description:
      "Bambu filament codes and names with their material (pla-basic: PLA Basic, petg-hf: PETG HF), for edit_import_part and manifests. A project only takes colours of its own material.",
    schema: { type: "object", properties: { search: { type: "string" }, material: { type: "string", enum: ["pla-basic", "petg-hf"] } } },
    run: async (a, call) => {
      const fs = (await call("GET", `/api/filaments${a.material ? `?material=${enc(String(a.material))}` : ""}`)) as Json[];
      const q = String(a.search ?? "").toLowerCase();
      return fs.filter((f) => !q || String(f.name).toLowerCase().includes(q) || String(f.code).includes(q)).map((f) => ({ code: f.code, name: f.name, material: f.material }));
    },
  },
  {
    name: "model_sources",
    description: "Where a project's imported models came from: page, title, designer, license.",
    schema: { type: "object", properties: { project: P }, required: ["project"] },
    run: (a, call) => call("GET", `/api/p/${enc(String(a.project))}/sources`),
  },
];

class ToolFailed extends Error {}

export function mcpRoutes(fetchApp: Fetch) {
  const r = new Hono<Env>();

  r.get("/", (c) => c.json({ error: "this endpoint takes JSON-RPC over POST" }, 405, { Allow: "POST" }));
  r.delete("/", (c) => c.body(null, 405, { Allow: "POST" }));

  r.post("/", async (c) => {
    if (!c.get("userId")) {
      return c.json({ jsonrpc: "2.0", id: null, error: { code: -32001, message: `send an API token: Authorization: Bearer pst_… (make one in ${BRAND.name} under Account → API)` } }, 401, { "WWW-Authenticate": 'Bearer realm="parsec"' });
    }
    const readOnly = c.get("token")?.scope === "read";
    const tools = TOOLS.filter((t) => !(readOnly && t.write));
    // Tools call the app as the caller: the same bearer token, or the same session cookie.
    const auth: Record<string, string> = {};
    for (const h of ["authorization", "cookie"]) {
      const v = c.req.header(h);
      if (v) auth[h] = v;
    }
    const call = async (method: string, path: string, body?: unknown) => {
      const res = await fetchApp(
        new Request(new URL(path, "http://parsec.internal"), { method, headers: { ...auth, ...(body !== undefined ? { "content-type": "application/json" } : {}) }, body: body !== undefined ? JSON.stringify(body) : undefined }),
      );
      const out = await res.json().catch(() => null);
      if (!res.ok) throw new ToolFailed((out as Json | null)?.error ? String((out as Json).error) : `${method} ${path} failed (${res.status})`);
      return out;
    };

    const handle = async (m: Json): Promise<Json | null> => {
      const id = m.id ?? null;
      const ok = (result: unknown) => ({ jsonrpc: "2.0", id, result });
      const fail = (code: number, message: string) => ({ jsonrpc: "2.0", id, error: { code, message } });
      if (m.jsonrpc !== "2.0" || typeof m.method !== "string") return fail(-32600, "not a JSON-RPC 2.0 request");
      // Notifications get no reply.
      if (m.id === undefined) return null;
      const params = (m.params ?? {}) as Json;
      switch (m.method) {
        case "initialize": {
          const asked = String(params.protocolVersion ?? "");
          return ok({ protocolVersion: VERSIONS.includes(asked) ? asked : VERSIONS[0], capabilities: { tools: {} }, serverInfo: { name: "parsec", title: `${BRAND.name}`, version: "1.12.0" }, instructions: INSTRUCTIONS });
        }
        case "ping":
          return ok({});
        case "tools/list":
          return ok({ tools: tools.map((t) => ({ name: t.name, description: t.description, inputSchema: t.schema, ...(t.write ? {} : { annotations: { readOnlyHint: true } }) })) });
        case "tools/call": {
          const tool = tools.find((t) => t.name === params.name);
          if (!tool) return fail(-32602, TOOLS.some((t) => t.name === params.name) ? `${String(params.name)} needs a write token` : `no tool called ${String(params.name)}`);
          try {
            const result = await tool.run((params.arguments ?? {}) as Json, call);
            return ok({ content: [{ type: "text", text: JSON.stringify(result, null, 1) }] });
          } catch (e) {
            if (e instanceof ToolFailed) return ok({ content: [{ type: "text", text: e.message }], isError: true });
            void diag(sql, "api.5xx", { level: "error", message: e instanceof Error ? e.message : String(e), detail: { component: "mcp", tool: tool.name, err: e } });
            return ok({ content: [{ type: "text", text: `${tool.name} went wrong inside ${BRAND.name}; the server log has the details` }], isError: true });
          }
        }
        default:
          return fail(-32601, `no method ${m.method}`);
      }
    };

    const raw = await c.req.json().catch(() => undefined);
    if (raw === undefined) return c.json({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "not JSON" } }, 400);
    if (Array.isArray(raw)) {
      const replies = (await Promise.all(raw.map((m) => handle(m as Json)))).filter(Boolean);
      return replies.length ? c.json(replies) : c.body(null, 202);
    }
    const reply = await handle(raw as Json);
    return reply ? c.json(reply) : c.body(null, 202);
  });

  return r;
}
