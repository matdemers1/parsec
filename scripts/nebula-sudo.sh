#!/usr/bin/env bash
# Run one sudo command on Nebula for Parsec's deploy, and log it with its time in docs/DEPLOY-LOG.md.
# The owner allowed sudo on Nebula for this project's deploy only (2026-11-09, PLAN.md D12).
# usage: scripts/nebula-sudo.sh "why" "command"
set -euo pipefail
cd "$(dirname "$0")/.."
why=$1
cmd=$2
printf -- '- `%s` — `sudo %s` — %s\n' "$(date '+%Y-%m-%d %H:%M %Z')" "$cmd" "$why" >> docs/DEPLOY-LOG.md
ssh homelab "sudo -n bash -c $(printf '%q' "$cmd")"
