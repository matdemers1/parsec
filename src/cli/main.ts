import { randomBytes } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import { config } from "../config.ts";
import { migrate, sql } from "../db/index.ts";
import { upsertOwner } from "../auth/login.ts";
import { resealSecrets } from "../auth/reseal.ts";
import { storageReport } from "../domain/storage.ts";
import { reconcileFiles } from "../domain/reconcile.ts";
import { bootstrap } from "../boot.ts";
import { addAddons } from "../domain/addons.ts";
import { ensureRender, plate3mf } from "../domain/assets.ts";
import { downloadNozzles } from "../domain/feeds.ts";
import { loadSteps, renderPages } from "../domain/booklet.ts";
import { importCatalogue } from "../domain/catalogue.ts";
import { projectBySlug, projectDirs, type Project } from "../domain/projects.ts";
import { createGeneratedLibrary, generateFile } from "../domain/generate.ts";
import { GRIDFINITY_SOURCE, standardCatalog } from "../domain/gridfinity.ts";
import { createLibrary, indexLibrary, libraryArt, libraryRoot, type Library } from "../domain/library.ts";
import { plan } from "../domain/planner.ts";
import { attachOutlines, colourMap, projectModel, replan, reprintPieces, seedFilaments, type PlateRow } from "../domain/service.ts";
import { SEED_DIR } from "../routes/api.ts";
import { readPending, reconcileJobs, syncCard } from "../domain/printerArchive.ts";
import { summarizeJob } from "../domain/history.ts";
import { scrubArchive } from "../domain/rawScrub.ts";
import { backupEnv, backupLoop, listBackups, restoreBackup, takeBackup, backupSettings } from "../ops/backups.ts";
import { resetTotp } from "../auth/login.ts";
import { audit } from "../auth/rbac.ts";
import { seedDemo } from "../demo/seed.ts";

const USAGE = `parsec <command>      (PARSEC_PROJECT=<slug> picks the project; default: ${config.defaultProject})
  import                      re-read Print Order.md and the STLs (keeps preset overrides; the v1 build only)
  plan                        re-plan every plate that hasn't started
  owner <email> [file]        create an account or reset its password; the new password is written to
                              [file] (mode 600) or PARSEC_OWNER_PASSWORD is used. The first account is the admin.
  renders                     pre-render every part thumbnail
  booklet                     load the step map and render the step pages to WebP (owner-only images)
  plate3mf <printer> <seq> <out>   write one plate's 3MF (as the download would) to <out>; printer is its code
  reprint <printer> <seq> <elem> <count>   print <count> of a started plate's <elem> again, and re-plan (0 takes it back)
  bootstrap                   what the server does on first boot
  files reconcile [--fix]     after a restore: rows whose files are missing (--fix drops project-file rows with no file)
  storage                     what printer data costs to keep: printer tables, WAL and the raw archive, per printer-day
  secrets reseal              seal every stored secret again under PARSEC_SECRET_KEY (after a key change, with the
                              old key in PARSEC_SECRET_KEY_OLD)
  nest-bench                  plan the project both ways, box packer and outline nesting, and compare (writes nothing)
  library add <slug> <dir> <profile> <name…>   register a folder under LIBRARY_DIR as a model library, owned by the admin
                              (profile: 'vault-ussa', or '' to list by folder only)
  library index <slug>        read and measure every file (again only what changed), then make thumbnails and 3D previews
  library thumbs <slug>       make any missing thumbnails and 3D previews
  library gridfinity <slug> <name…>   make a generated Gridfinity library (bins and baseplates), owned by the admin
  library generate <slug>     make the generated library's standard catalog (needs the scad service)
  library addon <slug> <file> [source…]   add a Gridfinity add-on (.stl, .3mf or .zip) as the library's owner
  history sync <printer id> [MB]   list and copy a printer's storage card now (the server does this every 20 minutes;
                              don't run both at once), read its print files and rebuild jobs
  history rebuild [printer id]     read copied print files and rebuild jobs from the card copy (no printer needed)
  history summarize [job id]       work out job summaries again from their readings
  history scrub [printer id] [--fix]   count the raw printer messages on file that hold an access code, camera key or
                              signed link; --fix rewrites those day files without them (today's waits until tomorrow)
  backup run                  take a backup now (BACKUP_DIR; encrypted with restic when BACKUP_PASSWORD is set)
  backup loop                 the backup service: takes backups on the schedule set in Admin, and Back up now
  backup list                 the backups there are, newest first
  backup restore <id> --yes   wipe the database and load a backup (stop the app first; docs/RESTORE.md)
  2fa reset <email>           take away someone's two-step sign-in, when they've lost their phone
  unlock <email>              unlock an account locked after too many wrong passwords
  demo [file] [--big]         fill a fresh install (no accounts yet) with made-up people, printers, projects and
                              history; the demo password is written to [file] (mode 600) or printed. --big adds a
                              project of 7,500 pieces and 45 colors of filament`;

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
    case "reprint": {
      const [code, seq, elem, count] = args;
      if (!code || !seq || !elem || !count) throw new Error("usage: reprint <printer> <seq> <elem> <count>");
      const p = await project();
      const [plate] = await sql<{ id: number }[]>`
        select pl.id from plates pl join printers pr on pr.id = pl.printer_id where pl.project_id = ${p.id} and pr.code = ${code} and pl.seq = ${Number(seq)}`;
      if (!plate) throw new Error(`${p.slug} has no plate ${code} #${seq}`);
      console.log(await reprintPieces(sql, p.id, plate.id, elem, Number(count), null));
      break;
    }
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
      for (const r of rows) if (await ensureRender(dirs.files, dirs.data, r.elem, r.stl, r.hex ?? "#888888")) n++;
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
      const f = await plate3mf(sql, p, { filesDir: dirs.files, dataDir: dirs.data, seedDir: SEED_DIR, bedType: process.env.BED_TYPE ?? "Textured PEI Plate", nozzleMap: await downloadNozzles(sql, p) });
      writeFileSync(out, f.bytes());
      console.log(`${f.name}: ${p.pieces} pieces, ${p.preset}, ${p.filament_code} -> ${out}`);
      break;
    }
    case "booklet":
      console.log(`${await loadSteps(sql, (await project()).id, SEED_DIR)} steps loaded`);
      console.log(`${await renderPages(config.filesDir, config.dataDir)} pages rendered`);
      break;
    case "nest-bench": {
      // PARSEC-T-8.4: same parts, printers and settings; only the packer differs. Nothing is written.
      const p = await project();
      const { s, printers, parts } = await projectModel(sql, p.id);
      const t = performance.now();
      await attachOutlines(sql, p.id, parts);
      const outlinesMs = performance.now() - t;
      const map = await colourMap(sql, p.id);
      const run = (nesting: "box" | "outline") => {
        const t0 = performance.now();
        const r = plan({ parts, colourMap: map, settings: { ...s, nesting }, printers, locked: new Map() });
        return { plates: r.plates.length, pieces: r.plates.reduce((a, pl) => a + pl.layout.length, 0), ms: Math.round(performance.now() - t0) };
      };
      const box = run("box");
      const outline = run("outline");
      console.log(JSON.stringify({ project: p.slug, parts: parts.length, outlinesMs: Math.round(outlinesMs), box, outline, fewerPlates: box.plates - outline.plates }));
      break;
    }
    case "library": {
      const [sub, slug, ...rest] = args;
      if (sub === "add") {
        const [dir, profile, ...name] = rest;
        const [admin] = await sql<{ id: string }[]>`select id from users where user_can(id, 'admin.system') and status = 'active' order by created_at limit 1`;
        if (!admin) throw new Error("no admin account yet");
        const lib = await createLibrary(sql, admin.id, { slug, dir, profile: profile === "''" ? "" : profile, name: name.join(" ") || slug });
        console.log(`library ${lib.slug} -> ${libraryRoot(lib)}`);
        break;
      }
      if (sub === "gridfinity") {
        const [admin] = await sql<{ id: string }[]>`select id from users where user_can(id, 'admin.system') and status = 'active' order by created_at limit 1`;
        if (!admin) throw new Error("no admin account yet");
        const lib = await createGeneratedLibrary(sql, admin.id, { slug, name: rest.join(" ") || "Gridfinity", source: GRIDFINITY_SOURCE });
        console.log(`library ${lib.slug} -> ${libraryRoot(lib)}`);
        break;
      }
      const [lib] = await sql<Library[]>`select * from libraries where slug = ${slug}`;
      if (!lib) throw new Error(`no library ${slug}`);
      if (sub === "addon") {
        const [file, ...source] = rest;
        if (!file) throw new Error("usage: library addon <slug> <file> [source…]");
        const r = await addAddons(sql, lib, lib.owner_id, basename(file), readFileSync(file), source.join(" "));
        for (const a of r.added) console.log(`${a.path}: ${a.shape.how}; ${a.shape.height.toFixed(1)} mm tall`);
        for (const n of r.notes) console.log(n);
        break;
      }
      if (sub === "generate") {
        const t = Date.now();
        const paths = standardCatalog();
        for (const [i, path] of paths.entries()) {
          await generateFile(sql, lib, path);
          if ((i + 1) % 20 === 0) console.log(`${i + 1}/${paths.length} made`);
        }
        await sql`update libraries set indexed_at = now() where id = ${lib.id}`;
        console.log(`${paths.length} files in ${Math.round((Date.now() - t) / 1000)} s`);
        break;
      }
      if (sub === "index") {
        const t = Date.now();
        console.log(JSON.stringify({ ...(await indexLibrary(sql, lib)), seconds: Math.round((Date.now() - t) / 1000) }));
      }
      if (sub === "index" || sub === "thumbs") {
        const files = await sql<{ id: number; path: string; mtime: Date | null }[]>`select id, path, mtime from library_files where library_id = ${lib.id} and type = 'stl' order by bytes`;
        const t = Date.now();
        let made = 0;
        for (const [i, f] of files.entries()) {
          made += libraryArt(lib, f);
          if ((i + 1) % 50 === 0) console.log(`${i + 1}/${files.length} files`);
        }
        console.log(`${files.length} files, ${made} thumbnails and previews made in ${Math.round((Date.now() - t) / 1000)} s`);
      } else if (sub !== "index") throw new Error("library add|index|thumbs");
      break;
    }
    case "files": {
      // After a restore (PARSEC-T-25.6): rows whose files are missing. --fix drops project-file rows with no file.
      if (args[0] !== "reconcile") throw new Error("usage: parsec files reconcile [--fix]");
      const r = await reconcileFiles(sql, config.dataDir, { fix: args.includes("--fix") });
      console.log(JSON.stringify(r, null, 2));
      break;
    }
    case "storage": {
      console.log(JSON.stringify(await storageReport(sql, join(config.dataDir, "printer-history")), null, 2));
      break;
    }
    case "secrets": {
      if (args[0] !== "reseal") throw new Error("usage: parsec secrets reseal");
      const r = await resealSecrets(sql, config.secretKey);
      console.log(`resealed ${r.resealed} secret(s)`, r.byColumn);
      break;
    }
    case "bootstrap":
      await bootstrap(SEED_DIR);
      break;
    case "history": {
      const [sub, a1, a2] = args;
      if (sub === "scrub") {
        const rest = args.slice(1);
        const fix = rest.includes("--fix");
        const ids = rest.filter((a) => a !== "--fix");
        if (ids.length > 1 || ids.some((a) => !/^\d+$/.test(a))) throw new Error("usage: history scrub [printer id] [--fix]");
        const r = await scrubArchive(join(config.dataDir, "printer-history"), { fix, printerId: ids[0] === undefined ? undefined : Number(ids[0]) });
        const hit = r.files.filter((f) => f.changed);
        for (const f of hit) console.log(`printer ${f.printerId} ${f.file}: ${f.changed} of ${f.lines} messages ${fix ? "scrubbed" : "to scrub"}`);
        for (const f of r.skipped) console.log(`printer ${f.printerId} ${f.file}: skipped, the server may still be writing it; run this again tomorrow (UTC)`);
        for (const f of r.failed) console.error(`printer ${f.printerId} ${f.file}: left as it was: ${f.error}`);
        console.log(`${hit.length} of ${r.files.length} files ${fix ? "rewritten" : "need it; nothing was changed, add --fix to rewrite them"}`);
        if (r.failed.length) process.exitCode = 1;
        break;
      }
      const ids = a1 ? [Number(a1)] : (await sql<{ id: number }[]>`select id from printers order by id`).map((r) => r.id);
      if (sub === "sync") {
        if (!a1) throw new Error("history sync <printer id> [MB]");
        const r = await syncCard(sql, config.secretKey, config.dataDir, Number(a1), { budgetBytes: (Number(a2) || 2000) * 1024 * 1024, log: console.log });
        console.log(JSON.stringify(r, null, 1));
      } else if (sub === "rebuild") {
        for (const id of ids) {
          const errors: string[] = [];
          const read = await readPending(sql, config.dataDir, id, errors);
          console.log(`printer ${id}: read ${read} print files${errors.length ? `, ${errors.length} errors` : ""}`, JSON.stringify(await reconcileJobs(sql, id)));
          for (const e of errors) console.log(`  ${e}`);
        }
      } else if (sub === "summarize") {
        const jobs = a1 ? [{ id: Number(a1) }] : await sql<{ id: number }[]>`select id from printer_jobs where source = 'watcher' and ended_at is not null order by id`;
        for (const j of jobs) await summarizeJob(sql, j.id);
        console.log(`${jobs.length} jobs summarized`);
      } else throw new Error("history sync|rebuild|summarize|scrub");
      break;
    }
    case "backup": {
      const env = backupEnv();
      if (!env.databaseUrl) throw new Error("DATABASE_URL isn't set");
      const [sub, id, yes] = args;
      if (sub === "run") {
        const r = await takeBackup(env, (await backupSettings(sql)).keepDays);
        console.log(r.snapshot ? `snapshot ${r.snapshot}: ${r.bytes} bytes, ${r.addedBytes ?? 0} new` : `${r.file}: ${r.bytes} bytes`);
      } else if (sub === "loop") await backupLoop(sql, env);
      else if (sub === "list") for (const b of await listBackups(env)) console.log(`${b.id}\t${b.kind}\t${b.at.toISOString()}${b.bytes === null ? "" : `\t${b.bytes}`}`);
      else if (sub === "restore") {
        if (!id) throw new Error("usage: backup restore <id> --yes (see backup list)");
        if (yes !== "--yes") throw new Error(`this wipes the database and loads ${id}; stop the app, then run it again with --yes`);
        const r = await restoreBackup(env, id);
        console.log(`restored ${id} (${r.kind}); start the app, then run: parsec files reconcile`);
      } else throw new Error("usage: backup run|loop|list|restore <id> --yes");
      break;
    }
    case "demo": {
      const big = args.includes("--big");
      const r = await seedDemo(sql, { big, seedDir: SEED_DIR, secretKey: config.secretKey, pepper: config.pepper, baseUrl: config.baseUrl, log: (l) => console.log(`  ${l}`) });
      const file = args.find((a) => !a.startsWith("--"));
      if (file) writeFileSync(file, `${r.accounts[0].email}\n${r.password}\n`, { mode: 0o600 });
      console.log(`demo data in ${r.seconds.toFixed(1)} s: ${r.projects} projects, ${r.plates} plates, ${r.jobs} print jobs`);
      for (const a of r.accounts) console.log(`  ${a.name.padEnd(12)} ${a.email.padEnd(20)} ${a.role.padEnd(15)} ${a.status}`);
      console.log(file ? `password for every active demo account written to ${file}` : `password for every active demo account: ${r.password}`);
      break;
    }
    case "2fa":
    case "unlock": {
      const email = cmd === "2fa" ? (args[0] === "reset" ? args[1] : undefined) : args[0];
      if (!email) throw new Error(cmd === "2fa" ? "usage: 2fa reset <email>" : "usage: unlock <email>");
      const [u] = await sql<{ id: string }[]>`select id from users where lower(email) = lower(${email})`;
      if (!u) throw new Error(`no account ${email}`);
      if (cmd === "2fa") {
        await resetTotp(sql, u.id);
        await audit(sql, { actorId: null, action: "user.totp_reset", targetUserId: u.id, detail: { by: "the command line" } });
        console.log(`two-step sign-in taken away from ${email}; they can sign in with their password and set it up again`);
      } else {
        await sql`update users set failed_signins = 0, locked_until = null where id = ${u.id}`;
        await audit(sql, { actorId: null, action: "auth.unlocked", targetUserId: u.id, detail: { email, by: "the command line" } });
        console.log(`${email} unlocked`);
      }
      break;
    }
    default:
      console.log(USAGE);
      process.exitCode = cmd ? 1 : 0;
  }
}

await main().finally(() => sql.end());
