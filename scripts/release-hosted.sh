#!/usr/bin/env bash
# The weekly hosted release (PARSEC-T-25.8): the newest deployed/* tag that has been live on nebula for 48 hours goes
# through .github/workflows/hosted-images.yml. Then set PARSEC_TAG on the hosted box and run its bootstrap.sh.
#   scripts/release-hosted.sh            # pick the tag and start the build
#   scripts/release-hosted.sh --dry-run  # only say which tag
set -euo pipefail
cd "$(dirname "$0")/.."
git fetch -q origin 'refs/tags/deployed/*:refs/tags/deployed/*'
cutoff=$(date -u -v-48H +%Y%m%d-%H%M%S 2>/dev/null || date -u -d '48 hours ago' +%Y%m%d-%H%M%S)
tag=$(git tag -l 'deployed/*' | sort | awk -v c="deployed/$cutoff" '$0 <= c' | tail -1)
[ -n "$tag" ] || { echo "no deployed/* tag is 48 hours old yet" >&2; exit 1; }
version=$(git show "$tag:package.json" | node -p 'JSON.parse(require("fs").readFileSync(0, "utf8")).version')
echo "release: $tag → PARSEC_TAG=$version-$(git rev-parse --short=7 "$tag^{commit}")"
[ "${1:-}" = --dry-run ] && exit 0
gh workflow run hosted-images.yml -f ref="$tag"
echo "building: gh run watch \$(gh run list --workflow hosted-images.yml -L1 --json databaseId -q '.[0].databaseId')"
