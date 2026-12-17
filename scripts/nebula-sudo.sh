#!/usr/bin/env bash
# Run one sudo command on the deploy host for Parsec, and log it with its time in the host's deploy log.
# The log lives on the host, not in this repository: PARSEC_DEPLOY_LOG (default ~/parsec-ops/DEPLOY-LOG.md there).
# The owner allowed sudo on the host for this project's deploy only (2026-11-09, PLAN.md D12).
# usage: scripts/nebula-sudo.sh "why" "command"
set -euo pipefail
host=${PARSEC_DEPLOY_HOST:-homelab}
log=${PARSEC_DEPLOY_LOG:-parsec-ops/DEPLOY-LOG.md}
why=$1
cmd=$2
entry=$(printf -- '- `%s` — `sudo %s` — %s' "$(date '+%Y-%m-%d %H:%M %Z')" "$cmd" "$why")
printf '%s\n' "$entry" | ssh "$host" "mkdir -p \"\$(dirname $(printf '%q' "$log"))\" && cat >> $(printf '%q' "$log")"
ssh "$host" "sudo -n bash -c $(printf '%q' "$cmd")"
