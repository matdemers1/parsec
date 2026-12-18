#!/usr/bin/env bash
# One-command redeploy: sync the code to Nebula and rebuild. Secrets, pgdata and the source files never leave
# the server (/DATA/parsec/.env, /DATA/AppData/parsec, /tank/parsec). Every sudo use is logged.
#
# Nebula runs the canary: only a clean checkout of origin/canary deploys. Each deploy is tagged deployed/<UTC time> on
# GitHub, and .github/workflows/promote.yml moves main up to a deploy once it has run here for 48 hours; main is what
# other installs pull. In an emergency, `scripts/deploy.sh --emergency "why"` deploys a clean checkout that isn't
# canary (a rollback, say); it is tagged too, and the promotion won't pass a deploy that a later one dropped.
set -euo pipefail
cd "$(dirname "$0")/.."

emergency=""
if [ "${1:-}" = "--emergency" ]; then
  emergency="${2:?--emergency needs a reason}"
fi

if [ -n "$(git status --porcelain)" ]; then
  echo "deploy: the checkout has uncommitted changes; only commits deploy" >&2
  exit 1
fi
git fetch -q origin canary
head=$(git rev-parse HEAD)
canary=$(git rev-parse origin/canary)
if [ "$head" != "$canary" ] && [ -z "$emergency" ]; then
  echo "deploy: HEAD ($head) isn't origin/canary ($canary)." >&2
  echo "        Merge your branch into canary, push canary, and deploy from there (or --emergency \"why\")." >&2
  exit 1
fi

rsync -az --delete --exclude node_modules --exclude dist --exclude .git --exclude tmp --exclude .env --exclude tools/slicing --exclude data --exclude owner.txt \
  ./ homelab:/DATA/parsec/
scripts/nebula-sudo.sh "scripts/deploy.sh: rebuild and restart" \
  "cd /DATA/parsec && docker compose --profile tunnel build app && docker compose --profile tunnel up -d && docker image prune -f >/dev/null"
# The record promote.yml reads: which commit went live, and when (an annotated tag carries the time). Tagged before
# the health check, so a deploy that comes up unhealthy is still on record as what's live.
tag="deployed/$(date -u +%Y%m%d-%H%M%S)"
git tag -a "$tag" -m "Deployed to Nebula${emergency:+ (emergency: $emergency)}" "$head"
git push -q origin "refs/tags/$tag"
curl -fsS --retry 20 --retry-all-errors --retry-delay 3 https://parsec.dormice.ai/healthz && echo
echo "deploy: $head live as $tag${emergency:+ (emergency)}"
