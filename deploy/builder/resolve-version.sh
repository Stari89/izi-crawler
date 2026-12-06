#!/usr/bin/env bash
# Usage: resolve-version.sh <staging|beta> <github-ref>   (run inside a checkout with full history and tags)
# Prints the Android version name and exits 0, or exits 2 with a message when the ref may not be built.
#   staging + refs/heads/main      -> git describe from the last vX.Y.Z tag, without the "v"
#   staging|beta + refs/tags/vX.Y.Z -> X.Y.Z (beta only if vX.Y.Z went through staging)
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source-path=SCRIPTDIR source=../scripts/lib.sh
. "$SCRIPT_DIR/../scripts/lib.sh"

profile="${1:-}"
ref="${2:-}"

# require_staged_version exits 2 itself; the profile check mirrors it.
case "$profile" in
  staging | beta) ;;
  *)
    echo "error: profile must be 'staging' or 'beta', got '$profile'" >&2
    exit 2
    ;;
esac

if [ "$ref" = "refs/heads/main" ] && [ "$profile" = "staging" ]; then
  # Only release tags count: a stray v0.2.0-rc1 or v1.0.0.1 must not win or shadow the real one.
  # Fixed abbrev so the name does not depend on the repo's size.
  describe="$(git describe --tags --abbrev=7 --match 'v[0-9]*.[0-9]*.[0-9]*' --exclude 'v*-*' --exclude 'v*.*.*.*')" || {
    echo "error: no vX.Y.Z tag reachable from HEAD (is the history fetched with tags?)" >&2
    exit 2
  }
  name="${describe#v}"
  # Same shape the publish step accepts; fail now, not after a 60 minute build.
  if ! [[ "$name" =~ ^[0-9]+\.[0-9]+\.[0-9]+(-[0-9]+-g[0-9a-f]+)?$ ]]; then
    echo "error: '$describe' is not a usable version name" >&2
    exit 2
  fi
  echo "$name"
elif [[ "$ref" =~ ^refs/tags/(v[0-9]+\.[0-9]+\.[0-9]+)$ ]]; then
  tag="${BASH_REMATCH[1]}"
  if [ "$profile" = "beta" ]; then
    require_staged_version "$tag" "$IZI_ROOT/www/status/staging-history.json"
  fi
  echo "${tag#v}"
else
  echo "error: $profile cannot build '$ref' (staging: main or vX.Y.Z tag; beta: vX.Y.Z tag deployed to staging)" >&2
  exit 2
fi
