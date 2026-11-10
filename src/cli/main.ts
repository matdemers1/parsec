import { randomBytes } from "node:crypto";
import { writeFileSync } from "node:fs";
import { config } from "../config.ts";
import { migrate, sql } from "../db/index.ts";
import { upsertOwner } from "../auth/login.ts";
import { bootstrap } from "../boot.ts";
import { ensureRender, plate3mf } from "../domain/assets.ts";
import { loadSteps, renderPages } from "../domain/booklet.ts";
import { importCatalogue } from "../domain/catalogue.ts";
import { projectBySlug, projectDirs, type Project } from "../domain/projects.ts";
import { replan, seedFilaments, type PlateRow } from "../domain/service.ts";
import { SEED_DIR } from "../routes/api.ts";

const USAGE = `parsec <command>      (PARSEC_PROJECT=<slug> picks the project; default: ${config.defaultProject})
  import                      re-read Print Order.md and the STLs (keeps preset overrides; the v1 build only)
  plan                        re-plan every plate that hasn't started
  owner <email> [file]        create an account or reset its password; the new password is written to
                              [file] (mode 600) or PARSEC_OWNER_PASSWORD is used. The first account is the admin.
  renders                     pre-render every part thumbnail
  booklet                     load the step map and render the step pages to WebP (owner-only images)
  plate3mf <printer> <seq> <out>   write one plate's 3MF (as the download would) to <out>; printer is its code
  bootstrap                   what the server does on first boot`;

async function project(): Promise<Project> {
  const p = await projectBySlug(sql, process.env.PARSEC_PROJECT ?? config.defaultProject);
  if (!p) throw new Error(`no project ${process.env.PARSEC_PROJECT ?? config.defaultProject}`);
  return p;
}

const [cmd, ...args] = process.argv.slice(2);

async function main() {
  await migrate();
  switch (cmd) {
    case "import": {
      const p = await project();
      if (p.kind !== "falcon") throw new Error("import reads Print Order.md: the v1 build only");
      await importCatalogue(sql, p.id, config.filesDir, SEED_DIR);
      await seedFilaments(sql, SEED_DIR);
      break;
    }
    case "plan":
      console.log(await replan(sql, (await project()).id, null, "cli"));
      break;
    case "owner": {
      const [email, file] = args;
      if (!email) throw new Error("owner needs an email");
      const password = process.env.PARSEC_OWNER_PASSWORD || randomBytes(18).toString("base64url");
      await upsertOwner({ sql, secretKey: config.secretKey, pepper: config.pepper }, email, password);
      if (!process.env.PARSEC_OWNER_PASSWORD) {
        if (!file) throw new Error("give a file to write the generated password to, or set PARSEC_OWNER_PASSWORD");
        writeFileSync(file, `${email}\n${password}\n`, { mode: 0o600 });
        console.log(`owner ${email}: password written to ${file}`);
      } else console.log(`owner ${email}: password set from PARSEC_OWNER_PASSWORD`);
      break;
    }
    case "renders": {
      const pj = await project();
      const dirs = projectDirs(pj);
      const rows = await sql<{ elem: string; stl: string; hex: string | null }[]>`
        select p.elem, p.stl, m.lego_hex as hex from parts p left join colour_map m on m.project_id = p.project_id and m.lego = p.colour where p.project_id = ${pj.id}`;
      let n = 0;
      for (const r of rows) if (ensureRender(dirs.files, dirs.data, r.elem, r.stl, r.hex ?? "#888888")) n++;
      console.log(`${n} renders in ${dirs.data}/renders`);
      break;
    }
    case "plate3mf": {
      const [printer, seq, out] = args;
      const pj = await project();
      const [p] = await sql<PlateRow[]>`
        select pl.* from plates pl join printers pr on pr.id = pl.printer_id where pl.project_id = ${pj.id} and pr.code = ${printer} and pl.seq = ${Number(seq)}`;
      if (!p) throw new Error(`no plate ${printer} #${seq}`);
      const dirs = projectDirs(pj);
      const f = await plate3mf(sql, p, { filesDir: dirs.files, dataDir: dirs.data, seedDir: SEED_DIR, bedType: process.env.BED_TYPE ?? "Textured PEI Plate" });
      writeFileSync(out, f.bytes());
      console.log(`${f.name}: ${p.pieces} pieces, ${p.preset}, ${p.filament_code} -> ${out}`);
      break;
    }
    case "booklet":
      console.log(`${await loadSteps(sql, (await project()).id, SEED_DIR)} steps loaded`);
      console.log(`${await renderPages(config.filesDir, config.dataDir)} pages rendered`);
      break;
    case "bootstrap":
      await bootstrap(SEED_DIR);
      break;
    default:
      console.log(USAGE);
      process.exitCode = cmd ? 1 : 0;
  }
}

await main().finally(() => sql.end());
