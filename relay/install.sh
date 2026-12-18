#!/bin/sh
# Install or update the Parsec relay (PARSEC-T-23.5) on a Raspberry Pi, or any Linux machine on the same network as
# your printers. It runs in Docker (installed first if it's missing), starts with the machine, and keeps its settings
# in the Docker volume "parsec-relay", so running this again updates it and keeps them.
#
#   curl -fsSL https://raw.githubusercontent.com/matdemers1/parsec/main/relay/install.sh | sh
#
# Then open http://<this machine>:8796 to pair it with Parsec and add your printers.
# Settings: PARSEC_RELAY_IMAGE (the image to run), PARSEC_RELAY_PORT (the setup page's port, 8796).
set -eu

IMAGE="${PARSEC_RELAY_IMAGE:-ghcr.io/matdemers1/parsec-relay:latest}"
PORT="${PARSEC_RELAY_PORT:-8796}"

if [ "$(uname -s)" != "Linux" ]; then
  echo "This script is for Linux (a Raspberry Pi, say). Elsewhere, run the image with Docker yourself:" >&2
  echo "  docker run -d --name parsec-relay --restart unless-stopped -p $PORT:8796 -v parsec-relay:/data $IMAGE" >&2
  exit 1
fi

SUDO=""
if [ "$(id -u)" -ne 0 ]; then
  SUDO="sudo"
fi

if ! command -v docker >/dev/null 2>&1; then
  echo "Docker isn't installed: installing it with Docker's own script (get.docker.com)…"
  curl -fsSL https://get.docker.com | $SUDO sh
fi
# Use Docker without sudo when this user can.
if docker info >/dev/null 2>&1; then
  SUDO=""
fi

echo "Getting the relay ($IMAGE)…"
$SUDO docker pull "$IMAGE"
$SUDO docker rm -f parsec-relay >/dev/null 2>&1 || true
# Host networking: the relay hears printers announce themselves (UDP 2021) and reaches them directly.
$SUDO docker run -d --name parsec-relay --restart unless-stopped --network host \
  -e PARSEC_RELAY_NAME="$(hostname)" -e PARSEC_RELAY_PORT="$PORT" \
  -v parsec-relay:/data "$IMAGE" >/dev/null

ADDR="$(hostname -I 2>/dev/null | awk '{print $1}')"
echo
echo "The Parsec relay is running and starts with this machine."
echo "Open http://${ADDR:-$(hostname).local}:$PORT to pair it with Parsec and add your printers."
