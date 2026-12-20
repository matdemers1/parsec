#!/usr/bin/env bash
# Set up hosted Parsec on a fresh box (PARSEC-T-25.1), or bring an existing one up to date. Run as root on the box
# from a copy of deploy/hosted/. Safe to repeat: it never overwrites .env or a secret, and it starts what's missing.
#   PARSEC_HOME=/srv/parsec ./bootstrap.sh            # set up, pull images, start (no tunnel)
#   PARSEC_HOME=/srv/parsec ./bootstrap.sh --tunnel   # also start cloudflared (TUNNEL_TOKEN in .env)
set -euo pipefail
cd "$(dirname "$0")"
HOME_DIR=${PARSEC_HOME:-/srv/parsec}
GEN_REPO=https://github.com/kennetek/gridfinity-rebuilt-openscad.git
GEN_COMMIT=910e22d8607fd7f5f51ad5e5cbc5287a76810bfd
say() { echo "[bootstrap] $*"; }
rand() { head -c 32 /dev/urandom | base64 | tr -d '\n'; }

command -v docker >/dev/null || { echo "install Docker Engine and the compose plugin first" >&2; exit 1; }
install -d -m 755 "$HOME_DIR"
# The app runs as uid 1000 (node), Postgres as 999: each owns its own folders and nothing else.
install -d -m 750 -o 1000 -g 1000 "$HOME_DIR/data" "$HOME_DIR/projects"
install -d -m 700 -o 999 -g 999 "$HOME_DIR/pgdata"
install -d -m 755 "$HOME_DIR/generators"
install -m 644 compose.yml "$HOME_DIR/compose.yml"

if [ ! -f "$HOME_DIR/.env" ]; then
  say "writing $HOME_DIR/.env with new secrets; set PARSEC_TAG and BASE_URL in it, then run this again"
  umask 077
  sed -e "s|^POSTGRES_PASSWORD=.*|POSTGRES_PASSWORD=$(rand | tr -d '/+=')|" \
      -e "s|^PARSEC_SECRET_KEY=.*|PARSEC_SECRET_KEY=$(rand)|" \
      -e "s|^AUTH_PEPPER=.*|AUTH_PEPPER=$(rand)|" \
      -e "s|^BACKUP_PASSPHRASE=.*|BACKUP_PASSPHRASE=$(rand)|" env.example > "$HOME_DIR/.env"
  chmod 600 "$HOME_DIR/.env"
  say "copy PARSEC_SECRET_KEY, AUTH_PEPPER and BACKUP_PASSPHRASE somewhere safe off this box: without them a restore can't open sealed secrets or the backups"
  exit 0
fi
grep -q '^PARSEC_TAG=<' "$HOME_DIR/.env" && { echo "set PARSEC_TAG in $HOME_DIR/.env first" >&2; exit 1; }

if [ ! -d "$HOME_DIR/generators/gridfinity-rebuilt-openscad/.git" ]; then
  say "fetching the Gridfinity generator at $GEN_COMMIT"
  git clone -q "$GEN_REPO" "$HOME_DIR/generators/gridfinity-rebuilt-openscad"
fi
git -C "$HOME_DIR/generators/gridfinity-rebuilt-openscad" -c advice.detachedHead=false checkout -q "$GEN_COMMIT"

set -a; . "$HOME_DIR/.env"; set +a
if [ -n "${GHCR_TOKEN:-}" ]; then
  echo "$GHCR_TOKEN" | docker login ghcr.io -u "${GHCR_USER:?set GHCR_USER with GHCR_TOKEN}" --password-stdin >/dev/null
fi
cd "$HOME_DIR"
profiles=()
[ "${1:-}" = --tunnel ] && profiles=(--profile tunnel)
[ "${SKIP_PULL:-}" = 1 ] || docker compose "${profiles[@]}" pull -q
docker compose "${profiles[@]}" up -d --remove-orphans
for _ in $(seq 1 60); do
  curl -fsS "http://${APP_BIND:-127.0.0.1}:${APP_PORT:-8795}/healthz" >/dev/null 2>&1 && break
  sleep 2
done
say "health: $(curl -fsS "http://${APP_BIND:-127.0.0.1}:${APP_PORT:-8795}/healthz" || echo 'NOT ANSWERING')"
docker compose ps --format '{{.Service}}\t{{.State}}\t{{.Status}}'
