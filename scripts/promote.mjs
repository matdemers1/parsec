#!/usr/bin/env node
// Canary → main (run by .github/workflows/promote.yml). Nebula runs the canary; every deploy leaves an annotated tag
// deployed/<UTC time> (scripts/deploy.sh). Main, which other installs pull, moves up to the newest deploy that has run
// on Nebula for SOAK_HOURS (48) and that every later deploy kept, i.e. no rollback since dropped it. CI must have passed
// on that commit. Main only ever fast-forwards: if it has commits the deploy lacks, this stops and says so.
import { execFileSync } from "node:child_process";
import { pathToFileURL } from "node:url";

/**
 * Which deploy main should move to, or why none. `deploys` are oldest first: { tag, sha, at (ms) }.
 * `isAncestor(a, b)`: a is b or an ancestor of it.
 */
export function pickPromotion({ deploys, now, soakHours, main, isAncestor }) {
  if (!deploys.length) return { why: "no deploys yet" };
  const ripe = now - soakHours * 3600_000;
  for (let i = deploys.length - 1; i >= 0; i--) {
    const d = deploys[i];
    if (d.at > ripe) continue;
    // Every deploy after it must still contain it: a rollback past it (or an emergency deploy of something else) means
    // it didn't hold up, and older ones are judged the same way.
    if (!deploys.slice(i + 1).every((later) => isAncestor(d.sha, later.sha))) continue;
    if (d.sha === main || isAncestor(d.sha, main)) return { why: `main already has ${d.tag}` };
    if (!isAncestor(main, d.sha)) return { why: `main has commits ${d.tag} lacks: fast-forward impossible, sort it out by hand`, stuck: true };
    return { promote: d };
  }
  return { why: `nothing has run ${soakHours} h yet (newest deploy ${deploys[deploys.length - 1].tag})` };
}

const git = (...args) => execFileSync("git", args, { encoding: "utf8" }).trim();

function main() {
  const soakHours = Number(process.env.SOAK_HOURS ?? 48);
  const repo = process.env.GITHUB_REPOSITORY;
  const deploys = git("for-each-ref", "--sort=creatordate", "--format=%(refname:short) %(*objectname) %(creatordate:unix)", "refs/tags/deployed/")
    .split("\n")
    .filter(Boolean)
    .map((l) => {
      const [tag, sha, at] = l.split(" ");
      return { tag, sha, at: Number(at) * 1000 };
    })
    // Lightweight tags have no tagger time and no peeled commit: not ours.
    .filter((d) => d.sha);
  const mainSha = git("rev-parse", "origin/main");
  const isAncestor = (a, b) => {
    try {
      execFileSync("git", ["merge-base", "--is-ancestor", a, b]);
      return true;
    } catch {
      return false;
    }
  };
  const r = pickPromotion({ deploys, now: Date.now(), soakHours, main: mainSha, isAncestor });
  if (!r.promote) {
    console.log(`promote: ${r.why}`);
    process.exit(r.stuck ? 1 : 0);
  }
  const { tag, sha } = r.promote;
  // CI ran on the canary push; its result for this exact commit has to be a pass.
  const runs = JSON.parse(execFileSync("gh", ["api", `repos/${repo}/actions/workflows/ci.yml/runs?head_sha=${sha}&per_page=20`], { encoding: "utf8" })).workflow_runs;
  if (!runs.some((run) => run.conclusion === "success")) {
    console.log(`promote: ${tag} (${sha.slice(0, 7)}) has no passing CI run; main stays at ${mainSha.slice(0, 7)}`);
    process.exit(1);
  }
  git("push", "origin", `${sha}:refs/heads/main`);
  console.log(`promote: main ${mainSha.slice(0, 7)} → ${sha.slice(0, 7)} (${tag}, live ${soakHours} h+)`);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) main();
