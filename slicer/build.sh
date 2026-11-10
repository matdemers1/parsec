#!/usr/bin/env bash
# Build the slicer image on Nebula: fetch the official Bambu Studio AppImage, check it against the sha256 GitHub
# publishes for the release asset, and build parsec-slicer:<version>. Run from the Mac; every sudo is logged.
# usage: slicer/build.sh
set -euo pipefail
cd "$(dirname "$0")/.."
VERSION=02.09.01.70
ASSET=BambuStudio_ubu24-v02.09.01.70-20261103183404.AppImage
SHA256=668dabb1be53c758189ed6bc89935285dea5e0af46216546b1bafd6882e9aff0
DIR=/scratch/parsec-slicer
ssh homelab "test -d $DIR"   # created once: scripts/nebula-sudo.sh ... install -d -o matthew $DIR
scp -q slicer/Dockerfile slicer/server.py homelab:$DIR/
ssh homelab "cd $DIR && (echo '$SHA256  BambuStudio.AppImage' | sha256sum -c --quiet 2>/dev/null || \
  (curl -fsSL -o BambuStudio.AppImage https://github.com/bambulab/BambuStudio/releases/download/v$VERSION/$ASSET && \
   echo '$SHA256  BambuStudio.AppImage' | sha256sum -c))"
scripts/nebula-sudo.sh "slicer/build.sh: build parsec-slicer:$VERSION" \
  "cd $DIR && docker build -q -t parsec-slicer:$VERSION . && docker images parsec-slicer --format '{{.Repository}}:{{.Tag}} {{.Size}}'"
