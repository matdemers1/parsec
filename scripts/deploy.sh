#!/usr/bin/env bash
# One-command redeploy: sync the code to Nebula and rebuild. Secrets, pgdata and the source files never leave
# the server (/DATA/parsec/.env, /DATA/AppData/parsec, /tank/parsec). Every sudo use is logged.
set -euo pipefail
cd "$(dirname "$0")/.."
rsync -az --delete --exclude node_modules --exclude dist --exclude .git --exclude tmp --exclude .env --exclude tools/slicing --exclude data \
  --rsync-path="sudo -n rsync" ./ homelab:/DATA/parsec/
printf -- '- `%s` — `sudo rsync … homelab:/DATA/parsec/` — scripts/deploy.sh code sync\n' "$(date '+%Y-%m-%d %H:%M %Z')" >> docs/DEPLOY-LOG.md
scripts/nebula-sudo.sh "scripts/deploy.sh: rebuild and restart" \
  "cd /DATA/parsec && docker compose --profile tunnel build app && docker compose --profile tunnel up -d && docker image prune -f >/dev/null"
curl -fsS --retry 20 --retry-all-errors --retry-delay 3 https://parsec.dormice.ai/healthz && echo
