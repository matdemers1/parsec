// Did a change move something nobody meant to move? (PARSEC-T-38.5)
//
//   npm run pictures            your working copy against origin/canary
//   npm run pictures -- <ref>   against another commit
//
// Takes a picture of every page (test/browser/pictures.ts) in both versions, on this machine, with the same data and the
// same frozen clock, and compares them. What differs is written to tmp/pictures/changed as before, after and difference
// side by side, and the check fails. For a change that's meant, name the pages in a commit message:
//   Looks-changed: today, project-plates        (or: Looks-changed: all)
import { execFileSync, spawn } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { chromium } from "@playwright/test";

const git = (...a) => execFileSync("git", a, { encoding: "utf8" }).trim();
const ref = process.argv[2] ?? "origin/canary";
const root = resolve("tmp/pictures");
rmSync(join(root, "changed"), { recursive: true, force: true });
mkdirSync(join(root, "changed"), { recursive: true });
const before = join(root, "before");
try {
  git("worktree", "remove", "--force", before);
} catch {
  // There wasn't one.
}
git("worktree", "prune");
git("worktree", "add", "--detach", before, ref);
const servers = [];
const done = (code) => {
  for (const s of servers)
    try {
      process.kill(-s.pid);
    } catch {
      // Gone already.
    }
  try {
    git("worktree", "remove", "--force", before);
  } catch {
    // Left for the next run to clear.
  }
  process.exit(code);
};
if (!existsSync(join(before, "test/browser/pictures.ts"))) {
  console.log(`${ref} is from before pages were compared: nothing to compare with.`);
  done(0);
}
const run = (cwd, cmd, args, env = {}) =>
  new Promise((ok, no) => {
    const p = spawn(cmd, args, { cwd, env: { ...process.env, ...env }, stdio: ["ignore", "ignore", "inherit"] });
    p.on("exit", (code) => (code ? no(new Error(`${cmd} ${args.join(" ")} in ${cwd}: ${code}`)) : ok()));
  });
const now = new Date();
now.setUTCHours(15, 0, 0, 0);
const FROZEN = now.toISOString();

async function pictures(cwd, name, port) {
  const env = { FROZEN, TZ: "UTC", PORT: String(port), BASE: `http://localhost:${port}`, BROWSER_DB: `parsec_browser_${name}`, BROWSER_ACCOUNT: resolve(cwd, `tmp/browser/${name}.json`), LOG_LEVEL: "error" };
  await run(cwd, "npx", ["vite", "build", "--config", "web/vite.config.ts"], { PARSEC_BUILD: "pictures" });
  mkdirSync(join(cwd, "tmp/browser"), { recursive: true });
  const server = spawn("npx", ["tsx", "test/browser/server.ts"], { cwd, env: { ...process.env, ...env }, stdio: ["ignore", "ignore", "inherit"], detached: true });
  servers.push(server);
  for (let i = 0; ; i++) {
    if (await fetch(`${env.BASE}/healthz`).then((r) => r.ok, () => false)) break;
    if (i > 60 || server.exitCode !== null) throw new Error(`the ${name} server didn't start`);
    await new Promise((r) => setTimeout(r, 1000));
  }
  // This version's camera for both, so only the app can differ. A page the version before didn't have is left out.
  await run(process.cwd(), "npx", ["tsx", "test/browser/pictures.ts", join(root, `${name}-pictures`)], { ...env, ...(name === "before" ? { MAY_BE_MISSING: "1" } : {}) });
}

try {
  if (!existsSync(join(before, "node_modules"))) {
    if (readFileSync(join(before, "package-lock.json"), "utf8").replace(/"version": "[^"]+"/, "") === readFileSync("package-lock.json", "utf8").replace(/"version": "[^"]+"/, "")) symlinkSync(resolve("node_modules"), join(before, "node_modules"));
    else await run(before, "npm", ["ci", "--no-audit", "--no-fund"]);
  }
  for (const n of ["before", "after"]) rmSync(join(root, `${n}-pictures`), { recursive: true, force: true });
  await Promise.all([pictures(before, "before", 8911), pictures(process.cwd(), "after", 8921)]);
} catch (e) {
  console.error(e.message);
  done(1);
}

// Compared in the browser that took them: no image library needed.
const browser = await chromium.launch({ channel: process.env.CI ? undefined : "chrome" });
const page = await browser.newPage();
const load = (n, f) => `data:image/png;base64,${readFileSync(join(root, `${n}-pictures`, f)).toString("base64")}`;
const was = new Set(readdirSync(join(root, "before-pictures")));
const is = readdirSync(join(root, "after-pictures")).sort();
const changed = [];
for (const f of is.filter((f) => was.has(f))) {
  const [a, b] = [load("before", f), load("after", f)];
  if (a === b) continue;
  const r = await page.evaluate(async ([a, b]) => {
    const [x, y] = await Promise.all([a, b].map(async (s) => createImageBitmap(await (await fetch(s)).blob())));
    const w = Math.max(x.width, y.width), h = Math.max(x.height, y.height);
    const px = (i) => {
      const g = new OffscreenCanvas(w, h).getContext("2d");
      g.drawImage(i, 0, 0);
      return g.getImageData(0, 0, w, h);
    };
    const [p, q] = [px(x), px(y)], d = new ImageData(w, h);
    let n = 0;
    for (let i = 0; i < p.data.length; i += 4) {
      const off = Math.max(Math.abs(p.data[i] - q.data[i]), Math.abs(p.data[i + 1] - q.data[i + 1]), Math.abs(p.data[i + 2] - q.data[i + 2]), Math.abs(p.data[i + 3] - q.data[i + 3])) > 12;
      if (off) n++;
      const grey = (q.data[i] + q.data[i + 1] + q.data[i + 2]) / 9;
      d.data.set(off ? [255, 60, 60, 255] : [grey, grey, grey, 255], i);
    }
    if (n < 40) return null;
    const out = new OffscreenCanvas(w * 3 + 40, h), g = out.getContext("2d");
    g.drawImage(x, 0, 0);
    g.drawImage(y, w + 20, 0);
    g.putImageData(d, w * 2 + 40, 0);
    const blob = await out.convertToBlob({ type: "image/png" });
    return { n, png: await new Promise((ok) => Object.assign(new FileReader(), { onload: (e) => ok(e.target.result.split(",")[1]) }).readAsDataURL(blob)) };
  }, [a, b]);
  if (!r) continue;
  writeFileSync(join(root, "changed", f), Buffer.from(r.png, "base64"));
  changed.push({ page: f.split(".")[0], f, n: r.n });
}
await browser.close();
const meant = new Set(
  [...git("log", "--format=%B", `${ref}..HEAD`).matchAll(/^Looks-changed:\s*(.+)$/gim)].flatMap((m) => m[1].split(",").map((s) => s.trim())),
);
const surprise = changed.filter((c) => !meant.has("all") && !meant.has(c.page));
console.log(`${is.length} pictures, ${changed.length} changed${changed.length ? `, ${changed.length - surprise.length} of them meant` : ""}.`);
for (const c of surprise) console.log(`  ${c.f}: ${c.n.toLocaleString("en-US")} pixels (tmp/pictures/changed/${c.f})`);
if (surprise.length) console.log('If they\'re meant, say so in a commit message: "Looks-changed: ' + [...new Set(surprise.map((c) => c.page))].join(", ") + '"');
done(surprise.length ? 1 : 0);
