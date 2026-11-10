import { randomBytes } from "node:crypto";
import { writeFileSync } from "node:fs";
import { config } from "../config.ts";
import { migrate, sql } from "../db/index.ts";
import { upsertOwner } from "../auth/login.ts";
import { bootstrap } from "../boot.ts";
import { ensureRender, plate3mf } from "../domain/assets.ts";
import { loadSteps, renderPages } from "../domain/booklet.ts";
import { importCatalogue } from "../domain/catalogue.ts";
import { replan, seedFilaments, type PlateRow } from "../domain/service.ts";
import { SEED_DIR } from "../routes/api.ts";

const USAGE = `parsec <command>
  import                      re-read Print Order.md and the STLs (keeps preset overrides)
  plan                        re-plan every plate that hasn't started
  owner <email> [file]        create the owner or reset their password; the new password is written to
                              [file] (mode 600) or PARSEC_OWNER_PASSWORD is used. There is no sign-up route.
  renders                     pre-render every part thumbnail
  booklet                     load the step map and render the step pages to WebP (owner-only images)
  plate3mf <printer> <seq> <out>   write one plate's 3MF (as the owner download would) to <out>
  bootstrap                   what the server does on first boot`;

const [cmd, ...args] = process.argv.slice(2);

async function main() {
  await migrate();
  switch (cmd) {
    case "import":
      await importCatalogue(sql, config.filesDir, SEED_DIR);
      await seedFilaments(sql, SEED_DIR);
      break;
    case "plan":
      console.log(await replan(sql, null, "cli"));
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
      const rows = await sql<{ elem: string; stl: string; hex: string | null }[]>`select p.elem, p.stl, m.lego_hex as hex from parts p left join colour_map m on m.lego = p.colour`;
      let n = 0;
      for (const r of rows) if (ensureRender(config.filesDir, config.dataDir, r.elem, r.stl, r.hex ?? "#888888")) n++;
      console.log(`${n} renders in ${config.dataDir}/renders`);
      break;
    }
    case "plate3mf": {
      const [printer, seq, out] = args;
      const [p] = await sql<PlateRow[]>`select * from plates where printer = ${printer} and seq = ${Number(seq)}`;
      if (!p) throw new Error(`no plate ${printer} #${seq}`);
      const f = await plate3mf(sql, p, { filesDir: config.filesDir, dataDir: config.dataDir, seedDir: SEED_DIR, bedType: process.env.BED_TYPE ?? "Textured PEI Plate" });
      writeFileSync(out, f.bytes());
      console.log(`${f.name}: ${p.pieces} pieces, ${p.preset}, ${p.filament_code} -> ${out}`);
      break;
    }
    case "booklet":
      console.log(`${await loadSteps(sql, SEED_DIR)} steps loaded`);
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
